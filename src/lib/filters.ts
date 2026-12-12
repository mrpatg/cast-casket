/**
 * Filters and paging shared by the lists, search and person credits, read
 * from the query string the same way for the API and the web pages:
 *
 *   ?genre=drama&kind=movie&deadMin=20&deadMax=80&yearMin=1970&yearMax=1999&page=2&limit=30
 *
 * `deadMin`/`deadMax` are the share of the cast (with a known status) that
 * has died, 0–100; the alive share is the rest.
 */
import { GENRES, genre as findGenre } from '../config/genres';

export interface Filters {
  /** Genre slug (src/config/genres.ts). */
  genre: string | null;
  kind: 'movie' | 'tv' | null;
  /** Percent of the cast dead, inclusive. Null = no bound. */
  deadMin: number | null;
  deadMax: number | null;
  /** First (or only) year, inclusive. */
  yearMin: number | null;
  yearMax: number | null;
}

export const NO_FILTERS: Filters = { genre: null, kind: null, deadMin: null, deadMax: null, yearMin: null, yearMax: null };

export interface Paging {
  page: number;
  limit: number;
  offset: number;
}

/** What paged responses add next to `items`. */
export interface PageInfo {
  page: number;
  limit: number;
  /** Items matching the filters, across all pages. */
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export class FilterError extends Error {}

function intParam(params: URLSearchParams, name: string, min: number, max: number, strict: boolean): number | null {
  const raw = params.get(name)?.trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    if (strict) throw new FilterError(`${name} must be a whole number from ${min} to ${max}.`);
    return null;
  }
  return n;
}

/**
 * Reads the filters. `strict` (the API) throws FilterError on a bad value so
 * the caller can answer 400; pages pass false and ignore bad values.
 */
export function parseFilters(params: URLSearchParams, strict = true): Filters {
  const g = params.get('genre')?.trim().toLowerCase() || null;
  if (g && !findGenre(g) && strict) throw new FilterError(`Unknown genre. Try: ${GENRES.map((x) => x.slug).join(', ')}.`);
  const k = params.get('kind')?.trim().toLowerCase() || null;
  if (k && k !== 'movie' && k !== 'tv' && strict) throw new FilterError('kind must be movie or tv.');
  let deadMin = intParam(params, 'deadMin', 0, 100, strict);
  let deadMax = intParam(params, 'deadMax', 0, 100, strict);
  // The full range is the same as no filter (it would only hide titles with no records).
  if (deadMin === 0) deadMin = null;
  if (deadMax === 100) deadMax = null;
  const yearMin = intParam(params, 'yearMin', 1870, 2100, strict);
  const yearMax = intParam(params, 'yearMax', 1870, 2100, strict);
  if (deadMin !== null && deadMax !== null && deadMin > deadMax) {
    if (strict) throw new FilterError('deadMin must not be more than deadMax.');
    deadMax = null;
  }
  return {
    genre: g && findGenre(g) ? g : null,
    kind: k === 'movie' || k === 'tv' ? k : null,
    deadMin,
    deadMax,
    yearMin,
    yearMax,
  };
}

export function parsePaging(params: URLSearchParams, defaultLimit: number, maxLimit = 100, strict = true): Paging {
  const page = intParam(params, 'page', 1, 10_000, strict) ?? 1;
  const limit = intParam(params, 'limit', 1, maxLimit, false) ?? defaultLimit;
  return { page, limit, offset: (page - 1) * limit };
}

export function pageInfo(paging: Paging, total: number): PageInfo {
  const totalPages = Math.ceil(total / paging.limit);
  return { page: paging.page, limit: paging.limit, total, totalPages, hasMore: paging.page < totalPages };
}

export const hasFilters = (f: Filters) => Object.values(f).some((v) => v !== null);

/** The filters as query parameters (for links), leaving out empty ones. */
export function filterQuery(f: Partial<Filters>, extra: Record<string, string | number | null | undefined> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...extra, ...f })) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
}

/** Does a percent dead pass the range? Unknown (null) passes only when no range is set. */
export function inDeadRange(f: Filters, percentDead: number | null | undefined): boolean {
  if (f.deadMin === null && f.deadMax === null) return true;
  if (percentDead === null || percentDead === undefined) return false;
  return (f.deadMin === null || percentDead >= f.deadMin) && (f.deadMax === null || percentDead <= f.deadMax);
}

export function inYearRange(f: Filters, year: number | null | undefined): boolean {
  if (f.yearMin === null && f.yearMax === null) return true;
  if (!year) return false;
  return (f.yearMin === null || year >= f.yearMin) && (f.yearMax === null || year <= f.yearMax);
}
