import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../../../../lib/api';
import { addPick, getPickList } from '../../../../../../../lib/picks';

/** POST /api/v1/me/picks/{id}/people — {"personId": 123, "note"?: "Sam Malone in Cheers"} adds a pick (max 20). */
export const POST: APIRoute = ({ request, params }) =>
  withUser(request, async (user, body) => {
    await addPick(params.id ?? '', user.id, body);
    return getPickList(params.id ?? '', user.id);
  });
export const OPTIONS: APIRoute = options;
