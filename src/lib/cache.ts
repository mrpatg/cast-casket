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
    // Now and then, clear out expired rows so the table doesn't grow forever.
    if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM cache WHERE expires_at < ?').bind(t).run();
  } catch (err) {
    console.error('cache write failed', err);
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
