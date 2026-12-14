import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../lib/admin-api';
import { listReports, REPORT_STATUSES, ReportInputError, type ReportStatus } from '../../../../../lib/reports';

/**
 * GET /api/v1/admin/reports?status=open|fixed|dismissed|all&limit=50&offset=0
 * — "Report a mistake" submissions, newest activity first, with counts per
 * status. Owner only (ADMIN_TOKEN, ADMIN_READ_TOKEN or signed-in owner); 404 otherwise.
 */
export const GET: APIRoute = ({ request, url }) =>
  withAdmin(request, async () => {
    const status = (url.searchParams.get('status') ?? 'open') as ReportStatus | 'all';
    if (status !== 'all' && !REPORT_STATUSES.includes(status)) throw new ReportInputError(`status must be one of: ${[...REPORT_STATUSES, 'all'].join(', ')}.`);
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const offset = Number(url.searchParams.get('offset') ?? 0);
    return listReports(status, Number.isFinite(limit) ? limit : 50, Number.isFinite(offset) ? offset : 0);
  });
