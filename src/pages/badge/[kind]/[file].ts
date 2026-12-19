import type { APIRoute } from 'astro';
import { badgeSvg, browserCache, cachedEmbed, isEmbedKind, parseStyle, parseTheme } from '../../../lib/embed';
import { parseId } from '../../../lib/http';
import { overLimit } from '../../../lib/rate-limit';

/**
 * GET /badge/{movie|tv|person}/{id}.svg?style=flat|card&theme=light|dark — an image badge
 * for READMEs, forums and Markdown (src/lib/embed.ts). Same edge-cached data as every embed.
 */
export const GET: APIRoute = async ({ params, request, url }) => {
  const kind = params.kind;
  const id = parseId(/^(\d+)\.svg$/.exec(params.file ?? '')?.[1]);
  if (!isEmbedKind(kind) || id === null) return notFound();
  const style = parseStyle(url.searchParams.get('style'));
  // Only the card has a dark version.
  const theme = style === 'card' && parseTheme(url.searchParams.get('theme')) === 'dark' ? 'dark' : 'light';
  try {
    const e = await cachedEmbed(url.origin, kind, id, () => overLimit(request));
    return new Response(badgeSvg(e, style, theme), {
      headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'access-control-allow-origin': '*', 'x-refresh-tier': e.refresh.tier, 'cache-control': browserCache(e) },
    });
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404) return notFound();
    if (status === 429) return new Response('Too many lookups. Please wait a minute.', { status: 429, headers: { 'retry-after': '60', 'cache-control': 'no-store' } });
    console.error('badge failed', kind, id, err);
    return new Response('Could not draw this badge', { status: 502, headers: { 'cache-control': 'no-store' } });
  }
};

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
