import type { APIRoute } from 'astro';
import { apiError, privateJson } from '../../../../lib/api';
import { usageReport } from '../../../../lib/usage';
import { canRead } from '../../../../lib/admin-token';

/**
 * GET /api/v1/admin/usage?month=YYYY-MM — usage and estimated cost for the
 * month (default: this month so far). Owner only: send
 * `Authorization: Bearer <ADMIN_TOKEN or ADMIN_READ_TOKEN>`. Shape: UsageReport in src/lib/usage.ts.
 */
export const GET: APIRoute = async ({ request, url }) => {
  if (!(await canRead(request))) return apiError('Not found.', 404);
  try {
    return privateJson(await usageReport(url.searchParams.get('month')));
  } catch (err) {
    console.error('usage report failed', err);
    return apiError('Could not build the usage report.', 500);
  }
};
