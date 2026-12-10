import type { APIRoute } from 'astro';
import { regionFrom } from '../../../../../../../../lib/watch';
import { apiError, options, respond } from '../../../../../../../../lib/api';
import { parseId } from '../../../../../../../../lib/http';
import { episodePage } from '../../../../../../../../lib/titles';

/** GET /api/v1/tv/1668/season/3/episode/5 — that episode's cast and guest stars. */
export const GET: APIRoute = ({ params, url }) => {
  // Where to watch: ?region=GB (two-letter country), else US. Not the visitor's country, so shared caches stay right.
  const region = regionFrom(url.searchParams.get('region'));
  const id = parseId(params.id);
  const season = params.season === '0' ? 0 : parseId(params.season);
  const episode = parseId(params.episode);
  return id && season !== null && episode ? respond(() => episodePage(id, season, episode, region)) : apiError('Unknown show, season or episode.', 404);
};
export const OPTIONS: APIRoute = options;
