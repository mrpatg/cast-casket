/**
 * Content checks: is what the site says still true? The cron job
 * (src/worker.ts) runs them every site.contentChecks.everyDays days and keeps
 * each result in the table content_check, so accuracy can be graphed
 * (/admin/content, /api/v1/admin/content, the site report). A check that
 * finds a new problem emails the owner (ADMIN_EMAILS).
 *
 * Kept light: D1 reads go through a primary key or an index (never a table
 * scan), Wikidata gets a few small queries, and a run writes one row per check. A
 * check that can't be done (Wikidata down, say) is "skipped", never "ok",
 * and is tried again every RETRY_AFTER until the next full run.
 *
 * What code can't judge (claims, prices, policies) is read by hand about
 * monthly: docs/content-checks.md, logged in src/config/content-reviews.ts.
 */
import { env } from 'cloudflare:workers';
import { contentReviews, type ContentReview } from '../config/content-reviews';
import { classics, examplePath, recent } from '../config/examples';
import { site } from '../config/site';
import { adminEmails } from './admin';
import { getOne, setMany } from './cache';
import { renderEmail, sendEmail } from './email';
import { formatDate } from './format';
import { fromWikidata, latestPlausibleDeath, lifeOf } from './people';
import { personPath } from './person';
import { tmdb, UpstreamError } from './tmdb';
import { wikidataPeople, type WikidataPerson } from './wikidata';

export type ContentStatus = 'ok' | 'problem' | 'skipped';

interface Finding {
  text: string;
  url?: string;
}

interface Result {
  status: ContentStatus;
  checked: number;
  found: number;
  detail: string;
  items: Finding[];
}

export interface ContentReport {
  lastRunAt: string | null;
  everyDays: number;
  /** Percent of sampled people whose saved status matches Wikidata. */
  accuracy: number | null;
  problems: number;
  checks: (Result & { id: CheckId; label: string; about: string })[];
  /** One entry per run, oldest first. */
  history: { day: string; accuracy: number | null; sampled: number; problems: number; skipped: number }[];
  reviews: ContentReview[];
}

const DAY = 86400;
const MAX_ITEMS = 10;
/** Rows read for the report: about a year of weekly runs. */
const HISTORY_ROWS = 400;
/** Under this many comparable people, the accuracy rate says nothing. */
const MIN_SAMPLE = 20;
/** A run that was cut off, or a check that was skipped, is tried again after this long, not every cron run. */
const RETRY_AFTER = 3600;
/** People per Wikidata query: small ones finish when it's slow, and one that fails doesn't lose the rest. */
const WIKIDATA_BATCH = 20;
const ATTEMPT = 'content-checks:attempt';
const USER_AGENT = 'CastCasket/2.0 (https://castcasket.com)';

const now = () => Math.floor(Date.now() / 1000);
const vars = env as { DNS_JSON_URL?: string; LINK_CHECK_URL?: string };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const skipped = (detail: string): Result => ({ status: 'skipped', checked: 0, found: 0, detail, items: [] });
const result = (checked: number, items: Finding[], ok: string, bad: string, found = items.length): Result => ({
  status: found ? 'problem' : 'ok',
  checked,
  found,
  detail: found ? bad : ok,
  items: items.slice(0, MAX_ITEMS),
});

/* ---------- The checks ---------- */

/** Random saved people: is alive or dead still what Wikidata says? */
async function accuracy(): Promise<Result> {
  const top = await env.DB.prepare('SELECT MAX(person_id) AS id FROM person_index').first<{ id: number | null }>();
  if (!top?.id) return skipped('No people saved yet.');
  const next = env.DB.prepare('SELECT person_id AS id, name, status FROM person_index WHERE person_id >= ? ORDER BY person_id LIMIT 1');
  const rows = await env.DB.batch<{ id: number; name: string; status: string }>(
    Array.from({ length: site.contentChecks.sample }, () => next.bind(1 + Math.floor(Math.random() * top.id!))),
  );
  const people = new Map(rows.flatMap((r) => r.results).map((p) => [p.id, p]));
  const ids = [...people.keys()];
  const known = new Map<number, WikidataPerson>();
  let failure: unknown = null;
  for (let i = 0; i < ids.length; i += WIKIDATA_BATCH) {
    try {
      for (const [id, w] of await wikidataPeople(ids.slice(i, i + WIKIDATA_BATCH))) known.set(id, w);
    } catch (err) {
      failure = err;
    }
  }
  if (!known.size && failure) throw failure;
  let compared = 0;
  const wrong: Finding[] = [];
  for (const p of people.values()) {
    const w = known.get(p.id);
    const status = w ? lifeOf(fromWikidata(w)).status : 'unknown';
    // Not in Wikidata, or no usable dates there: nothing to compare with.
    if (status === 'unknown') continue;
    compared++;
    if (status !== p.status) wrong.push({ text: `${p.name}: saved as ${p.status}, Wikidata says ${status}`, url: `${site.url}${personPath(p.id, p.name)}` });
  }
  if (!compared) return skipped('Wikidata had nothing on the people sampled.');
  const detail = `${compared - wrong.length} of ${plural(compared, 'sampled person', 'sampled people')} match Wikidata (${percent(compared, wrong.length)}%).`;
  const low = compared >= MIN_SAMPLE && percent(compared, wrong.length) < site.contentChecks.accuracyTarget;
  // A few late records are normal: they're listed, and only a low rate is a problem.
  return { status: low ? 'problem' : 'ok', checked: compared, found: wrong.length, detail, items: wrong.slice(0, MAX_ITEMS) };
}

