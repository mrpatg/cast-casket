import type { APIRoute } from 'astro';
import { apiError, json, options } from '../../../../lib/api';
import { site } from '../../../../config/site';
import { getCollection } from '../../../../lib/collections';
import { recordView } from '../../../../lib/community';

/** GET /api/v1/collections/{slug} — one public collection: its people with status, and its movies and shows with their cast tallies. */
export const GET: APIRoute = async ({ params, request }) => {
  try {
    const { id, ...c } = await getCollection(params.slug ?? '');
    recordView('collection', id, request);
    return json(c, 200, site.collections.cacheSeconds);
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    if (status !== 404) console.error('collection failed', err);
    return apiError(status === 404 ? 'No collection with that link.' : 'Something went wrong. Please try again.', status === 404 ? 404 : 500);
  }
};
export const OPTIONS: APIRoute = options;
