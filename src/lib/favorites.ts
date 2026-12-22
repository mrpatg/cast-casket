/**
 * Favorites: movies, shows and people a signed-in user saved. Names and
 * images come from TMDB on the server (never from the client).
 */
import { waitUntil } from 'cloudflare:workers';
import { and, desc, eq } from 'drizzle-orm';
import { getDb, schema } from '../db';
import { snapshot } from './community';
import { forgetTally } from './tally-key';
import { lifeOf, personRecords, type LifeStatus } from './people';
import { personPath } from './person';
import { image, tmdb, UpstreamError, type TmdbMovie, type TmdbPerson, type TmdbTv } from './tmdb';
import { moviePage, moviePath, tvPage, tvPath } from './titles';

export const FAVORITE_KINDS = ['movie', 'tv', 'person'] as const;
export type FavoriteKind = (typeof FAVORITE_KINDS)[number];
export const isFavoriteKind = (v: unknown): v is FavoriteKind => typeof v === 'string' && (FAVORITE_KINDS as readonly string[]).includes(v);

export interface Favorite {
  kind: FavoriteKind;
  id: number;
  name: string;
  image: string | null;
  path: string;
  addedAt: string;
  /** People only: alive, dead or unknown, and dates. */
  status?: LifeStatus;
  born?: string | null;
  died?: string | null;
  age?: number | null;
}

const { favorite } = schema;
export const MAX_FAVORITES = 500;

export async function listFavorites(userId: string, withStatus = true): Promise<Favorite[]> {
  const rows = await getDb().select().from(favorite).where(eq(favorite.userId, userId)).orderBy(desc(favorite.createdAt)).all();
  const people = rows.filter((r) => r.kind === 'person').map((r) => r.tmdbId);
  const records = withStatus && people.length ? await personRecords(people, []) : new Map();
  return rows.map((r) => {
    const base: Favorite = { kind: r.kind as FavoriteKind, id: r.tmdbId, name: r.name, image: r.image, path: r.path ?? '/', addedAt: r.createdAt.toISOString() };
    if (r.kind !== 'person' || !withStatus) return base;
    const life = lifeOf(records.get(r.tmdbId));
    return { ...base, status: life.status, born: life.born, died: life.died, age: life.age };
  });
}

export async function addFavorite(userId: string, kind: FavoriteKind, id: number): Promise<Favorite> {
  const db = getDb();
  const count = (await db.select({ k: favorite.tmdbId }).from(favorite).where(eq(favorite.userId, userId)).all()).length;
  if (count >= MAX_FAVORITES) throw new UpstreamError(`You can keep up to ${MAX_FAVORITES} favorites.`, 400);
  let name: string;
  let img: string | null;
  let path: string;
  if (kind === 'movie') {
    const m = await tmdb<TmdbMovie>(`/movie/${id}`, { append_to_response: 'credits,external_ids' });
    [name, img, path] = [m.title, image(m.poster_path, 'w185'), moviePath(m.id, m.title)];
  } else if (kind === 'tv') {
    const t = await tmdb<TmdbTv>(`/tv/${id}`, { append_to_response: 'aggregate_credits,external_ids' });
    [name, img, path] = [t.name, image(t.poster_path, 'w185'), tvPath(t.id, t.name)];
  } else {
    const p = await tmdb<TmdbPerson>(`/person/${id}`, { append_to_response: 'external_ids' });
    [name, img, path] = [p.name, image(p.profile_path, 'w185'), personPath(p.id, p.name)];
  }
  const row = { userId, kind, tmdbId: id, name, image: img, path };
  await db.insert(favorite).values(row).onConflictDoNothing();
  await forgetTally(userId);
  snapshot(kind, [id]);
  if (kind !== 'person') waitUntil(saveFollowed(kind, id));
  return { kind, id, name, image: img, path, addedAt: new Date().toISOString() };
}

/** A followed title is wanted (src/lib/demand.ts), so looking it up saves it: the tally and lists have it right away. */
async function saveFollowed(kind: 'movie' | 'tv', id: number): Promise<void> {
  try {
    await (kind === 'movie' ? moviePage(id, undefined, false) : tvPage(id, undefined, false));
  } catch (err) {
    console.error('saving a followed title failed', kind, id, err);
  }
}

export async function removeFavorite(userId: string, kind: FavoriteKind, id: number): Promise<boolean> {
  const res = await getDb()
    .delete(favorite)
    .where(and(eq(favorite.userId, userId), eq(favorite.kind, kind), eq(favorite.tmdbId, id)))
    .run();
  await forgetTally(userId);
  snapshot(kind, [id]);
  return (res.meta?.changes ?? 0) > 0;
}
