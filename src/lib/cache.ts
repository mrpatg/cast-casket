/**
 * Lookup cache in D1 (table `cache`, src/db/schema.ts). Keys are namespaced
 * strings such as "tmdb:/movie/603?…" or "person:287"; values are JSON with
 * an expiry. A broken or missing database never breaks a lookup: reads then
 * miss and writes are skipped.
 */
import { env, waitUntil } from 'cloudflare:workers';
import { site } from '../config/site';

const now = () => Math.floor(Date.now() / 1000);
/** D1 allows 100 bound parameters per statement. */
const CHUNK = 90;

export async function getMany<T>(keys: string[]): Promise<Map<string, T>> {
  return new Map([...(await getManyAged<T>(keys, 0))].map(([key, row]) => [key, row.value]));
}

/** Like getMany(), but also returns entries that expired up to `grace` seconds ago, each with its expiry (Unix seconds). */
export async function getManyAged<T>(keys: string[], grace: number): Promise<Map<string, { value: T; expiresAt: number }>> {
  const found = new Map<string, { value: T; expiresAt: number }>();
  const unique = [...new Set(keys)];
  try {
    for (let i = 0; i < unique.length; i += CHUNK) {
      const part = unique.slice(i, i + CHUNK);
      const { results } = await env.DB.prepare(
        `SELECT key, value, expires_at AS expiresAt FROM cache WHERE expires_at > ? AND key IN (${part.map(() => '?').join(',')})`,
      )
        .bind(now() - grace, ...part)
        .all<{ key: string; value: string; expiresAt: number }>();
      for (const row of results) found.set(row.key, { value: JSON.parse(row.value) as T, expiresAt: row.expiresAt });
    }
  } catch (err) {
    console.error('cache read failed', err);
  }
  return found;
}

export async function getOne<T>(key: string): Promise<T | null> {
  return (await getMany<T>([key])).get(key) ?? null;
}

export async function setMany(entries: { key: string; value: unknown; ttl: number }[]): Promise<void> {
  if (!entries.length) return;
  try {
    const stmt = env.DB.prepare(
      'INSERT INTO cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at',
    );
    const t = now();
    await env.DB.batch(entries.map((e) => stmt.bind(e.key, JSON.stringify(e.value), t + e.ttl)));
  } catch (err) {
    console.error('cache write failed', err);
  }
}

/** Key prefix of the lists' counts (src/lib/lists.ts). */
export const LIST_COUNTS = 'list-counts:';

/**
 * Claims a missing or expired entry for `seconds`, so only one request
 * replaces it: true for that one, false for everyone else (also when D1
 * doesn't answer). Its old value stays readable meanwhile; a missing one reads null.
 */
export async function claim(key: string, seconds: number): Promise<boolean> {
  try {
    const t = now();
    const r = await env.DB.prepare(
      "INSERT INTO cache (key, value, expires_at) VALUES (?1, 'null', ?2) ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at WHERE cache.expires_at <= ?3",
    )
      .bind(key, t + seconds, t)
      .run();
    return (r.meta.changes ?? 0) > 0;
  } catch (err) {
    console.error('cache claim failed', err);
    return false;
  }
}

/** Key prefix of the other answers cachedHeavy() keeps. */
const HEAVY = 'heavy:';
/** Held (claim()) while any cachedHeavy() answer is being worked out. */
const HEAVY_RUNNING = 'heavy-running';

/**
 * Answers that read a whole big table (list counts, sitemap pages, table
 * sizes). Kept in D1 for `ttl` and then worked out again by one request at a
 * time, one answer at a time across the site; until that's done everyone else
 * gets the old answer, or null if there never was one. One that fails (`load`
 * throws) is tried again after `site.cache.heavyRetry`, not by every request:
 * on Dec 23 2026 expired list counts were recounted on each one, which
 * overloaded D1, so no recount ever finished and the lists stayed down, and
 * on Dec 24 four recounts at once took D1 down for a few seconds.
 * READ_CACHE_SECONDS=0 (tests) works it out every time.
 */
export async function cachedHeavy<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T | null> {
  const run = async (): Promise<T | null> => {
    try {
      return await load();
    } catch (err) {
      console.error('heavy query failed', key, err);
      return null;
    }
  };
  if (!readCacheSeconds()) return run();
  const cacheKey = key.startsWith(LIST_COUNTS) ? key : HEAVY + key;
  const row = (await getManyAged<T | null>([cacheKey], site.cache.heavyKeep)).get(cacheKey);
  if (row && row.expiresAt > now()) return row.value;
  if (!(await claim(HEAVY_RUNNING, 60)) || !(await claim(cacheKey, site.cache.heavyRetry))) return row?.value ?? null;
  const fresh = run().then(async (value) => {
    await setMany([...(value === null ? [] : [{ key: cacheKey, value, ttl }]), { key: HEAVY_RUNNING, value: null, ttl: 0 }]);
    return value;
  });
  if (!row || row.value === null) return fresh;
  waitUntil(fresh);
  return row.value;
}

