import type { APIRoute } from 'astro';
import { apiError } from '../../../../../lib/api';
import { withAdmin } from '../../../../../lib/admin-api';
import { getJob, updateJob } from '../../../../../lib/jobs';

/**
 * GET /api/v1/admin/jobs/{id} — one job with its cursor and recent failures.
 * PATCH changes it: {"action": "pause" | "resume" | "cancel" | "retry"},
 * and/or {"batchSize": n, "priority": n}. Owner only; 404 otherwise.
 */
const jobId = (raw: string | undefined) => (raw && /^\d+$/.test(raw) ? Number(raw) : null);

export const GET: APIRoute = ({ request, params }) =>
  withAdmin(request, async () => {
    const id = jobId(params.id);
    return (id && (await getJob(id))) || apiError('No such job.', 404);
  });

export const PATCH: APIRoute = ({ request, params }) =>
  withAdmin(request, async (body) => {
    const id = jobId(params.id);
    return (id && (await updateJob(id, body))) || apiError('No such job.', 404);
  });
