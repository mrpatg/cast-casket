/**
 * Per-IP limit on lookups (pages and API that call TMDB/Wikidata), using
 * Cloudflare's rate limiting binding LOOKUP_LIMITER (wrangler.jsonc). It
 * protects the TMDB key's quota. Without the binding, nothing is limited.
 */
import { env } from 'cloudflare:workers';

export const LIMITED_PREFIXES = ['/api/v1/', '/movie/', '/tv/', '/person/', '/search', '/og/', '/widgets/'];

export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
}

/** Requests that send an email (and mistake reports, which a person sends rarely) have their own, tighter limit. */
export const EMAIL_PATHS = ['/api/auth/request-password-reset', '/api/auth/forget-password', '/api/auth/send-verification-email', '/api/v1/reports'];

/** True when this visitor has gone over the limit (LOOKUP_LIMITER, or EMAIL_LIMITER for reset emails). */
export async function overLimit(request: Request, which: 'LOOKUP_LIMITER' | 'EMAIL_LIMITER' = 'LOOKUP_LIMITER'): Promise<boolean> {
  const limiter = (env as unknown as Record<string, RateLimit | undefined>)[which];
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
