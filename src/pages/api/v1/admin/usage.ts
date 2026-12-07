import type { APIRoute } from 'astro';
import { apiError, privateJson } from '../../../../lib/api';
import { isOwner, usageReport } from '../../../../lib/usage';

/**
 * GET /api/v1/admin/usage?month=YYYY-MM — usage and estimated cost for the
 * month (default: this month so far). Owner only: send
 * `Authorization: Bearer <ADMIN_TOKEN>`. Shape: UsageReport in src/lib/usage.ts.
 */
export const GET: APIRoute = async ({ request, url }) => {
  if (!(await isOwner(request))) return apiError('Not found.', 404);
  try {
    return privateJson(await usageReport(url.searchParams.get('month')));
  } catch (err) {
    console.error('usage report failed', err);
    return apiError('Could not build the usage report.', 500);
  }
};