const percent = (checked: number, found: number) => Math.round(((checked - found) / checked) * 1000) / 10;

/** Deaths in the future, and impossible ages among the past year's deaths. */
async function dates(): Promise<Result> {
  const latest = latestPlausibleDeath();
  const yearAgo = new Date(Date.now() - 365 * DAY * 1000).toISOString().slice(0, 10);
  const [future, titles, ages, total] = await env.DB.batch<{ id: number; name: string; path: string; died: string; age: number; n: number }>([
    env.DB.prepare('SELECT person_id AS id, name, died FROM death WHERE died > ? ORDER BY died LIMIT 50').bind(latest),
    env.DB.prepare('SELECT name, path, latest_death_date AS died FROM title WHERE latest_death_date > ? ORDER BY latest_death_date LIMIT 50').bind(latest),
    env.DB.prepare('SELECT person_id AS id, name, age FROM death WHERE died >= ? AND (age < 1 OR age > 122) LIMIT 50').bind(yearAgo),
    env.DB.prepare('SELECT COUNT(*) AS n FROM death WHERE died >= ?').bind(yearAgo),
  ]);
  const items = [
    ...future.results.map((p) => ({ text: `${p.name}: died ${formatDate(p.died)}`, url: `${site.url}${personPath(p.id, p.name)}` })),
    ...titles.results.map((t) => ({ text: `${t.name}: latest death ${formatDate(t.died)}`, url: `${site.url}${t.path}` })),
    ...ages.results.map((p) => ({ text: `${p.name}: died aged ${p.age}`, url: `${site.url}${personPath(p.id, p.name)}` })),
  ];
  return result(total.results[0]?.n ?? 0, items, 'No impossible death dates or ages.', `${plural(items.length, 'impossible date or age', 'impossible dates or ages')} on record.`);
}

const plain = (s: string) => s.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** The home page's "Try" examples still open the movie or show they name. */
async function examples(): Promise<Result> {
  const all = [...classics, ...recent];
  const { results } = await env.DB.prepare(`SELECT key, name FROM title WHERE key IN (${all.map(() => '?').join(',')})`)
    .bind(...all.map((e) => `${e.kind}:${e.id}`))
    .all<{ key: string; name: string }>();
  const saved = new Map(results.map((r) => [r.key, r.name]));
  let checked = 0;
  const wrong: Finding[] = [];
  // Nearly all are saved, so this rarely asks TMDB.
  await Promise.all(
    all.map(async (e) => {
      let name = saved.get(`${e.kind}:${e.id}`) ?? null;
      try {
        if (name === null) {
          const t = await tmdb<{ title?: string; name?: string }>(`/${e.kind}/${e.id}`);
          name = t.title ?? t.name ?? '';
        }
      } catch (err) {
        if (!(err instanceof UpstreamError && err.status === 404)) return;
      }
      checked++;
      if (name === null || plain(name) !== plain(e.title)) wrong.push({ text: name === null ? `${e.title}: gone from TMDB` : `${e.title}: opens "${name}"`, url: `${site.url}${examplePath(e)}` });
    }),
  );
  if (!checked) return skipped("TMDB couldn't be reached.");
  return result(checked, wrong, `All ${checked} examples open the right title.`, `${wrong.length} of ${checked} examples open the wrong title or none.`);
}

