import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../lib/api';
import { FilterError, NO_FILTERS, pageInfo, parseFilters, parsePaging } from '../../../../lib/filters';
import { LISTS, isListName, list, listFilters } from '../../../../lib/lists';

/**
 * GET /api/v1/lists/{name}?page=1&limit=30&genre=&kind=&deadMin=&deadMax=&yearMin=&yearMax=
 * — recent-losses, recent-deaths, most-gone, last-one-standing or still-here.
 * Titles come back as ListTitle, recent-deaths as ListDeath (src/lib/lists.ts).
 * recent-deaths takes only genre and kind.
 */
export const GET: APIRoute = ({ params, url }) => {
  const name = params.name;
  if (!isListName(name)) return apiError(`Unknown list. Try: ${Object.keys(LISTS).join(', ')}.`, 404);
  let filters;
  let paging;
  try {
    const all = parseFilters(url.searchParams);
    filters = { ...NO_FILTERS, ...Object.fromEntries(listFilters(name).map((k) => [k, all[k]])) };
    paging = parsePaging(url.searchParams, 30);
  } catch (err) {
    if (err instanceof FilterError) return apiError(err.message, 400);
    throw err;
  }
  return respond(async () => {
    const { items, total, genres } = await list(name, { filters, limit: paging.limit, offset: paging.offset });
    return { name, ...LISTS[name], filters, genres, ...pageInfo(paging, total), items };
  });
};
export const OPTIONS: APIRoute = options;
