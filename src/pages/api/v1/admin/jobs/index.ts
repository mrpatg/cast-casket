import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../lib/admin-api';
import { jobsOverview } from '../../../../../lib/jobs-overview';
import { enqueueJob } from '../../../../../lib/jobs';

/**
 * GET /api/v1/admin/jobs — every background job (active first), the job
 * types, the run limits and the recent cron runs. POST queues a job:
 * {"type": "seed", "params": {"kind": "movie", "limit": 10000}, "batchSize": 10}.
 * Owner only (ADMIN_TOKEN bearer or signed-in owner); 404 otherwise.
 */
export const GET: APIRoute = ({ request }) => withAdmin(request, () => jobsOverview());

export const POST: APIRoute = ({ request }) => withAdmin(request, (body, by) => enqueueJob(body, by));
