import type { APIRoute } from 'astro';
import { apiError, privateJson } from '../../../../lib/api';
import { canRead } from '../../../../lib/admin-token';
import { growthReport } from '../../../../lib/growth';

/**
 * GET /api/v1/admin/growth — where visitors come from, signups and
 * activation by source, shares, the sitemap, mistake reports and news
 * moments (aggregates only). Owner only: `Authorization: Bearer <ADMIN_TOKEN
 * or ADMIN_READ_TOKEN>`; anyone else gets 404. Shape: GrowthReport in src/lib/growth.ts.
 */
export const GET: APIRoute = async ({ request }) => {
  if (!(await canRead(request))) return apiError('Not found.', 404);
  try {
    return privateJson(await growthReport());
  } catch (err) {
    console.error('growth report failed', err);
    return apiError('Could not build the growth report.', 500);
  }
};
