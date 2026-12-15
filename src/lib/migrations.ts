/**
 * Are the D1 migrations this build ships with applied? Workers Builds should
 * deploy with `npm run deploy:ci`, which applies them first; a plain
 * `wrangler deploy` skips them, and the site then quietly runs new code on an
 * old schema (Dec 2026: lists empty, title saves failing for days). /health,
 * /status and the site report all say so instead.
 */
import { env } from 'cloudflare:workers';

/** Migration files bundled with this build (migrations/*.sql), in order. */
export const BUNDLED_MIGRATIONS = Object.keys(import.meta.glob('../../migrations/*.sql', { query: '?raw', import: 'default', eager: true }))
  .map((p) => p.split('/').pop()!)
  .sort();

/** Bundled migrations the database hasn't recorded as applied (wrangler's d1_migrations table); null if it can't be read. */
export async function pendingMigrations(): Promise<string[] | null> {
  try {
    const { results } = await env.DB.prepare('SELECT name FROM d1_migrations').all<{ name: string }>();
    const done = new Set(results.map((r) => r.name));
    return BUNDLED_MIGRATIONS.filter((n) => !done.has(n));
  } catch (err) {
    console.error('migration check failed', err);
    return null;
  }
}
