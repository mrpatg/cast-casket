/**
 * Picks: a user's named lineup of up to MAX_PICKS cast members, shared at
 * /picks/<id> like a fantasy draft ("my picks: most of them are still
 * alive"). Status, ages and photos are worked out fresh on every view with
 * the same rules as cast lists. Only the owner can change a list.
 */
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { site } from '../config/site';
import { getDb, schema } from '../db';
import { forgetTally } from './tally-key';
import { snapshot } from './community';
import { lifeOf, personRecords, type LifeStatus } from './people';
import { personPath } from './person';
import { image, tmdb, UpstreamError, type TmdbPerson } from './tmdb';
import { statsFor, type CastStats, type Links } from './titles';
import { wikipediaVia } from './wikidata';

export const MAX_PICKS = 20;
export const MAX_LISTS = 50;

const { pickList, pickItem, pickFollow, user } = schema;

export interface PickPerson {
  id: number;
  name: string;
  /** What they were picked for, e.g. "Sam Malone in Cheers". */
  note: string | null;
  position: number;
  status: LifeStatus;
  born: string | null;
  died: string | null;
  age: number | null;
  ageApproximate: boolean;
  bornPrecision: 'day' | 'month' | 'year' | null;
  diedPrecision: 'day' | 'month' | 'year' | null;
  photo: { small: string; large: string; source: 'tmdb' | 'wikimedia' } | null;
  links: Links;
  path: string;
}

export interface PickListSummary {
  id: string;
  name: string;
  count: number;
  path: string;
  updatedAt: string;
}

/** A list someone else made that the user follows. */
export interface FollowedPickList extends PickListSummary {
  owner: { name: string };
}

