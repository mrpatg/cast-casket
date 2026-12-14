import type { APIRoute } from 'astro';
import { parseFile, sectionEntries, sitemapOrigin, urlsetXml, xmlResponse, type SitemapEntry } from '../../lib/sitemap';

/** /sitemaps/pages.xml, /sitemaps/titles-N.xml, /sitemaps/people-N.xml (listed by /sitemap.xml). */
export const GET: APIRoute = async ({ params, url }) => {
  const file = parseFile(params.file ?? '');
  if (!file) return new Response('Not found.', { status: 404, headers: { 'content-type': 'text/plain' } });
  let entries: SitemapEntry[] = [];
  try {
    entries = await sectionEntries(file.section, file.page);
  } catch (err) {
    console.error('sitemap file failed', params.file, err);
    return new Response('Try again shortly.', { status: 503, headers: { 'content-type': 'text/plain', 'retry-after': '60' } });
  }
  return xmlResponse(urlsetXml(sitemapOrigin(url), entries));
};
