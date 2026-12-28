/**
 * The Movie Database (TMDB) API: search, movie and TV details, cast, seasons,
 * episodes and person details. Needs the TMDB_API_KEY secret, either the v3
 * "API Key" or the v4 "API Read Access Token". Responses are cached in D1.
 *
 * TMDB's terms require crediting it ("This product uses the TMDB API but is
 * not endorsed or certified by TMDB"); the footer does that.
 */
import { env } from 'cloudflare:workers';
import { edgeCached } from './cache';
import { countLookup } from './paths';

export const TMDB_IMAGE = 'https://image.tmdb.org/t/p';
/** TMDB_IMAGE_URL exists only so tests can serve fake posters. */
const imageBase = () => String((env as { TMDB_IMAGE_URL?: string }).TMDB_IMAGE_URL || TMDB_IMAGE).replace(/\/$/, '');

export class UpstreamError extends Error {
  constructor(
    message: string,
    /** HTTP status to answer with: 404 not found, 503 not configured, 502 upstream failure. */
    readonly status: number,
  ) {
    super(message);
  }
}

const baseUrl = () => String((env as { TMDB_BASE_URL?: string }).TMDB_BASE_URL || 'https://api.themoviedb.org/3').replace(/\/$/, '');
const apiKey = () => String((env as { TMDB_API_KEY?: string }).TMDB_API_KEY ?? '').trim();

export const tmdbConfigured = () => apiKey() !== '';

