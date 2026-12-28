/**
 * Builds what the website and the JSON API show for a search, movie, TV
 * show, season or episode. Both the pages and /api/v1/* call these, so the
 * Android app and the site always agree. The shapes below are the API
 * contract: add fields freely, but don't rename or remove them.
 */
import { waitUntil } from 'cloudflare:workers';
import { site } from '../config/site';
import { savedTallies, saveTitle } from './lists';
import { genreSlugs, tallyGenres, type GenreCount } from '../config/genres';
import { NO_FILTERS, hasFilters, inDeadRange, inYearRange, type Filters } from './filters';
import { accentFor, type Accent } from './accent';
import { titleCommunity, type Community } from './community';
import { inDemand } from './demand';
import { slugify } from './http';
import { lifeOf, personRecords, type Life, type LifeStatus, type PersonRecord } from './people';
import type { PersonResult } from './person';
import {
  image,
  tmdb,
  type TmdbAggregateCredit,
  type TmdbCredit,
  type TmdbEpisode,
  type TmdbMovie,
  type TmdbSearch,
  type TmdbSeason,
  type TmdbTv,
} from './tmdb';
import { throughYears, type ThroughYears } from './through-years';
import { wikipediaVia } from './wikidata';
import { watchProviders, type WatchInfo } from './watch';

export type TitleKind = 'movie' | 'tv' | 'season' | 'episode';

export interface Links {
  tmdb: string | null;
  imdb: string | null;
  wikipedia: string | null;
  wikidata: string | null;
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  /** TV: how many episodes they appear in (whole show or this season). */
  episodeCount: number | null;
  /** Billing position, 0 first. */
  order: number;
  /** Episode pages: regular cast or guest star. */
  guest: boolean;
  status: LifeStatus;
  born: string | null;
  died: string | null;
  age: number | null;
  ageApproximate: boolean;
  /** How exact the dates are: day, month or year (a year-only date is stored as YYYY-01-01). */
  bornPrecision: 'day' | 'month' | 'year' | null;
  diedPrecision: 'day' | 'month' | 'year' | null;
  /** Best available photo: TMDB profile, else Wikimedia Commons. */
  photo: { small: string; large: string; source: 'tmdb' | 'wikimedia' } | null;
  links: Links;
}

export interface CastStats {
  total: number;
  alive: number;
  dead: number;
  unknown: number;
  /** Share of the cast whose status is known that has died, 0–100. Null when nobody's status is known. */
  percentDead: number | null;
  /** One-line verdict, e.g. "Mostly alive". */
  verdict: string;
  /** Tone for coloring: alive, dead, mixed or unknown. */
  tone: 'alive' | 'dead' | 'mixed' | 'unknown';
}

export interface LastSurvivor {
  id: number;
  name: string;
  character: string;
  age: number | null;
  scope: 'cast' | 'main';
}

export interface TitlePage {
  kind: TitleKind;
  /** TMDB id of the movie or show. */
  id: number;
  title: string;
  /** Season or episode name, e.g. "Season 3" or "S3 E5 · The One With…". */
  subtitle: string | null;
  /** Site path of this page, e.g. "/tv/1668-friends/season/3". */
  path: string;
  /** For seasons and episodes: the show they belong to. */
  show: { id: number; title: string; path: string } | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  overview: string;
  poster: string | null;
  backdrop: string | null;
  /** The same header image at 1280px wide: the link preview image (og:image). */
  backdropLarge: string | null;
  /** TMDB's genre names, e.g. "Action & Adventure". */
  genres: string[];
  /** TMDB genre ids (map to the filterable genres with /api/v1/genres). */
  genreIds: number[];
  /** Movies: release date. Episodes: air date. */
  released: string | null;
  /** TV: first and last year aired (end null while still running). */
  years: { start: number | null; end: number | null; running: boolean } | null;
  status: string | null;
  runtimeMinutes: number | null;
  episodeCount: number | null;
  seasonCount: number | null;
  /** Human summary line, e.g. "Ran 1994–2004 · 236 episodes · 10 seasons". */
  summary: string;
  links: Links;
  stats: CastStats;
  /** Stats for the top-billed 10, when the cast is longer than that. */
  mainCastStats: CastStats | null;
  /** Most recent death in the cast. */
  latestDeath: { id: number; name: string; died: string; diedPrecision: 'day' | 'month' | 'year' | null; age: number | null } | null;
  /**
   * The one cast member still alive when at least two others on record have
   * died ("cast"), or the same within the top-billed 10 ("main"). Null otherwise.
   */
  lastSurvivor: LastSurvivor | null;
  /** Ages at the release and how many were still alive 10, 25 and 50 years on. Null for seasons, episodes, recent titles and casts with few dates. */
  throughYears: ThroughYears | null;
  cast: CastMember[];
  /** Cast size before any cap (whole series lists are capped at site.maxSeriesCast). */
  castTotal: number;
  seasons: { number: number; name: string; episodeCount: number; airDate: string | null; poster: string | null; path: string }[];
  episodes: { number: number; name: string; airDate: string | null; still: string | null; path: string }[];
  warnings: string[];
  /** ISO time this page's cast status was checked. */
  checkedAt: string;
  /** Page accent colors from the poster (src/lib/accent.ts). Set by the page functions. */
  accent?: Accent | null;
  /** Followers and recent views of the movie or show (for seasons and episodes: the show). */
  community?: Community;
  /**
   * Where to watch the movie or show in `watch.region` (JustWatch data via
   * TMDB; seasons and episodes use the show's). Null when nothing is listed
   * there; absent when the caller didn't ask for a country.
   */
  watch?: WatchInfo | null;
}

