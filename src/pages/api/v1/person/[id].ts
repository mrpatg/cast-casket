import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../lib/api';
import { parseId } from '../../../../lib/http';
import { personPage } from '../../../../lib/person';

/** GET /api/v1/person/{id} — a person's status, dates, links and best-known titles. */
export const GET: APIRoute = ({ params }) => {
  const id = parseId(params.id);
  return id ? respond(() => personPage(id)) : apiError('Unknown person id.', 404);
};
export const OPTIONS: APIRoute = options;
