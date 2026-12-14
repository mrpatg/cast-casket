import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../lib/admin-api';
import { collectionsOverview, createCollection } from '../../../../../lib/collections';

/**
 * GET /api/v1/admin/collections — every special collection with its state
 * (draft, scheduled, live, ended, archived), counts per state, the next
 * scheduled starts and ends, views and problems. POST creates one (a draft
 * unless "publish": true). Owner only (ADMIN_TOKEN, ADMIN_READ_TOKEN for
 * GET, or a signed-in owner); 404 otherwise.
 */
export const GET: APIRoute = ({ request }) => withAdmin(request, () => collectionsOverview());

export const POST: APIRoute = ({ request }) => withAdmin(request, (body, by) => createCollection(body, by));