export interface SearchResult {
  kind: 'movie' | 'tv';
  id: number;
  title: string;
  year: number | null;
  overview: string;
  poster: string | null;
  path: string;
  /** Genre slugs (src/config/genres.ts). */
  genres: string[];
  /** The saved cast tally, when the title has been looked up before; null otherwise. */
  tally: SearchTally | null;
}

export interface SearchTally {
  castTotal: number;
  alive: number;
  dead: number;
  unknown: number;
  percentDead: number | null;
  /** ISO time the cast was last checked. */
  checkedAt: string;
}

export interface SearchPage {
  query: string;
  /** First TMDB results page read (20 results each, before filters). */
  page: number;
  /** The TMDB page to ask for next (`?page=`), or null at the end. Filtered searches can read several pages at once. */
  nextPage: number | null;
  /** How many TMDB pages this response read (1 without filters; up to site.search.maxPages with). */
  scannedPages: number;
  totalPages: number;
  totalResults: number;
  hasMore: boolean;
  /** The filters applied to `results` (people are never filtered). */
  filters: Filters;
  /** Movies and shows read but left out by the filters. */
  hidden: number;
  /** Genres among the movies and shows read that match the other filters (the genre filter aside), most first. */
  genres: GenreCount[];
  /** Movies and TV shows. */
  results: SearchResult[];
  /** People on the same results page (same shape as /people/search), so the main search finds actors too. */
  people: PersonResult[];
}

const yearOf = (date: string | null | undefined) => (date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null);
const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

export const moviePath = (id: number, title: string) => `/movie/${id}-${slugify(title)}`;
export const tvPath = (id: number, title: string) => `/tv/${id}-${slugify(title)}`;

/* ---------- Search ---------- */

/**
 * TMDB multi-search. Without filters this is one TMDB results page (20).
 * With filters, TMDB pages are read from `page` on until at least
 * `site.search.minResults` movies and shows match or `site.search.maxPages`
 * pages have been read (TMDB's search can't filter by genre itself); ask for
 * `nextPage` to carry on. `genres` counts the genres among the results read
 * (ignoring the genre filter), so a picker only offers genres that have
 * results. The cast range (deadMin/deadMax) only matches titles looked up
 * before (`tally` set). People come from the first page read and are never filtered.
 */
