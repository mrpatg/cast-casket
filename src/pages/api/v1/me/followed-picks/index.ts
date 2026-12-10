import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../../lib/api';
import { followedLists, followPickList, getPickList } from '../../../../../lib/picks';

/**
 * GET /api/v1/me/followed-picks — other people's pick lists you follow.
 * POST {"id": "<list id>"} follows one and returns the PickList (400 for your own list, 404 for no such list).
 * Lists can be followed but never added to another pick list.
 */
export const GET: APIRoute = ({ request }) => withUser(request, async (user) => ({ items: await followedLists(user.id) }));

export const POST: APIRoute = ({ request }) =>
  withUser(request, async (user, body) => {
    await followPickList(user.id, body.id);
    return getPickList(String(body.id).trim(), user.id);
  });
export const OPTIONS: APIRoute = options;
