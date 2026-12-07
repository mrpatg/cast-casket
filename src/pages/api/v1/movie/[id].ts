import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../lib/api';
import { parseId } from '../../../../lib/http';
import { moviePage } from '../../../../lib/titles';

/** GET /api/v1/movie/603 — the movie, its cast and who is alive or dead. */
export const GET: APIRoute = ({ params }) => {
  const id = parseId(params.id);
  return id ? respond(() => moviePage(id)) : apiError('Unknown movie id.', 404);
};
export const OPTIONS: APIRoute = options;
