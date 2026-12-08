import type { APIRoute } from 'astro';
import { apiError, privateJson } from '../../../../lib/api';
import { unsubscribe } from '../../../../lib/alerts';

/**
 * POST /api/v1/alerts/unsubscribe?token=… — turns death alerts off using the
 * token from an alert email. No sign-in needed. Also the target of the
 * emails' one-click List-Unsubscribe header (RFC 8058).
 */
export const POST: APIRoute = async ({ request, url }) => {
  let token = url.searchParams.get('token') ?? '';
  if (!token && (request.headers.get('content-type') ?? '').includes('application/json')) {
    const body = (await request.json().catch(() => ({}))) as { token?: unknown };
    token = typeof body.token === 'string' ? body.token : '';
  }
  if (!token) return apiError('Missing token.', 400);
  return (await unsubscribe(token)) ? privateJson({ ok: true }) : apiError('That unsubscribe link is not valid.', 404);
};
