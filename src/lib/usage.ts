/**
 * Usage and cost report for the site owner (GET /api/v1/admin/usage).
 *
 * - Our own counters (table usage_counter, per UTC day): TMDB calls,
 *   Wikidata queries, emails sent and share images drawn. count() adds up
 *   in memory and writes one row per counter every few seconds, after the
 *   response; it never throws.
 * - Cloudflare's GraphQL Analytics API for Workers requests, CPU time and
 *   subrequests, and D1 rows read/written and storage. Needs the secret
 *   CF_API_TOKEN (permission: Account Analytics Read) and the var
 *   CF_ACCOUNT_ID; without them that part says "not configured".
 * - Traffic: Workers and D1 per day, plus the zone's edge traffic
 *   (requests, bandwidth, cache, page views, visitors, status codes,
 *   countries) when the var CF_ZONE_ID is set (token also needs Zone
 *   Analytics Read), and the site's own activity from D1.
 * - Prices from site.costs turn usage into an estimate in USD, and the last
 *   few full days into a month-end projection (src/lib/projection.ts).
 *
 * The shape is meant to be the same on every site, so one dashboard can
 * read them all: `site`, `period`, `currency`, `lines` (each a provider and
 * service with `usage`, `included`, `estimatedUsd`), `fixed`, `totals`.
 */
import { env, waitUntil } from 'cloudflare:workers';
import { site } from '../config/site';
import { cachedHeavy, getOne, setMany } from './cache';
import { projectTotal, storageGbMonth } from './projection';

type Total = 'tmdb' | 'wikidata' | 'email' | 'og';
/** "path:…" counters come from src/lib/paths.ts. */
export type Counter = Total | `path:${string}`;

const today = () => new Date().toISOString().slice(0, 10);

/** Counts wait this long in memory, so one write covers every call made meanwhile (a title page alone makes up to 17). */
const FLUSH_AFTER_MS = 3000;
/** D1 allows 100 bound parameters per statement, and a row takes three. */
const ROWS_PER_INSERT = 30;
/** Not yet written, by "day key". Shared by every request this isolate is serving. */
let pending = new Map<string, { day: string; key: Counter; n: number }>();
/** When the scheduled write should have run. Past it, the request holding it was cut off and the next count schedules another. */
let flushDue = 0;

/** Writes the waiting counts, one row per counter. Never throws. */
async function flushCounts(): Promise<void> {
  const rows = [...pending.values()];
  pending = new Map();
  flushDue = 0;
  if (!rows.length) return;
  const insert = (part: typeof rows) =>
    env.DB.prepare(
      `INSERT INTO usage_counter (day, key, count) VALUES ${part.map(() => '(?, ?, ?)').join(', ')} ON CONFLICT(day, key) DO UPDATE SET count = count + excluded.count`,
    ).bind(...part.flatMap((r) => [r.day, r.key, r.n]));
  try {
    await env.DB.batch(Array.from({ length: Math.ceil(rows.length / ROWS_PER_INSERT) }, (_, i) => insert(rows.slice(i * ROWS_PER_INSERT, (i + 1) * ROWS_PER_INSERT))));
  } catch (err) {
    console.error('usage count failed', rows.map((r) => `${r.key} ${r.n}`).join(', '), err);
  }
}

/** Adds to today's counter; written together with other counts a few seconds later, after the response. Never throws. */
export function count(key: Counter, n = 1): void {
  const day = today();
  const id = `${day} ${key}`;
  pending.set(id, { day, key, n: (pending.get(id)?.n ?? 0) + n });
  const t = Date.now();
  if (t < flushDue + 1000) return;
  flushDue = t + FLUSH_AFTER_MS;
  const task = new Promise<void>((resolve) => setTimeout(resolve, FLUSH_AFTER_MS)).then(flushCounts);
  try {
    waitUntil(task);
  } catch {
    void task;
  }
}

interface Period {
  /** YYYY-MM. */
  month: string;
  start: string;
  /** Last day counted (today for the current month). */
  end: string;
  days: number;
  daysInMonth: number;
  current: boolean;
}

export function periodFor(month?: string | null): Period {
  const now = new Date();
  const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : now.toISOString().slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const start = `${m}-01`;
  const current = m === now.toISOString().slice(0, 7);
  const end = current ? now.toISOString().slice(0, 10) : `${m}-${String(daysInMonth).padStart(2, '0')}`;
  return { month: m, start, end, days: Number(end.slice(8, 10)), daysInMonth, current };
}

