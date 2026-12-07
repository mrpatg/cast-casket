import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../../../../../lib/api';
import { parseId } from '../../../../../../../../lib/http';
import { episodePage } from '../../../../../../../../lib/titles';

/** GET /api/v1/tv/1668/season/3/episode/5 — that episode's cast and guest stars. */
export const GET: APIRoute = ({ params }) => {
  const id = parseId(params.id);
  const season = params.season === '0' ? 0 : parseId(params.season);
  const episode = parseId(params.episode);
  return id && season !== null && episode ? respond(() => episodePage(id, season, episode)) : apiError('Unknown show, season or episode.', 404);
};
export const OPTIONS: APIRoute = options;