/**
 * Deletes expired rows so the table doesn't grow forever, a slice at a time.
 * There's no index on expires_at (it would add a written row to every cache
 * write), so each call sweeps one window of `window` rowids (a range seek on
 * the primary b-tree, so it reads at most `window` rows) and remembers where
 * it stopped; after the last row it starts again from the top. The cron job
 * runs it every run (src/worker.ts). A single DELETE over the whole table
 * stopped finishing once the cache passed about two million rows, so expired
 * rows piled up. Person records stay `site.cache.personKeep` past their expiry:
 * src/lib/people.ts reuses them. Answers of cachedHeavy() stay `site.cache.heavyKeep`. Returns the number of rows deleted; never throws.
 */
export async function purgeExpired(window: number = site.cache.purgeWindow): Promise<number> {
  try {
    const from = (await getOne<number>(PURGE_CURSOR)) ?? 0;
    const to = from + window;
    const [del, top] = await env.DB.batch<{ hi: number | null }>([
      env.DB.prepare("DELETE FROM cache WHERE rowid > ?1 AND rowid <= ?2 AND expires_at < CASE WHEN key LIKE 'person:%' THEN ?4 WHEN key LIKE '" + LIST_COUNTS + "%' OR key LIKE '" + HEAVY + "%' THEN ?5 ELSE ?3 END").bind(from, to, now(), now() - site.cache.personKeep, now() - site.cache.heavyKeep),
      env.DB.prepare('SELECT MAX(rowid) AS hi FROM cache'),
    ]);
    const hi = top.results[0]?.hi ?? 0;
    await setMany([{ key: PURGE_CURSOR, value: to >= hi ? 0 : to, ttl: 365 * 86400 }]);
    return del.meta.changes ?? 0;
  } catch (err) {
    console.error('cache purge failed', err);
    return 0;
  }
}

const PURGE_CURSOR = 'cache:purge-cursor';

/* ---------- Edge cache (Workers Cache API) ---------- */

/**
 * Big, re-fetchable upstream responses (TMDB) live in Cloudflare's edge cache,
 * not D1: it's free, entries expire by themselves and nothing is written to the
 * database. Each data center keeps its own copy, so a page first viewed in a
 * new place costs one more TMDB call. Keys are URLs on the site's own host
 * under /__cache/, which no route serves. Without a usable cache (tests on
 * workers.dev, an outage) it just loads.
 */
const edgeUrl = (key: string) => `${site.url}/__cache/${encodeURIComponent(key)}`;

function edge(): Cache | null {
  try {
    return (globalThis as { caches?: { default?: Cache } }).caches?.default ?? null;
  } catch {
    return null;
  }
}

/** The edge-cached value for `key` in this data center, or null. Never throws. */
export async function edgeGet<T>(key: string): Promise<T | null> {
  try {
    const hit = await edge()?.match(edgeUrl(key));
    return hit ? ((await hit.json()) as T) : null;
  } catch (err) {
    console.error('edge cache read failed', err);
    return null;
  }
}

/** Keeps a value in this data center's edge cache for `ttl` seconds. Never throws. */
export async function edgePut(key: string, value: unknown, ttl: number): Promise<void> {
  if (ttl <= 0) return;
  try {
    await edge()?.put(edgeUrl(key), new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` } }));
  } catch (err) {
    console.error('edge cache write failed', err);
  }
}

/**
 * Returns the edge-cached value for `key`, or runs `load`, keeps its result for `ttl` seconds and returns it.
 * `ttl` can depend on the value (called with null: could anything be cached at all?). Failures aren't kept.
 */
export async function edgeCached<T>(key: string, ttl: number | ((value: T | null) => number), load: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
  const seconds = typeof ttl === 'number' ? () => ttl : ttl;
  const hit = seconds(null) > 0 ? await edgeGet<T>(key) : null;
  if (hit !== null) return hit;
  const value = await load();
  if (keep(value)) await edgePut(key, value, seconds(value));
  return value;
}

/**
 * How long D1 read results that every visitor shares (lists, the home page
 * sections, status counts, sitemap files) stay in the edge cache: `site.cache.reads`,
 * or the READ_CACHE_SECONDS var (the tests set 0, which also turns off the
 * D1-cached list counts, so they see writes at once).
 * Without it every page view ran full-table queries and D1 answered
 * "D1 DB is overloaded" (Dec 21 2026 outage).
 */
export function readCacheSeconds(): number {
  const v = (env as { READ_CACHE_SECONDS?: string }).READ_CACHE_SECONDS;
  const n = v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : site.cache.reads;
}

/** Drops edge-cached keys in this data center (others expire on their own). Never throws. */
export async function forgetEdge(keys: string[]): Promise<void> {
  const cache = edge();
  if (!cache) return;
  await Promise.all(keys.map((k) => cache.delete(edgeUrl(k)).catch(() => false)));
}

/** Returns the cached value for `key`, or runs `load`, caches its result for `ttl` seconds and returns it. */
export async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = await getOne<T>(key);
  if (hit !== null) return hit;
  const value = await load();
  await setMany([{ key, value, ttl }]);
  return value;
}

/** Deletes the given keys (e.g. a per-user tally after a change). Never throws. */
export async function forget(keys: string[]): Promise<void> {
  if (!keys.length) return;
  try {
    const stmt = env.DB.prepare('DELETE FROM cache WHERE key = ?');
    await env.DB.batch(keys.map((k) => stmt.bind(k)));
  } catch (err) {
    console.error('cache delete failed', err);
  }
}
