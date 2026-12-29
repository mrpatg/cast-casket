/**
 * Worker entry: Astro handles every request (fetch); the cron trigger in
 * wrangler.jsonc runs `scheduled` every 10 minutes:
 *
 * 1. refresh (src/lib/refresh.ts) fills and refreshes the saved titles behind
 *    the list pages and sitemap: one title per run that isn't saved yet
 *    (TMDB trending and top rated) and one that hasn't been checked for
 *    site.refresh.staleAfter, so new deaths show up without a visitor.
 * 2. death alerts (src/lib/alerts.ts): re-check a batch of followed people
 *    and email opted-in users about new deaths.
 * 3. jobs (src/lib/jobs.ts): a small batch of the background jobs the owner
 *    queued (seeder, TMDB changes, genre backfill), watched at /admin/jobs.
 *    The first run of each hour queues the new-deaths job (src/lib/new-deaths.ts)
 *    when there's a finished day it hasn't read.
 *    The first run of each hour queues the genre backfill when a saved
 *    title is missing genres, and the best-known lookups (src/lib/best-known.ts)
 *    when someone who died is missing theirs.
 * 4. every run, delete the expired cache rows in one slice of the table
 *    (site.cache.purgeWindow rows; the sweep goes round the whole table).
 * 5. once a day (the run at 00:00 UTC), queue the daily TMDB changes job and
 *    drop item lists of long-finished jobs.
 *
 * 6. once a week, the content checks (src/lib/content-checks.ts): is what the
 *    site says still true? Results are kept and shown at /admin/content.
 *
 * Each step is timed and caught on its own, so one failing never stops the
 * rest. The run is recorded for the status page and the jobs page
 * (src/lib/status.ts). Everything is capped to stay inside Workers limits.
 */
import astro from '@astrojs/cloudflare/entrypoints/server';
import { site } from './config/site';
import { runAlerts } from './lib/alerts';
import { purgeExpired } from './lib/cache';
import { dueContentChecks, runContentChecks } from './lib/content-checks';
import { pruneJobItems, queueBestKnown, queueDailyChanges, queueGenreBackfill, queueNewDeaths, runJobs, type JobRunSummary } from './lib/jobs';
import { refresh } from './lib/refresh';
import { recordCronRun, type CronStep } from './lib/status';

const CRON_EVERY_MINUTES = 10;

/** True for the one run a day that does the daily chores: the first one after midnight UTC. */
function cleanupDue(scheduledTime: number): boolean {
  const t = new Date(scheduledTime);
  return t.getUTCHours() === 0 && t.getUTCMinutes() < CRON_EVERY_MINUTES;
}

async function cron(scheduledTime: number) {
  const started = Date.now();
  const steps: CronStep[] = [];
  /** Runs one step, timing it and catching its error so the next step still runs. */
  async function step<T>(name: string, fn: () => Promise<T>, fallback: T): Promise<T> {
    const t = Date.now();
    try {
      const out = await fn();
      steps.push({ name, ok: true, ms: Date.now() - t });
      return out;
    } catch (err) {
      console.error(`cron: ${name} failed`, err);
      steps.push({ name, ok: false, ms: Date.now() - t, error: String(err instanceof Error ? err.message : err).slice(0, 300) });
      return fallback;
    }
  }
  const daily = cleanupDue(scheduledTime);
  const hourly = new Date(scheduledTime).getUTCMinutes() < CRON_EVERY_MINUTES;
  const { added, refreshed } = await step('refresh', () => refresh(site.refresh.newPerRun, site.refresh.stalePerRun), { added: [] as string[], refreshed: [] as string[] });
  const alerts = await step('alerts', runAlerts, { checked: 0, newlyDead: 0, emailed: 0 });
  console.log(`alerts: checked ${alerts.checked}, newly dead ${alerts.newlyDead}, emailed ${alerts.emailed}`);
  if (daily && site.jobs.dailyChanges) await step('queue-changes', queueDailyChanges, null);
  if (hourly && site.jobs.dailyChanges) await step('queue-deaths', queueNewDeaths, null);
  if (hourly) await step('queue-genres', queueGenreBackfill, null);
  if (hourly) await step('queue-best-known', queueBestKnown, null);
  const jobs = await step('jobs', () => runJobs(), [] as JobRunSummary[]);
  if (jobs.length) console.log(`jobs: ${jobs.map((j) => `#${j.id} ${j.type} ${j.phase} ${j.items}`).join(', ')}`);
  const due = await dueContentChecks();
  if (due) await step('content-checks', () => runContentChecks({ notify: true, due }), null);
  const purged = await step('cache-purge', () => purgeExpired(), 0);
  if (purged) console.log(`cache: purged ${purged} expired rows`);
  if (daily) await step('prune-job-items', pruneJobItems, 0);
  await recordCronRun({
    at: new Date().toISOString(),
    ms: Date.now() - started,
    added,
    refreshed,
    alerts,
    jobs: jobs.map(({ id, type, phase, items, done, skipped, failed, status, error }) => ({ id, type, phase, items, done, skipped, failed, status, ...(error && { error }) })),
    steps,
    purged,
  });
}

export default {
  fetch: astro.fetch,
  async scheduled(controller: ScheduledController, _env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cron(controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
