/**
 * Per-IP limit on lookups (pages and API that call TMDB/Wikidata), using
 * Cloudflare's rate limiting binding LOOKUP_LIMITER (wrangler.jsonc). It
 * protects the TMDB key's quota. Without the binding, nothing is limited.
 */
import { env } from 'cloudflare:workers';

export const LIMITED_PREFIXES = ['/api/v1/', '/movie/', '/tv/', '/search'];

export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
}

/** True when this visitor has made too many lookups in the last minute. */
export async function overLimit(request: Request): Promise<boolean> {
  const limiter = (env as { LOOKUP_LIMITER?: RateLimit }).LOOKUP_LIMITER;
  const ip = clientIp(request);
  if (!limiter || !ip) return false;
  try {
    const { success } = await limiter.limit({ key: ip });
    return !success;
  } catch (err) {
    console.error('rate limiter failed', err);
    return false;
  }
}
