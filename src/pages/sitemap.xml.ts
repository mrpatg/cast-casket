import type { APIRoute } from 'astro';
import { site } from '../config/site';
import { LISTS, sitemapTitles } from '../lib/lists';

/** Home, lists and every saved movie and show page, with when each was last checked. */
export const GET: APIRoute = async ({ url }) => {
  const origin = url.hostname.endsWith('.workers.dev') || url.hostname === 'localhost' ? url.origin : site.url;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const entry = (path: string, lastmod?: string) => `<url><loc>${esc(origin + path)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
  let titles: { path: string; checkedAt: number }[] = [];
  try {
    titles = await sitemapTitles();
  } catch (err) {
    console.error('sitemap titles failed', err);
  }
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entry('/'),
    entry('/lists'),
    ...Object.keys(LISTS).map((k) => entry(`/lists/${k}`)),
    entry('/about'),
    entry('/status'),
    entry('/privacy'),
    entry('/terms'),
    entry('/changelog'),
    entry('/api'),
    ...titles.map((t) => entry(t.path, new Date(t.checkedAt * 1000).toISOString().slice(0, 10))),
    '</urlset>',
  ].join('\n');
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
};
