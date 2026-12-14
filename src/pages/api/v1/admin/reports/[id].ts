import type { APIRoute } from 'astro';
import { apiError } from '../../../../../lib/api';
import { withAdmin } from '../../../../../lib/admin-api';
import { getReport, updateReport } from '../../../../../lib/reports';

const idOf = (raw: string | undefined) => {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** GET /api/v1/admin/reports/{id} — one report. Owner only; 404 otherwise. */
export const GET: APIRoute = ({ request, params }) =>
  withAdmin(request, async () => {
    const id = idOf(params.id);
    return (id && (await getReport(id))) || apiError('No such report.', 404);
  });

/**
 * PATCH /api/v1/admin/reports/{id} — {"status": "fixed"|"dismissed"|"open",
 * "recheck": true}. Recheck drops the cached record so the next view looks
 * it up again. Needs ADMIN_TOKEN or a signed-in owner (JSON body).
 */
export const PATCH: APIRoute = ({ request, params }) =>
  withAdmin(request, async (body) => {
    const id = idOf(params.id);
    return (id && (await updateReport(id, body))) || apiError('No such report.', 404);
  });
