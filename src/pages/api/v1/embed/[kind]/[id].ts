import type { APIRoute } from 'astro';
import { apiError, options } from '../../../../../lib/api';
import { browserCache, cachedEmbed, cachedEmbedOnly, isEmbedKind, savedEmbed } from '../../../../../lib/embed';
import { parseId } from '../../../../../lib/http';
import { UpstreamError } from '../../../../../lib/tmdb';

/**
 * GET /api/v1/embed/{movie|tv|person}/{id} — what a widget or badge shows, its refresh tier
 * and the code to paste (src/lib/embed.ts). Edge-cached for the tier; one copy serves every format.
 * Cloudflare challenges this address (bots were most of its traffic), so it's for browsers; scripts use ?items=.
 */
export const GET: APIRoute = async ({ params, url }) => {
  const kind = params.kind;
  const id = parseId(params.id);
  if (!isEmbedKind(kind)) return apiError('Embeds are for movie, tv or person.', 404);
  if (id === null) return apiError('Unknown id.', 404);
  try {
    // A reused tally isn't put in the edge cache: embeds on other sites share that copy and refresh on time.
    const e = (await cachedEmbedOnly(url.origin, kind, id)) ?? (await savedEmbed(kind, id)) ?? (await cachedEmbed(url.origin, kind, id));
    return new Response(JSON.stringify(e), { headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'x-refresh-tier': e.refresh.tier, 'cache-control': browserCache(e) } });
  } catch (err) {
    if (err instanceof UpstreamError) return apiError(err.message, err.status);
    console.error('embed API failed', kind, id, err);
    return apiError('Something went wrong. Please try again.', 500);
  }
};
export const OPTIONS: APIRoute = options;
