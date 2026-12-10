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
 * 3. once a day (the run at 00:00 UTC), delete expired cache rows. That
 *    reads the whole cache table, so it must not run more often.
 *
 * The run is recorded for the status page (src/lib/status.ts). Everything
 * is capped to stay inside the Workers subrequest limit.
 */
import astro from '@astrojs/cloudflare/entrypoints/server';
import { site } from './config/site';
import { runAlerts } from './lib/alerts';
import { purgeExpired } from './lib/cache';
import { refresh } from './lib/refresh';
import { recordCronRun } from './lib/status';

const CRON_EVERY_MINUTES = 10;

/** True for the one run a day that cleans the cache: the first one after midnight UTC. */
function cleanupDue(scheduledTime: number): boolean {
  const t = new Date(scheduledTime);
  return t.getUTCHours() === 0 && t.getUTCMinutes() < CRON_EVERY_MINUTES;
}

async function cron(scheduledTime: number) {
  const started = Date.now();
  const { added, refreshed } = await refresh(site.refresh.newPerRun, site.refresh.stalePerRun);
  const alerts = await runAlerts();
  console.log(`alerts: checked ${alerts.checked}, newly dead ${alerts.newlyDead}, emailed ${alerts.emailed}`);
  const purged = cleanupDue(scheduledTime) ? await purgeExpired() : undefined;
  if (purged !== undefined) console.log(`cache: purged ${purged} expired rows`);
  await recordCronRun({ at: new Date().toISOString(), ms: Date.now() - started, added, refreshed, alerts, ...(purged !== undefined && { purged }) });
}

export default {
  fetch: astro.fetch,
  async scheduled(controller: ScheduledController, _env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cron(controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
