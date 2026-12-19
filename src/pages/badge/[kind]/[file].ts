import type { APIRoute } from 'astro';
import { badgeSvg, embedData, embedResponse, isEmbedKind, parseStyle, parseTheme } from '../../../lib/embed';
import { parseId } from '../../../lib/http';
import { overLimit } from '../../../lib/rate-limit';

/**
 * GET /badge/{movie|tv|person}/{id}.svg?style=flat|card&theme=light|dark — an image badge
 * for <img> tags and Markdown (src/lib/embed.ts), edge-cached for its refresh tier.
 */
export const GET: APIRoute = async ({ params, request, url }) => {
  const kind = params.kind;
  const id = parseId(/^(\d+)\.svg$/.exec(params.file ?? '')?.[1]);
  if (!isEmbedKind(kind) || id === null) return notFound();
  const style = parseStyle(url.searchParams.get('style'));
  // Only the card has a dark version.
  const theme = style === 'card' && parseTheme(url.searchParams.get('theme')) === 'dark' ? 'dark' : 'light';
  try {
    return await embedResponse(
      `${url.origin}/badge/${kind}/${id}.svg?style=${style}&theme=${theme}`,
      async () => {
        const e = await embedData(kind, id);
        return { body: badgeSvg(e, style, theme), type: 'image/svg+xml; charset=utf-8', seconds: e.refresh.seconds, tier: e.refresh.tier };
      },
      async () => ((await overLimit(request)) ? new Response('Too many lookups. Please wait a minute.', { status: 429, headers: { 'retry-after': '60', 'cache-control': 'no-store' } }) : null),
    );
  } catch (err) {
    if ((err as { status?: number }).status === 404) return notFound();
    console.error('badge failed', kind, id, err);
    return new Response('Could not draw this badge', { status: 502, headers: { 'cache-control': 'no-store' } });
  }
};

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
