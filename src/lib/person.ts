/**
 * People: search (for adding to picks) and a person's page (status, dates,
 * links and best-known titles). Status uses the same records and rules as
 * cast lists (src/lib/people.ts).
 */
import { accentFor, type Accent } from './accent';
import { genreName, genreSlugs, GENRES } from '../config/genres';
import { inYearRange, pageInfo, type Filters, type PageInfo, type Paging } from './filters';
import { personCommunity, type Community } from './community';
import { slugify } from './http';
import { lifeOf, personRecords, type LifeStatus } from './people';
import { image, tmdb, type TmdbPerson } from './tmdb';
import { moviePath, tvPath, type Links } from './titles';
import { wikipediaVia } from './wikidata';

export interface PersonResult {
  id: number;
  name: string;
  photo: string | null;
  knownFor: string[];
  path: string;
}

export interface PersonCredit {
  kind: 'movie' | 'tv';
  id: number;
  title: string;
  year: number | null;
  character: string;
  poster: string | null;
  path: string;
  /** Full release or first-air date (YYYY-MM-DD), when known. */
  date: string | null;
  /** Genre slugs (src/config/genres.ts). */
  genres: string[];
}

/** A genre in someone's credits, with how many of their movies and shows have it. */
export interface GenreCount {
  slug: string;
  name: string;
  count: number;
}

export type CreditSort = 'popular' | 'newest' | 'oldest';
export const CREDIT_SORTS: CreditSort[] = ['popular', 'newest', 'oldest'];

/** GET /api/v1/person/{id}/credits: their whole filmography, filtered and paged. */
export interface PersonCredits extends PageInfo {
  id: number;
  name: string;
  path: string;
  sort: CreditSort;
  /** Only genre, kind, yearMin and yearMax apply. */
  filters: Filters;
  /** Every genre in their credits (before filters), most credits first. */
  genres: GenreCount[];
  items: PersonCredit[];
}

export interface PersonPage {
  id: number;
  name: string;
  path: string;
  status: LifeStatus;
  born: string | null;
  died: string | null;
  age: number | null;
  ageApproximate: boolean;
  bornPrecision: 'day' | 'month' | 'year' | null;
  diedPrecision: 'day' | 'month' | 'year' | null;
  photo: { small: string; large: string; source: 'tmdb' | 'wikimedia' } | null;
  biography: string;
  links: Links;
  knownFor: PersonCredit[];
  /** Movies and shows they're credited in (not counting appearances as themselves). */
  creditCount: number;
  /** Every genre in their credits, most credits first: filter the whole list with /person/{id}/credits?genre=. */
  genres: GenreCount[];
  /** Up to 4 photos: the main one first (TMDB profiles). */
  photos: { small: string; large: string }[];
  /** Credits released in the last year or coming up (for the interest chart), newest last. */
  recentCredits: PersonCredit[];
  /** Followers, picks, views and a year of interest history (src/lib/community.ts). */
  community: Community;
  /** Page accent colors from the main photo (src/lib/accent.ts). */
  accent: Accent | null;
  warnings: string[];
}

export const personPath = (id: number, name: string) => `/person/${id}-${slugify(name)}`;

interface TmdbPersonSearch {
  results: { id: number; name: string; profile_path?: string | null; known_for?: { title?: string; name?: string }[] }[];
}

export async function searchPeople(query: string): Promise<{ query: string; results: PersonResult[] }> {
  const q = query.trim().slice(0, 100);
  if (!q) return { query: q, results: [] };
  const data = await tmdb<TmdbPersonSearch>('/search/person', { query: q, include_adult: 'false' }, 60 * 60 * 6);
  return {
    query: q,
    results: data.results.slice(0, 20).map((p) => ({
      id: p.id,
      name: p.name,
      photo: image(p.profile_path, 'w185'),
      knownFor: (p.known_for ?? []).map((k) => k.title ?? k.name ?? '').filter(Boolean).slice(0, 3),
      path: personPath(p.id, p.name),
    })),
  };
}

interface TmdbPersonFull extends TmdbPerson {
  biography?: string;
  images?: { profiles?: { file_path: string; vote_average?: number }[] };
  combined_credits?: {
    cast: {
      id: number;
      media_type: string;
      title?: string;
      name?: string;
      character?: string;
      release_date?: string;
      first_air_date?: string;
      poster_path?: string | null;
      genre_ids?: number[];
      vote_count?: number;
      episode_count?: number;
    }[];
  };
}

const getPerson = (id: number) => tmdb<TmdbPersonFull>(`/person/${id}`, { append_to_response: 'external_ids,combined_credits,images' });