async function counters(p: Period): Promise<Record<Total, number>> {
  await flushCounts();
  const { results } = await env.DB.prepare("SELECT key, SUM(count) AS n FROM usage_counter WHERE day BETWEEN ? AND ? AND key IN ('tmdb', 'wikidata', 'email', 'og') GROUP BY key")
    .bind(p.start, p.end)
    .all<{ key: Total; n: number }>();
  const out: Record<Total, number> = { tmdb: 0, wikidata: 0, email: 0, og: 0 };
  for (const r of results) out[r.key] = r.n;
  return out;
}

/* ---------- Cloudflare analytics ---------- */

interface CloudflareUsage {
  requests: number;
  errors: number;
  subrequests: number;
  cpuMs: number;
  d1RowsRead: number;
  d1RowsWritten: number;
  d1ReadQueries: number;
  d1WriteQueries: number;
  /** Size on the latest day reported (not the month's peak). */
  d1StorageBytes: number;
  /** Largest size per day, for the storage charge. */
  d1StorageDaily: Map<string, number>;
}

export interface DailyTraffic {
  date: string;
  requests: number;
  errors: number;
  cpuMs: number;
  d1RowsRead: number;
  d1RowsWritten: number;
  /** Edge figures for the whole zone (only with CF_ZONE_ID). */
  edgeRequests?: number;
  bytes?: number;
  cachedBytes?: number;
  pageViews?: number;
  uniqueVisitors?: number;
}

export interface EdgeTraffic {
  requests: number;
  cachedRequests: number;
  /** cachedRequests / requests, 0–1. */
  cacheRatio: number;
  /** Bandwidth served to visitors. */
  bytes: number;
  cachedBytes: number;
  pageViews: number;
  /** Sum of daily unique visitors (Cloudflare counts uniques per day). */
  uniqueVisitors: number;
  threats: number;
  /** Requests by HTTP status, e.g. { "200": 900, "404": 12 }. */
  statusCodes: Record<string, number>;
  /** Top 10 countries by requests. */
  countries: { country: string; requests: number; bytes: number }[];
}

export interface Traffic {
  /** One entry per day of the period, oldest first. */
  daily: DailyTraffic[];
  edge: EdgeTraffic | null;
  /** What people did on the site this period (from D1, bots left out of views). */
  site: {
    pageViews: Record<string, number> | null;
    users: number;
    newUsers: number;
    newFollows: number;
    newPickLists: number;
  } | null;
  /** Requests that reached the site and the lookups they caused, by kind of page: the last 7 days of the period, newest first. */
  paths: PathTraffic[];
}

/** One kind of page on one day (src/lib/paths.ts), estimated from a sample. */
export interface PathTraffic {
  date: string;
  path: string;
  browsers: number;
  bots: number;
  tmdb: number;
  wikidata: number;
}

const vars = env as unknown as { CF_API_TOKEN?: string; CF_ACCOUNT_ID?: string; CF_GRAPHQL_URL?: string; CF_WORKER_NAME?: string; CF_ZONE_ID?: string };

export const cloudflareConfigured = () => Boolean(vars.CF_API_TOKEN && vars.CF_ACCOUNT_ID);

/** The D1 database id and Worker name, from the bindings wrangler.jsonc sets up. */
const D1_ID = 'bcdb0942-f96e-4aa5-982a-5a98f8d683ef';
const workerName = () => vars.CF_WORKER_NAME || 'castcasket';

async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch(vars.CF_GRAPHQL_URL || 'https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${vars.CF_API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] | null };
  if (!res.ok || body.errors?.length || !body.data) throw new Error(body.errors?.map((e) => e.message).join('; ') || `Cloudflare answered ${res.status}`);
  return body.data;
}

type Accounts<K extends string, V> = { viewer: { accounts: Record<K, V[]>[] } };

type Sum = { requests: number; bytes: number; cachedRequests: number; cachedBytes: number; pageViews: number; threats: number; responseStatusMap: { edgeResponseStatus: number; requests: number }[]; countryMap: { clientCountryName: string; requests: number; bytes: number }[] };

