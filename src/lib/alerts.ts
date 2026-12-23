/**
 * Death alerts: an opt-in email when someone you follow dies. "Follow" means
 * a favorite person, someone in one of your picks, or a cast member of a
 * favorite movie or show (when that title is saved, src/lib/lists.ts).
 *
 * Runs with the cron job (src/worker.ts), inside the request budget:
 * 1. checkFollowed(): re-checks a rotating batch of followed people
 *    (site.alerts.checkPerRun, one Wikidata query; the person cache keeps
 *    most of them free) and records anyone newly dead in `death`.
 * 2. sendAlerts(): emails each opted-in, email-confirmed user about recent
 *    deaths (site.alerts.recentDays) they follow and haven't heard about,
 *    one email per user, at most site.alerts.emailsPerRun per run.
 * Never throws.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { getOne, setMany } from './cache';
import { renderEmail, sendEmail } from './email';
import { formatSavedDate } from './format';
import { lifeOf, personRecords } from './people';
import { personPath } from './person';
import { UpstreamError } from './tmdb';

const now = () => Math.floor(Date.now() / 1000);
const db = () => env.DB;

export interface AlertPrefs {
  deathAlerts: boolean;
  emailVerified: boolean;
  /** False when the site has no email sender set up (RESEND_API_KEY). */
  emailEnabled: boolean;
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function getAlertPrefs(userId: string): Promise<AlertPrefs> {
  const row = await db()
    .prepare('SELECT u.email_verified AS verified, p.death_alerts AS on_ FROM user u LEFT JOIN alert_pref p ON p.user_id = u.id WHERE u.id = ?')
    .bind(userId)
    .first<{ verified: number; on_: number | null }>();
  const { emailEnabled } = await import('./email');
  return { deathAlerts: Boolean(row?.on_), emailVerified: Boolean(row?.verified), emailEnabled: emailEnabled() };
}

/** Turns death alerts on or off. Turning on needs a confirmed email address. */
export async function setDeathAlerts(userId: string, on: unknown): Promise<AlertPrefs> {
  if (typeof on !== 'boolean') throw new UpstreamError('Send { "deathAlerts": true } or false.', 400);
  const prefs = await getAlertPrefs(userId);
  if (on && !prefs.emailVerified) throw new UpstreamError('Confirm your email address first: use the link we emailed you.', 409);
  if (prefs.deathAlerts === on) return prefs;
  await db()
    .prepare(
      `INSERT INTO alert_pref (user_id, death_alerts, unsubscribe_token, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET death_alerts = excluded.death_alerts, updated_at = excluded.updated_at`,
    )
    .bind(userId, on ? 1 : 0, newToken(), Date.now())
    .run();
  return { ...prefs, deathAlerts: on };
}

/** Turns alerts off from an email's unsubscribe link. True when the token matched. */
export async function unsubscribe(token: string): Promise<boolean> {
  if (!token || token.length > 100) return false;
  const res = await db().prepare('UPDATE alert_pref SET death_alerts = 0, updated_at = ? WHERE unsubscribe_token = ?').bind(Date.now(), token).run();
  return (res.meta.changes ?? 0) > 0;
}

/** Opted-in, confirmed users only. */
const ALERT_USERS = 'SELECT p.user_id FROM alert_pref p JOIN user u ON u.id = p.user_id WHERE p.death_alerts = 1 AND u.email_verified = 1';

/** People followed directly (favorites and picks) by anyone with alerts on, with a name and photo. */
async function followedPeople(): Promise<{ id: number; name: string; image: string | null }[]> {
  const { results } = await db()
    .prepare(
      `SELECT tmdb_id AS id, MAX(name) AS name, MAX(image) AS image FROM favorite WHERE kind = 'person' AND user_id IN (${ALERT_USERS}) GROUP BY tmdb_id
       UNION
       SELECT i.person_id AS id, MAX(i.name) AS name, MAX(i.profile_path) AS image FROM pick_item i JOIN pick_list l ON l.id = i.list_id
         WHERE l.user_id IN (${ALERT_USERS}) GROUP BY i.person_id
       ORDER BY id`,
    )
    .all<{ id: number; name: string; image: string | null }>();
  const seen = new Set<number>();
  return results.filter((r) => !seen.has(r.id) && seen.add(r.id));
}

/** Re-checks the next batch of followed people and records new deaths. Returns how many were checked and found dead. */
export async function checkFollowed(limit = site.alerts.checkPerRun): Promise<{ checked: number; newlyDead: number }> {
  const all = await followedPeople();
  if (!all.length) return { checked: 0, newlyDead: 0 };
  const cursor = (await getOne<number>('alerts:cursor')) ?? 0;
  const start = cursor % all.length;
  const batch = [...all.slice(start), ...all.slice(0, start)].slice(0, limit);
  await setMany([{ key: 'alerts:cursor', value: start + batch.length, ttl: 60 * 60 * 24 * 30 }]);

  const records = await personRecords(
    batch.map((p) => p.id),
    [],
  );
  const since = new Date(Date.now() - site.alerts.recentDays * 86400 * 1000).toISOString().slice(0, 10);
  const stmt = db().prepare(
    `INSERT INTO death (person_id, name, died, died_precision, age, photo, wikipedia, first_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(person_id) DO NOTHING`,
  );
  const inserts = [];
  for (const p of batch) {
    const r = records.get(p.id);
    const life = lifeOf(r);
    if (life.status !== 'dead' || !life.died || life.died < since) continue;
    const photo = p.image?.startsWith('/') ? `https://image.tmdb.org/t/p/w185${p.image}` : p.image;
    inserts.push(stmt.bind(p.id, p.name, life.died, r?.diedPrecision ?? null, life.age, photo, r?.wikipedia ?? null, now()));
  }
  if (inserts.length) await db().batch(inserts);
  return { checked: batch.length, newlyDead: inserts.length };
}

