import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../lib/admin-api';
import { adminPost, deletePost, updatePost } from '../../../../../lib/posts';

/**
 * GET /api/v1/admin/posts/{id} — one post with its Markdown, HTML and mentions.
 * PATCH changes fields and/or runs {"action": "publish" | "unpublish" |
 * "archive" | "unarchive"}. DELETE removes it for good. Owner only; 404 otherwise.
 */
const idOf = (raw: string | undefined) => (raw && /^\d+$/.test(raw) ? Number(raw) : 0);

export const GET: APIRoute = ({ request, params }) => withAdmin(request, () => adminPost(idOf(params.id)));
export const PATCH: APIRoute = ({ request, params }) => withAdmin(request, (body) => updatePost(idOf(params.id), body));
export const DELETE: APIRoute = ({ request, params }) => withAdmin(request, () => deletePost(idOf(params.id)));
