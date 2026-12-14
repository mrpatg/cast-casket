import type { APIRoute } from 'astro';
import { apiError, json, options } from '../../../../lib/api';
import { site } from '../../../../config/site';
import { listCollections } from '../../../../lib/collections';

/**
 * GET /api/v1/collections — special collections: `?view=live` (default;
 * featured first) or `?view=archive` (ended and archived, newest first),
 * paged with `page` and `limit`.
 */
export const GET: APIRoute = async ({ url }) => {
  const view = url.searchParams.get('view') ?? 'live';
  if (view !== 'live' && view !== 'archive') return apiError('view is live or archive.', 400);
  const num = (k: string) => (url.searchParams.has(k) ? Number(url.searchParams.get(k)) : undefined);
  const page = num('page');
  const limit = num('limit');
  if ((page !== undefined && !(page >= 1)) || (limit !== undefined && !(limit >= 1 && limit <= 100))) return apiError('page is 1 or more; limit is 1 to 100.', 400);
  try {
    return json(await listCollections({ view, page, limit }), 200, site.collections.cacheSeconds);
  } catch (err) {
    console.error('collections list failed', err);
    return apiError('Something went wrong. Please try again.', 500);
  }
};
export const OPTIONS: APIRoute = options;