export async function search(query: string, page = 1, filters: Filters = NO_FILTERS): Promise<SearchPage> {
  const q = query.trim().slice(0, 100);
  if (!q) return { query: q, page: 1, nextPage: null, scannedPages: 0, totalPages: 0, totalResults: 0, hasMore: false, filters, hidden: 0, genres: [], results: [], people: [] };
  const filtered = hasFilters(filters);
  const others = (r: SearchResult) =>
    (!filters.kind || r.kind === filters.kind) && inYearRange(filters, r.year) && inDeadRange(filters, r.tally?.percentDead);
  const found: SearchResult[] = [];
  let people: PersonResult[] = [];
  let data: TmdbSearch | null = null;
  let p = page;
  let scanned = 0;
  do {
    data = await tmdb<TmdbSearch>('/search/multi', { query: q, page: p, include_adult: 'false' }, site.cache.search);
    const onPage = data.results
      .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
      .map((r): SearchResult => {
        const kind = r.media_type as 'movie' | 'tv';
        const title = (r.title ?? r.name ?? 'Untitled').trim();
        return {
          kind,
          id: r.id,
          title,
          year: yearOf(kind === 'movie' ? r.release_date : r.first_air_date),
          overview: r.overview ?? '',
          poster: image(r.poster_path, 'w185'),
          path: kind === 'movie' ? moviePath(r.id, title) : tvPath(r.id, title),
          genres: genreSlugs(kind, r.genre_ids),
          tally: null,
        };
      });
    try {
      const saved = await savedTallies(onPage.map((r) => `${r.kind}:${r.id}`));
      for (const r of onPage) {
        const t = saved.get(`${r.kind}:${r.id}`);
        if (t) r.tally = { castTotal: t.castTotal, alive: t.alive, dead: t.dead, unknown: t.unknown, percentDead: t.percentDead, checkedAt: t.checkedAt };
      }
    } catch (err) {
      console.error('search: saved tallies failed', err);
    }
    found.push(...onPage);
    if (scanned === 0) {
      people = data.results
        .filter((r) => r.media_type === 'person' && r.name)
        .map((r) => ({
          id: r.id,
          name: r.name!,
          photo: image(r.profile_path, 'w185'),
          knownFor: (r.known_for ?? []).map((k) => k.title ?? k.name ?? '').filter(Boolean).slice(0, 3),
          path: `/person/${r.id}-${slugify(r.name!)}`,
        }));
    }
    scanned++;
    p = data.page + 1;
  } while (
    filtered &&
    p <= data.total_pages &&
    scanned < site.search.maxPages &&
    found.filter((r) => others(r) && (!filters.genre || r.genres.includes(filters.genre))).length < site.search.minResults
  );
  const matchOthers = filtered ? found.filter(others) : found;
  const results = filters.genre ? matchOthers.filter((r) => r.genres.includes(filters.genre!)) : matchOthers;
  const nextPage = p <= data.total_pages ? p : null;
  return {
    query: q,
    page: data.page - scanned + 1,
    nextPage,
    scannedPages: scanned,
    totalPages: data.total_pages,
    totalResults: data.total_results,
    hasMore: nextPage !== null,
    filters,
    hidden: found.length - results.length,
    genres: tallyGenres(matchOthers.map((r) => r.genres), filters.genre),
    results,
    people,
  };
}

/* ---------- Cast ---------- */

interface RawCredit {
  id: number;
  name: string;
  character: string;
  episodeCount: number | null;
  order: number;
  guest: boolean;
  profilePath: string | null;
}

const fromCredit = (c: TmdbCredit, guest = false): RawCredit => ({
  id: c.id,
  name: c.name,
  character: c.character?.trim() ?? '',
  episodeCount: null,
  order: c.order ?? 999,
  guest,
  profilePath: c.profile_path ?? null,
});

const fromAggregate = (c: TmdbAggregateCredit): RawCredit => ({
  id: c.id,
  name: c.name,
  character: (c.roles ?? [])
    .map((r) => r.character?.trim())
    .filter(Boolean)
    .join(' / '),
  episodeCount: c.total_episode_count ?? null,
  order: c.order ?? 999,
  guest: false,
  profilePath: c.profile_path ?? null,
});

/** Removes repeat entries for the same person (they can be billed twice), keeping the first. */
function dedupe(list: RawCredit[]): RawCredit[] {
  const seen = new Map<number, RawCredit>();
  for (const c of list) {
    const prev = seen.get(c.id);
    if (!prev) seen.set(c.id, { ...c });
    else if (c.character && !prev.character.includes(c.character)) prev.character = [prev.character, c.character].filter(Boolean).join(' / ');
  }
  return [...seen.values()];
}

