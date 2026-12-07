/**
 * Accounts with Better Auth: email + password, sessions in D1. Works for the
 * website (cookie) and the Android app (bearer token: sign in, read the
 * `set-auth-token` response header, then send `Authorization: Bearer <token>`).
 * Endpoints live at /api/auth/* (see docs/api.md). Needs BETTER_AUTH_SECRET.
 */
import { env } from 'cloudflare:workers';
import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { getDb, schema } from '../db';

/** Hosts Better Auth accepts: local dev, workers.dev previews and the custom domains in SITE_HOSTS. */
const allowedHosts = [
  'localhost:*',
  '127.0.0.1:*',
  '*.workers.dev',
  ...String(env.SITE_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean),
];

function createAuth(secret: string) {
  return betterAuth({
    secret,
    baseURL: { allowedHosts },
    database: drizzleAdapter(getDb(), {
      provider: 'sqlite',
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    emailAndPassword: { enabled: true, minPasswordLength: 8, autoSignIn: true },
    session: {
      expiresIn: 60 * 60 * 24 * 60, // 60 days
      updateAge: 60 * 60 * 24,
    },
    plugins: [bearer()],
  });
}

type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

export const authConfigured = () => Boolean((env as { BETTER_AUTH_SECRET?: string }).BETTER_AUTH_SECRET);

/** The Better Auth instance, created on first use (so the site runs without BETTER_AUTH_SECRET; only accounts are off). */
export function getAuth(): Auth {
  if (!instance) {
    const secret = (env as { BETTER_AUTH_SECRET?: string }).BETTER_AUTH_SECRET;
    if (!secret) throw new Error('BETTER_AUTH_SECRET is not set. Locally: .dev.vars. Production: npx wrangler secret put BETTER_AUTH_SECRET');
    instance = createAuth(secret);
  }
  return instance;
}

export interface Me {
  id: string;
  name: string;
  email: string;
}

/** The signed-in user (cookie or bearer token), or null. Never throws. */
export async function currentUser(request: Request): Promise<Me | null> {
  if (!authConfigured()) return null;
  try {
    const result = await getAuth().api.getSession({ headers: request.headers });
    return result?.user ? { id: result.user.id, name: result.user.name, email: result.user.email } : null;
  } catch (err) {
    console.error('session lookup failed', err);
    return null;
  }
}

/** True when the request carries a session cookie or bearer token (no database lookup). */
export function looksSignedIn(request: Request): boolean {
  if (/^Bearer\s+\S/i.test(request.headers.get('authorization') ?? '')) return true;
  return /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(request.headers.get('cookie') ?? '');
}
