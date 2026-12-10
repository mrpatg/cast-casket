import type { APIRoute } from 'astro';
import { regionFrom } from '../../../../../lib/watch';
import { apiError, options, respond } from '../../../../../lib/api';
import { parseId } from '../../../../../lib/http';
import { tvPage } from '../../../../../lib/titles';

/** GET /api/v1/tv/1668 — the show, its whole-series cast, seasons, and who is alive or dead. */
export const GET: APIRoute = ({ params, url }) => {
  // Where to watch: ?region=GB (two-letter country), else US. Not the visitor's country, so shared caches stay right.
  const region = regionFrom(url.searchParams.get('region'));
  const id = parseId(params.id);
  return id ? respond(() => tvPage(id, region)) : apiError('Unknown show id.', 404);
};
export const OPTIONS: APIRoute = options;
