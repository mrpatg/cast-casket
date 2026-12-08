import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../lib/api';
import { listFavorites } from '../../../../lib/favorites';
import { listsFor } from '../../../../lib/picks';

/**
 * GET /api/v1/me — the signed-in user, their favorites (without status, for
 * marking buttons) and their pick lists. 401 when signed out.
 */
export const GET: APIRoute = ({ request }) =>
  withUser(request, async (user) => ({
    user: { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified },
    favorites: (await listFavorites(user.id, false)).map((f) => ({ kind: f.kind, id: f.id })),
    picks: await listsFor(user.id),
  }));
export const OPTIONS: APIRoute = options;
