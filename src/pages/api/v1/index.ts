import type { APIRoute } from 'astro';
import { json } from '../../../lib/api';

/** GET /api/v1 — lists the endpoints (see docs/api.md for the full contract). */
export const GET: APIRoute = () =>
  json({
    name: 'CastCasket API',
    version: 1,
    docs: 'https://github.com/mrpatg/cast-casket/blob/master/docs/api.md',
    endpoints: {
      search: '/api/v1/search?q={query}&page={page}',
      movie: '/api/v1/movie/{tmdbId}',
      tv: '/api/v1/tv/{tmdbId}',
      season: '/api/v1/tv/{tmdbId}/season/{seasonNumber}',
      episode: '/api/v1/tv/{tmdbId}/season/{seasonNumber}/episode/{episodeNumber}',
      changelog: '/api/v1/changelog',
      lists: '/api/v1/lists/{recent-losses|recent-deaths|most-gone|last-one-standing|still-here}?limit={n}',
    },
    attribution: 'Data from TMDB (themoviedb.org) and Wikidata. This product uses the TMDB API but is not endorsed or certified by TMDB.',
  });
