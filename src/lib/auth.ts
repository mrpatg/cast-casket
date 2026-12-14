/**
 * Accounts with Better Auth: email + password, plus Google when
 * GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set; sessions in D1. Works for the
 * website (cookie) and the Android app (bearer token: sign in, read the
 * `set-auth-token` response header, then send `Authorization: Bearer <token>`).
 * Endpoints live at /api/auth/* (see docs/api.md). Needs BETTER_AUTH_SECRET.
 */
import { env, waitUntil } from 'cloudflare:workers';
import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { site } from '../config/site';
import { getDb, schema } from '../db';
import { recordSignupSource } from './attribution';
import { RESET_LINK_HOURS, resetEmail, sendEmail, verifyEmail } from './email';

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

const authVars = env as { BETTER_AUTH_SECRET?: string; GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string };

/** True when "Continue with Google" should be offered (both Google secrets set). */
export const googleConfigured = () => Boolean(authVars.GOOGLE_CLIENT_ID && authVars.GOOGLE_CLIENT_SECRET);

function createAuth(secret: string) {
  return betterAuth({
    secret,
    baseURL: { allowedHosts },
    database: drizzleAdapter(getDb(), {
      provider: 'sqlite',
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      autoSignIn: true,
      resetPasswordTokenExpiresIn: RESET_LINK_HOURS * 60 * 60,
      revokeSessionsOnPasswordReset: true,
      // Better Auth's url points at its own API; link to our page instead (works for app users too).
      sendResetPassword: async ({ user, url, token }) => {
        const link = `${new URL(url).origin}/reset-password?token=${encodeURIComponent(token)}`;
        await sendEmail({ to: user.email, ...resetEmail(user.name, link) });
      },
    },
    emailVerification: {
      // The sign-up email doubles as the welcome email; confirming the address
      // is needed before death alerts can be turned on.
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60 * 24 * 3,
      sendVerificationEmail: async ({ user, token }, request) => {
        const origin = request ? new URL(request.url).origin : site.url;
        const link = `${origin}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent('/account?verified=1')}`;
        const isNew = Date.now() - new Date(user.createdAt).getTime() < 5 * 60 * 1000;
        // In the background, so sign-up never waits on (or fails because of) email.
        inBackground(sendEmail({ to: user.email, ...verifyEmail(user.name, link, isNew) }));
      },
    },
    // Google sign-in. Redirect URI: https://castcasket.com/api/auth/callback/google.
    // Google confirms the address, so an existing email account with the same
    // address signs in to the same user.
    socialProviders: googleConfigured()
      ? { google: { clientId: authVars.GOOGLE_CLIENT_ID!, clientSecret: authVars.GOOGLE_CLIENT_SECRET!, prompt: 'select_account' } }
      : {},
    session: {
      expiresIn: 60 * 60 * 24 * 60, // 60 days
      updateAge: 60 * 60 * 24,
    },
    // Where the account came from (the visitor's source cookie), for the owner's growth report.
    databaseHooks: {
      user: {
        create: {
          after: async (user, ctx) => {
            await recordSignupSource(user.id, ctx?.headers ?? ctx?.request?.headers);
          },
        },
      },
    },
    plugins: [bearer()],
  });
}

type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

export const authConfigured = () => Boolean(authVars.BETTER_AUTH_SECRET);

/** The Better Auth instance, created on first use (so the site runs without BETTER_AUTH_SECRET; only accounts are off). */
export function getAuth(): Auth {
  if (!instance) {
    const secret = authVars.BETTER_AUTH_SECRET;
    if (!secret) throw new Error('BETTER_AUTH_SECRET is not set. Locally: .dev.vars. Production: npx wrangler secret put BETTER_AUTH_SECRET');
    instance = createAuth(secret);
  }
  return instance;
}

export interface Me {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
}

/** The signed-in user (cookie or bearer token), or null. Never throws. */
export async function currentUser(request: Request): Promise<Me | null> {
  if (!authConfigured()) return null;
  try {
    const result = await getAuth().api.getSession({ headers: request.headers });
    return result?.user ? { id: result.user.id, name: result.user.name, email: result.user.email, emailVerified: Boolean(result.user.emailVerified) } : null;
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

function inBackground(task: Promise<unknown>) {
  try {
    waitUntil(task);
  } catch {
    void task;
  }
}
