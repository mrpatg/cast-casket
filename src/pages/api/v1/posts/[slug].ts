import type { APIRoute } from 'astro';
import { apiError, json, options } from '../../../../lib/api';
import { site } from '../../../../config/site';
import { getPost } from '../../../../lib/posts';
import { recordView } from '../../../../lib/community';

/** GET /api/v1/posts/{slug} — one blog post: its HTML (embeds as plain links), cover and what it mentions. */
export const GET: APIRoute = async ({ params, request }) => {
  try {
    const { id, ...p } = await getPost(params.slug ?? '');
    recordView('post', id, request);
    return json(p, 200, site.posts.cacheSeconds);
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    if (status !== 404) console.error('post failed', err);
    return apiError(status === 404 ? 'No post with that link.' : 'Something went wrong. Please try again.', status === 404 ? 404 : 500);
  }
};
export const OPTIONS: APIRoute = options;
