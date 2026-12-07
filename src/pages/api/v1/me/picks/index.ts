import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../../lib/api';
import { createPickList, getPickList, listsFor } from '../../../../../lib/picks';

/** GET /api/v1/me/picks — your pick lists. POST {"name": "...", "note": "..."} creates one and returns it. */
export const GET: APIRoute = ({ request }) => withUser(request, async (user) => ({ items: await listsFor(user.id) }));

export const POST: APIRoute = ({ request }) =>
  withUser(request, async (user, body) => {
    const id = await createPickList(user.id, body);
    return getPickList(id, user.id);
  });
export const OPTIONS: APIRoute = options;