function member(c: RawCredit, r: PersonRecord | undefined, life: Life): CastMember {
  const tmdbPhoto = c.profilePath ? { small: image(c.profilePath, 'w185')!, large: image(c.profilePath, 'h632')!, source: 'tmdb' as const } : null;
  const commons = r?.commonsImage ? { small: r.commonsImage, large: r.commonsImage.replace(/\?width=\d+$/, '?width=800'), source: 'wikimedia' as const } : null;
  return {
    id: c.id,
    name: c.name,
    character: c.character,
    episodeCount: c.episodeCount,
    order: c.order,
    guest: c.guest,
    status: life.status,
    born: life.born,
    died: life.died,
    age: life.age,
    ageApproximate: life.approximate,
    bornPrecision: life.bornPrecision,
    diedPrecision: life.diedPrecision,
    photo: tmdbPhoto ?? commons,
    links: {
      tmdb: `https://www.themoviedb.org/person/${c.id}`,
      imdb: r?.imdb ? `https://www.imdb.com/name/${r.imdb}/` : null,
      wikipedia: r?.wikipedia ?? wikipediaVia(r?.wikidata),
      wikidata: r?.wikidata ? `https://www.wikidata.org/wiki/${r.wikidata}` : null,
    },
  };
}

export function statsFor(cast: Pick<CastMember, 'status'>[]): CastStats {
  const alive = cast.filter((c) => c.status === 'alive').length;
  const dead = cast.filter((c) => c.status === 'dead').length;
  const unknown = cast.length - alive - dead;
  const known = alive + dead;
  const percentDead = known ? Math.round((dead / known) * 100) : null;
  let verdict: string;
  let tone: CastStats['tone'];
  if (percentDead === null) [verdict, tone] = ['No records found for this cast', 'unknown'];
  else if (dead === 0) [verdict, tone] = [known === 1 ? 'Still with us' : 'Everyone is still with us', 'alive'];
  else if (alive === 0) [verdict, tone] = [known === 1 ? 'Has passed away' : 'The whole cast has passed away', 'dead'];
  else if (percentDead >= 75) [verdict, tone] = ['Mostly gone', 'dead'];
  else if (percentDead > 55) [verdict, tone] = ['More gone than here', 'dead'];
  else if (percentDead >= 45) [verdict, tone] = ['About half and half', 'mixed'];
  else if (percentDead >= 25) [verdict, tone] = ['Mostly alive', 'alive'];
  else [verdict, tone] = ['Nearly everyone is still here', 'alive'];
  return { total: cast.length, alive, dead, unknown, percentDead, verdict, tone };
}

/**
 * `wanted` (src/lib/demand.ts): save what's looked up about people in D1; otherwise only in the edge
 * cache, under `key`, and recently expired records will do. `waitMs`: how long to wait for Wikidata.
 */
async function buildCast(raw: RawCredit[], warnings: string[], key: string, wanted: Wanted, waitMs?: number) {
  const list = dedupe(raw);
  const records = await personRecords(
    list.map((c) => c.id),
    warnings,
    (await wanted) ? { waitMs } : { edgeKey: key, reuse: true, waitMs },
  );
  const cast = list.map((c) => {
    const r = records.get(c.id);
    return member(c, r, lifeOf(r));
  });
  const stats = statsFor(cast);
  const main = cast.filter((c) => !c.guest).slice(0, 10);
  const mainCastStats = cast.length > 10 && main.length ? statsFor(main) : null;
  const latest = cast.filter((c) => c.died).sort((a, b) => (b.died! > a.died! ? 1 : -1))[0];
  const latestDeath = latest ? { id: latest.id, name: latest.name, died: latest.died!, diedPrecision: latest.diedPrecision, age: latest.age } : null;
  const lastSurvivor = survivorOf(cast, stats, 'cast') ?? (mainCastStats ? survivorOf(main, mainCastStats, 'main') : null);
  return { cast, stats, mainCastStats, latestDeath, lastSurvivor };
}

/** The only one left: exactly one alive and at least two dead among those on record. */
export function survivorOf(cast: CastMember[], stats: CastStats, scope: LastSurvivor['scope']): LastSurvivor | null {
  if (stats.alive !== 1 || stats.dead < 2) return null;
  const c = cast.find((m) => m.status === 'alive')!;
  return { id: c.id, name: c.name, character: c.character, age: c.age, scope };
}

