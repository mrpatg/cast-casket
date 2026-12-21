/**
 * What the status page (/status, /api/v1/status) shows: the last cron run,
 * whether each service is set up, and a few counts. Reads D1 only, never
 * TMDB or Wikidata, so a busy status page costs nothing upstream.
 */
import { env } from 'cloudflare:workers';
import { pendingMigrations } from './migrations';
import { edgeCached, getOne, readCacheSeconds, setMany } from './cache';
import { emailEnabled } from './email';
import { authConfigured } from './auth';
import { shortCommit } from './build-info';
import { tmdbConfigured } from './tmdb';

export interface CronRun {
  at: string;
  ms: number;
  added: string[];
  refreshed: string[];
  alerts: { checked: number; newlyDead: number; emailed: number };
  /** Expired cache rows deleted; only on the daily cleanup run (00:00 UTC), else absent. */
  purged?: number;
  /** Background jobs worked on this run (src/lib/jobs.ts). Absent on runs from before jobs existed. */
  jobs?: { id: number; type: string; phase: 'load' | 'process'; items: number; done: number; skipped: number; failed: number; status: string; error?: string }[];
  /** Each step of the run, timed; a failed step has its error. */
  steps?: CronStep[];
}

export interface CronStep {
  name: string;
  ok: boolean;
  ms: number;
  error?: string;
}

/** How many past runs the jobs page keeps (36 = six hours at one run per 10 minutes). */
const HISTORY = 36;

export async function recordCronRun(run: CronRun): Promise<void> {
  const history = (await getOne<CronRun[]>('status:cron-history')) ?? [];
  await setMany([
    { key: 'status:cron', value: run, ttl: 60 * 60 * 24 * 30 },
    { key: 'status:cron-history', value: [run, ...history].slice(0, HISTORY), ttl: 60 * 60 * 24 * 30 },
  ]);
}

/** Recent cron runs, newest first. */
export const cronHistory = async (): Promise<CronRun[]> => (await getOne<CronRun[]>('status:cron-history')) ?? [];

export interface SiteStatus {
  status: 'ok' | 'degraded' | 'down';
  checkedAt: string;
  version: string;
  services: { name: string; ok: boolean; detail: string }[];
  lastCronRun: CronRun | null;
  counts: { titles: number; deaths: number } | null;
}

const CRON_EVERY_MINUTES = 10;

export async function siteStatus(): Promise<SiteStatus> {
  const services: SiteStatus['services'] = [];
  let counts: SiteStatus['counts'] = null;
  try {
    // The counts scan two big tables (about a second), so they come from the edge cache;
    // a cheap query still checks the database on every view.
    await env.DB.prepare('SELECT 1').first();
    counts = await edgeCached('status:counts', readCacheSeconds(), async () => {
      const row = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM title) AS titles, (SELECT COUNT(*) FROM death) AS deaths').first<{ titles: number; deaths: number }>();
      return { titles: row?.titles ?? 0, deaths: row?.deaths ?? 0 };
    });
    services.push({ name: 'Database', ok: true, detail: 'Connected' });
  } catch (err) {
    console.error('status: database check failed', err);
    services.push({ name: 'Database', ok: false, detail: "Can't be reached" });
  }
  const pending = await pendingMigrations();
  services.push({
    name: 'Database migrations',
    ok: pending !== null && pending.length === 0,
    detail: pending === null ? "Can't be checked" : pending.length ? `${pending.length} not applied yet` : 'All applied',
  });
  const tmdb = tmdbConfigured();
  services.push({ name: 'Movie and TV data (TMDB)', ok: tmdb, detail: tmdb ? 'Configured' : 'API key missing' });
  // Job details and step errors are for the owner (/api/v1/admin/jobs), not the public page.
  const stored = await getOne<CronRun>('status:cron');
  const lastCronRun = stored && (({ jobs: _j, steps: _s, ...rest }) => rest)(stored);
  const minutesAgo = lastCronRun ? (Date.now() - Date.parse(lastCronRun.at)) / 60000 : Infinity;
  const cronOk = minutesAgo <= CRON_EVERY_MINUTES * 3;
  services.push({
    name: 'Background refresh',
    ok: cronOk,
    detail: lastCronRun ? `Last ran ${Math.max(0, Math.round(minutesAgo))} min ago` : 'Has not run yet',
  });
  services.push({ name: 'Accounts', ok: authConfigured(), detail: authConfigured() ? 'On' : 'Off' });
  services.push({ name: 'Email', ok: emailEnabled(), detail: emailEnabled() ? 'On' : 'Off' });

  const db = services[0].ok;
  const status: SiteStatus['status'] = !db || !tmdb ? 'down' : services.every((s) => s.ok) ? 'ok' : 'degraded';
  return { status, checkedAt: new Date().toISOString(), version: shortCommit, services, lastCronRun, counts };
}
