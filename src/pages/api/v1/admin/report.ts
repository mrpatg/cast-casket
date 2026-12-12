import type { APIRoute } from 'astro';
import { apiError, privateJson } from '../../../../lib/api';
import { canRead } from '../../../../lib/admin-token';
import { siteReport } from '../../../../lib/site-report';

/**
 * GET /api/v1/admin/report — the site report (open "site report" shape,
 * spec version 1, docs/site-report.md) for a central dashboard: checks,
 * costs, limits, metrics, series, jobs and links in one call. Owner only:
 * `Authorization: Bearer <ADMIN_READ_TOKEN or ADMIN_TOKEN>`; 404 otherwise.
 */
export const GET: APIRoute = async ({ request }) => {
  if (!(await canRead(request))) return apiError('Not found.', 404);
  try {
    return privateJson(await siteReport());
  } catch (err) {
    console.error('site report failed', err);
    return apiError('Could not build the site report.', 500);
  }
};
