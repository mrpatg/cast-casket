import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { build, shortCommit } from '../lib/build-info';
import { tmdbConfigured } from '../lib/tmdb';
import { pendingMigrations } from '../lib/migrations';

/**
 * GET /health — the Worker is running, D1 answers, every bundled migration is applied,
 * and whether TMDB_API_KEY is set. "version" is the commit this Worker was
 * built from: compare it with the latest commit on master.
 */
export const GET: APIRoute = async () => {
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  const version = { version: shortCommit, branch: build.branch || 'unknown', built: build.builtAt || 'unknown' };
  const tmdb = tmdbConfigured() ? 'configured' : 'missing TMDB_API_KEY';
  try {
    await env.DB.prepare('SELECT count(*) FROM cache WHERE 0').first();
    // Every migration this build ships with must be applied (deploy with `npm run deploy:ci`).
    const pending = await pendingMigrations();
    if (pending?.length) {
      return new Response(JSON.stringify({ status: 'error', db: 'ok', migrated: false, pending, tmdb, ...version }), { status: 503, headers });
    }
    return new Response(JSON.stringify({ status: 'ok', db: 'ok', migrated: true, tmdb, ...version }), { headers });
  } catch (err) {
    console.error('Health check failed', err);
    const migrated = !/no such table/i.test(String(err));
    return new Response(JSON.stringify({ status: 'error', db: migrated ? 'unreachable' : 'ok', migrated, tmdb, ...version }), { status: 503, headers });
  }
};
