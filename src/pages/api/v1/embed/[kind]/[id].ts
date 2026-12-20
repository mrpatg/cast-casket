import type { APIRoute } from 'astro';
import { apiError, options } from '../../../../../lib/api';
import { browserCache, cachedEmbed, isEmbedKind } from '../../../../../lib/embed';
import { parseId } from '../../../../../lib/http';
import { UpstreamError } from '../../../../../lib/tmdb';

/**
 * GET /api/v1/embed/{movie|tv|person}/{id} — what a widget or badge shows, its refresh tier
 * and the code to paste (src/lib/embed.ts). Edge-cached for the tier; one copy serves every format.
 */
export const GET: APIRoute = async ({ params, url }) => {
  const kind = params.kind;
  const id = parseId(params.id);
  if (!isEmbedKind(kind)) return apiError('Embeds are for movie, tv or person.', 404);
  if (id === null) return apiError('Unknown id.', 404);
  try {
    const e = await cachedEmbed(url.origin, kind, id);
    return new Response(JSON.stringify(e), { headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'x-refresh-tier': e.refresh.tier, 'cache-control': browserCache(e) } });
  } catch (err) {
    if (err instanceof UpstreamError) return apiError(err.message, err.status);
    console.error('embed API failed', kind, id, err);
    return apiError('Something went wrong. Please try again.', 500);
  }
};
export const OPTIONS: APIRoute = options;