interface Pending {
  userId: string;
  email: string;
  userName: string;
  token: string;
  personId: number;
  name: string;
  died: string;
  age: number | null;
  reason: string;
}

/** Recent deaths each opted-in user follows and hasn't been emailed about. */
async function pendingAlerts(): Promise<Pending[]> {
  const since = new Date(Date.now() - site.alerts.recentDays * 86400 * 1000).toISOString().slice(0, 10);
  const { results } = await db()
    .prepare(
      `WITH follows AS (
         SELECT f.user_id, f.tmdb_id AS person_id, 'a favorite of yours' AS reason FROM favorite f WHERE f.kind = 'person'
         UNION ALL
         SELECT l.user_id, i.person_id, 'in your picks "' || l.name || '"' FROM pick_item i JOIN pick_list l ON l.id = i.list_id
         UNION ALL
         SELECT f.user_id, c.person_id, 'in ' || f.name FROM favorite f JOIN death_credit c ON c.title_key = f.kind || ':' || f.tmdb_id WHERE f.kind IN ('movie', 'tv')
       )
       SELECT u.id AS userId, u.email, u.name AS userName, p.unsubscribe_token AS token, d.person_id AS personId, d.name, d.died, d.age, MIN(fl.reason) AS reason
       FROM follows fl
       JOIN alert_pref p ON p.user_id = fl.user_id AND p.death_alerts = 1
       JOIN user u ON u.id = fl.user_id AND u.email_verified = 1
       JOIN death d ON d.person_id = fl.person_id
       LEFT JOIN alert_sent s ON s.user_id = fl.user_id AND s.person_id = d.person_id
       WHERE s.user_id IS NULL AND d.died >= ? AND d.died <= date('now', '+1 day') AND d.died >= date(p.updated_at / 1000 - 14 * 86400, 'unixepoch')
       GROUP BY u.id, d.person_id
       ORDER BY u.id, d.died DESC`,
    )
    .bind(since)
    .all<Pending>();
  return results;
}

export function alertEmail(userName: string, people: Pending[], token: string) {
  const unsubscribeUrl = `${site.url}/unsubscribe?token=${encodeURIComponent(token)}`;
  const one = people.length === 1 ? people[0] : null;
  const { html, text } = renderEmail({
    preview: one ? `${one.name} has died.` : `${people.length} people you follow have died.`,
    heading: one ? `${one.name} has died` : `${people.length} people you follow have died`,
    paragraphs: [`Hi ${userName.split(' ')[0]}, sad news from ${site.name}:`],
    items: people.map((p) => ({
      label: p.name,
      url: `${site.url}${personPath(p.personId, p.name)}`,
      note: `Died ${formatSavedDate(p.died)}${p.age !== null ? `, aged ${p.age}` : ''} · ${p.reason}`,
    })),
    footnote: `You're getting this because death alerts are on for your account. Turn them off: ${unsubscribeUrl}`,
  });
  return {
    subject: one ? `${one.name} has died` : `${people.length} people you follow have died`,
    html,
    text,
    headers: { 'List-Unsubscribe': `<${site.url}/api/v1/alerts/unsubscribe?token=${encodeURIComponent(token)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

/** Sends pending alerts, one email per user. Returns how many emails went out. */
export async function sendAlerts(maxEmails = site.alerts.emailsPerRun): Promise<number> {
  const pending = await pendingAlerts();
  const byUser = new Map<string, Pending[]>();
  for (const p of pending) byUser.set(p.userId, [...(byUser.get(p.userId) ?? []), p]);
  let sent = 0;
  for (const [userId, people] of [...byUser].slice(0, maxEmails)) {
    const first = people[0];
    const result = await sendEmail({ to: first.email, ...alertEmail(first.userName, people, first.token) });
    if (!result.ok) continue;
    sent++;
    const stmt = db().prepare('INSERT INTO alert_sent (user_id, person_id, sent_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
    await db().batch(people.map((p) => stmt.bind(userId, p.personId, now())));
  }
  return sent;
}

/** The cron step: check, then send. Never throws. */
export async function runAlerts(): Promise<{ checked: number; newlyDead: number; emailed: number }> {
  try {
    const { checked, newlyDead } = await checkFollowed();
    const emailed = await sendAlerts();
    return { checked, newlyDead, emailed };
  } catch (err) {
    console.error('alerts failed', err);
    return { checked: 0, newlyDead: 0, emailed: 0 };
  }
}