async function cloudflareUsage(p: Period, withTraffic = false): Promise<{ usage: CloudflareUsage; errors: string[]; daily: Map<string, DailyTraffic>; edge: EdgeTraffic | null }> {
  const usage: CloudflareUsage = { requests: 0, errors: 0, subrequests: 0, cpuMs: 0, d1RowsRead: 0, d1RowsWritten: 0, d1ReadQueries: 0, d1WriteQueries: 0, d1StorageBytes: 0, d1StorageDaily: new Map() };
  const errors: string[] = [];
  const daily = new Map<string, DailyTraffic>();
  const day = (date: string) => {
    let d = daily.get(date);
    if (!d) daily.set(date, (d = { date, requests: 0, errors: 0, cpuMs: 0, d1RowsRead: 0, d1RowsWritten: 0 }));
    return d;
  };
  let edge: EdgeTraffic | null = null;
  const account = vars.CF_ACCOUNT_ID;
  const vs = { account, zone: vars.CF_ZONE_ID, start: `${p.start}T00:00:00Z`, end: `${p.end}T23:59:59Z`, startDate: p.start, endDate: p.end, script: workerName(), db: D1_ID };

  // Each part on its own, so one failing field doesn't hide the rest.
  await Promise.all([
    graphql<Accounts<'workersInvocationsAdaptive', { dimensions?: { date: string }; sum: { requests: number; errors: number; subrequests: number; cpuTimeUs: number } }>>(
      `query ($account: string!, $start: Time!, $end: Time!, $script: string!) { viewer { accounts(filter: { accountTag: $account }) {
        workersInvocationsAdaptive(limit: 10000, filter: { scriptName: $script, datetime_geq: $start, datetime_leq: $end }) { dimensions { date } sum { requests errors subrequests cpuTimeUs } } } } }`,
      vs,
    )
      .then((d) => {
        for (const g of d.viewer.accounts[0]?.workersInvocationsAdaptive ?? []) {
          usage.requests += g.sum.requests;
          usage.errors += g.sum.errors;
          usage.subrequests += g.sum.subrequests;
          usage.cpuMs += g.sum.cpuTimeUs / 1000;
          if (g.dimensions?.date) {
            const d = day(g.dimensions.date);
            d.requests += g.sum.requests;
            d.errors += g.sum.errors;
            d.cpuMs += g.sum.cpuTimeUs / 1000;
          }
        }
      })
      .catch((err) => errors.push(`Workers: ${(err as Error).message}`)),
    graphql<Accounts<'d1AnalyticsAdaptiveGroups', { dimensions?: { date: string }; sum: { rowsRead: number; rowsWritten: number; readQueries: number; writeQueries: number } }>>(
      `query ($account: string!, $startDate: Date!, $endDate: Date!, $db: string!) { viewer { accounts(filter: { accountTag: $account }) {
        d1AnalyticsAdaptiveGroups(limit: 10000, filter: { databaseId: $db, date_geq: $startDate, date_leq: $endDate }) { dimensions { date } sum { rowsRead rowsWritten readQueries writeQueries } } } } }`,
      vs,
    )
      .then((d) => {
        for (const g of d.viewer.accounts[0]?.d1AnalyticsAdaptiveGroups ?? []) {
          usage.d1RowsRead += g.sum.rowsRead;
          usage.d1RowsWritten += g.sum.rowsWritten;
          usage.d1ReadQueries += g.sum.readQueries;
          usage.d1WriteQueries += g.sum.writeQueries;
          if (g.dimensions?.date) {
            const d = day(g.dimensions.date);
            d.d1RowsRead += g.sum.rowsRead;
            d.d1RowsWritten += g.sum.rowsWritten;
          }
        }
      })
      .catch((err) => errors.push(`D1: ${(err as Error).message}`)),
    graphql<Accounts<'d1StorageAdaptiveGroups', { dimensions: { date: string }; max: { databaseSizeBytes: number } }>>(
      `query ($account: string!, $startDate: Date!, $endDate: Date!, $db: string!) { viewer { accounts(filter: { accountTag: $account }) {
        d1StorageAdaptiveGroups(limit: 10000, filter: { databaseId: $db, date_geq: $startDate, date_leq: $endDate }) { dimensions { date } max { databaseSizeBytes } } } } }`,
      vs,
    )
      .then((d) => {
        for (const g of d.viewer.accounts[0]?.d1StorageAdaptiveGroups ?? [])
          usage.d1StorageDaily.set(g.dimensions.date, Math.max(usage.d1StorageDaily.get(g.dimensions.date) ?? 0, g.max.databaseSizeBytes));
        const latest = [...usage.d1StorageDaily.keys()].sort().pop();
        usage.d1StorageBytes = latest ? usage.d1StorageDaily.get(latest)! : 0;
      })
      .catch((err) => errors.push(`D1 storage: ${(err as Error).message}`)),
    withTraffic && vars.CF_ZONE_ID
      ? graphql<{ viewer: { zones: { httpRequests1dGroups: { dimensions: { date: string }; sum: Sum; uniq: { uniques: number } }[] }[] } }>(
          `query ($zone: string!, $startDate: Date!, $endDate: Date!) { viewer { zones(filter: { zoneTag: $zone }) {
            httpRequests1dGroups(limit: 31, orderBy: [date_ASC], filter: { date_geq: $startDate, date_leq: $endDate }) {
              dimensions { date }
              sum { requests bytes cachedRequests cachedBytes pageViews threats responseStatusMap { edgeResponseStatus requests } countryMap { clientCountryName requests bytes } }
              uniq { uniques } } } } }`,
          vs,
        )
          .then((d) => {
            const e: EdgeTraffic = { requests: 0, cachedRequests: 0, cacheRatio: 0, bytes: 0, cachedBytes: 0, pageViews: 0, uniqueVisitors: 0, threats: 0, statusCodes: {}, countries: [] };
            const countries = new Map<string, { country: string; requests: number; bytes: number }>();
            for (const g of d.viewer.zones[0]?.httpRequests1dGroups ?? []) {
              const s = g.sum;
              e.requests += s.requests;
              e.cachedRequests += s.cachedRequests;
              e.bytes += s.bytes;
              e.cachedBytes += s.cachedBytes;
              e.pageViews += s.pageViews;
              e.threats += s.threats;
              e.uniqueVisitors += g.uniq.uniques;
              for (const r of s.responseStatusMap ?? []) e.statusCodes[r.edgeResponseStatus] = (e.statusCodes[r.edgeResponseStatus] ?? 0) + r.requests;
              for (const c of s.countryMap ?? []) {
                const x = countries.get(c.clientCountryName) ?? { country: c.clientCountryName, requests: 0, bytes: 0 };
                x.requests += c.requests;
                x.bytes += c.bytes;
                countries.set(c.clientCountryName, x);
              }
              Object.assign(day(g.dimensions.date), { edgeRequests: s.requests, bytes: s.bytes, cachedBytes: s.cachedBytes, pageViews: s.pageViews, uniqueVisitors: g.uniq.uniques });
            }
            e.cacheRatio = e.requests ? round(e.cachedRequests / e.requests) : 0;
            e.countries = [...countries.values()].sort((a, b) => b.requests - a.requests).slice(0, 10);
            edge = e;
          })
          .catch((err) => errors.push(`Zone traffic: ${(err as Error).message}`))
      : Promise.resolve(),
  ]);
  return { usage, errors, daily, edge };
}

