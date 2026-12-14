/**
 * Owner endpoints that the /admin pages also call from the browser
 * (/api/v1/admin/jobs, /api/v1/admin/collections). They take the ADMIN_TOKEN bearer, the read-only
 * ADMIN_READ_TOKEN (GET only; 403 on changes) or a signed-in owner
 * (ADMIN_EMAILS, confirmed address); everyone else gets 404. Changes
 * must send JSON, which a cross-site form can't (CSRF guard, as withUser).
 */
import { apiError, privateJson } from './api';
import { isAdmin } from './admin';
import { tokenRole } from './admin-token';
import { JobInputError } from './jobs';
import { ReportInputError } from './reports';
import { UpstreamError } from './tmdb';

export async function withAdmin(
  request: Request,
  action: (body: Record<string, unknown>, by: 'token' | 'session') => Promise<Response | unknown>,
): Promise<Response> {
  const role = await tokenRole(request);
  const reading = request.method === 'GET' || request.method === 'HEAD';
  if (role === 'reader' && !reading) return apiError('This token is read-only. Changes need ADMIN_TOKEN.', 403);
  if (role === null && !(await isAdmin(request))) return apiError('Not found.', 404);
  const by = role === 'owner' ? 'token' : 'session';
  let body: Record<string, unknown> = {};
  if (request.method !== 'GET' && request.method !== 'DELETE') {
    if (!(request.headers.get('content-type') ?? '').includes('application/json')) return apiError('Send JSON (content-type: application/json).', 415);
    try {
      const parsed = await request.json();
      body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return apiError("That isn't valid JSON.", 400);
    }
  }
  try {
    const out = await action(body, by);
    return out instanceof Response ? out : privateJson(out);
  } catch (err) {
    if (err instanceof JobInputError || err instanceof ReportInputError) return apiError(err.message, 400);
    if (err instanceof UpstreamError) return apiError(err.message, err.status);
    console.error('admin action failed', err);
    return apiError('Something went wrong. Please try again.', 500);
  }
}
