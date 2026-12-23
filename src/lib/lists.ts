/**
 * Saved lookups and the list pages built from them (/lists/*, the home page
 * sections, the sitemap and /api/v1/lists/*).
 *
 * A movie or show page that's wanted (src/lib/demand.ts) is saved with its cast tally
 * (table `title`), and everyone in it on record as dead goes in `death`
 * with the titles they were in (`death_credit`). Saving never throws and
 * runs after the response (waitUntil), so it never slows a page down.
 */
import { and, desc, asc, eq, gte, inArray, isNotNull, like, lte, or, sql, type SQL } from 'drizzle-orm';
import { getDb, schema } from '../db';
import { GENRES, genre, genreCountsOf, genreIds, genreSlugs, type Genre, type GenreCount } from '../config/genres';
import { NO_FILTERS, type Filters } from './filters';
import type { TitlePage } from './titles';
import { slugify } from './http';
import { site } from '../config/site';
import { latestPlausibleDeath } from './people';
import { cached, edgeCached, readCacheSeconds, setMany } from './cache';

const { title, death, deathCredit, personIndex } = schema;

/** An unchanged title is saved again at most this often (seconds): each save writes about 30 rows, and crawlers open every title. */
const RESAVE_AFTER = 24 * 60 * 60;
/** A title whose cast tally, name or poster changed is saved again after this many seconds. */
const RESAVE_CHANGED_AFTER = 60 * 60;
/** People already in the sitemap index get a new date at most this often, unless their name or status changed. */
const REINDEX_AFTER = 7 * 24 * 60 * 60;

export interface ListTitle {
  kind: 'movie' | 'tv';
  id: number;
  title: string;
  path: string;
  year: number | null;
  endYear: number | null;
  poster: string | null;
  /** Genre slugs (src/config/genres.ts); empty until the title's genres are known. */
  genres: string[];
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
    description: 'Titles at least 20 years old where every cast member on record is still alive (at least 5 of them).',
  },
} as const;
export type ListName = keyof typeof LISTS;
export const isListName = (v: string | undefined): v is ListName => !!v && v in LISTS;

const now = () => Math.floor(Date.now() / 1000);

/**
 * Saves a movie or show page's tally and its dead cast members. Seasons and
 * episodes aren't saved. With `wanted: false` (few real views, src/lib/demand.ts)
 * a new title is left out, and a saved one is only updated when it changed.
 * `force` (the scheduled jobs) always saves.
 */
export async function saveTitle(page: TitlePage, opts: { force?: boolean; wanted?: boolean } = {}): Promise<void> {
  if (page.kind !== 'movie' && page.kind !== 'tv') return;
  try {
    const db = getDb();
    const key = `${page.kind}:${page.id}`;
    const t = now();
    const prev = await db.select().from(title).where(eq(title.key, key)).get();
    const wanted = opts.wanted ?? true;
    if (!opts.force) {
      if (prev ? t - prev.checkedAt < RESAVE_CHANGED_AFTER : !wanted) return;
      // Same cast, but fewer people known: this lookup was cut short (Wikidata down, or a long cast
      // checked a few at a time in each data center). Keep the fuller tally.
      if (prev && page.stats.total === prev.castTotal && page.stats.alive + page.stats.dead < prev.alive + prev.dead) return;
    }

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
      genreIds: page.genreIds ? encodeGenreIds(page.genreIds) : null,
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
    const { checkedAt: _checked, ...content } = update;
    const changed = !prev || (Object.keys(content) as (keyof typeof content)[]).some((k) => content[k] !== prev[k]);
    if (prev && !opts.force && !changed && (!wanted || t - prev.checkedAt < RESAVE_AFTER)) return;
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
        // The same people come back with every title they were in: write only what's new.
        const differs = or(...(Object.keys(set) as (keyof typeof set)[]).map((k) => sql`${death[k]} is not ${set[k]}`));
        return db.insert(death).values(d).onConflictDoUpdate({ target: death.personId, set, setWhere: differs });
      }),
      ...dead.map((c) => db.insert(deathCredit).values({ personId: c.id, titleKey: key, character: c.character || null }).onConflictDoNothing()),
      ...indexPeople(page, t),
    ] as unknown as Parameters<typeof db.batch>[0]);
  } catch (err) {
    console.error('saving title failed', page.kind, page.id, err);
  }
}

