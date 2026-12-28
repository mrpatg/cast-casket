import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../lib/admin-api';
import { createPost, postsOverview } from '../../../../../lib/posts';

/**
 * GET /api/v1/admin/posts — every blog post with its state (draft,
 * scheduled, live, archived), counts per state, what's scheduled, views and
 * problems. POST creates one (a draft unless "publish": true). Owner only
 * (ADMIN_TOKEN, ADMIN_READ_TOKEN for GET, or a signed-in owner); 404 otherwise.
 */
export const GET: APIRoute = ({ request }) => withAdmin(request, () => postsOverview());

export const POST: APIRoute = ({ request }) => withAdmin(request, (body, by) => createPost(body, by));
