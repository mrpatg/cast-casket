import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../../../lib/api';
import { deletePickList, getPickList, reorderPicks, updatePickList } from '../../../../../../lib/picks';

/**
 * PATCH /api/v1/me/picks/{id} — {"name"?, "note"?, "order"?: [personId, …]} renames or reorders.
 * DELETE removes the list. Both return 404 for lists that aren't yours.
 */
export const PATCH: APIRoute = ({ request, params }) =>
  withUser(request, async (user, body) => {
    const id = params.id ?? '';
    if (body.name !== undefined || body.note !== undefined) await updatePickList(id, user.id, body);
    if (body.order !== undefined) await reorderPicks(id, user.id, body.order);
    return getPickList(id, user.id);
  });

export const DELETE: APIRoute = ({ request, params }) =>
  withUser(request, async (user) => {
    await deletePickList(params.id ?? '', user.id);
    return { deleted: true };
  });
export const OPTIONS: APIRoute = options;
