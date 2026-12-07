/**
 * JSON responses for /api/v1/*: open CORS (the API is public and read-only),
 * short shared caching, and errors as {"error": "..."} with a fitting status.
 */
import { UpstreamError } from './tmdb';

const base = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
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
