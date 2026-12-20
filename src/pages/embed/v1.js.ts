import type { APIRoute } from 'astro';
import { loaderScript } from '../../lib/embed';

/**
 * GET /embed/v1.js — the embed loader script (src/lib/embed.ts loaderScript()). Versioned by
 * path: fixes ship within a day (browsers a day, then a week stale while it refreshes);
 * anything that breaks existing embeds gets /embed/v2.js.
 */
export const GET: APIRoute = ({ url }) =>
  new Response(loaderScript(url.origin), {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
    },
  });