/**
 * Adds the accent, follower counts and, when a country is given, where to
 * watch (none of it part of the saved or cached title). Without `extras`
 * (share images, embeds, text pages) the page is left as it is.
 */
async function enrich(page: TitlePage, region?: string, extras = true): Promise<TitlePage> {
  if (!extras) return page;
  const kind = page.kind === 'movie' ? 'movie' : 'tv';
  const [accent, community, watch] = await Promise.all([
    accentFor(page.poster?.replace(/\/w\d+\//, '/w92/')),
    titleCommunity(kind, page.id),
    region ? watchProviders(kind, page.id, region) : undefined,
  ]);
  return { ...page, accent, community, ...(region ? { watch } : {}) };
}

/** Whether to keep what's looked up (src/lib/demand.ts): may still be loading, so it runs next to the TMDB call. */
type Wanted = boolean | Promise<boolean>;

/** Saves the page for the lists and sitemap after the response is sent, if it's wanted (src/lib/lists.ts). */
function remember(page: TitlePage, wanted: boolean): TitlePage {
  try {
    waitUntil(saveTitle(page, { wanted }));
  } catch {
    // No request context (e.g. a script): skip saving.
  }
  return page;
}

/* ---------- Movies ---------- */

/** `region`: also look up where to watch it in that country (src/lib/watch.ts). */
export async function moviePage(id: number, region?: string, extras = true): Promise<TitlePage> {
  const wanted = inDemand('movie', id);
  return enrich(remember(await buildMovie(id, wanted, site.wikidataWaitMs), await wanted), region, extras);
}

export async function buildMovie(id: number, wanted: Wanted = true, waitMs?: number): Promise<TitlePage> {
  const m = await tmdb<TmdbMovie>(`/movie/${id}`, { append_to_response: 'credits,external_ids' }, site.cache.title);
  const warnings: string[] = [];
  const { cast, stats, mainCastStats, latestDeath, lastSurvivor } = await buildCast((m.credits?.cast ?? []).map((c) => fromCredit(c)), warnings, `movie:${id}`, wanted, waitMs);
  const year = yearOf(m.release_date);
  const imdb = m.imdb_id || m.external_ids?.imdb_id || null;
  const qid = m.external_ids?.wikidata_id || null;
  const summary = [
    year ? (m.status && m.status !== 'Released' ? `${m.status} · ${year}` : `Released in ${year}`) : (m.status ?? 'Release date unknown'),
    m.runtime ? `${m.runtime} min` : null,
    plural(cast.length, 'cast member'),
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    kind: 'movie',
    id: m.id,
    title: m.title,
    subtitle: null,
    path: moviePath(m.id, m.title),
    show: null,
    seasonNumber: null,
    episodeNumber: null,
    overview: m.overview ?? '',
    poster: image(m.poster_path, 'w342'),
    backdrop: image(m.backdrop_path, 'w780'),
    backdropLarge: image(m.backdrop_path, 'w1280'),
    genres: (m.genres ?? []).map((g) => g.name),
    genreIds: (m.genres ?? []).map((g) => g.id),
    released: m.release_date || null,
    years: null,
    status: m.status ?? null,
    runtimeMinutes: m.runtime ?? null,
    episodeCount: null,
    seasonCount: null,
    summary,
    links: {
      tmdb: `https://www.themoviedb.org/movie/${m.id}`,
      imdb: imdb ? `https://www.imdb.com/title/${imdb}/` : null,
      wikipedia: wikipediaVia(qid),
      wikidata: qid ? `https://www.wikidata.org/wiki/${qid}` : null,
    },
    stats,
    mainCastStats,
    latestDeath,
    lastSurvivor,
    throughYears: throughYears({ kind: 'movie', released: m.release_date || null, cast }),
    cast,
    castTotal: cast.length,
    seasons: [],
    episodes: [],
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

/* ---------- TV ---------- */

function showYears(t: TmdbTv) {
  const start = yearOf(t.first_air_date);
  const running = Boolean(t.in_production) || t.status === 'Returning Series';
  return { start, end: running ? null : yearOf(t.last_air_date), running };
}

function yearsText(y: { start: number | null; end: number | null; running: boolean }) {
  if (!y.start) return null;
  if (y.running) return `Running since ${y.start}`;
  if (!y.end || y.end === y.start) return `Aired in ${y.start}`;
  return `Ran ${y.start}–${y.end}`;
}

async function getTv(id: number) {
  return tmdb<TmdbTv>(`/tv/${id}`, { append_to_response: 'aggregate_credits,external_ids' }, site.cache.title);
}

function tvLinks(t: TmdbTv): Links {
  const imdb = t.external_ids?.imdb_id || null;
  const qid = t.external_ids?.wikidata_id || null;
  return {
    tmdb: `https://www.themoviedb.org/tv/${t.id}`,
    imdb: imdb ? `https://www.imdb.com/title/${imdb}/` : null,
    wikipedia: wikipediaVia(qid),
    wikidata: qid ? `https://www.wikidata.org/wiki/${qid}` : null,
  };
}

const seasonList = (t: TmdbTv, base: string) =>
  (t.seasons ?? [])
    .filter((s) => s.episode_count > 0)
    .map((s) => ({
      number: s.season_number,
      name: s.name,
      episodeCount: s.episode_count,
      airDate: s.air_date ?? null,
      poster: image(s.poster_path, 'w185'),
      path: `${base}/season/${s.season_number}`,
    }));

export async function tvPage(id: number, region?: string, extras = true): Promise<TitlePage> {
  const wanted = inDemand('tv', id);
  return enrich(remember(await buildTv(id, wanted, site.wikidataWaitMs), await wanted), region, extras);
}

export async function buildTv(id: number, wanted: Wanted = true, waitMs?: number): Promise<TitlePage> {
  const t = await getTv(id);
  const warnings: string[] = [];
  const all = (t.aggregate_credits?.cast ?? []).map(fromAggregate);
  const capped = all.slice(0, site.maxSeriesCast);
  const { cast, stats, mainCastStats, latestDeath, lastSurvivor } = await buildCast(capped, warnings, `tv:${id}`, wanted, waitMs);
  const years = showYears(t);
  const base = tvPath(t.id, t.name);
  const summary = [
    yearsText(years),
    t.number_of_episodes ? plural(t.number_of_episodes, 'episode') : null,
    t.number_of_seasons ? plural(t.number_of_seasons, 'season') : null,
    plural(all.length, 'cast member'),
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    kind: 'tv',
    id: t.id,
    title: t.name,
    subtitle: null,
    path: base,
    show: null,
    seasonNumber: null,
    episodeNumber: null,
    overview: t.overview ?? '',
    poster: image(t.poster_path, 'w342'),
    backdrop: image(t.backdrop_path, 'w780'),
    backdropLarge: image(t.backdrop_path, 'w1280'),
    genres: (t.genres ?? []).map((g) => g.name),
    genreIds: (t.genres ?? []).map((g) => g.id),
    released: t.first_air_date || null,
    years,
    status: t.status ?? null,
    runtimeMinutes: null,
    episodeCount: t.number_of_episodes ?? null,
    seasonCount: t.number_of_seasons ?? null,
    summary,
    links: tvLinks(t),
    stats,
    mainCastStats,
    latestDeath,
    lastSurvivor,
    throughYears: throughYears({ kind: 'tv', released: t.first_air_date || null, cast }),
    cast,
    castTotal: all.length,
    seasons: seasonList(t, base),
    episodes: [],
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

export async function seasonPage(id: number, seasonNumber: number, region?: string, extras = true): Promise<TitlePage> {
  return enrich(await buildSeason(id, seasonNumber), region, extras);
}

async function buildSeason(id: number, seasonNumber: number): Promise<TitlePage> {
  const wanted = inDemand('tv', id);
  const [t, s] = await Promise.all([
    getTv(id),
    tmdb<TmdbSeason>(`/tv/${id}/season/${seasonNumber}`, { append_to_response: 'aggregate_credits' }, site.cache.title),
  ]);
  const warnings: string[] = [];
  const all = (s.aggregate_credits?.cast ?? []).map(fromAggregate);
  const { cast, stats, mainCastStats, latestDeath, lastSurvivor } = await buildCast(all.slice(0, site.maxSeriesCast), warnings, `tv:${id}:${seasonNumber}`, wanted, site.wikidataWaitMs);
  const base = tvPath(t.id, t.name);
  const path = `${base}/season/${s.season_number}`;
  const episodes = (s.episodes ?? []).map((e) => ({
    number: e.episode_number,
    name: e.name,
    airDate: e.air_date ?? null,
    still: image(e.still_path, 'w185'),
    path: `${path}/episode/${e.episode_number}`,
  }));
  const year = yearOf(s.air_date);
  return {
    kind: 'season',
    id: t.id,
    title: t.name,
    subtitle: s.name,
    path,
    show: { id: t.id, title: t.name, path: base },
    seasonNumber: s.season_number,
    episodeNumber: null,
    overview: s.overview || t.overview || '',
    poster: image(s.poster_path ?? t.poster_path, 'w342'),
    backdrop: image(t.backdrop_path, 'w780'),
    backdropLarge: image(t.backdrop_path, 'w1280'),
    genres: (t.genres ?? []).map((g) => g.name),
    genreIds: (t.genres ?? []).map((g) => g.id),
    released: s.air_date ?? null,
    years: null,
    status: null,
    runtimeMinutes: null,
    episodeCount: episodes.length,
    seasonCount: null,
    summary: [year ? `Aired in ${year}` : null, plural(episodes.length, 'episode'), plural(all.length, 'cast member')].filter(Boolean).join(' · '),
    links: { ...tvLinks(t), tmdb: `https://www.themoviedb.org/tv/${t.id}/season/${s.season_number}` },
    stats,
    mainCastStats,
    latestDeath,
    lastSurvivor,
    throughYears: null,
    cast,
    castTotal: all.length,
    seasons: seasonList(t, base),
    episodes,
    warnings,
    checkedAt: new Date().toISOString(),
  };
}

export async function episodePage(id: number, seasonNumber: number, episodeNumber: number, region?: string, extras = true): Promise<TitlePage> {
  return enrich(await buildEpisode(id, seasonNumber, episodeNumber), region, extras);
}

async function buildEpisode(id: number, seasonNumber: number, episodeNumber: number): Promise<TitlePage> {
  const wanted = inDemand('tv', id);
  const [t, e] = await Promise.all([
    getTv(id),
    tmdb<TmdbEpisode>(`/tv/${id}/season/${seasonNumber}/episode/${episodeNumber}`, { append_to_response: 'credits' }, site.cache.title),
  ]);
  const warnings: string[] = [];
  const raw = [
    ...(e.credits?.cast ?? []).map((c) => fromCredit(c)),
    ...(e.credits?.guest_stars ?? []).map((c) => ({ ...fromCredit(c, true), order: 1000 + (c.order ?? 0) })),
  ];
  const { cast, stats, mainCastStats, latestDeath, lastSurvivor } = await buildCast(raw, warnings, `tv:${id}:${seasonNumber}:${episodeNumber}`, wanted, site.wikidataWaitMs);
  const base = tvPath(t.id, t.name);
  const year = yearOf(e.air_date);
  return {
    kind: 'episode',
    id: t.id,
    title: t.name,
    subtitle: `S${e.season_number} E${e.episode_number} · ${e.name}`,
    path: `${base}/season/${e.season_number}/episode/${e.episode_number}`,
    show: { id: t.id, title: t.name, path: base },
    seasonNumber: e.season_number,
    episodeNumber: e.episode_number,
    overview: e.overview || '',
    poster: image(t.poster_path, 'w342'),
    backdrop: image(e.still_path ?? t.backdrop_path, 'w780'),
    backdropLarge: image(e.still_path ?? t.backdrop_path, 'w1280'),
    genres: (t.genres ?? []).map((g) => g.name),
    genreIds: (t.genres ?? []).map((g) => g.id),
    released: e.air_date ?? null,
    years: null,
    status: null,
    runtimeMinutes: e.runtime ?? null,
    episodeCount: null,
    seasonCount: null,
    summary: [year ? `Aired ${e.air_date}` : null, e.runtime ? `${e.runtime} min` : null, plural(cast.length, 'cast member')].filter(Boolean).join(' · '),
    links: { ...tvLinks(t), tmdb: `https://www.themoviedb.org/tv/${t.id}/season/${e.season_number}/episode/${e.episode_number}` },
    stats,
    mainCastStats,
    latestDeath,
    lastSurvivor,
    throughYears: null,
    cast,
    castTotal: cast.length,
    seasons: [],
    episodes: [],
    warnings,
    checkedAt: new Date().toISOString(),
  };
}
