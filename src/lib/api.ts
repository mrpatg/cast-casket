/**
 * JSON responses for /api/v1/*: open CORS (the API is public and read-only),
 * short shared caching, and errors as {"error": "..."} with a fitting status.
 */
import { UpstreamError } from './tmdb';

const base = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
};

export function json(body: unknown, status = 200, maxAge = 300): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...base, 'cache-control': status === 200 ? `public, max-age=${maxAge}` : 'no-store' },
  });
}

export const apiError = (message: string, status: number) => json({ error: message }, status);

/** Runs a lookup and answers with its result, or with the error as JSON. */
export async function respond(load: () => Promise<unknown>): Promise<Response> {
  try {
    return json(await load());
  } catch (err) {
    if (err instanceof UpstreamError) return apiError(err.message, err.status);
    console.error('API lookup failed', err);
    return apiError('Something went wrong. Please try again.', 500);
  }
}

export const options = () => new Response(null, { status: 204, headers: { ...base, 'access-control-max-age': '86400' } });

/** No-store JSON for signed-in responses (never cached by browsers or CDNs). */
export const privateJson = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...base, 'cache-control': 'private, no-store' } });

/**
 * Runs an action for the signed-in user (cookie or bearer token). Changes
 * must send JSON (content-type application/json): browsers can't send that
 * cross-site without a CORS preflight, which blocks cookie-based CSRF.
 */
export async function withUser(
  request: Request,
  action: (user: import('./auth').Me, body: Record<string, unknown>) => Promise<unknown>,
): Promise<Response> {
  const { currentUser, authConfigured } = await import('./auth');
  if (!authConfigured()) return apiError('Accounts are switched off (BETTER_AUTH_SECRET is not set).', 503);
  const user = await currentUser(request);
  if (!user) return apiError('Sign in first.', 401);
  let body: Record<string, unknown> = {};
  if (request.method !== 'GET' && request.method !== 'DELETE') {
    if (!(request.headers.get('content-type') ?? '').includes('application/json')) return apiError('Send JSON (content-type: application/json).', 415);
    try {
      const parsed = await request.json();
      body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return apiError('That isn\'t valid JSON.', 400);
    }
  }
  try {
    return privateJson((await action(user, body)) ?? { ok: true });
  } catch (err) {
    if (err instanceof UpstreamError) return apiError(err.message, err.status);
    console.error('account action failed', err);
    return apiError('Something went wrong. Please try again.', 500);
  }
}
