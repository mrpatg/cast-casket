/**
 * Saved lookups and the list pages built from them (/lists/*, the home page
 * sections, the sitemap and /api/v1/lists/*).
 *
 * Every movie or show page that's looked up is saved with its cast tally
 * (table `title`), and everyone in it on record as dead goes in `death`
 * with the titles they were in (`death_credit`). Saving never throws and
 * runs after the response (waitUntil), so it never slows a page down.
 */
import { and, desc, asc, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { getDb, schema } from '../db';
import type { TitlePage } from './titles';
import { slugify } from './http';

const { title, death, deathCredit } = schema;

/** A title is saved again at most this often (seconds). */
const RESAVE_AFTER = 60 * 60;

export interface ListTitle {
  kind: 'movie' | 'tv';
  id: number;
  title: string;
  path: string;
  year: number | null;
  endYear: number | null;
  poster: string | null;
  castTotal: number;
  alive: number;
  dead: number;
  unknown: number;
  percentDead: number | null;
  latestDeath: { id: number; name: string; died: string } | null;
  /** The only cast member on record still alive, when at least two others have died. */
  lastSurvivor: { id: number; name: string } | null;
  /** ISO time the cast was last checked. */
  checkedAt: string;
}

export interface ListDeath {
  id: number;
  name: string;
  /** Their person page, e.g. /person/5-jane-doe. */
  path: string;
  died: string;
  diedPrecision: 'day' | 'month' | 'year' | null;
  age: number | null;
  photo: string | null;
  wikipedia: string | null;
  /** Up to four saved titles they were in, biggest cast first. */
  titles: { title: string; path: string; character: string | null }[];
  /** Their most recent saved title (latest year; for shows the last year on air). */
  latest: { title: string; path: string; character: string | null; kind: 'movie' | 'tv'; year: number | null } | null;
  /** How many saved movies and shows they were in, all told. */
  credits: { movies: number; shows: number };
}

export const LISTS = {
  'recent-losses': {
    heading: 'Movies and shows that recently lost a cast member',
    short: 'Recently lost a cast member',
    description: 'The movies and TV shows whose cast most recently lost someone, newest first.',
  },
  'recent-deaths': {
    heading: 'Recent cast deaths',
    short: 'Recent cast deaths',
    description: 'Actors and actresses who died recently, and the movies and shows they were in.',
  },
  'most-gone': {
    heading: 'Movies and shows with the most of the cast gone',
    short: 'Most of the cast gone',
    description: 'The titles where the highest share of the cast has died (at least 8 cast members on record).',
  },
  'last-one-standing': {
    heading: 'Last one standing: one cast member left',
    short: 'Last one standing',
    description: 'Movies and shows where everyone on record has died except one cast member.',
  },
  'still-here': {
    heading: "Older movies and shows where everyone's still here",
    short: "Everyone's still here",
    description: 'Titles at least 20 years old where every cast member on record is still alive.',
  },
} as const;
export type ListName = keyof typeof LISTS;
export const isListName = (v: string | undefined): v is ListName => !!v && v in LISTS;

const now = () => Math.floor(Date.now() / 1000);

/** Saves a movie or show page's tally and its dead cast members. Seasons and episodes aren't saved. */
export async function saveTitle(page: TitlePage, opts: { force?: boolean } = {}): Promise<void> {
  if (page.kind !== 'movie' && page.kind !== 'tv') return;
  try {
    const db = getDb();
    const key = `${page.kind}:${page.id}`;
    const t = now();
    const prev = await db.select({ checkedAt: title.checkedAt }).from(title).where(eq(title.key, key)).get();
    if (prev && !opts.force && t - prev.checkedAt < RESAVE_AFTER) return;

    const year = page.years?.start ?? (page.released ? Number(page.released.slice(0, 4)) : null);
    const row = {
      key,
      kind: page.kind,
      tmdbId: page.id,
      name: page.title,
      path: page.path,
      startYear: year,
      endYear: page.years ? page.years.end : null,
      poster: page.poster,
      castTotal: page.stats.total,
      alive: page.stats.alive,
      dead: page.stats.dead,
      unknown: page.stats.unknown,
      percentDead: page.stats.percentDead,
      latestDeathId: page.latestDeath?.id ?? null,
      latestDeathName: page.latestDeath?.name ?? null,
      latestDeathDate: page.latestDeath?.died ?? null,
      lastSurvivorId: page.lastSurvivor?.scope === 'cast' ? page.lastSurvivor.id : null,
      lastSurvivorName: page.lastSurvivor?.scope === 'cast' ? page.lastSurvivor.name : null,
      checkedAt: t,
      firstSeenAt: t,
    };
    const { firstSeenAt: _keep, key: _key, ...update } = row;
    const dead = page.cast.filter((c) => c.status === 'dead' && c.died);
    await db.batch([
      db.insert(title).values(row).onConflictDoUpdate({ target: title.key, set: update }),
      ...dead.map((c) => {
        const d = {
          personId: c.id,
          name: c.name,
          died: c.died!,
          diedPrecision: c.diedPrecision,
          age: c.age,
          photo: c.photo?.small ?? null,
          wikipedia: c.links.wikipedia,
          firstSeenAt: t,
        };
        const { firstSeenAt: _f, personId: _p, ...set } = d;
        return db.insert(death).values(d).onConflictDoUpdate({ target: death.personId, set });
      }),
      ...dead.map((c) => db.insert(deathCredit).values({ personId: c.id, titleKey: key, character: c.character || null }).onConflictDoNothing()),
    ] as unknown as Parameters<typeof db.batch>[0]);
  } catch (err) {
    console.error('saving title failed', page.kind, page.id, err);
  }
}

type TitleRow = typeof title.$inferSelect;

const toListTitle = (r: TitleRow): ListTitle => ({
  kind: r.kind as 'movie' | 'tv',
  id: r.tmdbId,
  title: r.name,
  path: r.path,
  year: r.startYear,
  endYear: r.endYear,
  poster: r.poster,
  castTotal: r.castTotal,
  alive: r.alive,
  dead: r.dead,
  unknown: r.unknown,
  percentDead: r.percentDead,
  latestDeath: r.latestDeathId && r.latestDeathName && r.latestDeathDate ? { id: r.latestDeathId, name: r.latestDeathName, died: r.latestDeathDate } : null,
  lastSurvivor: r.lastSurvivorId && r.lastSurvivorName ? { id: r.lastSurvivorId, name: r.lastSurvivorName } : null,
  checkedAt: new Date(r.checkedAt * 1000).toISOString(),
});

/** Titles whose latest cast death is most recent. */
export async function recentLosses(limit = 30): Promise<ListTitle[]> {
  const rows = await getDb().select().from(title).where(isNotNull(title.latestDeathDate)).orderBy(desc(title.latestDeathDate), desc(title.castTotal)).limit(limit).all();
  return rows.map(toListTitle);
}

/** Highest share of the cast dead, among titles with at least 8 cast members whose status is known. */
export async function mostGone(limit = 30): Promise<ListTitle[]> {
  const rows = await getDb()
    .select()
    .from(title)
    .where(and(isNotNull(title.percentDead), gte(sql`${title.alive} + ${title.dead}`, 8)))
    .orderBy(desc(title.percentDead), desc(title.dead))
    .limit(limit)
    .all();
  return rows.map(toListTitle);
}

/** Titles with exactly one cast member left alive, most of the cast gone first. */
export async function lastOneStanding(limit = 30): Promise<ListTitle[]> {
  const rows = await getDb().select().from(title).where(isNotNull(title.lastSurvivorId)).orderBy(desc(title.dead), asc(title.startYear)).limit(limit).all();
  return rows.map(toListTitle);
}

/** Titles at least 20 years old with nobody on record as dead (at least 5 known alive). */
export async function stillHere(limit = 30): Promise<ListTitle[]> {
  const cutoff = new Date().getUTCFullYear() - 20;
  const rows = await getDb()
    .select()
    .from(title)
    .where(and(eq(title.dead, 0), gte(title.alive, 5), lte(title.startYear, cutoff)))
    .orderBy(asc(title.startYear), desc(title.alive))
    .limit(limit)
    .all();
  return rows.map(toListTitle);
}

/** People who died most recently (within the last two years), with the saved titles they were in. */
export async function recentDeaths(limit = 40): Promise<ListDeath[]> {
  const db = getDb();
  const since = new Date(Date.now() - 2 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const people = await db.select().from(death).where(gte(death.died, since)).orderBy(desc(death.died), asc(death.name)).limit(limit).all();
  if (!people.length) return [];
  const credits = await db
    .select({
      personId: deathCredit.personId,
      character: deathCredit.character,
      name: title.name,
      path: title.path,
      kind: title.kind,
      startYear: title.startYear,
      endYear: title.endYear,
      castTotal: title.castTotal,
    })
    .from(deathCredit)
    .innerJoin(title, eq(title.key, deathCredit.titleKey))
    .where(inArray(
      deathCredit.personId,
      people.map((p) => p.personId),
    ))
    .all();
  const yearOf = (c: (typeof credits)[number]) => c.endYear ?? c.startYear;
  return people.map((p) => {
    const mine = credits.filter((c) => c.personId === p.personId);
    const newest = [...mine].sort((a, b) => (yearOf(b) ?? -1) - (yearOf(a) ?? -1) || b.castTotal - a.castTotal)[0];
    return {
      id: p.personId,
      name: p.name,
      path: `/person/${p.personId}-${slugify(p.name)}`,
      died: p.died,
      diedPrecision: (p.diedPrecision as ListDeath['diedPrecision']) ?? null,
      age: p.age,
      photo: p.photo,
      wikipedia: p.wikipedia,
      titles: [...mine]
        .sort((a, b) => b.castTotal - a.castTotal)
        .slice(0, 4)
        .map((c) => ({ title: c.name, path: c.path, character: c.character })),
      latest: newest
        ? { title: newest.name, path: newest.path, character: newest.character, kind: newest.kind === 'tv' ? 'tv' : 'movie', year: yearOf(newest) }
        : null,
      credits: { movies: mine.filter((c) => c.kind !== 'tv').length, shows: mine.filter((c) => c.kind === 'tv').length },
    };
  });
}

export async function list(name: ListName, limit?: number): Promise<ListTitle[] | ListDeath[]> {
  switch (name) {
    case 'recent-losses':
      return recentLosses(limit);
    case 'recent-deaths':
      return recentDeaths(limit);
    case 'most-gone':
      return mostGone(limit);
    case 'last-one-standing':
      return lastOneStanding(limit);
    case 'still-here':
      return stillHere(limit);
  }
}

/** Every saved title for the sitemap, most recently checked first. */
export async function sitemapTitles(limit = 45_000): Promise<{ path: string; checkedAt: number }[]> {
  return getDb().select({ path: title.path, checkedAt: title.checkedAt }).from(title).orderBy(desc(title.checkedAt)).limit(limit).all();
}

/** Saved titles checked longest ago (for the scheduled refresh). */
export async function stalestTitles(olderThan: number, limit: number): Promise<{ kind: string; tmdbId: number }[]> {
  return getDb()
    .select({ kind: title.kind, tmdbId: title.tmdbId })
    .from(title)
    .where(lte(title.checkedAt, now() - olderThan))
    .orderBy(asc(title.checkedAt))
    .limit(limit)
    .all();
}

/** Which of these "kind:id" keys are already saved. */
export async function savedKeys(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await getDb().select({ key: title.key }).from(title).where(inArray(title.key, keys.slice(0, 90))).all();
  return new Set(rows.map((r) => r.key));
}
