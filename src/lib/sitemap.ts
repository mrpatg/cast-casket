/**
 * Sitemaps for search engines, built from D1 only (never TMDB).
 *
 * /sitemap.xml is an index pointing at:
 * - /sitemaps/pages.xml: home, lists and the other public pages (pageEntries)
 * - /sitemaps/titles-N.xml: saved movies and shows with a known death, with when they were checked
 * - /sitemaps/people-N.xml: the "Is X still alive?" pages of the people in them:
 *   everyone who has died, and the living once a title with a known death was
 *   saved with them in it (person_index.with_dead, set by saveTitle())
 * Other pages stay out: Google read about 21,000 pages in December 2026 and kept
 * few, so it's pointed at the ones with the most to say.
 * Each file holds at most site.sitemap.perFile URLs, in a stable order, so
 * new pages land in the last file; where files start is set once a day. sitemapSummary() feeds the growth report.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { LISTS } from './lists';
import { cachedHeavy, edgeCached, readCacheSeconds } from './cache';
import { personPath } from './person';
import { sitemapCollections } from './collections';
import { sitemapPosts } from './posts';
import { yearCounts } from './years';

export type SitemapSection = 'pages' | 'titles' | 'people';

export interface SitemapEntry {
  path: string;
  /** YYYY-MM-DD. */
  lastmod?: string;
}

const day = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString().slice(0, 10);

/** Public pages that aren't titles or people. */
export async function pageEntries(): Promise<SitemapEntry[]> {
  let collections: SitemapEntry[] = [];
  let posts: SitemapEntry[] = [];
  try {
    collections = await sitemapCollections();
  } catch (err) {
    console.error('sitemap collections failed', err);
  }
  try {
    posts = await sitemapPosts();
  } catch (err) {
    console.error('sitemap posts failed', err);
  }
  let years: SitemapEntry[] = [];
  try {
    years = (await yearCounts()).filter((y) => y.ready).map((y) => ({ path: y.path }));
  } catch (err) {
    console.error('sitemap years failed', err);
  }
  return [
    { path: '/' },
    { path: '/lists' },
    ...Object.keys(LISTS).map((k) => ({ path: `/lists/${k}` })),
    // Year in review (src/lib/years.ts): the index and every year whose best-known people are in.
    { path: '/deaths' },
    ...years,
    // Collections (src/lib/collections.ts): the index page and every public one.
    { path: '/collections' },
    ...collections,
    // Blog (src/lib/posts.ts): the index and every live post.
    { path: '/blog' },
    ...posts,
    { path: '/about' },
    { path: '/widgets' },
    { path: '/status' },
    { path: '/privacy' },
    { path: '/terms' },
    { path: '/changelog' },
    { path: '/api' },
  ];
}

const TABLES = {
  titles: { table: 'title', key: 'key', select: 'path, checked_at AS checkedAt', listed: 'dead > 0' },
  people: { table: 'person_index', key: 'person_id', select: 'person_id AS id, name, checked_at AS checkedAt', listed: "(status = 'dead' OR with_dead = 1)" },
} as const;

/** Where a section's files start (the first key of each) and how many rows it has. */
interface Bounds {
  starts: (string | number)[];
  total: number;
}

/**
 * Worked out once a day, because it reads the whole table: with it, each file
 * reads only its own rows, not every row before them. Rows saved since fall in
 * the file their key belongs to.
 */
