/**
 * Owner tokens for the admin API (/api/v1/admin/*, /openapi-admin.json):
 * - ADMIN_TOKEN: full access, reads and changes.
 * - ADMIN_READ_TOKEN (optional): read only, for a dashboard that just shows
 *   numbers. Accepted on GET; changes (POST, PATCH) still need ADMIN_TOKEN.
 * Both are compared in constant time. Never throws.
 */
import { env } from 'cloudflare:workers';

export type TokenRole = 'owner' | 'reader';

const secrets = () => env as unknown as { ADMIN_TOKEN?: string; ADMIN_READ_TOKEN?: string };

async function same(secret: string | undefined, given: string): Promise<boolean> {
  if (!secret) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(secret)), crypto.subtle.digest('SHA-256', enc.encode(given))]);
  // Workers' non-standard constant-time compare (equal lengths: both are SHA-256).
  return (crypto.subtle as unknown as { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean }).timingSafeEqual(a, b);
}

/** Which owner token the request's bearer is, if any. */
export async function tokenRole(request: Request): Promise<TokenRole | null> {
  try {
    const given = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]?.trim();
    if (!given) return null;
    const { ADMIN_TOKEN, ADMIN_READ_TOKEN } = secrets();
    if (await same(ADMIN_TOKEN, given)) return 'owner';
    if (await same(ADMIN_READ_TOKEN, given)) return 'reader';
    return null;
  } catch (err) {
    console.error('admin token check failed', err);
    return null;
  }
}

/** True for the full ADMIN_TOKEN. */
export const isOwner = async (request: Request) => (await tokenRole(request)) === 'owner';

/** True for either token on a GET or HEAD; only the full token for anything else. */
export async function canRead(request: Request): Promise<boolean> {
  const role = await tokenRole(request);
  return role === 'owner' || (role === 'reader' && (request.method === 'GET' || request.method === 'HEAD'));
}

/** The owner API: /api/v1/admin/* and the owner spec. */
export const isAdminPath = (pathname: string) => pathname.startsWith('/api/v1/admin/') || pathname === '/openapi-admin.json';
