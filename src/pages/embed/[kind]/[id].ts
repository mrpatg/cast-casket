import type { APIRoute } from 'astro';
import { browserCache, cachedEmbed, isEmbedKind, parseTheme, widgetHtml } from '../../../lib/embed';
import { parseId } from '../../../lib/http';
import { overLimit } from '../../../lib/rate-limit';
import { site } from '../../../config/site';

/**
 * GET /embed/{movie|tv|person}/{id}?theme=auto|light|dark — the card as an <iframe> page, the
 * fallback for sites that strip scripts (src/lib/embed.ts). Framable anywhere (middleware).
 * The data is edge-cached for its refresh tier; the per-IP limit counts only misses.
 */
export const GET: APIRoute = async ({ params, request, url }) => {
  const kind = params.kind;
  const id = parseId(params.id);
  if (!isEmbedKind(kind) || id === null) return notFound();
  try {
    const e = await cachedEmbed(url.origin, kind, id, () => overLimit(request));
    return new Response(widgetHtml(e, parseTheme(url.searchParams.get('theme'))), {
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-refresh-tier': e.refresh.tier, 'cache-control': browserCache(e) },
    });
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404) return notFound();
    if (status === 429) return new Response('Too many lookups. Please wait a minute.', { status: 429, headers: { 'retry-after': '60', 'cache-control': 'no-store' } });
    console.error('embed failed', kind, id, err);
    return new Response(`<!DOCTYPE html><meta charset="utf-8"><p style="font:13px sans-serif">${site.name} couldn't load this right now.</p>`, { status: 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
};

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
