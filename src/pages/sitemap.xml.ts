import type { APIRoute } from 'astro';
import { indexXml, sitemapFiles, sitemapOrigin, xmlResponse } from '../lib/sitemap';

/** Sitemap index: the pages file, then titles and people in files of site.sitemap.perFile (src/lib/sitemap.ts). */
export const GET: APIRoute = async ({ url }) => {
  try {
    return xmlResponse(indexXml(sitemapOrigin(url), await sitemapFiles()));
  } catch (err) {
    // Not a shorter index: search engines would take the missing files as gone. They come back for this.
    console.error('sitemap index failed', err);
    return new Response('Try again shortly.', { status: 503, headers: { 'content-type': 'text/plain', 'retry-after': '60' } });
  }
};
