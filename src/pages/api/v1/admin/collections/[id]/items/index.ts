import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../../../lib/admin-api';
import { addCollectionItem, updateCollection } from '../../../../../../../lib/collections';

/**
 * POST /api/v1/admin/collections/{id}/items — adds one item ({"kind":
 * "person", "id": 31, "note": "…"} or {"ref": "movie:603"}), optionally at
 * "position"; an item already in moves and keeps its note unless a new one
 * is sent. PUT replaces every item, in order ({"items": [...]}).
 */
const idOf = (raw: string | undefined) => (raw && /^\d+$/.test(raw) ? Number(raw) : 0);

export const POST: APIRoute = ({ request, params }) => withAdmin(request, (body) => addCollectionItem(idOf(params.id), body));
export const PUT: APIRoute = ({ request, params }) => withAdmin(request, (body) => updateCollection(idOf(params.id), { items: body.items ?? [] }));
