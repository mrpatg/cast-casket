import type { APIRoute } from 'astro';
import { apiError, options } from '../../../../lib/api';
import { browserCache, cachedEmbed, cachedEmbedOnly, cardHtml, isEmbedKind, MAX_BATCH, type Embed, type EmbedKind } from '../../../../lib/embed';
import { parseId } from '../../../../lib/http';
import { site } from '../../../../config/site';

/**
 * GET /api/v1/embed?items=movie:603,person:1 — up to 20 embeds in one call, each with its card
 * markup (what /embed/v1.js draws). Every item is read from the edge cache; at most
 * site.embed.batchLookups that aren't cached are worked out per call, the rest come back
 * `pending` to ask again shortly. Unknown ids come back with `embed: null`.
 */
export const GET: APIRoute = async ({ url }) => {
  const raw = (url.searchParams.get('items') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const keys: { key: string; kind: EmbedKind; id: number }[] = [];
  for (const k of raw) {
    const [kind, idText] = k.split(':');
    const id = parseId(idText);
    if (!isEmbedKind(kind) || id === null || !/^\d+$/.test(idText)) return apiError(`Bad item "${k.slice(0, 40)}": use movie:{id}, tv:{id} or person:{id}.`, 400);
    if (!keys.some((x) => x.key === `${kind}:${id}`)) keys.push({ key: `${kind}:${id}`, kind, id });
  }
  if (!keys.length) return apiError('Give items, e.g. ?items=movie:603,person:6384.', 400);
  if (keys.length > MAX_BATCH) return apiError(`At most ${MAX_BATCH} items per call.`, 400);

  // Cache reads first, then a few lookups for the rest.
  const cached = await Promise.all(keys.map((k) => cachedEmbedOnly(url.origin, k.kind, k.id)));
  let lookups = 0;
  const items = await Promise.all(
    keys.map(async (k, i) => {
      let e: Embed | null = cached[i];
      if (!e) {
        if (lookups >= site.embed.batchLookups) return { key: k.key, embed: null, html: null, pending: true };
        lookups++;
        try {
          e = await cachedEmbed(url.origin, k.kind, k.id);
        } catch (err) {
          const status = (err as { status?: number }).status;
          if (status !== 404) console.error('embed batch item failed', k.key, err);
          return { key: k.key, embed: null, html: null, pending: status !== 404 };
        }
      }
      return { key: k.key, embed: e, html: cardHtml(e), pending: false };
    }),
  );
  const ready = items.map((x) => x.embed).filter((e): e is Embed => !!e);
  const pending = items.some((x) => x.pending);
  return new Response(JSON.stringify({ items }), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': pending || !ready.length ? 'no-store' : browserCache(...ready),
    },
  });
};
export const OPTIONS: APIRoute = options;
