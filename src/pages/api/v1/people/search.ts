import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../lib/api';
import { searchPeople } from '../../../../lib/person';

/** GET /api/v1/people/search?q=ted+danson — actors and actresses, for adding to picks. */
export const GET: APIRoute = ({ url }) => {
  const q = url.searchParams.get('q')?.trim() ?? '';
  return q ? respond(() => searchPeople(q)) : apiError('Add a search with ?q=', 400);
};
export const OPTIONS: APIRoute = options;
