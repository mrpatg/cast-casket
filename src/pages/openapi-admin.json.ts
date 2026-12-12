import type { APIRoute } from 'astro';
import { apiError, privateJson } from '../lib/api';
import { isAdmin } from '../lib/admin';
import { canRead } from '../lib/admin-token';
import { adminSpec } from '../lib/openapi';

/**
 * GET /openapi-admin.json — the public spec plus the owner endpoints. Only
 * for the owner (ADMIN_TOKEN or ADMIN_READ_TOKEN bearer, or signed in with an ADMIN_EMAILS
 * address); everyone else gets 404, like the endpoints themselves.
 */
export const GET: APIRoute = async ({ request }) => ((await canRead(request)) || (await isAdmin(request)) ? privateJson(adminSpec()) : apiError('Not found.', 404));
