/**
 * Lookup cache in D1 (table `cache`, src/db/schema.ts). Keys are namespaced
 * strings such as "tmdb:/movie/603?…" or "person:287"; values are JSON with
 * an expiry. A broken or missing database never breaks a lookup: reads then
 * miss and writes are skipped.
 */
import { env } from 'cloudflare:workers';

const now = () => Math.floor(Date.now() / 1000);
/** D1 allows 100 bound parameters per statement. */
const CHUNK = 90;

export async function getMany<T>(keys: string[]): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  const unique = [...new Set(keys)];
  try {
    for (let i = 0; i < unique.length; i += CHUNK) {
      const part = unique.slice(i, i + CHUNK);
      const { results } = await env.DB.prepare(
        `SELECT key, value FROM cache WHERE expires_at > ? AND key IN (${part.map(() => '?').join(',')})`,
      )
        .bind(now(), ...part)
        .all<{ key: string; value: string }>();
      for (const row of results) found.set(row.key, JSON.parse(row.value) as T);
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

/**
 * Deletes expired rows so the table doesn't grow forever. There's no index on
 * expires_at (it would add a written row to every cache write), so this reads
 * the whole table: the cron job runs it once a day (src/worker.ts), never a
 * request. Returns the number of rows deleted; never throws.
 */
export async function purgeExpired(): Promise<number> {
  try {
    const res = await env.DB.prepare('DELETE FROM cache WHERE expires_at < ?').bind(now()).run();
    return res.meta.changes ?? 0;
  } catch (err) {
    console.error('cache purge failed', err);
    return 0;
  }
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
