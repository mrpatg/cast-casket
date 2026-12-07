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
 *
 * The run is recorded for the status page (src/lib/status.ts). Everything
 * is capped to stay inside the Workers subrequest limit.
 */
import astro from '@astrojs/cloudflare/entrypoints/server';
import { site } from './config/site';
import { runAlerts } from './lib/alerts';
import { refresh } from './lib/refresh';
import { recordCronRun } from './lib/status';

async function cron() {
  const started = Date.now();
  const { added, refreshed } = await refresh(site.refresh.newPerRun, site.refresh.stalePerRun);
  const alerts = await runAlerts();
  console.log(`alerts: checked ${alerts.checked}, newly dead ${alerts.newlyDead}, emailed ${alerts.emailed}`);
  await recordCronRun({ at: new Date().toISOString(), ms: Date.now() - started, added, refreshed, alerts });
}

export default {
  fetch: astro.fetch,
  async scheduled(_controller: ScheduledController, _env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cron());
  },
} satisfies ExportedHandler<Env>;
