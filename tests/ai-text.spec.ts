/**
 * AI crawlers and agents get Markdown versions of title and person pages
 * (a few KB, no images), at the page URL by user agent or Accept, and at
 * the URL plus ".md" for anyone. /llms.txt explains it; robots.txt keeps
 * them off share images and scripts without blocking them.
 */
import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.77' } });

const GPTBOT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot';

test('AI crawlers get a few KB of Markdown at the page URL; browsers and search engines get the page', async ({ request }) => {
  const md = await request.get('/movie/9001-midnight-ferry', { headers: { 'user-agent': GPTBOT } });
  expect(md.status()).toBe(200);
  expect(md.headers()['content-type']).toContain('text/markdown');
  expect(md.headers()['cache-control']).toContain('private');
  expect(md.headers()['vary']).toContain('User-Agent');
  expect(md.headers()['link']).toBe('<https://castcasket.com/movie/9001-midnight-ferry>; rel="canonical"');
  const text = await md.text();
  expect(text).toMatch(/^# Midnight Ferry cast: who's still alive\?/);
  expect(text).toContain('## Cast');
  expect(text).toContain('[Ada Whitlock](https://castcasket.com/person/1)');
  expect(text).toContain('Full page with photos and the whole cast: https://castcasket.com/movie/9001-midnight-ferry');
  expect(text).not.toContain('<img');
  expect(text.length).toBeLessThan(8000);

  // The same URL for a browser or Googlebot is the normal page.
  const html = await request.get('/movie/9001-midnight-ferry');
  expect(html.headers()['content-type']).toContain('text/html');
  expect(html.headers()['vary']).toContain('User-Agent');
  expect(await html.text()).toContain('<link rel="alternate" type="text/markdown" href="/movie/9001-midnight-ferry.md"');
  const google = await request.get('/movie/9001-midnight-ferry', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' } });
  expect(google.headers()['content-type']).toContain('text/html');

  // Accept: text/markdown asks for it too.
  const accepted = await request.get('/movie/9001', { headers: { accept: 'text/markdown, text/html;q=0.8' } });
  expect(accepted.headers()['content-type']).toContain('text/markdown');
});

test('".md" URLs work for anyone: movie, show, season, episode and person', async ({ request }) => {
  const movie = await request.get('/movie/9001.md');
  expect(movie.headers()['content-type']).toContain('text/markdown');
  expect(movie.headers()['cache-control']).toContain('public');

  const show = await (await request.get('/tv/9100-harbor-lights.md')).text();
  expect(show).toContain('# Harbor Lights cast');
  expect(show).toContain('## Seasons');
  expect(show).toContain('https://castcasket.com/tv/9100-harbor-lights/season/1');

  expect(await (await request.get('/tv/9100/season/1.md')).text()).toContain('# Harbor Lights: Season 1 cast');
  const episode = await (await request.get('/tv/9100/season/1/episode/2.md')).text();
  expect(episode).toContain('S1 E2');
  expect(episode).toMatch(/\(https:\/\/castcasket\.com\/person\/22\).*died/);

  const person = await request.get('/person/5.md');
  expect(person.headers()['link']).toBe('<https://castcasket.com/person/5-elsie-marchetti>; rel="canonical"');
  const pt = await person.text();
  expect(pt).toContain('# Is Elsie Marchetti still alive?');
  expect(pt).toContain('No. Elsie Marchetti died on');
  expect(pt).toContain('## Known for');

  expect((await request.get('/movie/123456.md')).status()).toBe(404);
});

test('llms.txt and robots.txt point AI agents at the text, and shut out only the blocked ones', async ({ request }) => {
  const llms = await (await request.get('/llms.txt')).text();
  expect(llms).toContain('# CastCasket');
  expect(llms).toContain('https://castcasket.com/movie/{tmdb-id}.md');
  expect(llms).toContain('https://castcasket.com/lists/most-gone');
  expect(llms).not.toContain('Every page is listed');

  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toMatch(/User-agent: ClaudeBot\n(User-agent: .+\n)*Disallow: \/api\/\nDisallow: \/widgets\/\nDisallow: \/search\nDisallow: \/og\//);
  expect(robots).toMatch(/\n\nUser-agent: GPTBot\nUser-agent: PerplexityBot\nUser-agent: Amazonbot\nDisallow: \/\n/);
  expect(robots).toContain('Sitemap: https://castcasket.com/sitemap.xml');
});