export interface PickList {
  id: string;
  name: string;
  note: string | null;
  owner: { name: string };
  /** True when the signed-in user owns this list. */
  mine: boolean;
  path: string;
  shareUrl: string;
  createdAt: string;
  updatedAt: string;
  maxPeople: number;
  /** How many people follow this list (lists can be followed, never picked). */
  followers: number;
  /** True when the signed-in viewer follows it (always false for the owner). */
  following: boolean;
  people: PickPerson[];
  stats: CastStats;
  /** Share line, e.g. "14 of 20 still alive". */
  headline: string;
  warnings: string[];
}

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function newId(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function headlineFor(s: CastStats): string {
  if (!s.total) return 'No picks yet';
  if (s.percentDead === null) return `${s.total} picks, no records yet`;
  if (s.dead === 0) return s.alive === 1 ? 'Still alive' : `All ${s.alive} still alive`;
  if (s.alive === 0) return s.dead === 1 ? 'Gone' : `All ${s.dead} gone`;
  return `${s.alive} of ${s.alive + s.dead} still alive`;
}

/** Status, ages, photos and links for picked people (pick lists and collections), same rules as cast lists. */
export async function peopleWithStatus(
  items: { personId: number; name: string; profilePath: string | null; note: string | null; position: number }[],
  warnings: string[],
): Promise<PickPerson[]> {
  const records = items.length ? await personRecords(items.map((i) => i.personId), warnings) : new Map();
  return items.map((i) => {
    const r = records.get(i.personId);
    const life = lifeOf(r);
    const photo = i.profilePath
      ? { small: image(i.profilePath, 'w185')!, large: image(i.profilePath, 'h632')!, source: 'tmdb' as const }
      : r?.commonsImage
        ? { small: r.commonsImage, large: r.commonsImage.replace(/\?width=\d+$/, '?width=800'), source: 'wikimedia' as const }
        : null;
    return {
      id: i.personId,
      name: i.name,
      note: i.note,
      position: i.position,
      status: life.status,
      born: life.born,
      died: life.died,
      age: life.age,
      ageApproximate: life.approximate,
      bornPrecision: life.bornPrecision,
      diedPrecision: life.diedPrecision,
      photo,
      links: {
        tmdb: `https://www.themoviedb.org/person/${i.personId}`,
        imdb: r?.imdb ? `https://www.imdb.com/name/${r.imdb}/` : null,
        wikipedia: r?.wikipedia ?? wikipediaVia(r?.wikidata),
        wikidata: r?.wikidata ? `https://www.wikidata.org/wiki/${r.wikidata}` : null,
      },
      path: personPath(i.personId, i.name),
    };
  });
}

export async function listsFor(userId: string): Promise<PickListSummary[]> {
  const rows = await getDb()
    .select({ id: pickList.id, name: pickList.name, updatedAt: pickList.updatedAt, count: sql<number>`(SELECT count(*) FROM pick_item WHERE pick_item.list_id = ${pickList.id})` })
    .from(pickList)
    .where(eq(pickList.userId, userId))
    .orderBy(desc(pickList.updatedAt))
    .all();
  return rows.map((r) => ({ id: r.id, name: r.name, count: Number(r.count), path: `/picks/${r.id}`, updatedAt: r.updatedAt.toISOString() }));
}

export async function getPickList(id: string, viewerId: string | null): Promise<PickList> {
  const db = getDb();
  const row = await db
    .select({ list: pickList, ownerName: user.name })
    .from(pickList)
    .innerJoin(user, eq(user.id, pickList.userId))
    .where(eq(pickList.id, id))
    .get();
  if (!row) throw new UpstreamError('No picks with that link.', 404);
  const [items, follow] = await Promise.all([
    db.select().from(pickItem).where(eq(pickItem.listId, id)).orderBy(asc(pickItem.position)).all(),
    db
      .select({
        followers: sql<number>`count(*)`,
        mine: viewerId ? sql<number>`sum(CASE WHEN ${pickFollow.userId} = ${viewerId} THEN 1 ELSE 0 END)` : sql<number>`0`,
      })
      .from(pickFollow)
      .where(eq(pickFollow.listId, id))
      .get(),
  ]);
  const warnings: string[] = [];
  const people = await peopleWithStatus(items, warnings);
  const stats = statsFor(people);
  return {
    id: row.list.id,
    name: row.list.name,
    note: row.list.note,
    owner: { name: row.ownerName },
    mine: viewerId === row.list.userId,
    path: `/picks/${row.list.id}`,
    shareUrl: `${site.url}/picks/${row.list.id}`,
    createdAt: row.list.createdAt.toISOString(),
    updatedAt: row.list.updatedAt.toISOString(),
    maxPeople: MAX_PICKS,
    followers: Number(follow?.followers ?? 0),
    following: Number(follow?.mine ?? 0) > 0,
    people,
    stats,
    headline: headlineFor(stats),
    warnings,
  };
}

async function owned(id: string, userId: string) {
  const row = await getDb().select().from(pickList).where(eq(pickList.id, id)).get();
  if (!row || row.userId !== userId) throw new UpstreamError('No picks with that link.', 404);
  return row;
}

export async function createPickList(userId: string, input: { name?: unknown; note?: unknown }): Promise<string> {
  const name = clean(input.name, 80);
  if (!name) throw new UpstreamError('Give your picks a name.', 400);
  const existing = await listsFor(userId);
  if (existing.length >= MAX_LISTS) throw new UpstreamError(`You can have up to ${MAX_LISTS} pick lists.`, 400);
  const id = newId();
  await getDb()
    .insert(pickList)
    .values({ id, userId, name, note: clean(input.note, 300) || null });
  await forgetTally(userId);
  return id;
}

export async function updatePickList(id: string, userId: string, input: { name?: unknown; note?: unknown }): Promise<void> {
  await owned(id, userId);
  const set: { name?: string; note?: string | null; updatedAt: Date } = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const name = clean(input.name, 80);
    if (!name) throw new UpstreamError('Give your picks a name.', 400);
    set.name = name;
  }
  if (input.note !== undefined) set.note = clean(input.note, 300) || null;
  await getDb().update(pickList).set(set).where(eq(pickList.id, id)).run();
}

export async function deletePickList(id: string, userId: string): Promise<void> {
  await owned(id, userId);
  const db = getDb();
  const people = await db.select({ personId: pickItem.personId }).from(pickItem).where(eq(pickItem.listId, id)).all();
  await db.batch([db.delete(pickItem).where(eq(pickItem.listId, id)), db.delete(pickFollow).where(eq(pickFollow.listId, id)), db.delete(pickList).where(eq(pickList.id, id))]);
  await forgetTally(userId);
  snapshot('person', people.map((p) => p.personId));
}

/** Adds a person (looked up on TMDB, so names can't be made up). Refuses past MAX_PICKS. */
export async function addPick(id: string, userId: string, input: { personId?: unknown; note?: unknown }): Promise<void> {
  await owned(id, userId);
  const personId = Number(input.personId);
  if (!Number.isSafeInteger(personId) || personId <= 0) throw new UpstreamError('Pick a person by their TMDB id.', 400);
  const db = getDb();
  const items = await db.select({ personId: pickItem.personId, position: pickItem.position }).from(pickItem).where(eq(pickItem.listId, id)).all();
  if (items.some((i) => i.personId === personId)) return;
  if (items.length >= MAX_PICKS) throw new UpstreamError(`A lineup holds ${MAX_PICKS} people. Remove someone first.`, 400);
  const p = await tmdb<TmdbPerson>(`/person/${personId}`, { append_to_response: 'external_ids' });
  const position = items.reduce((m, i) => Math.max(m, i.position), -1) + 1;
  await db.batch([
    db.insert(pickItem).values({ listId: id, personId, name: p.name, profilePath: p.profile_path ?? null, note: clean(input.note, 120) || null, position }),
    db.update(pickList).set({ updatedAt: new Date() }).where(eq(pickList.id, id)),
  ]);
  await forgetTally(userId);
  snapshot('person', [personId]);
}

