import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../lib/api';
import { search } from '../../../lib/titles';

/** GET /api/v1/search?q=friends&page=1 — movies and TV shows matching the query. */
export const GET: APIRoute = ({ url }) => {
  const q = url.searchParams.get('q')?.trim() ?? '';
  const page = Math.min(Math.max(Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1, 1), 500);
  if (!q) return apiError('Add a search with ?q=', 400);
  return respond(() => search(q, page));
};
export const OPTIONS: APIRoute = options;
