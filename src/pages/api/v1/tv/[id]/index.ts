import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../../lib/api';
import { parseId } from '../../../../../lib/http';
import { tvPage } from '../../../../../lib/titles';

/** GET /api/v1/tv/1668 — the show, its whole-series cast, seasons, and who is alive or dead. */
export const GET: APIRoute = ({ params }) => {
  const id = parseId(params.id);
  return id ? respond(() => tvPage(id)) : apiError('Unknown show id.', 404);
};
export const OPTIONS: APIRoute = options;