/** The address the privacy and terms pages give out can receive email (its domain has mail records). */
async function contact(): Promise<Result> {
  const address = site.email.contact;
  const res = await fetch(`${vars.DNS_JSON_URL || 'https://cloudflare-dns.com/dns-query'}?name=${address.split('@')[1]}&type=MX`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`DNS lookup answered ${res.status}`);
  const dns = (await res.json()) as { Status: number; Answer?: { type: number }[] };
  // 0: answered, 3: no such domain. Anything else is a failed lookup.
  if (dns.Status !== 0 && dns.Status !== 3) throw new Error(`DNS lookup failed (${dns.Status})`);
  const works = (dns.Answer ?? []).some((a) => a.type === 15);
  return result(1, works ? [] : [{ text: `${address}: its domain has no mail records`, url: `${site.url}/privacy` }], `${address} has mail records.`, `${address} can't receive email.`);
}

/** Outside pages the site links to. Sites that turn robots away (401, 403, 405, 429) aren't counted either way. */
async function links(): Promise<Result> {
  const status = async (url: string) => {
    try {
      const res = await fetch(vars.LINK_CHECK_URL ? `${vars.LINK_CHECK_URL}?url=${encodeURIComponent(url)}` : url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) });
      await res.body?.cancel();
      return res.status;
    } catch {
      return 0;
    }
  };
  const answers = await Promise.all(
    site.contentChecks.links.map(async (url) => {
      const first = await status(url);
      return { url, code: first === 0 || first >= 400 ? await status(url) : first };
    }),
  );
  const refused = answers.filter((a) => [401, 403, 405, 429].includes(a.code)).length;
  const checked = answers.length - refused;
  if (!checked) return skipped('Every site refused the check.');
  const broken = answers.filter((a) => a.code === 0 || (a.code >= 400 && ![401, 403, 405, 429].includes(a.code)));
  const more = refused ? ` ${plural(refused, 'site')} wouldn't answer a robot.` : '';
  return result(
    checked,
    broken.map((a) => ({ text: a.code ? `Answers ${a.code}` : "Can't be reached", url: a.url })),
    `${plural(checked, 'link')} work.${more}`,
    `${plural(broken.length, 'broken link')}.${more}`,
  );
}

/** "Records can lag by a day or so" (/about) holds only while the daily TMDB changes job runs. */
async function updates(): Promise<Result> {
  const row = await env.DB.prepare("SELECT MAX(created_at) AS at FROM job WHERE type = 'changes'").first<{ at: number | null }>();
  const last = row?.at ? formatDate(new Date(row.at * 1000).toISOString().slice(0, 10)) : null;
  const late = !row?.at || now() - row.at > 2 * DAY;
  const text = last ? `Last one started ${last}` : 'None has ever started';
  return result(1, late ? [{ text, url: `${site.url}/admin/jobs` }] : [], `Daily updates are starting on time. ${text}.`, `Daily updates are behind, so new deaths can show up late. ${text}.`);
}

/** Someone has read the site's copy lately (docs/content-checks.md). */
async function review(): Promise<Result> {
  const last = contentReviews[0];
  const days = last ? Math.floor((Date.now() - Date.parse(`${last.date}T00:00:00Z`)) / (DAY * 1000)) : Infinity;
  const text = last ? `Last read through ${formatDate(last.date)}` : 'Never read through';
  return result(1, days > site.contentChecks.reviewDays ? [{ text }] : [], `${text}.`, `The read-through by hand is overdue. ${text}.`);
}

const CHECKS = {
  accuracy: { label: 'Alive or dead is right', about: 'Random saved people, compared with Wikidata', run: accuracy },
  dates: { label: 'No impossible dates', about: "Deaths in the future, and impossible ages among the past year's deaths", run: dates },
  examples: { label: 'Home page examples', about: 'Each "Try" example opens the title it names', run: examples },
  contact: { label: 'Contact address', about: 'The address on the privacy and terms pages can receive email', run: contact },
  links: { label: 'Outside links', about: 'Pages the site links to still work', run: links },
  updates: { label: 'Daily updates', about: 'The job that picks up new deaths is running, as the about page says', run: updates },
  review: { label: 'Read-through', about: 'Claims, prices and policies were read by hand lately', run: review },
} as const;
export type CheckId = keyof typeof CHECKS;
const IDS = Object.keys(CHECKS) as CheckId[];

/* ---------- Running and reading ---------- */

type Row = { day: string; check_id: CheckId; status: ContentStatus; checked: number; found: number; detail: string; items: string; ran_at: number };

const readRows = async () => (await env.DB.prepare('SELECT * FROM content_check ORDER BY day DESC LIMIT ?').bind(HISTORY_ROWS).all<Row>()).results.filter((r) => r.check_id in CHECKS);

export interface DueChecks {
  ids: CheckId[];
  /** Set when these are checks the last run skipped: their results go into that run. */
  into?: { day: string; ranAt: number };
}

