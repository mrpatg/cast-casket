import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../lib/admin-api';
import { contentReport, runContentChecks } from '../../../../lib/content-checks';

/**
 * GET /api/v1/admin/content — the last run of the content checks, the
 * accuracy history and the read-throughs by hand. POST {} runs the checks
 * now. Owner only (tokens or signed-in owner); 404 otherwise.
 */
export const GET: APIRoute = ({ request }) => withAdmin(request, () => contentReport());

export const POST: APIRoute = ({ request }) =>
  withAdmin(request, async () => {
    await runContentChecks();
    return contentReport();
  });
