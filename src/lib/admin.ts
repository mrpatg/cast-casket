/**
 * Who counts as the site owner for the owner-only API docs
 * (/openapi-admin.json and the Admin section of /api): a request with the
 * ADMIN_TOKEN bearer, or a signed-in user with a confirmed email address
 * listed in the ADMIN_EMAILS secret (comma-separated). The owner endpoints
 * themselves (/api/v1/admin/*) still take only the ADMIN_TOKEN bearer.
 */
import { env } from 'cloudflare:workers';
import { isOwner } from './usage';
import { currentUser, looksSignedIn } from './auth';

export function adminEmails(): string[] {
  const raw = (env as unknown as { ADMIN_EMAILS?: string }).ADMIN_EMAILS ?? '';
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** True for the owner. Never throws; only looks up a session when one is sent. */
export async function isAdmin(request: Request): Promise<boolean> {
  try {
    if (await isOwner(request)) return true;
    const emails = adminEmails();
    if (!emails.length || !looksSignedIn(request)) return false;
    const user = await currentUser(request);
    return Boolean(user?.emailVerified && emails.includes(user.email.toLowerCase()));
  } catch (err) {
    console.error('admin check failed', err);
    return false;
  }
}
