import type { APIContext, MiddlewareNext } from 'astro';
import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { canonicalRedirect } from './lib/canonical';
import { site } from './config/site';
import { EMAIL_PATHS, LIMITED_PREFIXES, overLimit } from './lib/rate-limit';
import { apiError } from './lib/api';
import { recordView, type ThingKind } from './lib/community';
import { isAdminPath, tokenRole } from './lib/admin-token';
import { trackArrival } from './lib/attribution';
import { countingPath } from './lib/paths';
import { pageText, textTarget, wantsText } from './lib/ai-text';
import { UpstreamError } from './lib/tmdb';

/** Movie, show (incl. seasons and episodes) and person pages and their API twins count as views. */
const VIEWED = /^\/(?:api\/v1\/)?(movie|tv|person)\/(\d+)(?:[-/]|$)/;

/**
 * Every request: redirect other custom domains to PRIMARY_HOST, limit
 * lookups, sign-in attempts and reset emails per IP, and add standard security headers.
 */
function secure(response: Response, url: URL): Response {
  try {
    const h = response.headers;
    h.set('x-content-type-options', 'nosniff');
    h.set('referrer-policy', 'strict-origin-when-cross-origin');
    h.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (url.pathname.startsWith('/embed/')) {
      // Embeds (src/lib/embed.ts) are made to be framed by any site.
      h.delete('x-frame-options');
      h.set('content-security-policy', "frame-ancestors *; base-uri 'none'; object-src 'none'; script-src 'none'");
    } else if (!url.pathname.startsWith('/api/')) {
      h.set('x-frame-options', 'DENY');
      h.set('content-security-policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    }
    if (url.protocol === 'https:') h.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  } catch {
    // Some responses have read-only headers; they're served as they are.
  }
  return response;
}

export const onRequest = defineMiddleware((context, next) => countingPath(context.request, context.url.pathname, () => handle(context, next)));

async function handle(context: APIContext, next: MiddlewareNext): Promise<Response> {
  const { url, request } = context;
  const canonical = canonicalRedirect(url, request.method, String(env.PRIMARY_HOST ?? ''), String(env.SITE_HOSTS ?? '').split(','));
  if (canonical) return context.redirect(canonical, 301);

  const limited =
    // A valid owner token (full or read-only) skips the per-IP limit: a dashboard polls from one IP.
    !(isAdminPath(url.pathname) && (await tokenRole(request))) &&
    ((request.method === 'GET' && LIMITED_PREFIXES.some((p) => url.pathname.startsWith(p))) ||
    (request.method === 'POST' && url.pathname.startsWith('/api/auth/')));
  const emailing = request.method === 'POST' && EMAIL_PATHS.includes(url.pathname);
  if ((limited && (await overLimit(request))) || (emailing && (await overLimit(request, 'EMAIL_LIMITER')))) {
    const response = url.pathname.startsWith('/api/')
      ? apiError('Too many lookups. Please wait a minute and try again.', 429)
      : new Response('Too many lookups. Please wait a minute and try again.', { status: 429, headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '60' } });
    return secure(response, url);
  }
  // AI crawlers and agents get a couple of KB of Markdown instead of the full page (src/lib/ai-text.ts).
  const text = request.method === 'GET' ? textTarget(url.pathname) : null;
  if (text && (text.explicit || wantsText(request))) return secure(await textResponse(text.target, text.explicit), url);

  const response = await next();
  // Title and person pages answer differently by user agent and Accept.
  if (text) {
    try {
      response.headers.set('vary', 'Accept, User-Agent');
    } catch {
      // Read-only headers (some redirects) stay as they are.
    }
  }
  const viewed = response.status === 200 ? VIEWED.exec(url.pathname) : null;
  if (viewed) recordView(viewed[1] as ThingKind, Number(viewed[2]), request);
  // Where visitors come from (first page view or a tagged link), for the owner's growth report.
  // Embeds load inside other sites' pages: not arrivals (their clicks come back tagged ?ref=embed).
  if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/embed/')) trackArrival(request, url, response);
  return secure(response, url);
}

async function textResponse(target: Parameters<typeof pageText>[0], explicit: boolean): Promise<Response> {
  try {
    const { text, path } = await pageText(target);
    return new Response(text, {
      headers: {
        'content-type': 'text/markdown; charset=utf-8',
        // The ".md" URL is the same for everyone; the page URL varies by agent, so shared caches mustn't keep it.
        'cache-control': explicit ? 'public, max-age=3600' : 'private, max-age=3600',
        vary: 'Accept, User-Agent',
        link: `<${site.url}${path}>; rel="canonical"`,
      },
    });
  } catch (err) {
    const status = err instanceof UpstreamError ? err.status : 500;
    if (status !== 404) console.error('Text page lookup failed', err);
    return new Response(status === 404 ? 'Not found.\n' : 'Lookup failed. Please try again.\n', { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
}
