/**
 * Worker entry: Astro handles every request (fetch); the cron trigger in
 * wrangler.jsonc runs `scheduled`, which fills and refreshes the saved
 * titles behind the list pages and sitemap (src/lib/lists.ts):
 *
 * - one title per run that isn't saved yet, from TMDB's trending and
 *   top-rated lists (pages rotate, so it works through the catalog), and
 * - one saved title that hasn't been checked for site.refresh.staleAfter,
 *   so new deaths show up in "Recently lost" without waiting for a visitor.
 *
 * Kept to two titles per run to stay inside the Workers subrequest limit.
 */
import astro from '@astrojs/cloudflare/entrypoints/server';
import { site } from './config/site';
import { refresh } from './lib/refresh';

export default {
  fetch: astro.fetch,
  async scheduled(_controller: ScheduledController, _env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(refresh(site.refresh.newPerRun, site.refresh.stalePerRun));
  },
} satisfies ExportedHandler<Env>;
