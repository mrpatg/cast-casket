/**
 * Special collections: owner-curated lineups of people, movies and shows,
 * such as "Holiday classics" or "Cheers: who's still here". They're made
 * and changed only through the owner API (/api/v1/admin/collections, also
 * driven by /admin/collections), and shown at /collections/{slug}, on
 * /collections, on the home page when featured, and in the sitemap.
 *
 * The state is worked out from the row on every read, so nothing has to
 * run for a collection to go live or come down:
 *   draft      not published (only the owner can preview it)
 *   scheduled  published, starts_at still ahead
 *   live       published, started, not yet ended
 *   ended      published, ends_at passed (moves to the archive by itself)
 *   archived   archived by hand
 * Live, ended and archived ones are public (archived ones only if they were
 * published). Featured live collections are pinned to the home page.
 *
 * People get alive/dead status with the same rules as cast lists (one
 * Wikidata query); movies and shows show their saved cast tally (D1 only).
 * Lists, the home page and the sitemap read D1 only.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, gt, or, sql, type SQL } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { getDb, schema } from '../db';
import { headlineFor, peopleWithStatus, type PickPerson } from './picks';
import { image, tmdb, UpstreamError, type TmdbMovie, type TmdbPerson, type TmdbTv } from './tmdb';
import { moviePath, statsFor, tvPath, type CastStats } from './titles';
import { personPath } from './person';
import { savedTallies, type ListTitle } from './lists';
import { slugify } from './http';

const { collection, collectionItem, pickItem, interestDay } = schema;

export type CollectionState = 'draft' | 'scheduled' | 'live' | 'ended' | 'archived';
export type CollectionItemKind = 'person' | 'movie' | 'tv';
export const COLLECTION_STATES: CollectionState[] = ['draft', 'scheduled', 'live', 'ended', 'archived'];
const KINDS: CollectionItemKind[] = ['person', 'movie', 'tv'];

export interface CollectionSummary {
  slug: string;
  name: string;
  description: string | null;
  /** e.g. /collections/holiday-classics */
  path: string;
  url: string;
  state: CollectionState;
  featured: boolean;
  startsAt: string | null;
  endsAt: string | null;
  counts: { people: number; movies: number; shows: number; total: number };
  /** Up to four images (photos and posters) for a card. */
  images: string[];
  updatedAt: string;
}

export interface CollectionTitle {
  kind: 'movie' | 'tv';
  id: number;
  name: string;
  path: string;
  year: number | null;
  poster: string | null;
  note: string | null;
  position: number;
  /** The saved cast tally; null until the title's page has been looked up. */
  tally: ListTitle | null;
}

export interface Collection extends CollectionSummary {
  people: PickPerson[];
  titles: CollectionTitle[];
  /** Alive/dead across the people in the collection. */
  stats: CastStats;
  /** Alive/dead across the casts of its movies and shows (saved tallies only). */
  titleStats: { titles: number; checked: number; alive: number; dead: number; unknown: number; percentDead: number | null };
  /** Share line, e.g. "14 of 20 still alive". */
  headline: string;
  warnings: string[];
}

export interface AdminCollection extends CollectionSummary {
  id: number;
  published: boolean;
  /** True when anyone can see it (live, ended, or archived after being published). */
  public: boolean;
  featureRank: number;
  archivedAt: string | null;
  createdAt: string;
  publishedAt: string | null;
  createdBy: string;
  /** The next scheduled change, if any. */
  nextChange: { change: 'goes-live' | 'ends'; at: string } | null;
  /** Page views (people, not bots). */
  views: { last7d: number; last30d: number };
  /** Things worth fixing, e.g. "Featured, but not live". */
  problems: string[];
}

export interface AdminCollectionDetail extends AdminCollection {
  items: { kind: CollectionItemKind; id: number; name: string; note: string | null; position: number; image: string | null; path: string; year: number | null }[];
}

export interface CollectionsOverview {
  summary: Record<CollectionState, number> & { total: number; featuredLive: number; public: number };
  /** Scheduled starts and ends, soonest first. */
  upcoming: { id: number; slug: string; name: string; change: 'goes-live' | 'ends'; at: string }[];
  limits: { maxItems: number; lookupsPerChange: number; homeMax: number; cacheSeconds: number };
  collections: AdminCollection[];
}

type Row = typeof collection.$inferSelect;
type ItemRow = typeof collectionItem.$inferSelect;

