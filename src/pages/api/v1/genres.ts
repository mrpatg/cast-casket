import type { APIRoute } from 'astro';
import { json, options } from '../../../lib/api';
import { GENRES } from '../../../config/genres';

/** GET /api/v1/genres — every genre filter: slug, name and the TMDB movie and TV genre ids it covers. */
export const GET: APIRoute = () => json({ items: GENRES }, 200, 86400);
export const OPTIONS: APIRoute = options;
