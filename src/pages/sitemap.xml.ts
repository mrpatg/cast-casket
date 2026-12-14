import type { APIRoute } from 'astro';
import { indexXml, sitemapFiles, sitemapOrigin, xmlResponse } from '../lib/sitemap';

/** Sitemap index: the pages file, then titles and people in files of site.sitemap.perFile (src/lib/sitemap.ts). */
export const GET: APIRoute = async ({ url }) => {
  let list = ['pages.xml', 'titles-1.xml', 'people-1.xml'];
  try {
    list = await sitemapFiles();
  } catch (err) {
    console.error('sitemap index failed', err);
  }
  return xmlResponse(indexXml(sitemapOrigin(url), list));
};
