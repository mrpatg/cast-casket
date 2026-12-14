import type { APIRoute } from 'astro';
import { apiError, json, options } from '../../../lib/api';
import { addReport, parseReport, ReportInputError } from '../../../lib/reports';

/**
 * POST /api/v1/reports — "Report a mistake" about a person, movie or show:
 * {"kind": "person", "id": 9201, "problem": "status", "note": "Died last week"}.
 * Anyone can send one (no account); 5 a minute per IP. The owner reviews
 * them at /api/v1/admin/reports.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) return apiError('Send JSON (content-type: application/json).', 415);
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return apiError("That isn't valid JSON.", 400);
  }
  try {
    const saved = await addReport(parseReport(body));
    return json({ ok: true, ...saved }, 201, 0);
  } catch (err) {
    if (err instanceof ReportInputError) return apiError(err.message, 400);
    console.error('mistake report failed', err);
    return apiError('Something went wrong. Please try again.', 500);
  }
};

export const OPTIONS: APIRoute = () => options();
