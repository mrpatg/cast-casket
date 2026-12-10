import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../../lib/api';
import { unfollowPickList } from '../../../../../lib/picks';

/** DELETE /api/v1/me/followed-picks/{id} — stops following a pick list. */
export const DELETE: APIRoute = ({ request, params }) =>
  withUser(request, async (user) => ({ removed: await unfollowPickList(user.id, params.id ?? '') }));
export const OPTIONS: APIRoute = options;
