import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../lib/api';
import { FilterError, parseFilters, type Filters } from '../../../lib/filters';
import { search } from '../../../lib/titles';

/**
 * GET /api/v1/search?q=friends&page=1&genre=&kind=&deadMin=&deadMax=&yearMin=&yearMax=
 * — movies, TV shows and people matching the query. Filters apply to the movies and shows.
 */
export const GET: APIRoute = ({ url }) => {
  const q = url.searchParams.get('q')?.trim() ?? '';
  const page = Math.min(Math.max(Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1, 1), 500);
  if (!q) return apiError('Add a search with ?q=', 400);
  let filters: Filters;
  try {
    filters = parseFilters(url.searchParams);
  } catch (err) {
    if (err instanceof FilterError) return apiError(err.message, 400);
    throw err;
  }
  return respond(() => search(q, page, filters));
};
export const OPTIONS: APIRoute = options;
