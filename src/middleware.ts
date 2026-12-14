import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { canonicalRedirect } from './lib/canonical';
import { EMAIL_PATHS, LIMITED_PREFIXES, overLimit } from './lib/rate-limit';
import { apiError } from './lib/api';
import { recordView, type ThingKind } from './lib/community';
import { isAdminPath, tokenRole } from './lib/admin-token';
import { trackArrival } from './lib/attribution';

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
    if (!url.pathname.startsWith('/api/')) {
      h.set('x-frame-options', 'DENY');
      h.set('content-security-policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    }
    if (url.protocol === 'https:') h.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  } catch {
    // Some responses have read-only headers; they're served as they are.
  }
  return response;
}

export const onRequest = defineMiddleware(async (context, next) => {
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
  const response = await next();
  const viewed = response.status === 200 ? VIEWED.exec(url.pathname) : null;
  if (viewed) recordView(viewed[1] as ThingKind, Number(viewed[2]), request);
  // Where visitors come from (first page view or a tagged link), for the owner's growth report.
  if (!url.pathname.startsWith('/api/')) trackArrival(request, url, response);
  return secure(response, url);
});