/**
 * Upserts for the people sitemap (person_index): the top-billed cast whose
 * status is known, up to site.sitemap.peoplePerTitle, 20 rows a statement
 * (D1 allows 100 bound values per statement). People already there with the
 * same name and status are left alone until REINDEX_AFTER.
 */
function indexPeople(page: TitlePage, t: number) {
  const db = getDb();
  const seen = new Set<number>();
  const rows = page.cast
    .filter((c) => (c.status === 'alive' || c.status === 'dead') && c.name && !seen.has(c.id) && seen.add(c.id))
    .slice(0, site.sitemap.peoplePerTitle)
    .map((c) => ({ personId: c.id, name: c.name, status: c.status, checkedAt: t }));
  const out = [];
  for (let i = 0; i < rows.length; i += 20) {
    out.push(
      db
        .insert(personIndex)
        .values(rows.slice(i, i + 20))
        .onConflictDoUpdate({
          target: personIndex.personId,
          set: { name: sql`excluded.name`, status: sql`excluded.status`, checkedAt: sql`excluded.checked_at` },
          setWhere: sql`${personIndex.name} is not excluded.name or ${personIndex.status} is not excluded.status or ${personIndex.checkedAt} <= excluded.checked_at - ${REINDEX_AFTER}`,
        }),
    );
  }
  return out;
}

type TitleRow = typeof title.$inferSelect;

/** [18, 35] → "|18|35|"; no genres → "|" (known to have none, unlike null). */
const encodeGenreIds = (ids: number[]) => (ids.length ? `|${ids.join('|')}|` : '|');
/** "|18|35|" → [18, 35]. */
export const parseGenreIds = (v: string | null) => (v ? v.split('|').filter(Boolean).map(Number) : []);

const toListTitle = (r: TitleRow): ListTitle => ({
  kind: r.kind as 'movie' | 'tv',
  id: r.tmdbId,
  title: r.name,
  path: r.path,
  year: r.startYear,
  endYear: r.endYear,
  poster: r.poster,
  genres: genreSlugs(r.kind as 'movie' | 'tv', parseGenreIds(r.genreIds)),
  castTotal: r.castTotal,
  alive: r.alive,
  dead: r.dead,
  unknown: r.unknown,
  percentDead: r.percentDead,
  latestDeath: r.latestDeathId && r.latestDeathName && r.latestDeathDate ? { id: r.latestDeathId, name: r.latestDeathName, died: r.latestDeathDate } : null,
  lastSurvivor: r.lastSurvivorId && r.lastSurvivorName ? { id: r.lastSurvivorId, name: r.lastSurvivorName } : null,
  checkedAt: new Date(r.checkedAt * 1000).toISOString(),
});

/** What every list takes: filters (src/lib/filters.ts) and a page of results. */
export interface ListQuery {
  filters?: Filters;
  limit?: number;
  offset?: number;
  /** Only the page of items: no total or genre counts (the home page sections). */
  itemsOnly?: boolean;
}
export interface ListResult<T> {
  items: T[];
  /** Set when the total or the genre counts couldn't be worked out (a query failed); such results aren't cached. */
  partial?: boolean;
  /** Genres among everything matching the other filters (not the genre one), most first: what a genre picker should offer. */
  genres: GenreCount[];
  /** Matches across all pages. */
  total: number;
}

/** Does the saved title have this genre? */
const hasGenre = (g: Genre) => or(...genreIds(g).map((id) => like(title.genreIds, `%|${id}|%`)))!;

/** One row: how many rows have each genre (`has` says whether a row has it). */
const genreColumns = (has: (g: Genre) => SQL) =>
  // Each needs its own alias: D1 names columns by their SQL text, and genres with the same shape would collide.
  Object.fromEntries(GENRES.map((g, i) => [g.slug, sql<number>`coalesce(sum(case when ${has(g)} then 1 else 0 end), 0)`.as(`genre_${i}`)]));