/* ---------- Storage ---------- */

async function storage(): Promise<Storage> {
  const { results: names, meta } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'",
  ).all<{ name: string }>();
  const safe = names.map((n) => n.name).filter((n) => /^\w+$/.test(n));
  if (!safe.length) return { databaseBytes: 0, tables: [] };
  // Counting reads every row of every table (6 million), so the numbers are up to a day old; the size is live.
  const tables = await cachedHeavy('usage:tables', site.cache.tableRows, async () => {
    const res = await env.DB.batch<{ rows: number }>(safe.map((n) => env.DB.prepare(`SELECT COUNT(*) AS rows FROM "${n}"`)));
    return safe.map((name, i) => ({ name, rows: res[i].results[0]?.rows ?? 0 })).sort((a, b) => b.rows - a.rows);
  });
  return { databaseBytes: meta.size_after ?? 0, tables: tables ?? [] };
}

/* ---------- Site activity ---------- */

async function activity(p: Period): Promise<NonNullable<Traffic['site']>> {
  const from = Date.parse(`${p.start}T00:00:00Z`);
  const to = Date.parse(`${p.end}T23:59:59.999Z`);
  const [users, follows, lists] = await env.DB.batch<{ total: number; fresh: number }>([
    env.DB.prepare('SELECT COUNT(*) AS total, SUM(created_at BETWEEN ?1 AND ?2) AS fresh FROM user').bind(from, to),
    env.DB.prepare('SELECT COUNT(*) AS total, SUM(created_at BETWEEN ?1 AND ?2) AS fresh FROM favorite').bind(from, to),
    env.DB.prepare('SELECT COUNT(*) AS total, SUM(created_at BETWEEN ?1 AND ?2) AS fresh FROM pick_list').bind(from, to),
  ]);
  // Page views are logged per title/person per day (interest_day); older deploys may not have the table yet.
  // Reads the whole table, so they're up to a day old.
  const views = await cachedHeavy(`usage:views:${p.month}`, site.cache.tableRows, async () => {
    const r = await env.DB.prepare('SELECT kind, SUM(views) AS n FROM interest_day WHERE day BETWEEN ? AND ? GROUP BY kind').bind(p.start, p.end).all<{ kind: string; n: number }>();
    return Object.fromEntries(r.results.map((x) => [x.kind, x.n ?? 0]));
  });
  return {
    pageViews: views,
    users: users.results[0]?.total ?? 0,
    newUsers: users.results[0]?.fresh ?? 0,
    newFollows: follows.results[0]?.fresh ?? 0,
    newPickLists: lists.results[0]?.fresh ?? 0,
  };
}

