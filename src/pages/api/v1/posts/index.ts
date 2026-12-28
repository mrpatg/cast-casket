import type { APIRoute } from 'astro';
import { apiError, json, options } from '../../../../lib/api';
import { site } from '../../../../config/site';
import { listPosts } from '../../../../lib/posts';

/**
 * GET /api/v1/posts — live blog posts, newest first, paged with `page` and
 * `limit`. `?about=movie:603` (or tv:, person:, list:, collection:) keeps
 * the posts that mention it.
 */
export const GET: APIRoute = async ({ url }) => {
  const num = (k: string) => (url.searchParams.has(k) ? Number(url.searchParams.get(k)) : undefined);
  const page = num('page');
  const limit = num('limit');
  if ((page !== undefined && !(page >= 1)) || (limit !== undefined && !(limit >= 1 && limit <= 100))) return apiError('page is 1 or more; limit is 1 to 100.', 400);
  try {
    return json(await listPosts({ page, limit, about: url.searchParams.get('about') }), 200, site.posts.cacheSeconds);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 400) return apiError((err as Error).message, 400);
    console.error('posts list failed', err);
    return apiError('Something went wrong. Please try again.', 500);
  }
};
export const OPTIONS: APIRoute = options;
