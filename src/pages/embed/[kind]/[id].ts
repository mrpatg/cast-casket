import type { APIRoute } from 'astro';
import { embedData, embedResponse, isEmbedKind, parseTheme, widgetHtml } from '../../../lib/embed';
import { parseId } from '../../../lib/http';
import { overLimit } from '../../../lib/rate-limit';
import { site } from '../../../config/site';

/**
 * GET /embed/{movie|tv|person}/{id}?theme=auto|light|dark — the live card for an <iframe>
 * (src/lib/embed.ts). Framable anywhere (middleware), edge-cached for its refresh tier.
 */
export const GET: APIRoute = async ({ params, request, url }) => {
  const kind = params.kind;
  const id = parseId(params.id);
  if (!isEmbedKind(kind) || id === null) return notFound();
  const theme = parseTheme(url.searchParams.get('theme'));
  try {
    return await embedResponse(
      `${url.origin}/embed/${kind}/${id}?theme=${theme}`,
      async () => {
        const e = await embedData(kind, id);
        return { body: widgetHtml(e, theme), type: 'text/html; charset=utf-8', seconds: e.refresh.seconds, tier: e.refresh.tier };
      },
      async () => ((await overLimit(request)) ? new Response('Too many lookups. Please wait a minute.', { status: 429, headers: { 'retry-after': '60', 'cache-control': 'no-store' } }) : null),
    );
  } catch (err) {
    if ((err as { status?: number }).status === 404) return notFound();
    console.error('embed failed', kind, id, err);
    return new Response(`<!DOCTYPE html><meta charset="utf-8"><p style="font:13px sans-serif">${site.name} couldn't load this right now.</p>`, { status: 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
};

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