async function bounds(section: 'titles' | 'people'): Promise<Bounds> {
  const { table, key, listed } = TABLES[section];
  const b = await cachedHeavy<Bounds>(`sitemap:${section}`, site.cache.sitemap, async () => {
    const [starts, total] = await env.DB.batch<{ k: string | number; n: number }>([
      env.DB.prepare(`SELECT k FROM (SELECT ${key} AS k, ROW_NUMBER() OVER (ORDER BY ${key}) AS n FROM ${table} WHERE ${listed}) WHERE (n - 1) % ? = 0`).bind(site.sitemap.perFile),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${listed}`),
    ]);
    return { starts: starts.results.map((r) => r.k), total: total.results[0]?.n ?? 0 };
  });
  if (!b) throw new Error(`sitemap ${section}: not counted yet`);
  return b;
}

/** The files the index lists, e.g. ["pages.xml", "titles-1.xml", "people-1.xml"]. */
export async function sitemapFiles(): Promise<string[]> {
  // One after the other: only one heavy query runs at a time, and the second would come back empty the first time.
  const titles = await bounds('titles');
  const people = await bounds('people');
  const names = (section: string, b: Bounds) => Array.from({ length: Math.max(1, b.starts.length) }, (_, i) => `${section}-${i + 1}.xml`);
  return ['pages.xml', ...names('titles', titles), ...names('people', people)];
}

/** "titles-2.xml" → { section: 'titles', page: 2 }; null for anything else. */
export function parseFile(file: string): { section: SitemapSection; page: number } | null {
  if (file === 'pages.xml') return { section: 'pages', page: 1 };
  const m = /^(titles|people)-([1-9]\d{0,3})\.xml$/.exec(file);
  return m ? { section: m[1] as SitemapSection, page: Number(m[2]) } : null;
}

/** One file's entries (empty past the last page). */
export async function sectionEntries(section: SitemapSection, page: number): Promise<SitemapEntry[]> {
  if (section === 'pages') return pageEntries();
  // Crawlers re-read these files all day, and each reads up to 40,000 rows (over a second of D1's time, which
  // everything else waits for): one copy a day per data center. An empty one, past the last file, is kept
  // only briefly, so a file that starts tomorrow isn't missing for a day. Tests turn it off (readCacheSeconds()).
  const short = readCacheSeconds();
  return edgeCached(`sitemap:${section}:${page}`, (e) => (short && (!e || e.length) ? site.cache.sitemap : short), () => savedEntries(section, page));
}

async function savedEntries(section: 'titles' | 'people', page: number): Promise<SitemapEntry[]> {
  const { table, key, select, listed } = TABLES[section];
  const { starts } = await bounds(section);
  if (page > Math.max(1, starts.length)) return [];
  // The first file has no lower bound and the last no upper one, so rows saved since the bounds were set are in them.
  const from = page > 1 ? starts[page - 1] : null;
  const to = starts[page] ?? null;
  const where = [listed, from !== null && `${key} >= ?`, to !== null && `${key} < ?`].filter(Boolean).join(' AND ');
  const r = await env.DB.prepare(`SELECT ${select} FROM ${table} WHERE ${where} ORDER BY ${key} LIMIT ?`)
    .bind(...[from, to].filter((v) => v !== null), site.sitemap.maxPerFile)
    .all<{ id: number; name: string; path: string; checkedAt: number }>();
  return r.results.map((x) => ({ path: section === 'titles' ? x.path : personPath(x.id, x.name), lastmod: day(x.checkedAt) }));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** The site's address for sitemap links: the preview's own origin on workers.dev and localhost. */
export const sitemapOrigin = (url: URL) => (url.hostname.endsWith('.workers.dev') || url.hostname === 'localhost' ? url.origin : site.url);

export function urlsetXml(origin: string, entries: SitemapEntry[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map((e) => `<url><loc>${esc(origin + e.path)}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}</url>`),
    '</urlset>',
  ].join('\n');
}

export function indexXml(origin: string, list: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...list.map((f) => `<sitemap><loc>${esc(`${origin}/sitemaps/${f}`)}</loc></sitemap>`),
    '</sitemapindex>',
  ].join('\n');
}

export const xmlResponse = (body: string) => new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });

export interface SitemapSummary {
  url: string;
  files: string[];
  urls: { pages: number; titles: number; people: number; total: number };
  /** People listed by status. */
  people: { alive: number; dead: number };
  /** Newest lastmod among titles and people (YYYY-MM-DD), null when empty. */
  lastUpdated: string | null;
  /** Titles first saved in the last 7 days. */
  newTitles7d: number;
}

/** What the growth report and the site report say about the sitemap; the numbers from big tables are up to a day old. */
export async function sitemapSummary(): Promise<SitemapSummary> {
  const files = await sitemapFiles();
  const [titles, people] = [await bounds('titles'), await bounds('people')];
  const pages = (await pageEntries()).length;
  const status = await cachedHeavy('sitemap:summary', site.cache.sitemap, async () => {
    const week = Math.floor(Date.now() / 1000) - 7 * 86400;
    const [status, newest] = await env.DB.batch<{ alive: number; dead: number; newest: number | null; fresh: number }>([
      env.DB.prepare(`SELECT COALESCE(SUM(status = 'alive'), 0) AS alive, COALESCE(SUM(status = 'dead'), 0) AS dead FROM person_index WHERE ${TABLES.people.listed}`),
      env.DB.prepare('SELECT MAX(m) AS newest, (SELECT COUNT(*) FROM title WHERE first_seen_at >= ?1) AS fresh FROM (SELECT MAX(checked_at) AS m FROM title UNION ALL SELECT MAX(checked_at) FROM person_index)').bind(week),
    ]);
    return { alive: status.results[0]?.alive ?? 0, dead: status.results[0]?.dead ?? 0, newest: newest.results[0]?.newest ?? null, fresh: newest.results[0]?.fresh ?? 0 };
  });
  return {
    url: `${site.url}/sitemap.xml`,
    files,
    urls: { pages, titles: titles.total, people: people.total, total: pages + titles.total + people.total },
    people: { alive: status?.alive ?? 0, dead: status?.dead ?? 0 },
    lastUpdated: status?.newest ? day(status.newest) : null,
    newTitles7d: status?.fresh ?? 0,
  };
}
