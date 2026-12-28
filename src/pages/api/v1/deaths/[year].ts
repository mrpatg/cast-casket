import type { APIRoute } from 'astro';
import { site } from '../../../../config/site';
import { apiError, options, respond } from '../../../../lib/api';
import { FilterError, parsePaging } from '../../../../lib/filters';
import { UpstreamError } from '../../../../lib/tmdb';
import { parseYear, parseYearFilters, yearPeople, yearReview } from '../../../../lib/years';

/**
 * GET /api/v1/deaths/{year}?month=&age=&sort=known|date&page=&limit=: the
 * year in review (YearReview in src/lib/years.ts) and one page of everyone
 * in it. The filters apply only to `people`.
 */
export const GET: APIRoute = ({ params, url }) => {
  const year = parseYear(params.year);
  if (!year) return apiError(`No such year. Years go from ${site.years.first} to this one.`, 404);
  let filters;
  let paging;
  try {
    filters = parseYearFilters(url.searchParams);
    paging = parsePaging(url.searchParams, 30);
  } catch (err) {
    if (err instanceof FilterError) return apiError(err.message, 400);
    throw err;
  }
  return respond(async () => {
    const [review, people] = await Promise.all([yearReview(year), yearPeople(year, filters, paging)]);
    if (!review) throw new UpstreamError('Nobody is on record for that year yet.', 404);
    return { ...review, people };
  });
};
export const OPTIONS: APIRoute = options;