function tmdbQuery(params: Record<string, string | number>): URLSearchParams {
  const query = new URLSearchParams({ language: 'en-US', ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  query.sort();
  return query;
}

/** The cache key of a TMDB request, as tmdb() stores it (for forgetEdge()). */
export const tmdbKey = (path: string, params: Record<string, string | number> = {}) => `tmdb:${path}?${tmdbQuery(params)}`;

/** TMDB refuses calls (429) in short bursts, so those are tried again after these waits. */
const RETRY_WAITS_MS = [500, 1500];
const MAX_RETRY_WAIT_MS = 2000;

/** How long to wait before trying again: what TMDB asks for, within reason, plus a little spread so calls don't all return at once. */
function retryWait(res: Response, retry: number): number {
  const asked = Number(res.headers.get('retry-after')) * 1000;
  return Math.min(asked > 0 ? asked : RETRY_WAITS_MS[retry], MAX_RETRY_WAIT_MS) + Math.random() * 250;
}

/**
 * Fetches a TMDB path (e.g. "/movie/603", params without the key), cached for
 * `ttl` seconds in the edge cache (not D1: raw responses run to hundreds of KB
 * and filled the database once crawlers found every page).
 */
export async function tmdb<T>(path: string, params: Record<string, string | number> = {}, ttl = 60 * 60 * 24): Promise<T> {
  const query = tmdbQuery(params);
  return edgeCached(`tmdb:${path}?${query}`, ttl, async () => {
    const key = apiKey();
    if (!key) throw new UpstreamError('TMDB_API_KEY is not set, so lookups are switched off.', 503);
    // v4 read tokens are JWTs ("eyJ…") and go in a header; v3 keys go in the query string.
    const bearer = key.startsWith('eyJ');
    if (!bearer) query.set('api_key', key);
    let res: Response;
    for (let retry = 0; ; retry++) {
      countLookup('tmdb');
      try {
        res = await fetch(`${baseUrl()}${path}?${query}`, {
          headers: { accept: 'application/json', ...(bearer ? { authorization: `Bearer ${key}` } : {}) },
          signal: AbortSignal.timeout(10_000),
        });
      } catch (err) {
        console.error('TMDB request failed', path, err);
        throw new UpstreamError('TMDB could not be reached. Please try again.', 502);
      }
      if (res.status !== 429 || retry >= RETRY_WAITS_MS.length) break;
      await res.body?.cancel();
      await new Promise((done) => setTimeout(done, retryWait(res, retry)));
    }
    if (res.status === 404) throw new UpstreamError('Not found on TMDB.', 404);
    if (res.status === 401) throw new UpstreamError('TMDB rejected the API key (TMDB_API_KEY).', 503);
    if (!res.ok) throw new UpstreamError(`TMDB answered ${res.status}. Please try again.`, 502);
    return (await res.json()) as T;
  });
}

export function image(path: string | null | undefined, size: 'w92' | 'w185' | 'w342' | 'w500' | 'h632' | 'w780' | 'w1280' | 'original'): string | null {
  return path ? `${imageBase()}/${size}${path}` : null;
}

/* ---------- Response shapes (only the fields we use) ---------- */

export interface TmdbSearchItem {
  id: number;
  media_type: 'movie' | 'tv' | 'person' | string;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  overview?: string;
  poster_path?: string | null;
  popularity?: number;
  /** Movies and shows. */
  genre_ids?: number[];
  /** People only. */
  profile_path?: string | null;
  known_for?: { title?: string; name?: string }[];
}
export interface TmdbSearch {
  page: number;
  total_pages: number;
  total_results: number;
  results: TmdbSearchItem[];
}

export interface TmdbCredit {
  id: number;
  name: string;
  character?: string;
  profile_path?: string | null;
  order?: number;
  known_for_department?: string;
}
export interface TmdbAggregateCredit extends Omit<TmdbCredit, 'character'> {
  roles?: { character: string; episode_count: number }[];
  total_episode_count?: number;
}

export interface TmdbExternalIds {
  imdb_id?: string | null;
  wikidata_id?: string | null;
}

export interface TmdbMovie {
  id: number;
  title: string;
  original_title?: string;
  overview?: string;
  tagline?: string;
  release_date?: string;
  runtime?: number | null;
  status?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  imdb_id?: string | null;
  genres?: { id: number; name: string }[];
  credits?: { cast: TmdbCredit[] };
  external_ids?: TmdbExternalIds;
}

export interface TmdbSeasonSummary {
  season_number: number;
  name: string;
  episode_count: number;
  air_date?: string | null;
  poster_path?: string | null;
}
export interface TmdbTv {
  id: number;
  name: string;
  overview?: string;
  first_air_date?: string;
  last_air_date?: string;
  status?: string;
  in_production?: boolean;
  number_of_episodes?: number;
  number_of_seasons?: number;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: { id: number; name: string }[];
  seasons?: TmdbSeasonSummary[];
  aggregate_credits?: { cast: TmdbAggregateCredit[] };
  external_ids?: TmdbExternalIds;
}

export interface TmdbEpisodeSummary {
  episode_number: number;
  season_number: number;
  name: string;
  air_date?: string | null;
  overview?: string;
  still_path?: string | null;
  runtime?: number | null;
}
export interface TmdbSeason {
  id: number;
  season_number: number;
  name: string;
  overview?: string;
  air_date?: string | null;
  poster_path?: string | null;
  episodes?: TmdbEpisodeSummary[];
  aggregate_credits?: { cast: TmdbAggregateCredit[] };
}
export interface TmdbEpisode extends TmdbEpisodeSummary {
  credits?: { cast: TmdbCredit[]; guest_stars: TmdbCredit[] };
}

export interface TmdbPerson {
  id: number;
  name: string;
  birthday?: string | null;
  deathday?: string | null;
  profile_path?: string | null;
  imdb_id?: string | null;
  external_ids?: TmdbExternalIds;
}

/** /movie/{id}/watch/providers and /tv/{id}/watch/providers (JustWatch data), keyed by country code. */
export interface TmdbWatchProvider {
  provider_id: number;
  provider_name: string;
  logo_path?: string | null;
  display_priority?: number;
}
export interface TmdbWatchRegion {
  link?: string;
  flatrate?: TmdbWatchProvider[];
  free?: TmdbWatchProvider[];
  ads?: TmdbWatchProvider[];
  rent?: TmdbWatchProvider[];
  buy?: TmdbWatchProvider[];
}
export interface TmdbWatchProviders {
  id: number;
  results?: Record<string, TmdbWatchRegion>;
}
