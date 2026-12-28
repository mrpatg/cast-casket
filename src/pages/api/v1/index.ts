import type { APIRoute } from 'astro';
import { json } from '../../../lib/api';
import { site } from '../../../config/site';

/** GET /api/v1 — lists the main endpoints. The full contract is /openapi.json, readable at /api. */
export const GET: APIRoute = () =>
  json({
    name: 'CastCasket API',
    version: 1,
    docs: `${site.url}/api`,
    openapi: `${site.url}/openapi.json`,
    endpoints: {
      search: '/api/v1/search?q={query}&page={page}&genre={slug}&kind={movie|tv}&deadMin={0-100}&deadMax={0-100}',
      movie: '/api/v1/movie/{tmdbId}',
      tv: '/api/v1/tv/{tmdbId}',
      season: '/api/v1/tv/{tmdbId}/season/{seasonNumber}',
      episode: '/api/v1/tv/{tmdbId}/season/{seasonNumber}/episode/{episodeNumber}',
      person: '/api/v1/person/{tmdbId}',
      personCredits: '/api/v1/person/{tmdbId}/credits?genre={slug}&kind={movie|tv}&sort={popular|newest|oldest}&page={page}',
      genres: '/api/v1/genres',
      embed: '/api/v1/embed?items={movie|tv|person}:{tmdbId}',
      embeds: '/api/v1/embed?items={kind}:{tmdbId},{kind}:{tmdbId}',
      changelog: '/api/v1/changelog',
      collections: '/api/v1/collections?view={live|archive}&page={page}&limit={n}',
      collection: '/api/v1/collections/{slug}',
      years: '/api/v1/deaths',
      year: '/api/v1/deaths/{year}?month={1-12}&age={under-50|50-64|65-79|80-89|90-plus}&sort={known|date}&page={page}&limit={n}',
      lists: '/api/v1/lists/{recent-losses|recent-deaths|most-gone|last-one-standing|still-here}?page={page}&limit={n}&genre={slug}&kind={movie|tv}&deadMin={0-100}&deadMax={0-100}&yearMin={year}&yearMax={year}',
    },
    attribution: 'Data from TMDB (themoviedb.org) and Wikidata. This product uses the TMDB API but is not endorsed or certified by TMDB.',
  });