const genreRow = (row: Record<string, unknown> | undefined, keep: string | null) =>
  genreCountsOf(new Map(GENRES.map((g) => [g.slug, Number(row?.[g.slug] ?? 0)])), keep);

/** SQL conditions for the filters on saved titles. */
function titleConditions(f: Filters): SQL[] {
  const c: SQL[] = [];
  if (f.kind) c.push(eq(title.kind, f.kind));
  const g = genre(f.genre);
  if (g) c.push(hasGenre(g));
  if (f.deadMin !== null) c.push(gte(title.percentDead, f.deadMin));
  if (f.deadMax !== null) c.push(lte(title.percentDead, f.deadMax));
  if (f.yearMin !== null) c.push(gte(title.startYear, f.yearMin));
  if (f.yearMax !== null) c.push(lte(title.startYear, f.yearMax));
  return c;
}

/** The last list query failure, for the owner (site report check "lists"); kept a week. */
export const LIST_ERROR_KEY = 'diag:list-error';
export interface ListError {
  at: string;
  list: string;
  /** Which query failed: "batch" (items and total at once), "items", "count" or "genres". */
  step: string;
  message: string;
}

const errorText = (err: unknown): string => {
  const e = err as { message?: string; cause?: { message?: string } } | null;
  const cause = e?.cause?.message ?? (e?.cause ? String(e.cause) : '');
  return [e?.message ?? String(err), cause].filter(Boolean).join(' / ').slice(0, 500);
};

async function noteListError(list: string, step: string, err: unknown): Promise<void> {
  const message = errorText(err);
  console.error('list query failed', list, step, message);
  await setMany([{ key: LIST_ERROR_KEY, value: { at: new Date().toISOString(), list, step, message } satisfies ListError, ttl: 7 * 86400 }]);
}

/**
 * A list's queries: the page of items and the total in one D1 batch (if it
 * fails, each runs on its own, so a bad count can't empty the list: only the
 * items are required), and the genre counts, which scan every matching row,
 * kept in D1 for `site.cache.listGenres` (shared by every page of the list and
 * every data center). `itemsOnly` skips the total and genres. Every failure is
 * logged and kept for the owner's site report; a result missing its total or
 * genres is `partial`.
 */
async function listQueries<A, B, C>(
  list: string,
  q: ListQuery,
  queries: { batch: () => Promise<[A, B]>; items: () => Promise<A>; count: () => Promise<B>; genres: () => Promise<C>; genresKey: string },
): Promise<{ items: A; count: B | null; genres: C | null; partial: boolean }> {
  if (q.itemsOnly) return { items: await queries.items(), count: null, genres: null, partial: false };
  // READ_CACHE_SECONDS=0 (tests) turns this cache off too.
  const genresP = (readCacheSeconds() ? cached(`list-genres:${list}:${queries.genresKey}`, site.cache.listGenres, queries.genres) : queries.genres()).then(
    (v) => ({ ok: true as const, v }),
    (err: unknown) => ({ ok: false as const, err }),
  );
  let items: A;
  let count: B | null = null;
  try {
    [items, count] = await queries.batch();
  } catch (err) {
    await noteListError(list, 'batch', err);
    const [a, b] = await Promise.allSettled([queries.items(), queries.count()]);
    if (b.status === 'rejected') await noteListError(list, 'count', b.reason);
    if (a.status === 'rejected') {
      await noteListError(list, 'items', a.reason);
      throw a.reason;
    }
    items = a.value;
    count = b.status === 'fulfilled' ? b.value : null;
  }
  const g = await genresP;
  if (!g.ok) await noteListError(list, 'genres', g.err);
  const genres = g.ok ? g.v : null;
  return { items, count, genres, partial: count === null || genres === null };
}

/** Filters as a stable cache key part (genre left out when `withGenre` is false). */
const filtersKey = (f: Filters, withGenre = true) =>
  JSON.stringify(Object.entries(withGenre ? f : { ...f, genre: null }).filter(([, v]) => v !== null && v !== undefined).sort(([a], [b]) => a.localeCompare(b)));

