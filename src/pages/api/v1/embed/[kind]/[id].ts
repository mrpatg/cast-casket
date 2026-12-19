import type { APIRoute } from 'astro';
import { apiError, options } from '../../../../../lib/api';
import { embedData, embedResponse, isEmbedKind } from '../../../../../lib/embed';
import { parseId } from '../../../../../lib/http';
import { UpstreamError } from '../../../../../lib/tmdb';

/**
 * GET /api/v1/embed/{movie|tv|person}/{id} — what a badge or widget shows, its refresh tier
 * and the code to paste (src/lib/embed.ts). Edge-cached for the tier, like the badges.
 */
export const GET: APIRoute = async ({ params, url }) => {
  const kind = params.kind;
  const id = parseId(params.id);
  if (!isEmbedKind(kind)) return apiError('Embeds are for movie, tv or person.', 404);
  if (id === null) return apiError('Unknown id.', 404);
  try {
    const res = await embedResponse(`${url.origin}/api/v1/embed/${kind}/${id}`, async () => {
      const e = await embedData(kind, id);
      return { body: JSON.stringify(e), type: 'application/json; charset=utf-8', seconds: e.refresh.seconds, tier: e.refresh.tier };
    });
    return res;
  } catch (err) {
    if (err instanceof UpstreamError) return apiError(err.message, err.status);
    console.error('embed API failed', kind, id, err);
    return apiError('Something went wrong. Please try again.', 500);
  }
};
export const OPTIONS: APIRoute = options;
