import type { APIRoute } from 'astro';
import { site } from '../../config/site';
import { feedPosts } from '../../lib/posts';

/** /blog/rss.xml — RSS 2.0 feed of the newest live posts, with their full text. */
export const GET: APIRoute = async () => {
  const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cdata = (s: string) => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
  let items: Awaited<ReturnType<typeof feedPosts>> = [];
  try {
    items = await feedPosts();
  } catch (err) {
    console.error('blog feed failed', err);
    return new Response('Feed unavailable', { status: 503, headers: { 'retry-after': '300' } });
  }
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">',
    '<channel>',
    `<title>${x(site.name)} blog</title>`,
    `<link>${site.url}/blog</link>`,
    `<atom:link href="${site.url}/blog/rss.xml" rel="self" type="application/rss+xml" />`,
    `<description>${x(`Stories from ${site.name} about the casts of movies and TV shows.`)}</description>`,
    '<language>en</language>',
    ...(items[0] ? [`<lastBuildDate>${new Date(items[0].date).toUTCString()}</lastBuildDate>`] : []),
    ...items.map((p) =>
      [
        '<item>',
        `<title>${x(p.title)}</title>`,
        `<link>${p.url}</link>`,
        `<guid isPermaLink="true">${p.url}</guid>`,
        `<pubDate>${new Date(p.date).toUTCString()}</pubDate>`,
        `<dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/">${x(p.author)}</dc:creator>`,
        ...(p.summary ? [`<description>${x(p.summary)}</description>`] : []),
        ...(p.cover ? [`<enclosure url="${x(p.cover.large)}" type="image/jpeg" length="0" />`] : []),
        `<content:encoded>${cdata(p.html)}</content:encoded>`,
        '</item>',
      ].join(''),
    ),
    '</channel>',
    '</rss>',
  ].join('\n');
  return new Response(body, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': `public, max-age=${site.posts.cacheSeconds}` } });
};