/** One page of saved titles plus the total count, in one round trip. */
async function pagedTitles(list: string, base: SQL[], order: SQL[], q: ListQuery, defaultLimit: number): Promise<ListResult<ListTitle>> {
  const db = getDb();
  const f = q.filters ?? NO_FILTERS;
  const where = and(...base, ...titleConditions(f));
  const itemsQ = () => db.select().from(title).where(where).orderBy(...order).limit(q.limit ?? defaultLimit).offset(q.offset ?? 0);
  const countQ = () => db.select({ n: sql<number>`count(*)` }).from(title).where(where);
  // Genres among everything the other filters match, so a picker only offers genres that have results.
  const genresQ = () => db.select(genreColumns(hasGenre)).from(title).where(and(...base, ...titleConditions({ ...f, genre: null })));
  const r = await listQueries(list, q, {
    batch: () => db.batch([itemsQ(), countQ()]),
    items: () => itemsQ().all(),
    count: () => countQ().all(),
    genres: () => genresQ().all(),
    genresKey: filtersKey(f, false),
  });
  const shown = (q.offset ?? 0) + r.items.length;
  return {
    items: r.items.map(toListTitle),
    total: r.count ? Number(r.count[0]?.n ?? 0) : shown,
    genres: genreRow(r.genres?.[0], f.genre),
    ...(r.partial && { partial: true }),
  };
}

/** Titles whose latest cast death is most recent. */
export function recentLosses(q: ListQuery = {}): Promise<ListResult<ListTitle>> {
  return pagedTitles('recent-losses', [lte(title.latestDeathDate, latestPlausibleDeath())], [desc(title.latestDeathDate), desc(title.castTotal), asc(title.key)], q, 30);
}

/** Highest share of the cast dead, among titles with at least 8 cast members whose status is known. */
export function mostGone(q: ListQuery = {}): Promise<ListResult<ListTitle>> {
  return pagedTitles('most-gone', [isNotNull(title.percentDead), gte(sql`${title.alive} + ${title.dead}`, 8)], [desc(title.percentDead), desc(title.dead), asc(title.key)], q, 30);
}

/** Titles with exactly one cast member left alive, most of the cast gone first. */
export function lastOneStanding(q: ListQuery = {}): Promise<ListResult<ListTitle>> {
  return pagedTitles('last-one-standing', [isNotNull(title.lastSurvivorId)], [desc(title.dead), asc(title.startYear), asc(title.key)], q, 30);
}

/** Titles at least 20 years old with nobody on record as dead (at least 5 known alive). */
export function stillHere(q: ListQuery = {}): Promise<ListResult<ListTitle>> {
  const cutoff = new Date().getUTCFullYear() - 20;
  return pagedTitles('still-here', [eq(title.dead, 0), gte(title.alive, 5), lte(title.startYear, cutoff)], [asc(title.startYear), desc(title.alive), asc(title.key)], q, 30);
}

/**
 * People who died most recently (within the last two years), with the saved
 * titles they were in. Of the filters only `genre` and `kind` apply: someone
 * matches when they were in a saved title of that genre or kind.
 */
