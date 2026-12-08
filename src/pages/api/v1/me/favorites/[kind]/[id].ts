import type { APIRoute } from 'astro';
import { apiError, options, withUser } from '../../../../../../lib/api';
import { isFavoriteKind, removeFavorite } from '../../../../../../lib/favorites';
import { parseId } from '../../../../../../lib/http';

/** DELETE /api/v1/me/favorites/{kind}/{id} — removes a favorite. */
export const DELETE: APIRoute = ({ request, params }) => {
  const id = parseId(params.id);
  if (!isFavoriteKind(params.kind) || !id) return apiError('Unknown favorite.', 404);
  const kind = params.kind;
  return withUser(request, async (user) => ({ removed: await removeFavorite(user.id, kind, id) }));
};
export const OPTIONS: APIRoute = options;
