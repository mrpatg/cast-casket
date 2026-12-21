/**
 * Sitemaps for search engines, built from D1 only (never TMDB).
 *
 * /sitemap.xml is an index pointing at:
 * - /sitemaps/pages.xml: home, lists and the other public pages (pageEntries)
 * - /sitemaps/titles-N.xml: every saved movie and show, with when it was checked
 * - /sitemaps/people-N.xml: the cast of saved titles whose status is known
 *   (person_index, filled by saveTitle()), the "Is X still alive?" pages
 * Each file holds at most site.sitemap.perFile URLs, in a stable order, so
 * new pages land in the last file. sitemapSummary() feeds the growth report.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { LISTS } from './lists';
import { edgeCached, readCacheSeconds } from './cache';
import { personPath } from './person';
import { sitemapCollections } from './collections';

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
  try {
    collections = await sitemapCollections();
  } catch (err) {
    console.error('sitemap collections failed', err);
  }
  return [
    { path: '/' },
    { path: '/lists' },
    ...Object.keys(LISTS).map((k) => ({ path: `/lists/${k}` })),
    // Collections (src/lib/collections.ts): the index page and every public one.
    { path: '/collections' },
    ...collections,
    { path: '/about' },
    { path: '/widgets' },
    { path: '/status' },
    { path: '/privacy' },
    { path: '/terms' },
    { path: '/changelog' },
    { path: '/api' },
  ];
}

async function count(sql: string): Promise<number> {
  const r = await env.DB.prepare(sql).first<{ n: number }>();
  return r?.n ?? 0;
}

/** How many URLs each section has. */
export async function sectionCounts(): Promise<Record<SitemapSection, number>> {
  const [pages, titles, people] = await Promise.all([
    pageEntries().then((p) => p.length),
    // Full-table counts: shared from the edge cache (see readCacheSeconds()).
    edgeCached('sitemap:count:titles', readCacheSeconds(), () => count('SELECT COUNT(*) AS n FROM title')),
    edgeCached('sitemap:count:people', readCacheSeconds(), () => count('SELECT COUNT(*) AS n FROM person_index')),
  ]);
  return { pages, titles, people };
}

const files = (n: number) => Math.max(1, Math.ceil(n / site.sitemap.perFile));

/** The files the index lists, e.g. ["pages.xml", "titles-1.xml", "people-1.xml"]. */
export async function sitemapFiles(): Promise<string[]> {
  const c = await sectionCounts();
  return [
    'pages.xml',
    ...Array.from({ length: files(c.titles) }, (_, i) => `titles-${i + 1}.xml`),
    ...Array.from({ length: files(c.people) }, (_, i) => `people-${i + 1}.xml`),
  ];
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
  // Deep OFFSETs read every row before the page, so crawlers re-reading these files
  // get the edge-cached copy (see readCacheSeconds()).
  return edgeCached(`sitemap:${section}:${page}`, readCacheSeconds(), () => savedEntries(section, page));
}

async function savedEntries(section: 'titles' | 'people', page: number): Promise<SitemapEntry[]> {
  const per = site.sitemap.perFile;
  const offset = (page - 1) * per;
  if (section === 'titles') {
    const r = await env.DB.prepare('SELECT path, checked_at AS checkedAt FROM title ORDER BY key LIMIT ? OFFSET ?').bind(per, offset).all<{ path: string; checkedAt: number }>();
    return r.results.map((t) => ({ path: t.path, lastmod: day(t.checkedAt) }));
  }
  const r = await env.DB.prepare('SELECT person_id AS id, name, checked_at AS checkedAt FROM person_index ORDER BY person_id LIMIT ? OFFSET ?')
    .bind(per, offset)
    .all<{ id: number; name: string; checkedAt: number }>();
  return r.results.map((p) => ({ path: personPath(p.id, p.name), lastmod: day(p.checkedAt) }));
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

/** What the growth report and the site report say about the sitemap. */
export async function sitemapSummary(): Promise<SitemapSummary> {
  const week = Math.floor(Date.now() / 1000) - 7 * 86400;
  const [counts, list, status, newest] = await Promise.all([
    sectionCounts(),
    sitemapFiles(),
    env.DB.prepare(`SELECT COALESCE(SUM(status = 'alive'), 0) AS alive, COALESCE(SUM(status = 'dead'), 0) AS dead FROM person_index`).first<{ alive: number; dead: number }>(),
    env.DB.prepare('SELECT MAX(m) AS newest, (SELECT COUNT(*) FROM title WHERE first_seen_at >= ?1) AS fresh FROM (SELECT MAX(checked_at) AS m FROM title UNION ALL SELECT MAX(checked_at) FROM person_index)')
      .bind(week)
      .first<{ newest: number | null; fresh: number }>(),
  ]);
  return {
    url: `${site.url}/sitemap.xml`,
    files: list,
    urls: { ...counts, total: counts.pages + counts.titles + counts.people },
    people: { alive: status?.alive ?? 0, dead: status?.dead ?? 0 },
    lastUpdated: newest?.newest ? day(newest.newest) : null,
    newTitles7d: newest?.fresh ?? 0,
  };
}
