/**
 * User metrics for the site owner (GET /api/v1/admin/users).
 *
 * Aggregates only: counts, shares and a daily sign-up series. No user ids,
 * names, emails or IPs ever leave this module. The top-followed lists name
 * movies, shows and people from TMDB, which are public.
 *
 * Read straight from D1 (a handful of COUNT queries over account tables), so
 * the numbers are always current. Owner check: isOwner() in lib/usage.ts.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';

const DAY = 86_400_000;
/** How many titles and people the top-followed lists show. */
const TOP_FOLLOWED = 10;

/**
 * Public profiles: table `profile` (one row per user who opened profile
 * settings), `public` = 1 when shown publicly. Until the table exists
 * `profiles.public` is null; once it does, it's counted with no other change.
 */
const PUBLIC_PROFILE = { table: 'profile', column: 'public' };

export interface Followed {
  kind: 'movie' | 'tv' | 'person';
  id: number;
  name: string;
  path: string | null;
  followers: number;
}

export interface UserReport {
  site: string;
  version: 1;
  /** ISO time the numbers were read. */
  generatedAt: string;
  users: {
    total: number;
    /** Confirmed email address. */
    verified: number;
    unverified: number;
  };
  signups: {
    /** Rolling windows ending now. */
    last1d: number;
    last7d: number;
    last30d: number;
    /** One entry per UTC day for the last 30 days, oldest first (today last). */
    daily: { date: string; signups: number }[];
  };
  /**
   * How people sign in. `email` = has a password, `google` = linked Google
   * account; someone with both is counted in each and in `both`.
   */
  signInMethods: { email: number; google: number; both: number; other: Record<string, number> };
  /**
   * Distinct users whose session was created or refreshed in the window.
   * Better Auth refreshes a session at most once a day (`updateAge`), so
   * this is "used the site with a session", accurate to about a day.
   */
  active: { last1d: number; last7d: number; last30d: number; signedIn: number };
  follows: {
    total: number;
    byKind: { movie: number; tv: number; person: number };
    /** Users following at least one thing. */
    usersWithAny: number;
    /** total ÷ all users (0 when there are none). */
    averagePerUser: number;
    /** Average over users who follow something. */
    averagePerFollower: number;
    /** How many users follow that many things. */
    distribution: { none: number; '1': number; '2-5': number; '6-20': number; '21+': number };
    last7d: number;
    last30d: number;
  };
  topFollowed: { titles: Followed[]; people: Followed[] };
  picks: { lists: number; people: number; usersWithAny: number };
  alerts: {
    /** Users who turned death alerts on. */
    optedIn: number;
    /** Opted in with a confirmed email (the ones who can actually get alerts). */
    optedInVerified: number;
    emailsSentLast30d: number;
    /** People alerted about (one row per user and person). */
    alertsSent: number;
  };
  /** `public` is null until public profiles exist. */
  profiles: { public: number | null };
}

type Row = Record<string, number | string | null>;
const n = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);
const round = (v: number) => Math.round(v * 100) / 100;

async function publicProfiles(): Promise<number | null> {
  const { table, column } = PUBLIC_PROFILE;
  try {
    const cols = await env.DB.prepare('SELECT name FROM pragma_table_info(?)').bind(table).all<{ name: string }>();
    if (!cols.results.some((c) => c.name === column)) return null;
    const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${column}" = 1`).first<{ n: number }>();
    return r?.n ?? 0;
  } catch {
    return null;
  }
}

