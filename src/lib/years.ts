/**
 * Year in review: who died each year, by month, by age and by best-known
 * title (/deaths, /deaths/{year}, /api/v1/deaths, share cards). Everything
 * comes from the saved deaths (table `death`; fame and best-known title from
 * src/lib/best-known.ts), never TMDB. A year is a couple of thousand rows, an
 * index range, kept in the edge cache like the lists; the two questions that
 * read more (every year's counts, titles that lost the most cast) go through
 * cachedHeavy(). A year's address never changes, so links to it stay good.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import type { KnownFor } from './best-known';
import { cachedHeavy, edgeCached, readCacheSeconds } from './cache';
import { FilterError, pageInfo, type PageInfo, type Paging } from './filters';
import { latestPlausibleDeath } from './people';
import { personPath } from './person';
import { moviePath, tvPath } from './titles';

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Age groups at death, youngest first. */
export const AGE_GROUPS = [
  { key: 'under-50', label: 'Under 50', min: 0, max: 49 },
  { key: '50-64', label: '50 to 64', min: 50, max: 64 },
  { key: '65-79', label: '65 to 79', min: 65, max: 79 },
  { key: '80-89', label: '80 to 89', min: 80, max: 89 },
  { key: '90-plus', label: '90 and over', min: 90, max: Infinity },
] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number]['key'];

export const YEAR_SORTS = ['known', 'date'] as const;
export type YearSort = (typeof YEAR_SORTS)[number];

export interface YearDeath {
  id: number;
  name: string;
  path: string;
  died: string;
  diedPrecision: 'day' | 'month' | 'year' | null;
  age: number | null;
  photo: string | null;
  /** The title they're best known for; null until looked up, or without acting credits. */
  knownFor: (KnownFor & { path: string }) | null;
}

/** A movie or show that lost several of its cast in the year. */
export interface YearTitle {
  kind: 'movie' | 'tv';
  id: number;
  title: string;
  path: string;
  poster: string | null;
  year: number | null;
  /** Cast members who died that year. */
  lost: number;
  castTotal: number;
  /** Up to 4 of them, best known first. */
  people: { id: number; name: string; path: string }[];
}

export interface YearReview {
  year: number;
  path: string;
  url: string;
  /** False while the year is still going. */
  complete: boolean;
  /** Best-known titles are in for nearly everyone; until then `best` and each month's `top` are empty. */
  ready: boolean;
  total: number;
  medianAge: number | null;
  /** All twelve; `top` is up to 3 people, best known first. */
  months: { month: number; name: string; count: number; top: YearDeath[] }[];
  /** Deaths known only to the year. */
  monthUnknown: number;
  ages: { key: AgeGroup; label: string; count: number }[];
  ageUnknown: number;
  /** The 12 best-known people. */
  best: YearDeath[];
  titles: YearTitle[];
}

export interface YearFilters {
  month: number | null;
  age: AgeGroup | null;
  sort: YearSort;
}
export interface YearPeople extends PageInfo {
  filters: YearFilters;
  items: YearDeath[];
}

export interface YearCount {
  year: number;
  path: string;
  complete: boolean;
  ready: boolean;
  total: number;
  /** Up to 3 best-known people. */
  top: string[];
}

export const yearPath = (year: number) => `/deaths/${year}`;
const thisYear = () => new Date().getUTCFullYear();

/** "2026" → 2026, for years that can have a page; else null. */
export function parseYear(v: string | undefined): number | null {
  const n = /^\d{4}$/.test(v ?? '') ? Number(v) : NaN;
  return n >= site.years.first && n <= thisYear() ? n : null;
}

interface Row {
  id: number;
  name: string;
  died: string;
  precision: YearDeath['diedPrecision'];
  age: number | null;
  photo: string | null;
  fame: number | null;
  knownFor: string | null;
}

/** Everyone who died that year, best known first. */
function yearRows(year: number): Promise<Row[]> {
  return edgeCached(`deaths:${year}`, readCacheSeconds(), async () => {
    const { results } = await env.DB.prepare(
      `SELECT person_id AS id, name, died, died_precision AS precision, age, photo, fame, known_for AS knownFor
       FROM death WHERE died >= ? AND died <= ? ORDER BY fame DESC, name, person_id`,
    )
      .bind(`${year}-01-01`, [`${year}-12-31`, latestPlausibleDeath()].sort()[0])
      .all<Row>();
    return results;
  });
}

