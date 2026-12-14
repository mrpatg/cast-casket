import type { APIRoute } from 'astro';
import { withAdmin } from '../../../../../../../lib/admin-api';
import { removeCollectionItem } from '../../../../../../../lib/collections';

/** DELETE /api/v1/admin/collections/{id}/items/{ref} — removes one item; ref is "person:31", "movie:603" or "tv:1100". */
const idOf = (raw: string | undefined) => (raw && /^\d+$/.test(raw) ? Number(raw) : 0);

export const DELETE: APIRoute = ({ request, params }) => withAdmin(request, () => removeCollectionItem(idOf(params.id), decodeURIComponent(params.ref ?? '')));
