import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../../lib/api';
import { FilterError, NO_FILTERS, parseFilters, parsePaging } from '../../../../../lib/filters';
import { parseId } from '../../../../../lib/http';
import { CREDIT_SORTS, personCredits, type CreditSort } from '../../../../../lib/person';

/**
 * GET /api/v1/person/{id}/credits?genre=drama&kind=movie&yearMin=&yearMax=&sort=popular&page=1&limit=24
 * — their whole filmography, filtered and paged, with every genre in it and its count.
 */
export const GET: APIRoute = ({ params, url }) => {
  const id = parseId(params.id);
  if (!id) return apiError('Unknown person id.', 404);
  const sort = (url.searchParams.get('sort') ?? 'popular') as CreditSort;
  if (!CREDIT_SORTS.includes(sort)) return apiError(`sort must be one of: ${CREDIT_SORTS.join(', ')}.`, 400);
  try {
    const f = parseFilters(url.searchParams);
    const filters = { ...NO_FILTERS, genre: f.genre, kind: f.kind, yearMin: f.yearMin, yearMax: f.yearMax };
    const paging = parsePaging(url.searchParams, 24);
    return respond(() => personCredits(id, filters, paging, sort));
  } catch (err) {
    if (err instanceof FilterError) return apiError(err.message, 400);
    throw err;
  }
};
export const OPTIONS: APIRoute = options;
