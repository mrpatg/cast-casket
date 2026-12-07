import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../../lib/api';
import { addFavorite, isFavoriteKind, listFavorites } from '../../../../../lib/favorites';
import { UpstreamError } from '../../../../../lib/tmdb';

/** GET /api/v1/me/favorites — favorites with people's current status. POST {"kind":"movie|tv|person","id":123} adds one. */
export const GET: APIRoute = ({ request }) => withUser(request, async (user) => ({ items: await listFavorites(user.id) }));

export const POST: APIRoute = ({ request }) =>
  withUser(request, async (user, body) => {
    const id = Number(body.id);
    if (!isFavoriteKind(body.kind) || !Number.isSafeInteger(id) || id <= 0) throw new UpstreamError('Send {"kind": "movie", "tv" or "person", "id": TMDB id}.', 400);
    return { item: await addFavorite(user.id, body.kind, id) };
  });
export const OPTIONS: APIRoute = options;
