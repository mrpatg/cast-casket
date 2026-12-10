import type { APIRoute } from 'astro';
import { regionFrom } from '../../../../../../../lib/watch';
import { apiError, options, respond } from '../../../../../../../lib/api';
import { parseId } from '../../../../../../../lib/http';
import { seasonPage } from '../../../../../../../lib/titles';

/** GET /api/v1/tv/1668/season/3 — that season's cast and episode list. Season 0 is "Specials". */
export const GET: APIRoute = ({ params, url }) => {
  // Where to watch: ?region=GB (two-letter country), else US. Not the visitor's country, so shared caches stay right.
  const region = regionFrom(url.searchParams.get('region'));
  const id = parseId(params.id);
  const season = params.season === '0' ? 0 : parseId(params.season);
  return id && season !== null ? respond(() => seasonPage(id, season, region)) : apiError('Unknown show or season.', 404);
};
export const OPTIONS: APIRoute = options;
