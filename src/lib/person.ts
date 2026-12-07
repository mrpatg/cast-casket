/**
 * People: search (for adding to picks) and a person's page (status, dates,
 * links and best-known titles). Status uses the same records and rules as
 * cast lists (src/lib/people.ts).
 */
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
      vote_count?: number;
      episode_count?: number;
    }[];
  };
}

export async function personPage(id: number): Promise<PersonPage> {
  const p = await tmdb<TmdbPersonFull>(`/person/${id}`, { append_to_response: 'external_ids,combined_credits' });
  const warnings: string[] = [];
  const record = (await personRecords([id], warnings)).get(id);
  const life = lifeOf(record);
  const seen = new Set<string>();
  const knownFor: PersonCredit[] = (p.combined_credits?.cast ?? [])
    .filter((c) => (c.media_type === 'movie' || c.media_type === 'tv') && !/^(Self|Himself|Herself)\b/i.test(c.character ?? ''))
    .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))
    .filter((c) => {
      const k = `${c.media_type}:${c.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 24)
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
      };
    });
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
    warnings,
  };
}
