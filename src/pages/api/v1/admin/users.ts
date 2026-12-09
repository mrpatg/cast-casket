import type { APIRoute } from 'astro';
import { apiError, privateJson } from '../../../../lib/api';
import { isOwner } from '../../../../lib/usage';
import { userReport } from '../../../../lib/user-metrics';

/**
 * GET /api/v1/admin/users — aggregate user metrics (no personal data).
 * Owner only: send `Authorization: Bearer <ADMIN_TOKEN>`; anyone else gets
 * 404. Shape: UserReport in src/lib/user-metrics.ts.
 */
export const GET: APIRoute = async ({ request }) => {
  if (!(await isOwner(request))) return apiError('Not found.', 404);
  try {
    return privateJson(await userReport());
  } catch (err) {
    console.error('user report failed', err);
    return apiError('Could not build the user report.', 500);
  }
};
