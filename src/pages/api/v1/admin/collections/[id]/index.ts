import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../../lib/admin-api';
import { adminCollection, deleteCollection, updateCollection } from '../../../../../../lib/collections';

/**
 * GET /api/v1/admin/collections/{id} — one collection with its items.
 * PATCH changes fields, runs {"action": "publish" | "unpublish" | "archive" |
 * "unarchive"} and/or replaces "items". DELETE removes it for good.
 * Owner only; 404 otherwise.
 */
const idOf = (raw: string | undefined) => (raw && /^\d+$/.test(raw) ? Number(raw) : 0);

export const GET: APIRoute = ({ request, params }) => withAdmin(request, () => adminCollection(idOf(params.id)));
export const PATCH: APIRoute = ({ request, params }) => withAdmin(request, (body) => updateCollection(idOf(params.id), body));
export const DELETE: APIRoute = ({ request, params }) => withAdmin(request, () => deleteCollection(idOf(params.id)));
