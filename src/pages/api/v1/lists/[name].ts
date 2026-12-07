import type { APIRoute } from 'astro';
import { apiError, options, respond } from '../../../../lib/api';
import { LISTS, isListName, list } from '../../../../lib/lists';

/**
 * GET /api/v1/lists/{name}?limit=30 — recent-losses, recent-deaths, most-gone, last-one-standing or still-here.
 * Titles come back as ListTitle, recent-deaths as ListDeath (src/lib/lists.ts).
 */
export const GET: APIRoute = ({ params, url }) => {
  const name = params.name;
  if (!isListName(name)) return apiError(`Unknown list. Try: ${Object.keys(LISTS).join(', ')}.`, 404);
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') ?? '30', 10) || 30, 1), 100);
  return respond(async () => ({ name, ...LISTS[name], items: await list(name, limit) }));
};
export const OPTIONS: APIRoute = options;