export async function recentDeaths(q: ListQuery = {}): Promise<ListResult<ListDeath>> {
  const db = getDb();
  const f = q.filters ?? NO_FILTERS;
  const since = new Date(Date.now() - 2 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  /** They were in a saved title matching these conditions. */
  const inTitle = (conds: SQL[]) =>
    sql`exists (select 1 from ${deathCredit} inner join ${title} on ${title.key} = ${deathCredit.titleKey} where ${deathCredit.personId} = ${death.personId} and ${and(...conds)})`;
  const titleConds = titleConditions({ ...NO_FILTERS, genre: f.genre, kind: f.kind });
  const recent = and(gte(death.died, since), lte(death.died, latestPlausibleDeath()))!;
  const where = and(recent, ...(titleConds.length ? [inTitle(titleConds)] : []));
  const kindConds = titleConditions({ ...NO_FILTERS, kind: f.kind });
  const peopleQ = () => db.select().from(death).where(where).orderBy(desc(death.died), asc(death.name)).limit(q.limit ?? 40).offset(q.offset ?? 0);
  const countQ = () => db.select({ n: sql<number>`count(*)` }).from(death).where(where);
  const genresQ = () => db.select(genreColumns((g) => inTitle([...kindConds, hasGenre(g)]))).from(death).where(recent);
  const r = await listQueries('recent-deaths', q, {
    batch: () => db.batch([peopleQ(), countQ()]),
    items: () => peopleQ().all(),
    count: () => countQ().all(),
    genres: () => genresQ().all(),
    // The two-year window moves daily.
    genresKey: `${since}:${filtersKey({ ...NO_FILTERS, kind: f.kind })}`,
  });
  const people = r.items;
  const total = r.count ? Number(r.count[0]?.n ?? 0) : (q.offset ?? 0) + people.length;
  const genres = genreRow(r.genres?.[0], f.genre);
  const partial = r.partial ? { partial: true as const } : {};
  if (!people.length) return { items: [], total, genres, ...partial };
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
  const items = people.map((p): ListDeath => {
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
  return { items, total, genres, ...partial };
}

/** Which filters each list takes (recent-deaths: genre and kind only). */
export const listFilters = (name: ListName): (keyof Filters)[] =>
  name === 'recent-deaths' ? ['genre', 'kind'] : ['genre', 'kind', 'deadMin', 'deadMax', 'yearMin', 'yearMax'];

/**
 * A list as every visitor sees it, from the edge cache for `readCacheSeconds()`
 * (lists change at most a few times an hour). Partial results aren't kept.
 */
export function list(name: 'recent-deaths', q?: ListQuery): Promise<ListResult<ListDeath>>;
export function list(name: Exclude<ListName, 'recent-deaths'>, q?: ListQuery): Promise<ListResult<ListTitle>>;
export function list(name: ListName, q?: ListQuery): Promise<ListResult<ListTitle> | ListResult<ListDeath>>;
export function list(name: ListName, q: ListQuery = {}): Promise<ListResult<ListTitle> | ListResult<ListDeath>> {
  const f = q.filters ?? NO_FILTERS;
  const key = `list:${name}:${filtersKey(f)}:${q.limit ?? ''}:${q.offset ?? 0}:${q.itemsOnly ? 'items' : 'all'}`;
  return edgeCached(key, readCacheSeconds(), () => listUncached(name, q), (r) => !r.partial);
}

function listUncached(name: ListName, q: ListQuery): Promise<ListResult<ListTitle> | ListResult<ListDeath>> {
  switch (name) {
    case 'recent-losses':
      return recentLosses(q);
    case 'recent-deaths':
      return recentDeaths(q);
    case 'most-gone':
      return mostGone(q);
    case 'last-one-standing':
      return lastOneStanding(q);
    case 'still-here':
      return stillHere(q);
  }
}

/** Saved tallies for these titles (search results), keyed "kind:id". */
export async function savedTallies(keys: string[]): Promise<Map<string, ListTitle>> {
  if (!keys.length) return new Map();
  const rows = await getDb().select().from(title).where(inArray(title.key, keys.slice(0, 90))).all();
  return new Map(rows.map((r) => [r.key, toListTitle(r)]));
}

/** Saved titles whose genres aren't known yet (filled in by the scheduled job). */
export async function titlesMissingGenres(limit: number): Promise<{ kind: string; tmdbId: number }[]> {
  return getDb().select({ kind: title.kind, tmdbId: title.tmdbId }).from(title).where(sql`${title.genreIds} is null`).orderBy(desc(title.castTotal)).limit(limit).all();
}

export async function setGenres(kind: string, tmdbId: number, ids: number[]): Promise<void> {
  await getDb()
    .update(title)
    .set({ genreIds: encodeGenreIds(ids) })
    .where(eq(title.key, `${kind}:${tmdbId}`));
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