/** What to run now: everything once a week, otherwise what the last run had to skip. Null when there's nothing. Never throws. */
export async function dueContentChecks(): Promise<DueChecks | null> {
  try {
    const { results } = await env.DB.prepare('SELECT day, check_id, status, ran_at FROM content_check WHERE day = (SELECT MAX(day) FROM content_check)').all<Pick<Row, 'day' | 'check_id' | 'status' | 'ran_at'>>();
    const last = results[0];
    const full = !last || now() - last.ran_at >= site.contentChecks.everyDays * DAY;
    const ids = full ? IDS : IDS.filter((id) => results.some((r) => r.check_id === id && r.status === 'skipped'));
    if (!ids.length || (await getOne<number>(ATTEMPT)) !== null) return null;
    return full ? { ids } : { ids, into: { day: last.day, ranAt: last.ran_at } };
  } catch (err) {
    console.error('content checks: due check failed', err);
    return null;
  }
}

/** Runs the checks (all of them unless told otherwise) and keeps the results. With `notify`, emails the owner about checks that weren't a problem last time. */
export async function runContentChecks({ notify = false, due = { ids: IDS } }: { notify?: boolean; due?: DueChecks } = {}): Promise<void> {
  await setMany([{ key: ATTEMPT, value: now(), ttl: RETRY_AFTER }]);
  const before = await readRows();
  const done = await Promise.all(
    due.ids.map(async (id) => {
      try {
        return { id, ...(await CHECKS[id].run()) };
      } catch (err) {
        console.error(`content check ${id} failed`, err);
        return { id, ...skipped("Couldn't be checked this time.") };
      }
    }),
  );
  const at = due.into?.ranAt ?? now();
  const day = due.into?.day ?? new Date(at * 1000).toISOString().slice(0, 10);
  const save = env.DB.prepare('INSERT OR REPLACE INTO content_check (day, check_id, status, checked, found, detail, items, ran_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  await env.DB.batch(done.map((r) => save.bind(day, r.id, r.status, r.checked, r.found, r.detail, JSON.stringify(r.items), at)));
  if (!notify) return;
  const wasProblem = (id: CheckId) => before.find((r) => r.check_id === id && r.status !== 'skipped')?.status === 'problem';
  const fresh = done.filter((r) => r.status === 'problem' && !wasProblem(r.id));
  if (!fresh.length) return;
  const { html, text } = renderEmail({
    preview: fresh.map((r) => CHECKS[r.id].label).join(', '),
    heading: `${plural(fresh.length, 'new problem')} on ${site.name}`,
    paragraphs: ['The regular content check found something that needs a look.'],
    items: fresh.map((r) => ({ label: CHECKS[r.id].label, url: `${site.url}/admin/content`, note: r.detail })),
    button: { label: 'See the results', url: `${site.url}/admin/content` },
    footnote: "You're getting this because you own the site. You won't hear about the same problem again until it's been fixed and comes back.",
  });
  for (const to of adminEmails()) await sendEmail({ to, subject: `Content check: ${plural(fresh.length, 'new problem')} on ${site.name}`, html, text });
}

/** The last run, one history entry per run, and the read-throughs. Reads D1 only. */
export async function contentReport(): Promise<ContentReport> {
  const rows = await readRows();
  const days = [...new Set(rows.map((r) => r.day))];
  const last = rows.filter((r) => r.day === days[0]);
  const rate = (r: Row | undefined) => (r && r.status !== 'skipped' && r.checked ? percent(r.checked, r.found) : null);
  const history = days
    .map((day) => {
      const run = rows.filter((r) => r.day === day);
      const people = run.find((r) => r.check_id === 'accuracy');
      return { day, accuracy: rate(people), sampled: people?.checked ?? 0, problems: run.filter((r) => r.status === 'problem').length, skipped: run.filter((r) => r.status === 'skipped').length };
    })
    .reverse();
  return {
    lastRunAt: last.length ? new Date(last[0].ran_at * 1000).toISOString() : null,
    everyDays: site.contentChecks.everyDays,
    accuracy: rate(rows.find((r) => r.check_id === 'accuracy' && r.status !== 'skipped')),
    problems: last.filter((r) => r.status === 'problem').length,
    checks: IDS.flatMap((id) => {
      const r = last.find((x) => x.check_id === id);
      return r ? [{ id, label: CHECKS[id].label, about: CHECKS[id].about, status: r.status, checked: r.checked, found: r.found, detail: r.detail, items: JSON.parse(r.items) as Finding[] }] : [];
    }),
    history,
    reviews: contentReviews,
  };
}
