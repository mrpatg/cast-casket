import type { APIRoute } from 'astro';
import { apiError, options, withUser } from '../../../../../../../lib/api';
import { parseId } from '../../../../../../../lib/http';
import { getPickList, removePick } from '../../../../../../../lib/picks';

/** DELETE /api/v1/me/picks/{id}/people/{personId} — removes a pick. */
export const DELETE: APIRoute = ({ request, params }) => {
  const personId = parseId(params.personId);
  if (!personId) return apiError('Unknown person.', 404);
  return withUser(request, async (user) => {
    await removePick(params.id ?? '', user.id, personId);
    return getPickList(params.id ?? '', user.id);
  });
};
export const OPTIONS: APIRoute = options;