const now = () => Math.floor(Date.now() / 1000);
const iso = (s: number | null) => (s === null ? null : new Date(s * 1000).toISOString());
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const bad = (message: string, status = 400) => new UpstreamError(message, status);

/* ---------- State ---------- */

export function stateOf(r: Pick<Row, 'published' | 'startsAt' | 'endsAt' | 'archivedAt'>, t = now()): CollectionState {
  if (r.archivedAt !== null) return 'archived';
  if (!r.published) return 'draft';
  if (r.startsAt !== null && r.startsAt > t) return 'scheduled';
  if (r.endsAt !== null && r.endsAt <= t) return 'ended';
  return 'live';
}

const isPublic = (r: Row, t = now()) => r.published && ['live', 'ended', 'archived'].includes(stateOf(r, t));

/** SQL for live collections at time t. */
const liveWhere = (t: number): SQL =>
  and(
    eq(collection.published, true),
    isNull(collection.archivedAt),
    or(isNull(collection.startsAt), lte(collection.startsAt, t)),
    or(isNull(collection.endsAt), gt(collection.endsAt, t)),
  )!;

/** SQL for the public archive: published, then archived or ended. */
const archiveWhere = (t: number): SQL => and(eq(collection.published, true), or(isNotNull(collection.archivedAt), lte(collection.endsAt, t)))!;

/* ---------- Reading ---------- */

const itemImage = (i: Pick<ItemRow, 'imagePath'>) => image(i.imagePath, 'w185');
const itemPath = (i: Pick<ItemRow, 'kind' | 'tmdbId' | 'name'>) =>
  i.kind === 'person' ? personPath(i.tmdbId, i.name) : i.kind === 'movie' ? moviePath(i.tmdbId, i.name) : tvPath(i.tmdbId, i.name);

async function itemStats(ids: number[]): Promise<Map<number, { counts: CollectionSummary['counts']; images: string[] }>> {
  const out = new Map<number, { counts: CollectionSummary['counts']; images: string[] }>();
  if (!ids.length) return out;
  const rows = await getDb()
    .select({ collectionId: collectionItem.collectionId, kind: collectionItem.kind, imagePath: collectionItem.imagePath, position: collectionItem.position })
    .from(collectionItem)
    .where(inArray(collectionItem.collectionId, ids.slice(0, 90)))
    .orderBy(asc(collectionItem.position))
    .all();
  for (const id of ids) out.set(id, { counts: { people: 0, movies: 0, shows: 0, total: 0 }, images: [] });
  for (const r of rows) {
    const s = out.get(r.collectionId)!;
    s.counts.total++;
    if (r.kind === 'person') s.counts.people++;
    else if (r.kind === 'movie') s.counts.movies++;
    else s.counts.shows++;
    const img = itemImage(r);
    if (img && s.images.length < 4) s.images.push(img);
  }
  return out;
}

function summaryOf(r: Row, s: { counts: CollectionSummary['counts']; images: string[] } | undefined, t = now()): CollectionSummary {
  return {
    slug: r.slug,
    name: r.name,
    description: r.description,
    path: `/collections/${r.slug}`,
    url: `${site.url}/collections/${r.slug}`,
    state: stateOf(r, t),
    featured: r.featured,
    startsAt: iso(r.startsAt),
    endsAt: iso(r.endsAt),
    counts: s?.counts ?? { people: 0, movies: 0, shows: 0, total: 0 },
    images: s?.images ?? [],
    updatedAt: iso(r.updatedAt)!,
  };
}

async function summaries(rows: Row[]): Promise<CollectionSummary[]> {
  const stats = await itemStats(rows.map((r) => r.id));
  const t = now();
  return rows.map((r) => summaryOf(r, stats.get(r.id), t));
}