function toDeath(r: Row): YearDeath {
  const k = r.knownFor ? (JSON.parse(r.knownFor) as KnownFor) : null;
  return {
    id: r.id,
    name: r.name,
    path: personPath(r.id, r.name),
    died: r.died,
    diedPrecision: r.precision,
    age: r.age,
    photo: r.photo,
    knownFor: k && { ...k, path: k.kind === 'tv' ? tvPath(k.id, k.title) : moviePath(k.id, k.title) },
  };
}

/** 1–12, or null when only the year is known. */
const monthOf = (r: Row) => (r.precision === 'year' ? null : Number(r.died.slice(5, 7)));
const inGroup = (age: number | null, key: AgeGroup) => {
  const g = AGE_GROUPS.find((x) => x.key === key)!;
  return age !== null && age >= g.min && age <= g.max;
};

const isReady = (total: number, lookedUp: number) => total >= site.years.minPeople && lookedUp >= total * site.years.readyShare;

/** The movies and shows that lost the most people in the year (at least 3), leaving out documentaries, news and talk shows. */
async function hardestHit(year: number, rows: Row[]): Promise<YearTitle[]> {
  type Hit = { key: string; tmdbId: number; name: string; path: string; poster: string | null; year: number | null; castTotal: number; lost: number; ids: string };
  // CROSS JOIN keeps SQLite on the year's range of `death` first, not the whole of `title`.
  const hits = await cachedHeavy<Hit[]>(`year-titles:${year}`, year < thisYear() ? site.years.pastTitles : 86400, async () => {
    const { results } = await env.DB.prepare(
      `SELECT t.key, t.tmdb_id AS tmdbId, t.name, t.path, t.poster, t.start_year AS year, t.cast_total AS castTotal, COUNT(*) AS lost, GROUP_CONCAT(d.person_id) AS ids
       FROM death d CROSS JOIN death_credit c ON c.person_id = d.person_id CROSS JOIN title t ON t.key = c.title_key
       WHERE d.died >= ? AND d.died <= ? AND COALESCE(t.genre_ids, '') NOT LIKE '%|99|%' AND COALESCE(t.genre_ids, '') NOT LIKE '%|10763|%' AND COALESCE(t.genre_ids, '') NOT LIKE '%|10767|%'
       GROUP BY t.key HAVING lost >= 3 ORDER BY lost DESC, t.cast_total, t.key LIMIT 6`,
    )
      .bind(`${year}-01-01`, [`${year}-12-31`, latestPlausibleDeath()].sort()[0])
      .all<Hit>();
    return results;
  });
  return (hits ?? []).map((h) => {
    const ids = new Set(h.ids.split(',').map(Number));
    return {
      kind: h.key.startsWith('tv:') ? 'tv' : 'movie',
      id: h.tmdbId,
      title: h.name,
      path: h.path,
      poster: h.poster,
      year: h.year,
      lost: h.lost,
      castTotal: h.castTotal,
      people: rows.filter((r) => ids.has(r.id)).slice(0, 4).map((r) => ({ id: r.id, name: r.name, path: personPath(r.id, r.name) })),
    };
  });
}

/** The year at a glance, or null when nobody is on record for it. `titles: false` skips the titles that lost the most. */
export async function yearReview(year: number, opts: { titles?: boolean } = {}): Promise<YearReview | null> {
  const rows = await yearRows(year);
  if (!rows.length) return null;
  const ready = isReady(rows.length, rows.filter((r) => r.fame !== null).length);
  const known = ready ? rows.filter((r) => r.fame) : [];
  const ages = rows.flatMap((r) => (r.age === null ? [] : [r.age])).sort((a, b) => a - b);
  const mid = ages.length / 2;
  return {
    year,
    path: yearPath(year),
    url: `${site.url}${yearPath(year)}`,
    complete: year < thisYear(),
    ready,
    total: rows.length,
    medianAge: ages.length ? Math.round((ages[Math.ceil(mid) - 1] + ages[Math.floor(mid)]) / 2) : null,
    months: MONTH_NAMES.map((name, i) => ({
      month: i + 1,
      name,
      count: rows.filter((r) => monthOf(r) === i + 1).length,
      top: known.filter((r) => monthOf(r) === i + 1).slice(0, 3).map(toDeath),
    })),
    monthUnknown: rows.filter((r) => monthOf(r) === null).length,
    ages: AGE_GROUPS.map(({ key, label }) => ({ key, label, count: rows.filter((r) => inGroup(r.age, key)).length })),
    ageUnknown: rows.length - ages.length,
    best: known.slice(0, 12).map(toDeath),
    titles: opts.titles === false ? [] : await hardestHit(year, rows),
  };
}