export async function removePick(id: string, userId: string, personId: number): Promise<void> {
  await owned(id, userId);
  const db = getDb();
  await db.batch([
    db.delete(pickItem).where(and(eq(pickItem.listId, id), eq(pickItem.personId, personId))),
    db.update(pickList).set({ updatedAt: new Date() }).where(eq(pickList.id, id)),
  ]);
  await forgetTally(userId);
  snapshot('person', [personId]);
}

/** Sets the order: `order` lists person ids, first to last (people not listed keep their place after them). */
export async function reorderPicks(id: string, userId: string, order: unknown): Promise<void> {
  await owned(id, userId);
  if (!Array.isArray(order)) throw new UpstreamError('Send "order" as a list of person ids.', 400);
  const ids = order.map(Number).filter((n) => Number.isSafeInteger(n));
  const db = getDb();
  const items = await db.select({ personId: pickItem.personId }).from(pickItem).where(eq(pickItem.listId, id)).orderBy(asc(pickItem.position)).all();
  const rest = items.map((i) => i.personId).filter((p) => !ids.includes(p));
  const final = [...ids.filter((p) => items.some((i) => i.personId === p)), ...rest];
  if (!final.length) return;
  await db.batch(final.map((p, position) => db.update(pickItem).set({ position }).where(and(eq(pickItem.listId, id), eq(pickItem.personId, p)))) as unknown as Parameters<typeof db.batch>[0]);
}

/** Which of the user's lists include each of these people (for "already picked" marks on cast cards). */
export async function pickedIn(userId: string, personIds: number[]): Promise<Record<number, string[]>> {
  if (!personIds.length) return {};
  const rows = await getDb()
    .select({ personId: pickItem.personId, listId: pickItem.listId })
    .from(pickItem)
    .innerJoin(pickList, eq(pickList.id, pickItem.listId))
    .where(and(eq(pickList.userId, userId), inArray(pickItem.personId, personIds.slice(0, 90))))
    .all();
  const out: Record<number, string[]> = {};
  for (const r of rows) (out[r.personId] ??= []).push(r.listId);
  return out;
}

/* ---------- Following other people's lists ---------- */

export const MAX_FOLLOWED_LISTS = 200;

/** Lists the user follows, most recently followed first. */
export async function followedLists(userId: string): Promise<FollowedPickList[]> {
  const rows = await getDb()
    .select({
      id: pickList.id,
      name: pickList.name,
      updatedAt: pickList.updatedAt,
      ownerName: user.name,
      count: sql<number>`(SELECT count(*) FROM pick_item WHERE pick_item.list_id = ${pickList.id})`,
    })
    .from(pickFollow)
    .innerJoin(pickList, eq(pickList.id, pickFollow.listId))
    .innerJoin(user, eq(user.id, pickList.userId))
    .where(eq(pickFollow.userId, userId))
    .orderBy(desc(pickFollow.createdAt))
    .all();
  return rows.map((r) => ({ id: r.id, name: r.name, count: Number(r.count), path: `/picks/${r.id}`, updatedAt: r.updatedAt.toISOString(), owner: { name: r.ownerName } }));
}

/** Follows someone else's list. Following your own list is refused; following twice does nothing. */
export async function followPickList(userId: string, id: unknown): Promise<void> {
  const listId = typeof id === 'string' ? id.trim() : '';
  const db = getDb();
  const row = listId ? await db.select({ userId: pickList.userId }).from(pickList).where(eq(pickList.id, listId)).get() : undefined;
  if (!row) throw new UpstreamError('No picks with that link.', 404);
  if (row.userId === userId) throw new UpstreamError("That's your own list.", 400);
  const count = (await db.select({ n: sql<number>`count(*)` }).from(pickFollow).where(eq(pickFollow.userId, userId)).get())?.n ?? 0;
  if (Number(count) >= MAX_FOLLOWED_LISTS) throw new UpstreamError(`You can follow up to ${MAX_FOLLOWED_LISTS} pick lists.`, 400);
  await db.insert(pickFollow).values({ userId, listId }).onConflictDoNothing();
}

export async function unfollowPickList(userId: string, id: string): Promise<boolean> {
  const res = await getDb()
    .delete(pickFollow)
    .where(and(eq(pickFollow.userId, userId), eq(pickFollow.listId, id)))
    .run();
  return (res.meta?.changes ?? 0) > 0;
}
