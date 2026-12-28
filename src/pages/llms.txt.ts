import type { APIRoute } from 'astro';
import { site } from '../config/site';
import { LISTS } from '../lib/lists';

/**
 * /llms.txt (llmstxt.org): what the site is and how AI agents can read it
 * cheaply. Title and person pages come as Markdown at their URL plus ".md"
 * (and at the page URL itself for known AI agents; src/lib/ai-text.ts).
 */
export const GET: APIRoute = () => {
  const body = `# ${site.name}

> ${site.tagline}

${site.name} shows, for any movie, TV show, season or episode, which cast members are alive and which have died, with ages, dates and how much of the cast is gone. Alive or dead comes from Wikidata, with TMDB as a backup: dead means a death is on record; alive means a birth date, no death date and an age of 105 or under; anything else is unknown.

## Plain-text pages

Every movie, show and person page has a Markdown version, a couple of KB with no images: add ".md" to its URL. AI crawlers the site allows (see ${site.url}/robots.txt) get it at the page URL too, as do clients that send \`Accept: text/markdown\`. Automated clients Cloudflare can't verify may get a browser check on these pages; the JSON API below has the same data without one.

- Movie: ${site.url}/movie/{tmdb-id}.md
- Show: ${site.url}/tv/{tmdb-id}.md
- Season: ${site.url}/tv/{tmdb-id}/season/{n}.md
- Episode: ${site.url}/tv/{tmdb-id}/season/{n}/episode/{n}.md
- Person ("Is X still alive?"): ${site.url}/person/{tmdb-id}.md

Ids are TMDB ids. The most viewed and followed pages are listed in ${site.url}/sitemap.xml; every other TMDB id works too.

## Lists

${Object.entries(LISTS).map(([k, l]) => `- [${l.heading}](${site.url}/lists/${k}): ${l.description}`).join('\n')}
- [Year in review](${site.url}/deaths): who died each year, by month, age and best-known title; one page per year at ${site.url}/deaths/{year}

## API

- [OpenAPI spec](${site.url}/openapi.json): the public JSON API behind the site and the Android app.
- [About](${site.url}/about): how status is worked out and where the data comes from.
`;
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' } });
};