/** Requests and lookups per kind of page for the last 7 days of the period, newest day first, busiest first (src/lib/paths.ts). */
async function pathTraffic(p: Period): Promise<PathTraffic[]> {
  const from = new Date(Date.parse(`${p.end}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare("SELECT day, key, count FROM usage_counter WHERE day BETWEEN ? AND ? AND key LIKE 'path:%'")
    .bind(from < p.start ? p.start : from, p.end)
    .all<{ day: string; key: string; count: number }>();
  const rows = new Map<string, PathTraffic>();
  for (const r of results) {
    const [, path, what] = r.key.split(':');
    const row = rows.get(`${r.day} ${path}`) ?? { date: r.day, path, browsers: 0, bots: 0, tmdb: 0, wikidata: 0 };
    row[({ browser: 'browsers', bot: 'bots', tmdb: 'tmdb', wikidata: 'wikidata' } as const)[what as 'browser' | 'bot' | 'tmdb' | 'wikidata']] = r.count;
    rows.set(`${r.day} ${path}`, row);
  }
  return [...rows.values()].sort((a, b) => b.date.localeCompare(a.date) || b.browsers + b.bots - (a.browsers + a.bots));
}

/** Every day of the period, filled from Cloudflare where it had numbers. */
function dailySeries(p: Period, known: Map<string, DailyTraffic> | undefined): DailyTraffic[] {
  const out: DailyTraffic[] = [];
  for (let i = 1; i <= p.days; i++) {
    const date = `${p.month}-${String(i).padStart(2, '0')}`;
    const d = known?.get(date) ?? { date, requests: 0, errors: 0, cpuMs: 0, d1RowsRead: 0, d1RowsWritten: 0 };
    out.push({ ...d, cpuMs: Math.round(d.cpuMs) });
  }
  return out;
}

/* ---------- Report ---------- */

export interface UsageLine {
  provider: string;
  service: string;
  /** What was used this period. */
  usage: Record<string, number>;
  /** What the plan includes per month, where it applies. */
  included: Record<string, number> | null;
  /** Cost of usage beyond what's included, if this site were alone on the plan. */
  estimatedUsd: number;
  /** Estimate for the whole month: usage so far plus the last few full days' pace for the days left (current month only). */
  projectedUsd: number | null;
  note?: string;
}

export interface Limit {
  /** Stable id, e.g. "cloudflare.d1.database-size". */
  key: string;
  label: string;
  used: number;
  limit: number;
  unit: 'bytes' | 'requests' | 'rows' | 'cpu-ms' | 'emails';
  /** What the limit resets over: "day" (UTC), "month", or "none" (a size cap). */
  period: 'day' | 'month' | 'none';
  /** Hard: things stop working past it. Included: past it you pay more. */
  kind: 'hard' | 'included';
  /** used / limit, 0–1 (can go past 1). */
  share: number;
  status: 'ok' | 'warn' | 'over';
}

export interface Storage {
  /** Size of the D1 database now (from D1 itself, so no Cloudflare token needed; else Cloudflare's analytics). */
  databaseBytes: number;
  /** Rows per table, largest first. */
  tables: { name: string; rows: number }[];
}

export interface UsageReport {
  site: string;
  url: string;
  version: 1;
  generatedAt: string;
  period: Period;
  currency: 'USD';
  lines: UsageLine[];
  /** Fixed charges for the month (plan base fees, domain share). */
  fixed: { name: string; monthlyUsd: number; note?: string }[];
  totals: { usageUsd: number; fixedUsd: number; estimatedUsd: number; projectedUsd: number | null };
  /** What's stored and how big it is. */
  storage: Storage | null;
  /** Plan limits and how close this site is to each (worst first). */
  limits: Limit[];
  /** The worst limit status: a dashboard can color the site by this. */
  limitStatus: 'ok' | 'warn' | 'over';
  /** Requests, bandwidth, visitors and site activity: totals and per day. */
  traffic: Traffic;
  /** Sources that couldn't be read, so the dashboard can flag them. */
  warnings: string[];
}

const round = (n: number) => Math.round(n * 10000) / 10000;
const over = (used: number, included: number, perMillion: number) => (Math.max(0, used - included) / 1e6) * perMillion;

export async function usageReport(month?: string | null): Promise<UsageReport> {
  const p = periodFor(month);
  const cacheKey = `usage:${p.month}`;
  const hit = await getOne<UsageReport>(cacheKey);
  if (hit) return hit;

  const k = site.costs.cloudflare;
  const paid = site.costs.workersPlan === 'paid';
  const warnings: string[] = [];
  const todayP = { ...p, start: today(), end: today() };
  const [ours, cf, cfToday, oursToday, store, act, paths] = await Promise.all([
    counters(p),
    cloudflareConfigured() ? cloudflareUsage(p, true) : Promise.resolve(null),
    cloudflareConfigured() && p.current ? cloudflareUsage(todayP) : Promise.resolve(null),
    p.current ? counters(todayP) : Promise.resolve(null),
    storage().catch((err) => {
      warnings.push(`Storage: ${(err as Error).message}`);
      return null;
    }),
    activity(p).catch((err) => {
      warnings.push(`Activity: ${(err as Error).message}`);
      return null;
    }),
    pathTraffic(p).catch((err) => {
      warnings.push(`Paths: ${(err as Error).message}`);
      return [];
    }),
  ]);
  if (!cf) warnings.push('Cloudflare usage not configured: set the CF_API_TOKEN secret (Account Analytics Read) and the CF_ACCOUNT_ID var.');
  else warnings.push(...cf.errors);
  if (cf && !vars.CF_ZONE_ID) warnings.push('Edge traffic (bandwidth, visitors, cache) not configured: set the CF_ZONE_ID var and give CF_API_TOKEN Zone Analytics Read.');

  // D1 reports its size on every query in production (meta.size_after); if it doesn't, fall back to Cloudflare's latest figure.
  if (store && cf) store.databaseBytes ||= cf.usage.d1StorageBytes;

  const lines: UsageLine[] = [];
  if (cf) {
    const u = cf.usage;
    const daily = [...cf.daily.values()];
    const at = new Date();
    /** A figure's month-end total at the recent daily pace. */
    const monthEnd = (used: number, field: 'requests' | 'cpuMs' | 'd1RowsRead' | 'd1RowsWritten') =>
      projectTotal(used, daily.map((d) => ({ date: d.date, value: d[field] })), p, at, site.costs.projectionDays);
    const projected = (usd: () => number) => (p.current ? round(paid ? usd() : 0) : null);
    const workersCost = (requests: number, cpuMs: number) => over(requests, k.requests.included, k.requests.perMillion) + over(cpuMs, k.cpuMs.included, k.cpuMs.perMillion);
    const workersUsd = paid ? workersCost(u.requests, u.cpuMs) : 0;
    lines.push({
      provider: 'cloudflare',
      service: 'workers',
      usage: { requests: u.requests, errors: u.errors, subrequests: u.subrequests, cpuMs: Math.round(u.cpuMs) },
      included: paid ? { requests: k.requests.included, cpuMs: k.cpuMs.included } : { requestsPerDay: 100_000 },
      estimatedUsd: round(workersUsd),
      projectedUsd: projected(() => workersCost(monthEnd(u.requests, 'requests'), monthEnd(u.cpuMs, 'cpuMs'))),
    });
    // The live size when D1 reports it; Cloudflare's analytics lag.
    const storageBytes = p.current ? store?.databaseBytes || u.d1StorageBytes : u.d1StorageBytes;
    const d1Cost = (rowsRead: number, rowsWritten: number, gbMonth: number) =>
      over(rowsRead, k.d1RowsRead.included, k.d1RowsRead.perMillion) +
      over(rowsWritten, k.d1RowsWritten.included, k.d1RowsWritten.perMillion) +
      Math.max(0, gbMonth - k.d1StorageGb.included) * k.d1StorageGb.perGbMonth;
    const gbMonth = storageGbMonth(u.d1StorageDaily, p, storageBytes);
    const d1Usd = paid ? d1Cost(u.d1RowsRead, u.d1RowsWritten, gbMonth.soFar) : 0;
    lines.push({
      provider: 'cloudflare',
      service: 'd1',
      usage: { rowsRead: u.d1RowsRead, rowsWritten: u.d1RowsWritten, readQueries: u.d1ReadQueries, writeQueries: u.d1WriteQueries, storageBytes },
      included: paid ? { rowsRead: k.d1RowsRead.included, rowsWritten: k.d1RowsWritten.included, storageBytes: k.d1StorageGb.included * 1e9 } : null,
      estimatedUsd: round(d1Usd),
      projectedUsd: projected(() => d1Cost(monthEnd(u.d1RowsRead, 'd1RowsRead'), monthEnd(u.d1RowsWritten, 'd1RowsWritten'), gbMonth.projected)),
      note: 'storageBytes is the size now; storage is charged on the average over the month.',
    });
  }
  if (cf?.edge) {
    const e = cf.edge;
    lines.push({
      provider: 'cloudflare',
      service: 'cdn',
      usage: { requests: e.requests, cachedRequests: e.cachedRequests, bytes: e.bytes, cachedBytes: e.cachedBytes },
      included: null,
      estimatedUsd: 0,
      projectedUsd: p.current ? 0 : null,
      note: 'Bandwidth and cached traffic are free on every Cloudflare plan.',
    });
  }
  lines.push(
    { provider: 'tmdb', service: 'api', usage: { calls: ours.tmdb }, included: null, estimatedUsd: 0, projectedUsd: p.current ? 0 : null, note: 'Free for non-commercial use with attribution.' },
    { provider: 'wikidata', service: 'sparql', usage: { queries: ours.wikidata }, included: null, estimatedUsd: 0, projectedUsd: p.current ? 0 : null, note: 'Free.' },
    {
      provider: 'resend',
      service: 'email',
      usage: { emails: ours.email },
      included: { emails: site.costs.resend.includedEmails },
      estimatedUsd: 0,
      projectedUsd: p.current ? 0 : null,
      note: `Plan "${site.costs.resend.plan}"; the plan fee is under fixed. Over the included emails means a bigger plan.`,
    },
    { provider: 'castcasket', service: 'share-images', usage: { drawn: ours.og }, included: null, estimatedUsd: 0, projectedUsd: p.current ? 0 : null, note: 'Counted in Workers CPU; shown to explain it.' },
  );
  if (cf && ours.email > site.costs.resend.includedEmails) warnings.push(`Sent ${ours.email} emails, over the Resend plan's ${site.costs.resend.includedEmails}.`);

  const fixed: UsageReport['fixed'] = [];
  if (paid) fixed.push({ name: 'Cloudflare Workers Paid', monthlyUsd: k.baseMonthly, note: 'Per account, shared by every Worker on it.' });
  if (site.costs.resend.monthly) fixed.push({ name: `Resend ${site.costs.resend.plan}`, monthlyUsd: site.costs.resend.monthly });
  for (const f of site.costs.fixed) fixed.push({ name: f.name, monthlyUsd: round(f.monthly ?? (f.yearly ?? 0) / 12), ...(f.yearly ? { note: `$${f.yearly}/year` } : {}) });

  const limits = buildLimits({ paid, p, store, cf: cf?.usage ?? null, cfToday: cfToday?.usage ?? null, emails: ours.email, emailsToday: oursToday?.email ?? null });
  const limitStatus: UsageReport['limitStatus'] = limits.some((l) => l.status === 'over') ? 'over' : limits.some((l) => l.status === 'warn') ? 'warn' : 'ok';
  for (const l of limits) if (l.status !== 'ok') warnings.push(`${l.label}: ${Math.round(l.share * 100)}% of the ${l.kind === 'hard' ? 'limit' : 'included amount'}.`);

  const usageUsd = round(lines.reduce((s, l) => s + l.estimatedUsd, 0));
  const fixedUsd = round(fixed.reduce((s, f) => s + f.monthlyUsd, 0));
  const projectedUsage = p.current ? lines.reduce((s, l) => s + (l.projectedUsd ?? 0), 0) : null;
  const report: UsageReport = {
    site: site.name,
    url: site.url,
    version: 1,
    generatedAt: new Date().toISOString(),
    period: p,
    currency: 'USD',
    lines,
    fixed,
    totals: { usageUsd, fixedUsd, estimatedUsd: round(usageUsd + fixedUsd), projectedUsd: projectedUsage === null ? null : round(projectedUsage + fixedUsd) },
    storage: store,
    limits,
    limitStatus,
    traffic: { daily: dailySeries(p, cf?.daily), edge: cf?.edge ?? null, site: act, paths },
    warnings,
  };
  // Cloudflare's numbers lag a few minutes anyway; a past month never changes. Failures aren't kept.
  if (!cf?.errors.length) await setMany([{ key: cacheKey, value: report, ttl: p.current ? 600 : 86400 * 30 }]);
  return report;
}

/* ---------- Limits ---------- */

function buildLimits(o: {
  paid: boolean;
  p: Period;
  store: Storage | null;
  cf: CloudflareUsage | null;
  cfToday: CloudflareUsage | null;
  emails: number;
  emailsToday: number | null;
}): Limit[] {
  const L = site.costs.limits;
  const k = site.costs.cloudflare;
  const out: Limit[] = [];
  const add = (l: Omit<Limit, 'share' | 'status'>) => {
    const share = l.limit ? l.used / l.limit : 0;
    out.push({ ...l, share: round(share), status: share >= 1 ? 'over' : share >= site.costs.warnAt ? 'warn' : 'ok' });
  };
  if (o.store) {
    add({ key: 'cloudflare.d1.database-size', label: 'D1 database size', used: o.store.databaseBytes, limit: o.paid ? L.paid.d1DatabaseBytes : L.free.d1DatabaseBytes, unit: 'bytes', period: 'none', kind: 'hard' });
    add({ key: 'cloudflare.d1.storage-included', label: 'D1 storage (included)', used: o.store.databaseBytes, limit: o.paid ? k.d1StorageGb.included * 1e9 : L.free.d1AccountStorageBytes, unit: 'bytes', period: 'none', kind: o.paid ? 'included' : 'hard' });
  }
  if (o.paid && o.cf) {
    add({ key: 'cloudflare.workers.requests', label: 'Workers requests this month', used: o.cf.requests, limit: k.requests.included, unit: 'requests', period: 'month', kind: 'included' });
    add({ key: 'cloudflare.workers.cpu', label: 'Workers CPU this month', used: Math.round(o.cf.cpuMs), limit: k.cpuMs.included, unit: 'cpu-ms', period: 'month', kind: 'included' });
    add({ key: 'cloudflare.d1.rows-read', label: 'D1 rows read this month', used: o.cf.d1RowsRead, limit: k.d1RowsRead.included, unit: 'rows', period: 'month', kind: 'included' });
    add({ key: 'cloudflare.d1.rows-written', label: 'D1 rows written this month', used: o.cf.d1RowsWritten, limit: k.d1RowsWritten.included, unit: 'rows', period: 'month', kind: 'included' });
  }
  if (!o.paid && o.cfToday) {
    add({ key: 'cloudflare.workers.requests-day', label: 'Workers requests today', used: o.cfToday.requests, limit: L.free.requestsPerDay, unit: 'requests', period: 'day', kind: 'hard' });
    add({ key: 'cloudflare.d1.rows-read-day', label: 'D1 rows read today', used: o.cfToday.d1RowsRead, limit: L.free.d1RowsReadPerDay, unit: 'rows', period: 'day', kind: 'hard' });
    add({ key: 'cloudflare.d1.rows-written-day', label: 'D1 rows written today', used: o.cfToday.d1RowsWritten, limit: L.free.d1RowsWrittenPerDay, unit: 'rows', period: 'day', kind: 'hard' });
  }
  if (site.costs.resend.plan === 'free') {
    add({ key: 'resend.emails-month', label: 'Emails this month', used: o.emails, limit: L.resend.perMonth, unit: 'emails', period: 'month', kind: 'hard' });
    if (o.emailsToday !== null) add({ key: 'resend.emails-day', label: 'Emails today', used: o.emailsToday, limit: L.resend.perDay, unit: 'emails', period: 'day', kind: 'hard' });
  }
  const rank = { over: 0, warn: 1, ok: 2 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || b.share - a.share);
}

/* ---------- Owner check ---------- */

/** The full ADMIN_TOKEN (src/lib/admin-token.ts). Kept here for older imports. */
export { isOwner } from './admin-token';