export interface CollectionPage {
  view: 'live' | 'archive';
  items: CollectionSummary[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

/** Public list: live collections (featured first) or the archive (most recently ended first). */
export async function listCollections(q: { view?: 'live' | 'archive'; page?: number; limit?: number } = {}): Promise<CollectionPage> {
  const view = q.view === 'archive' ? 'archive' : 'live';
  const limit = Math.min(Math.max(1, Math.floor(q.limit ?? 24)), 100);
  const page = Math.max(1, Math.floor(q.page ?? 1));
  const t = now();
  const where = view === 'live' ? liveWhere(t) : archiveWhere(t);
  const order =
    view === 'live'
      ? [desc(collection.featured), desc(collection.featureRank), desc(sql`coalesce(${collection.startsAt}, ${collection.publishedAt})`), desc(collection.id)]
      : [desc(sql`coalesce(${collection.archivedAt}, ${collection.endsAt})`), desc(collection.id)];
  const db = getDb();
  const [rows, count] = await Promise.all([
    db.select().from(collection).where(where).orderBy(...order).limit(limit).offset((page - 1) * limit).all(),
    db.select({ n: sql<number>`count(*)` }).from(collection).where(where).get(),
  ]);
  const total = Number(count?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return { view, items: await summaries(rows), page, limit, total, totalPages, hasMore: page < totalPages };
}

/** Public collections by slug (for blog post embeds). D1 only. */
export async function collectionSummariesBySlug(slugs: string[]): Promise<Map<string, CollectionSummary>> {
  if (!slugs.length) return new Map();
  const t = now();
  const rows = (await getDb().select().from(collection).where(inArray(collection.slug, slugs.slice(0, 40))).all()).filter((r) => isPublic(r, t));
  return new Map((await summaries(rows)).map((s) => [s.slug, s]));
}

/** Featured live collections for the home page (D1 only). Never throws. */
export async function featuredCollections(limit = site.collections.homeMax): Promise<CollectionSummary[]> {
  try {
    const rows = await getDb()
      .select()
      .from(collection)
      .where(and(liveWhere(now()), eq(collection.featured, true)))
      .orderBy(desc(collection.featureRank), desc(sql`coalesce(${collection.startsAt}, ${collection.publishedAt})`))
      .limit(limit)
      .all();
    return await summaries(rows);
  } catch (err) {
    console.error('featured collections failed', err);
    return [];
  }
}

/** Every public collection for the sitemap. */
export async function sitemapCollections(): Promise<{ path: string; lastmod: string }[]> {
  const t = now();
  const rows = await getDb()
    .select({ slug: collection.slug, updatedAt: collection.updatedAt })
    .from(collection)
    .where(or(liveWhere(t), archiveWhere(t)))
    .orderBy(desc(collection.updatedAt))
    .limit(5000)
    .all();
  return rows.map((r) => ({ path: `/collections/${r.slug}`, lastmod: new Date(r.updatedAt * 1000).toISOString().slice(0, 10) }));
}

/**
 * One collection with everyone's status. Drafts and scheduled ones are 404
 * unless `preview` (the owner). Returns the row id too, for view counting.
 */
export async function getCollection(slug: string, opts: { preview?: boolean } = {}): Promise<Collection & { id: number }> {
  const db = getDb();
  const row = slug ? await db.select().from(collection).where(eq(collection.slug, slug.toLowerCase())).get() : undefined;
  if (!row || (!opts.preview && !isPublic(row))) throw bad('No collection with that link.', 404);
  const items = await db.select().from(collectionItem).where(eq(collectionItem.collectionId, row.id)).orderBy(asc(collectionItem.position)).all();
  const warnings: string[] = [];
  const peopleItems = items.filter((i) => i.kind === 'person');
  const titleItems = items.filter((i) => i.kind !== 'person');
  const [people, tallies] = await Promise.all([
    peopleWithStatus(
      peopleItems.map((i) => ({ personId: i.tmdbId, name: i.name, profilePath: i.imagePath, note: i.note, position: i.position })),
      warnings,
    ),
    savedTallies(titleItems.map((i) => `${i.kind}:${i.tmdbId}`)),
  ]);
  const titles: CollectionTitle[] = titleItems.map((i) => {
    const tally = tallies.get(`${i.kind}:${i.tmdbId}`) ?? null;
    return {
      kind: i.kind as 'movie' | 'tv',
      id: i.tmdbId,
      name: tally?.title ?? i.name,
      path: tally?.path ?? itemPath(i),
      year: tally?.year ?? i.year,
      poster: tally?.poster ?? image(i.imagePath, 'w185'),
      note: i.note,
      position: i.position,
      tally,
    };
  });
  const stats = statsFor(people);
  const checked = titles.filter((x) => x.tally);
  const alive = checked.reduce((a, x) => a + x.tally!.alive, 0);
  const dead = checked.reduce((a, x) => a + x.tally!.dead, 0);
  const titleStats = {
    titles: titles.length,
    checked: checked.length,
    alive,
    dead,
    unknown: checked.reduce((a, x) => a + x.tally!.unknown, 0),
    percentDead: alive + dead ? Math.round((dead / (alive + dead)) * 100) : null,
  };
  const headline = people.length
    ? headlineFor(stats)
    : titleStats.percentDead !== null
      ? `${titleStats.percentDead}% of the cast gone across ${checked.length} ${checked.length === 1 ? 'title' : 'titles'}`
      : titles.length
        ? `${titles.length} ${titles.length === 1 ? 'title' : 'titles'}`
        : 'Nothing here yet';
  const summary = summaryOf(row, {
    counts: { people: people.length, movies: titles.filter((x) => x.kind === 'movie').length, shows: titles.filter((x) => x.kind === 'tv').length, total: items.length },
    images: items.map(itemImage).filter((x): x is string => !!x).slice(0, 4),
  });
  return { id: row.id, ...summary, people, titles, stats, titleStats, headline, warnings };
}

/* ---------- Owner: overview ---------- */

async function viewsFor(ids: number[]): Promise<Map<number, { last7d: number; last30d: number }>> {
  const out = new Map<number, { last7d: number; last30d: number }>();
  if (!ids.length) return out;
  const day = (n: number) => new Date(Date.now() - n * 86400 * 1000).toISOString().slice(0, 10);
  const res = await env.DB.prepare(
    `SELECT tmdb_id AS id, SUM(CASE WHEN day >= ?1 THEN views ELSE 0 END) AS w, SUM(views) AS m
       FROM interest_day WHERE kind = 'collection' AND day >= ?2 GROUP BY tmdb_id`,
  )
    .bind(day(6), day(29))
    .all<{ id: number; w: number; m: number }>();
  for (const r of res.results ?? []) out.set(Number(r.id), { last7d: Number(r.w ?? 0), last30d: Number(r.m ?? 0) });
  return out;
}

function nextChangeOf(r: Row, t: number): AdminCollection['nextChange'] {
  if (r.archivedAt !== null || !r.published) return null;
  if (r.startsAt !== null && r.startsAt > t) return { change: 'goes-live', at: iso(r.startsAt)! };
  if (r.endsAt !== null && r.endsAt > t) return { change: 'ends', at: iso(r.endsAt)! };
  return null;
}

function adminOf(r: Row, s: { counts: CollectionSummary['counts']; images: string[] } | undefined, views: { last7d: number; last30d: number } | undefined, t: number): AdminCollection {
  const summary = summaryOf(r, s, t);
  const problems: string[] = [];
  if (!summary.counts.total) problems.push('Empty: add people, movies or shows.');
  if (r.featured && summary.state !== 'live' && summary.state !== 'scheduled' && summary.state !== 'draft') problems.push('Featured, but no longer live (not on the home page).');
  if (r.published && r.startsAt === null && r.endsAt === null && r.featured) problems.push('Featured with no end date: it stays on the home page until you change it.');
  if (r.endsAt !== null && r.startsAt !== null && r.endsAt <= r.startsAt) problems.push('Ends before it starts.');
  return {
    id: r.id,
    ...summary,
    published: r.published,
    public: isPublic(r, t),
    featureRank: r.featureRank,
    archivedAt: iso(r.archivedAt),
    createdAt: iso(r.createdAt)!,
    publishedAt: iso(r.publishedAt),
    createdBy: r.createdBy,
    nextChange: nextChangeOf(r, t),
    views: views ?? { last7d: 0, last30d: 0 },
    problems,
  };
}

/** Everything the owner needs: counts per state, what changes next, and every collection. */
export async function collectionsOverview(): Promise<CollectionsOverview> {
  const rows = await getDb().select().from(collection).orderBy(desc(collection.updatedAt)).limit(500).all();
  const ids = rows.map((r) => r.id);
  const [stats, views] = await Promise.all([itemStats(ids), viewsFor(ids)]);
  const t = now();
  const all = rows.map((r) => adminOf(r, stats.get(r.id), views.get(r.id), t));
  const order: Record<CollectionState, number> = { live: 0, scheduled: 1, draft: 2, ended: 3, archived: 4 };
  all.sort((a, b) => order[a.state] - order[b.state] || Number(b.featured) - Number(a.featured) || b.featureRank - a.featureRank || (a.updatedAt < b.updatedAt ? 1 : -1));
  const summary = { draft: 0, scheduled: 0, live: 0, ended: 0, archived: 0, total: all.length, featuredLive: 0, public: 0 };
  for (const c of all) {
    summary[c.state]++;
    if (c.state === 'live' && c.featured) summary.featuredLive++;
    if (c.public) summary.public++;
  }
  const upcoming = all
    .filter((c) => c.nextChange)
    .map((c) => ({ id: c.id, slug: c.slug, name: c.name, change: c.nextChange!.change, at: c.nextChange!.at }))
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  return { summary, upcoming, limits: { ...site.collections }, collections: all };
}

/** Counts per state, for the site report (D1 only). */
export async function collectionCounts(): Promise<CollectionsOverview['summary'] & { nextChangeAt: string | null }> {
  const rows = await getDb().select().from(collection).limit(5000).all();
  const t = now();
  const summary = { draft: 0, scheduled: 0, live: 0, ended: 0, archived: 0, total: rows.length, featuredLive: 0, public: 0 };
  let next: number | null = null;
  for (const r of rows) {
    const s = stateOf(r, t);
    summary[s]++;
    if (s === 'live' && r.featured) summary.featuredLive++;
    if (isPublic(r, t)) summary.public++;
    const n = nextChangeOf(r, t);
    const at = n ? Date.parse(n.at) / 1000 : null;
    if (at !== null && (next === null || at < next)) next = at;
  }
  return { ...summary, nextChangeAt: iso(next) };
}

async function rowById(id: number): Promise<Row> {
  const row = Number.isSafeInteger(id) && id > 0 ? await getDb().select().from(collection).where(eq(collection.id, id)).get() : undefined;
  if (!row) throw bad('No such collection.', 404);
  return row;
}

export async function adminCollection(id: number): Promise<AdminCollectionDetail> {
  const row = await rowById(id);
  const [items, stats, views] = await Promise.all([
    getDb().select().from(collectionItem).where(eq(collectionItem.collectionId, id)).orderBy(asc(collectionItem.position)).all(),
    itemStats([id]),
    viewsFor([id]),
  ]);
  return {
    ...adminOf(row, stats.get(id), views.get(id), now()),
    items: items.map((i) => ({ kind: i.kind as CollectionItemKind, id: i.tmdbId, name: i.name, note: i.note, position: i.position, image: itemImage(i), path: itemPath(i), year: i.year })),
  };
}

/* ---------- Owner: changes ---------- */

/** Unix seconds from an ISO date/time or unix seconds; null clears it. Throws on anything else. */
function parseWhen(v: unknown, field: string): number | null {
  if (v === null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return Math.floor(v > 1e12 ? v / 1000 : v);
  if (typeof v === 'string') {
    const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? `${v.trim()}T00:00:00Z` : v.trim());
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  throw bad(`${field} must be an ISO date or time (e.g. 2026-12-01 or 2026-12-01T08:00:00Z), or null.`);
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function freeSlug(base: string, exceptId?: number): Promise<string> {
  const root = (base || 'collection').slice(0, 70);
  const db = getDb();
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? root : `${root}-${n}`;
    const hit = await db.select({ id: collection.id }).from(collection).where(eq(collection.slug, slug)).get();
    if (!hit || hit.id === exceptId) return slug;
  }
  throw bad('Pick another slug: that one is taken.', 409);
}

export interface ItemInput {
  kind: CollectionItemKind;
  id: number;
  note: string | null;
}

/**
 * Reads one item: {"kind": "person", "id": 31, "note": "…"}, or a string
 * such as "movie:603", "person 31 Sam Malone in Cheers" or a TMDB or
 * CastCasket link ("https://www.themoviedb.org/tv/1100-…"). Text after the
 * reference is the note.
 */
export function parseItem(v: unknown): ItemInput {
  if (typeof v === 'string') {
    const m = /^\s*(?:https?:\/\/[^/\s]+)?\/?(person|movie|tv)[/:\s]+(\d+)\S*\s*(.*)$/i.exec(v);
    if (!m) throw bad(`Can't read "${v.slice(0, 60)}": use person:31, movie:603, tv:1100 or a TMDB link.`);
    return { kind: m[1].toLowerCase() as CollectionItemKind, id: Number(m[2]), note: clean(m[3], 120) || null };
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const kind = String(o.kind ?? '').toLowerCase() as CollectionItemKind;
    const id = Number(o.id);
    if (!KINDS.includes(kind)) throw bad('Each item needs "kind": person, movie or tv.');
    if (!Number.isSafeInteger(id) || id <= 0) throw bad('Each item needs "id": its TMDB id.');
    return { kind, id, note: clean(o.note, 120) || null };
  }
  throw bad('Each item is {"kind": "person", "id": 31} or a string like "movie:603".');
}

function parseItems(v: unknown): ItemInput[] {
  const list = typeof v === 'string' ? v.split(/\r?\n/).filter((l) => l.trim()) : v;
  if (!Array.isArray(list)) throw bad('Send "items" as a list.');
  const seen = new Set<string>();
  const out: ItemInput[] = [];
  for (const raw of list) {
    const item = parseItem(raw);
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  if (out.length > site.collections.maxItems) throw bad(`A collection holds up to ${site.collections.maxItems} items.`);
  return out;
}

/** Name, image and year from TMDB, so nothing can be made up. */
async function lookUp(item: ItemInput): Promise<Pick<ItemRow, 'name' | 'imagePath' | 'year'>> {
  try {
    if (item.kind === 'person') {
      const p = await tmdb<TmdbPerson>(`/person/${item.id}`, { append_to_response: 'external_ids' });
      return { name: p.name, imagePath: p.profile_path ?? null, year: null };
    }
    if (item.kind === 'movie') {
      const m = await tmdb<TmdbMovie>(`/movie/${item.id}`, { append_to_response: 'credits,external_ids' }, site.cache.title);
      return { name: m.title, imagePath: m.poster_path ?? null, year: m.release_date ? Number(m.release_date.slice(0, 4)) || null : null };
    }
    const s = await tmdb<TmdbTv>(`/tv/${item.id}`, { append_to_response: 'aggregate_credits,external_ids' }, site.cache.title);
    return { name: s.name, imagePath: s.poster_path ?? null, year: s.first_air_date ? Number(s.first_air_date.slice(0, 4)) || null : null };
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) throw bad(`TMDB has no ${item.kind} ${item.id}.`);
    throw err;
  }
}

/** Builds the full item rows for `items`, reusing what's already stored and looking up only new ones. */
async function buildItems(collectionId: number, items: ItemInput[], existing: ItemRow[]): Promise<ItemRow[]> {
  const have = new Map(existing.map((e) => [`${e.kind}:${e.tmdbId}`, e]));
  const fresh = items.filter((i) => !have.has(`${i.kind}:${i.id}`));
  if (fresh.length > site.collections.lookupsPerChange) throw bad(`Add at most ${site.collections.lookupsPerChange} new items per change (this one adds ${fresh.length}).`);
  const found = await Promise.all(fresh.map(lookUp));
  const looked = new Map(fresh.map((f, i) => [`${f.kind}:${f.id}`, found[i]]));
  const t = now();
  return items.map((i, position) => {
    const key = `${i.kind}:${i.id}`;
    const old = have.get(key);
    const info = old ?? looked.get(key)!;
    return { collectionId, kind: i.kind, tmdbId: i.id, name: info.name, imagePath: info.imagePath, year: info.year, note: i.note, position, addedAt: old?.addedAt ?? t };
  });
}

async function writeItems(collectionId: number, rows: ItemRow[]): Promise<void> {
  const db = getDb();
  const writes = [
    db.delete(collectionItem).where(eq(collectionItem.collectionId, collectionId)),
    ...chunk(rows, 8).map((part) => db.insert(collectionItem).values(part)),
    db.update(collection).set({ updatedAt: now() }).where(eq(collection.id, collectionId)),
  ];
  await db.batch(writes as unknown as Parameters<typeof db.batch>[0]);
}

const chunk = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

interface Fields {
  name?: string;
  slug?: string;
  description?: string | null;
  startsAt?: number | null;
  endsAt?: number | null;
  featured?: boolean;
  featureRank?: number;
}

function readFields(body: Record<string, unknown>): Fields {
  const f: Fields = {};
  if (body.name !== undefined) {
    f.name = clean(body.name, 100);
    if (!f.name) throw bad('Give the collection a name.');
  }
  if (body.slug !== undefined && body.slug !== null && body.slug !== '') {
    const slug = String(body.slug).trim().toLowerCase();
    if (!SLUG.test(slug) || slug.length > 80) throw bad('A slug is lowercase letters, digits and hyphens (up to 80), e.g. holiday-classics.');
    f.slug = slug;
  }
  if (body.description !== undefined) f.description = clean(body.description, 400) || null;
  if (body.startsAt !== undefined) f.startsAt = parseWhen(body.startsAt, 'startsAt');
  if (body.endsAt !== undefined) f.endsAt = parseWhen(body.endsAt, 'endsAt');
  if (body.featured !== undefined) {
    if (typeof body.featured !== 'boolean') throw bad('featured is true or false.');
    f.featured = body.featured;
  }
  if (body.featureRank !== undefined) {
    const n = Number(body.featureRank);
    if (!Number.isInteger(n) || n < -100 || n > 100) throw bad('featureRank is a whole number from -100 to 100.');
    f.featureRank = n;
  }
  return f;
}

function checkWindow(startsAt: number | null, endsAt: number | null) {
  if (startsAt !== null && endsAt !== null && endsAt <= startsAt) throw bad('endsAt must be after startsAt.');
}

/**
 * Creates a collection (a draft unless "publish": true). Items come from
 * "items" (see parseItem) and/or "fromPickList" (a pick list id: copies its
 * people and notes).
 */
export async function createCollection(body: Record<string, unknown>, by: 'token' | 'session'): Promise<AdminCollectionDetail> {
  const f = readFields(body);
  if (!f.name) throw bad('Give the collection a name.');
  checkWindow(f.startsAt ?? null, f.endsAt ?? null);
  if (body.publish !== undefined && typeof body.publish !== 'boolean') throw bad('publish is true or false.');
  let items: ItemInput[] = body.items === undefined ? [] : parseItems(body.items);
  let copied: ItemRow[] = [];
  if (body.fromPickList !== undefined) {
    const listId = clean(body.fromPickList, 40);
    const picks = listId ? await getDb().select().from(pickItem).where(eq(pickItem.listId, listId)).orderBy(asc(pickItem.position)).all() : [];
    if (!picks.length) throw bad('That pick list is empty or does not exist.', 404);
    const t = now();
    copied = picks
      .filter((p) => !items.some((i) => i.kind === 'person' && i.id === p.personId))
      .map((p) => ({ collectionId: 0, kind: 'person', tmdbId: p.personId, name: p.name, imagePath: p.profilePath, year: null, note: p.note, position: 0, addedAt: t }));
    items = [...copied.map((c) => ({ kind: 'person' as const, id: c.tmdbId, note: c.note })), ...items];
    if (items.length > site.collections.maxItems) throw bad(`A collection holds up to ${site.collections.maxItems} items.`);
  }
  const slug = f.slug ? await freeSlugExact(f.slug) : await freeSlug(slugify(f.name));
  const t = now();
  const publish = body.publish === true;
  const db = getDb();
  // Look up new items before writing anything, so a bad item leaves nothing behind.
  const rows = await buildItems(0, items, copied);
  const created = await db
    .insert(collection)
    .values({
      slug,
      name: f.name,
      description: f.description ?? null,
      published: publish,
      startsAt: f.startsAt ?? null,
      endsAt: f.endsAt ?? null,
      featured: f.featured ?? false,
      featureRank: f.featureRank ?? 0,
      createdBy: by,
      createdAt: t,
      updatedAt: t,
      publishedAt: publish ? t : null,
    })
    .returning({ id: collection.id })
    .get();
  if (rows.length) await writeItems(created.id, rows.map((r) => ({ ...r, collectionId: created.id })));
  return adminCollection(created.id);
}

async function freeSlugExact(slug: string, exceptId?: number): Promise<string> {
  const hit = await getDb().select({ id: collection.id }).from(collection).where(eq(collection.slug, slug)).get();
  if (hit && hit.id !== exceptId) throw bad(`The slug "${slug}" is taken.`, 409);
  return slug;
}

export const COLLECTION_ACTIONS = ['publish', 'unpublish', 'archive', 'unarchive'] as const;

/**
 * Changes fields and/or runs an action: publish (scheduled or live by its
 * dates), unpublish (back to draft), archive, unarchive. "items" replaces
 * the whole list in that order.
 */
export async function updateCollection(id: number, body: Record<string, unknown>): Promise<AdminCollectionDetail> {
  const row = await rowById(id);
  const f = readFields(body);
  const action = body.action;
  if (action !== undefined && !COLLECTION_ACTIONS.includes(action as (typeof COLLECTION_ACTIONS)[number])) throw bad(`action is one of ${COLLECTION_ACTIONS.join(', ')}.`);
  if (!Object.keys(f).length && action === undefined && body.items === undefined) throw bad('Nothing to change.');
  const startsAt = f.startsAt !== undefined ? f.startsAt : row.startsAt;
  const endsAt = f.endsAt !== undefined ? f.endsAt : row.endsAt;
  checkWindow(startsAt, endsAt);
  const t = now();
  const set: Partial<Row> = { updatedAt: t };
  if (f.name !== undefined) set.name = f.name;
  if (f.slug !== undefined && f.slug !== row.slug) set.slug = await freeSlugExact(f.slug, id);
  if (f.description !== undefined) set.description = f.description;
  if (f.startsAt !== undefined) set.startsAt = f.startsAt;
  if (f.endsAt !== undefined) set.endsAt = f.endsAt;
  if (f.featured !== undefined) set.featured = f.featured;
  if (f.featureRank !== undefined) set.featureRank = f.featureRank;
  if (action === 'publish') {
    set.published = true;
    set.publishedAt = row.publishedAt ?? t;
    // Publishing something whose end date has passed would only send it to the archive.
    if (endsAt !== null && endsAt <= t && f.endsAt === undefined) throw bad('Its end date has passed: set a new endsAt (or null) to publish it.');
  } else if (action === 'unpublish') set.published = false;
  else if (action === 'archive') set.archivedAt = row.archivedAt ?? t;
  else if (action === 'unarchive') set.archivedAt = null;
  const rows = body.items !== undefined ? await buildItems(id, parseItems(body.items), await getDb().select().from(collectionItem).where(eq(collectionItem.collectionId, id)).all()) : null;
  await getDb().update(collection).set(set).where(eq(collection.id, id)).run();
  if (rows) await writeItems(id, rows);
  return adminCollection(id);
}

export async function deleteCollection(id: number): Promise<{ deleted: true; id: number; slug: string }> {
  const row = await rowById(id);
  const db = getDb();
  await db.batch([
    db.delete(collectionItem).where(eq(collectionItem.collectionId, id)),
    db.delete(collection).where(eq(collection.id, id)),
    db.delete(interestDay).where(and(eq(interestDay.kind, 'collection'), eq(interestDay.tmdbId, id))),
  ]);
  return { deleted: true, id, slug: row.slug };
}

/** Adds one item (at the end, or at `position`), or changes its note if it's already in. */
export async function addCollectionItem(id: number, body: Record<string, unknown>): Promise<AdminCollectionDetail> {
  await rowById(id);
  const item = parseItem(body.item ?? (typeof body.ref === 'string' ? body.ref : body));
  const existing = await getDb().select().from(collectionItem).where(eq(collectionItem.collectionId, id)).orderBy(asc(collectionItem.position)).all();
  const list: ItemInput[] = existing.map((e) => ({ kind: e.kind as CollectionItemKind, id: e.tmdbId, note: e.note }));
  const at = list.findIndex((e) => e.kind === item.kind && e.id === item.id);
  if (at >= 0) list.splice(at, 1);
  if (list.length >= site.collections.maxItems) throw bad(`A collection holds up to ${site.collections.maxItems} items.`);
  const pos = body.position === undefined ? (at >= 0 ? at : list.length) : Math.max(0, Math.min(list.length, Math.floor(Number(body.position)) || 0));
  list.splice(pos, 0, { ...item, note: item.note ?? (at >= 0 ? existing[at].note : null) });
  await writeItems(id, await buildItems(id, list, existing));
  return adminCollection(id);
}

/** Removes one item by its ref ("person:31"). */
export async function removeCollectionItem(id: number, ref: string): Promise<AdminCollectionDetail> {
  await rowById(id);
  const item = parseItem(ref);
  const res = await getDb()
    .delete(collectionItem)
    .where(and(eq(collectionItem.collectionId, id), eq(collectionItem.kind, item.kind), eq(collectionItem.tmdbId, item.id)))
    .run();
  if (!(res.meta?.changes ?? 0)) throw bad('That item is not in this collection.', 404);
  await getDb().update(collection).set({ updatedAt: now() }).where(eq(collection.id, id)).run();
  return adminCollection(id);
}