/** Everyone who died that year, filtered, sorted and paged. */
export async function yearPeople(year: number, filters: YearFilters, paging: Paging): Promise<YearPeople> {
  const rows = (await yearRows(year)).filter((r) => (filters.month === null || monthOf(r) === filters.month) && (filters.age === null || inGroup(r.age, filters.age)));
  // Newest first; those known only to the year last, not on January 1.
  if (filters.sort === 'date') rows.sort((a, b) => Number(monthOf(a) === null) - Number(monthOf(b) === null) || b.died.localeCompare(a.died));
  return { filters, ...pageInfo(paging, rows.length), items: rows.slice(paging.offset, paging.offset + paging.limit).map(toDeath) };
}

/** Reads ?month=&age=&sort=. `strict` (the API) throws FilterError on a bad value; pages ignore it. */
export function parseYearFilters(params: URLSearchParams, strict = true): YearFilters {
  const pick = <T>(name: string, find: (v: string) => T | undefined, message: string): T | null => {
    const raw = params.get(name)?.trim().toLowerCase();
    const value = raw ? find(raw) : null;
    if (value === undefined && strict) throw new FilterError(message);
    return value ?? null;
  };
  return {
    month: pick('month', (v) => (/^([1-9]|1[0-2])$/.test(v) ? Number(v) : undefined), 'month must be a whole number from 1 to 12.'),
    age: pick('age', (v) => AGE_GROUPS.find((g) => g.key === v)?.key, `age must be one of: ${AGE_GROUPS.map((g) => g.key).join(', ')}.`),
    sort: pick('sort', (v) => YEAR_SORTS.find((s) => s === v), `sort must be one of: ${YEAR_SORTS.join(', ')}.`) ?? 'known',
  };
}

/** Every year with a page, newest first (a few hours old; empty while first being counted). */
export async function yearCounts(): Promise<YearCount[]> {
  const counts = await cachedHeavy('years', site.years.counts, async () => {
    const from = `${site.years.first}-01-01`;
    const [totals, top] = await env.DB.batch<{ y: string; n: number; known: number; name: string }>([
      env.DB.prepare('SELECT substr(died, 1, 4) AS y, COUNT(*) AS n, COUNT(fame) AS known FROM death WHERE died >= ? AND died <= ? GROUP BY y ORDER BY y DESC').bind(from, latestPlausibleDeath()),
      env.DB.prepare(
        `SELECT y, name FROM (SELECT substr(died, 1, 4) AS y, name, ROW_NUMBER() OVER (PARTITION BY substr(died, 1, 4) ORDER BY fame DESC, name) AS r
         FROM death WHERE died >= ? AND died <= ? AND fame > 0) WHERE r <= 3 ORDER BY y, r`,
      ).bind(from, latestPlausibleDeath()),
    ]);
    return totals.results.map(({ y, n, known }) => ({ year: Number(y), total: n, ready: isReady(n, known), top: top.results.filter((t) => t.y === y).map((t) => t.name) }));
  });
  return (counts ?? []).map((c) => ({ year: c.year, path: yearPath(c.year), complete: c.year < thisYear(), ready: c.ready, total: c.total, top: c.ready ? c.top : [] }));
}

/** The year the home page points to: this one in December, the one just ended in January, else none. */
export function yearInSeason(today = new Date()): number | null {
  const m = today.getUTCMonth();
  return m === 11 ? today.getUTCFullYear() : m === 0 ? today.getUTCFullYear() - 1 : null;
}

/** The page's opening sentences, also its meta description. */
export function yearAnswer(y: YearReview): string {
  const n = y.total.toLocaleString('en-US');
  const names = y.best.slice(0, 3).map((p) => p.name);
  const who = names.length > 1 ? ` Among the best known: ${names.slice(0, -1).join(', ')} and ${names.at(-1)}.` : '';
  const age = y.medianAge !== null && y.total > 1 ? ` Half were ${y.medianAge} or older.` : '';
  return `${n} ${y.total === 1 ? 'person' : 'people'} from the movie and TV casts we follow ${y.complete ? `died in ${y.year}` : `${y.total === 1 ? 'has' : 'have'} died in ${y.year} so far`}.${who}${age}`;
}