export async function userReport(now = Date.now()): Promise<UserReport> {
  const d1 = now - DAY;
  const d7 = now - 7 * DAY;
  const d30 = now - 30 * DAY;
  const firstDay = new Date(now - 29 * DAY).toISOString().slice(0, 10);
  const firstDayMs = Date.parse(`${firstDay}T00:00:00Z`);
  const top = TOP_FOLLOWED;

  const q = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args);
  const [users, daily, methods, active, follows, perUser, top1, top2, picks, alerts, sent] = await env.DB.batch<Row>([
    q(
      `SELECT COUNT(*) AS total, COALESCE(SUM(email_verified), 0) AS verified,
        COALESCE(SUM(created_at >= ?1), 0) AS d1, COALESCE(SUM(created_at >= ?2), 0) AS d7, COALESCE(SUM(created_at >= ?3), 0) AS d30
       FROM user`,
      d1,
      d7,
      d30,
    ),
    q(`SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM user WHERE created_at >= ?1 GROUP BY day`, firstDayMs),
    q(
      `SELECT provider_id AS provider, COUNT(DISTINCT user_id) AS n FROM account GROUP BY provider_id
       UNION ALL
       SELECT '__both' AS provider, COUNT(*) AS n FROM (
         SELECT user_id FROM account WHERE provider_id IN ('credential', 'google') GROUP BY user_id HAVING COUNT(DISTINCT provider_id) = 2
       )`,
    ),
    q(
      `SELECT COUNT(DISTINCT CASE WHEN updated_at >= ?1 THEN user_id END) AS d1,
        COUNT(DISTINCT CASE WHEN updated_at >= ?2 THEN user_id END) AS d7,
        COUNT(DISTINCT CASE WHEN updated_at >= ?3 THEN user_id END) AS d30,
        COUNT(DISTINCT CASE WHEN expires_at > ?4 THEN user_id END) AS live
       FROM session`,
      d1,
      d7,
      d30,
      now,
    ),
    q(
      `SELECT COUNT(*) AS total, COALESCE(SUM(kind = 'movie'), 0) AS movie, COALESCE(SUM(kind = 'tv'), 0) AS tv, COALESCE(SUM(kind = 'person'), 0) AS person,
        COUNT(DISTINCT user_id) AS users, COALESCE(SUM(created_at >= ?1), 0) AS d7, COALESCE(SUM(created_at >= ?2), 0) AS d30
       FROM favorite`,
      d7,
      d30,
    ),
    q(
      `SELECT CASE WHEN c = 1 THEN '1' WHEN c <= 5 THEN '2-5' WHEN c <= 20 THEN '6-20' ELSE '21+' END AS bucket, COUNT(*) AS n
       FROM (SELECT COUNT(*) AS c FROM favorite GROUP BY user_id) GROUP BY bucket`,
    ),
    q(
      `SELECT kind, tmdb_id AS id, MAX(name) AS name, MAX(path) AS path, COUNT(*) AS followers FROM favorite
       WHERE kind IN ('movie', 'tv') GROUP BY kind, tmdb_id ORDER BY followers DESC, name LIMIT ?1`,
      top,
    ),
    q(
      `SELECT kind, tmdb_id AS id, MAX(name) AS name, MAX(path) AS path, COUNT(*) AS followers FROM favorite
       WHERE kind = 'person' GROUP BY tmdb_id ORDER BY followers DESC, name LIMIT ?1`,
      top,
    ),
    q(
      `SELECT (SELECT COUNT(*) FROM pick_list) AS lists, (SELECT COUNT(*) FROM pick_item) AS people,
        (SELECT COUNT(DISTINCT user_id) FROM pick_list) AS users`,
    ),
    q(
      `SELECT COALESCE(SUM(a.death_alerts), 0) AS opted, COALESCE(SUM(a.death_alerts AND u.email_verified), 0) AS verified
       FROM alert_pref a JOIN user u ON u.id = a.user_id`,
    ),
    // alert_sent.sent_at is unix seconds; one email per user per run, so distinct (user, sent_at) = emails.
    q(
      `SELECT COUNT(*) AS rows, (SELECT COUNT(*) FROM (SELECT DISTINCT user_id, sent_at FROM alert_sent WHERE sent_at >= ?1)) AS emails FROM alert_sent`,
      Math.floor(d30 / 1000),
    ),
  ]);

  const u = users.results[0] ?? {};
  const total = n(u.total);
  const verified = n(u.verified);

  const byDay = new Map(daily.results.map((r) => [String(r.day), n(r.n)]));
  const series = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(firstDayMs + i * DAY).toISOString().slice(0, 10);
    return { date, signups: byDay.get(date) ?? 0 };
  });

  const m = new Map(methods.results.map((r) => [String(r.provider), n(r.n)]));
  const other = Object.fromEntries([...m].filter(([k]) => !['credential', 'google', '__both'].includes(k)));

  const a = active.results[0] ?? {};
  const f = follows.results[0] ?? {};
  const followTotal = n(f.total);
  const followers = n(f.users);
  const buckets = Object.fromEntries(perUser.results.map((r) => [String(r.bucket), n(r.n)]));
  const followed = (rows: Row[]): Followed[] =>
    rows.map((r) => ({ kind: String(r.kind) as Followed['kind'], id: n(r.id), name: String(r.name ?? ''), path: (r.path as string | null) ?? null, followers: n(r.followers) }));

  const p = picks.results[0] ?? {};
  const al = alerts.results[0] ?? {};
  const s = sent.results[0] ?? {};

  return {
    site: site.name,
    version: 1,
    generatedAt: new Date(now).toISOString(),
    users: { total, verified, unverified: total - verified },
    signups: { last1d: n(u.d1), last7d: n(u.d7), last30d: n(u.d30), daily: series },
    signInMethods: { email: m.get('credential') ?? 0, google: m.get('google') ?? 0, both: m.get('__both') ?? 0, other },
    active: { last1d: n(a.d1), last7d: n(a.d7), last30d: n(a.d30), signedIn: n(a.live) },
    follows: {
      total: followTotal,
      byKind: { movie: n(f.movie), tv: n(f.tv), person: n(f.person) },
      usersWithAny: followers,
      averagePerUser: total ? round(followTotal / total) : 0,
      averagePerFollower: followers ? round(followTotal / followers) : 0,
      distribution: { none: Math.max(0, total - followers), '1': buckets['1'] ?? 0, '2-5': buckets['2-5'] ?? 0, '6-20': buckets['6-20'] ?? 0, '21+': buckets['21+'] ?? 0 },
      last7d: n(f.d7),
      last30d: n(f.d30),
    },
    topFollowed: { titles: followed(top1.results), people: followed(top2.results) },
    picks: { lists: n(p.lists), people: n(p.people), usersWithAny: n(p.users) },
    alerts: { optedIn: n(al.opted), optedInVerified: n(al.verified), emailsSentLast30d: n(s.emails), alertsSent: n(s.rows) },
    profiles: { public: await publicProfiles() },
  };
}