/** Movie and show credits, most popular first, once each, without appearances as themselves. */
function creditsOf(p: TmdbPersonFull): PersonCredit[] {
  const seen = new Set<string>();
  return (p.combined_credits?.cast ?? [])
    .filter((c) => (c.media_type === 'movie' || c.media_type === 'tv') && !/^(Self|Himself|Herself)\b/i.test(c.character ?? ''))
    .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))
    .filter((c) => {
      const k = `${c.media_type}:${c.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((c) => {
      const kind = c.media_type as 'movie' | 'tv';
      const title = (c.title ?? c.name ?? 'Untitled').trim();
      const date = kind === 'movie' ? c.release_date : c.first_air_date;
      return {
        kind,
        id: c.id,
        title,
        year: date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null,
        character: c.character?.trim() ?? '',
        poster: image(c.poster_path, 'w185'),
        path: kind === 'movie' ? moviePath(c.id, title) : tvPath(c.id, title),
        date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
        genres: genreSlugs(kind, c.genre_ids),
      };
    });
}

function genreCounts(credits: PersonCredit[]): GenreCount[] {
  const counts = new Map<string, number>();
  for (const c of credits) for (const g of c.genres) counts.set(g, (counts.get(g) ?? 0) + 1);
  const order = new Map(GENRES.map((g, i) => [g.slug, i]));
  return [...counts]
    .sort((a, b) => b[1] - a[1] || order.get(a[0])! - order.get(b[0])!)
    .map(([slug, count]) => ({ slug, name: genreName(slug), count }));
}

/** Their whole filmography, filtered (genre, kind, years) and paged. Same TMDB call as the person page. */
export async function personCredits(id: number, filters: Filters, paging: Paging, sort: CreditSort = 'popular'): Promise<PersonCredits> {
  const p = await getPerson(id);
  const all = creditsOf(p);
  const matching = all.filter(
    (c) => (!filters.kind || c.kind === filters.kind) && (!filters.genre || c.genres.includes(filters.genre)) && inYearRange(filters, c.year),
  );
  if (sort !== 'popular') {
    const key = (c: PersonCredit) => c.date ?? (c.year ? `${c.year}-12-31` : null);
    matching.sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      if (!ka || !kb) return ka ? -1 : kb ? 1 : 0; // undated last either way
      return sort === 'newest' ? (ka < kb ? 1 : ka > kb ? -1 : 0) : ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  }
  return {
    id: p.id,
    name: p.name,
    path: personPath(p.id, p.name),
    sort,
    filters: { ...filters, deadMin: null, deadMax: null },
    genres: genreCounts(all),
    items: matching.slice(paging.offset, paging.offset + paging.limit),
    ...pageInfo(paging, matching.length),
  };
}

export async function personPage(id: number): Promise<PersonPage> {
  const p = await getPerson(id);
  const warnings: string[] = [];
  const record = (await personRecords([id], warnings)).get(id);
  const life = lifeOf(record);
  const credits = creditsOf(p);
  const knownFor = credits.slice(0, 24);
  const yearAgo = new Date(Date.now() - 365 * 86400 * 1000).toISOString().slice(0, 10);
  const recentCredits = credits
    .filter((c) => c.date && c.date >= yearAgo)
    .sort((a, b) => (a.date! < b.date! ? -1 : 1))
    .slice(-6);
  const photos = [
    ...(p.profile_path ? [p.profile_path] : []),
    ...(p.images?.profiles ?? []).sort((a, b) => (b.vote_average ?? 0) - (a.vote_average ?? 0)).map((i) => i.file_path),
  ]
    .filter((f, i, all) => all.indexOf(f) === i)
    .slice(0, 4)
    .map((f) => ({ small: image(f, 'w185')!, large: image(f, 'h632')! }));
  const [community, accent] = await Promise.all([personCommunity(id, credits.slice(0, 90)), accentFor(image(p.profile_path, 'w92'))]);
  const imdb = record?.imdb ?? p.imdb_id ?? p.external_ids?.imdb_id ?? null;
  const qid = record?.wikidata ?? p.external_ids?.wikidata_id ?? null;
  const tmdbPhoto = p.profile_path ? { small: image(p.profile_path, 'w185')!, large: image(p.profile_path, 'h632')!, source: 'tmdb' as const } : null;
  const commons = record?.commonsImage ? { small: record.commonsImage, large: record.commonsImage.replace(/\?width=\d+$/, '?width=800'), source: 'wikimedia' as const } : null;
  return {
    id: p.id,
    name: p.name,
    path: personPath(p.id, p.name),
    status: life.status,
    born: life.born,
    died: life.died,
    age: life.age,
    ageApproximate: life.approximate,
    bornPrecision: life.bornPrecision,
    diedPrecision: life.diedPrecision,
    photo: tmdbPhoto ?? commons,
    biography: (p.biography ?? '').trim(),
    links: {
      tmdb: `https://www.themoviedb.org/person/${p.id}`,
      imdb: imdb ? `https://www.imdb.com/name/${imdb}/` : null,
      wikipedia: record?.wikipedia ?? wikipediaVia(qid),
      wikidata: qid ? `https://www.wikidata.org/wiki/${qid}` : null,
    },
    knownFor,
    creditCount: credits.length,
    genres: genreCounts(credits),
    photos,
    recentCredits,
    community,
    accent,
    warnings,
  };
}
