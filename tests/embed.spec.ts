/**
 * Embeds (src/lib/embed.ts): the iframe card, SVG badges, their JSON, refresh
 * tiers and caching, framing headers, and the Embed page and buttons.
 */
import { expect, test } from '@playwright/test';

// Its own IP, so the per-IP lookup limit isn't shared with other spec files.
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.77' } });

test('embed: iframe card for a movie, framable, cached for its tier, not an arrival', async ({ request }) => {
  const res = await request.get('/embed/movie/9001');
  expect(res.status()).toBe(200);
  const h = res.headers();
  expect(h['content-type']).toContain('text/html');
  // Any site may frame it; scripts are off.
  expect(h['x-frame-options']).toBeUndefined();
  expect(h['content-security-policy']).toContain('frame-ancestors *');
  expect(h['content-security-policy']).toContain("script-src 'none'");
  // Midnight Ferry (1958) still has living cast and no recent death: the "watch" tier (6 hours), browsers an hour.
  expect(h['x-refresh-tier']).toBe('watch');
  expect(h['cache-control']).toBe('public, max-age=3600');
  // Loads inside other sites aren't arrivals (no attribution cookie).
  expect(h['set-cookie'] ?? '').not.toContain('cc_src');
  const html = await res.text();
  expect(html).toContain('Midnight Ferry');
  expect(html).toContain('Movie · 1958');
  expect(html).toContain('50% of the cast has died');
  expect(html).toContain('5 alive · 5 dead · 2 unknown');
  expect(html).toContain('href="https://castcasket.com/movie/9001-midnight-ferry?ref=embed"');
  expect(html).not.toContain('<script');

  // Forced dark colors, and the same answer again (edge cache or not).
  const dark = await (await request.get('/embed/movie/9001?theme=dark')).text();
  expect(dark).not.toContain('prefers-color-scheme');
  expect(await (await request.get('/embed/movie/9001')).text()).toContain('50% of the cast has died');
});

test('embed: SVG badges, flat and card', async ({ request }) => {
  const flat = await request.get('/badge/movie/9001.svg');
  expect(flat.status()).toBe(200);
  expect(flat.headers()['content-type']).toContain('image/svg+xml');
  const svg = await flat.text();
  expect(svg).toMatch(/^<svg /);
  expect(svg).toContain('Midnight Ferry');
  expect(svg).toContain('50% gone');

  const card = await (await request.get('/badge/movie/9001.svg?style=card')).text();
  expect(card).toContain('5 alive · 5 dead · 2 unknown');
  expect(card).toContain('width="400"');
  const darkCard = await (await request.get('/badge/movie/9001.svg?style=card&theme=dark')).text();
  expect(darkCard).not.toEqual(card);

  const person = await request.get('/badge/person/1.svg');
  expect(person.headers()['x-refresh-tier']).toBe('settled');
  expect(await person.text()).toContain('died 1990');

  for (const path of ['/badge/season/1.svg', '/badge/movie/abc.svg', '/badge/movie/9001.png', '/embed/episode/1', '/embed/movie/0', '/embed/movie/123456']) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
});

test('embed: JSON with refresh tiers and code to paste', async ({ request }) => {
  const movie = await (await request.get('/api/v1/embed/movie/9001')).json();
  expect(movie).toMatchObject({ kind: 'movie', id: 9001, name: 'Midnight Ferry', path: '/movie/9001-midnight-ferry', short: '50% gone', tone: 'mixed', person: null });
  expect(movie.stats).toEqual({ total: 12, alive: 5, dead: 5, unknown: 2, percentDead: 50 });
  expect(movie.refresh).toMatchObject({ tier: 'watch', seconds: 21600 });
  expect(Date.parse(movie.refresh.nextCheck)).toBeGreaterThan(Date.now());
  expect(movie.embed.iframe).toContain('src="https://castcasket.com/embed/movie/9001"');
  expect(movie.embed.markdown).toBe('[![Midnight Ferry on CastCasket](https://castcasket.com/badge/movie/9001.svg)](https://castcasket.com/movie/9001-midnight-ferry?ref=embed)');

  // Died ten days ago: the "news" tier, rechecked hourly.
  const recent = await (await request.get('/api/v1/embed/person/23')).json();
  expect(recent).toMatchObject({ headline: 'Has died', tone: 'dead', refresh: { tier: 'news', seconds: 3600 } });
  expect(recent.person.status).toBe('dead');

  // Alive, under 80: "active" (a day).
  const alive = await (await request.get('/api/v1/embed/person/4')).json();
  expect(alive).toMatchObject({ headline: 'Still alive', tone: 'alive', refresh: { tier: 'active', seconds: 86400 } });
  expect(alive.short).toMatch(/^alive · \d+$/);

  // Everyone but one gone: last one standing in the note.
  const reel = await (await request.get('/api/v1/embed/movie/9003')).json();
  expect(reel.note).toBe('Last one standing: Cora Pennington');

  expect((await request.get('/api/v1/embed/season/1')).status()).toBe(404);
  expect((await request.get('/api/v1/embed/movie/123456')).status()).toBe(404);
});

test('embed: Embed buttons and the embed page with code', async ({ page, request }) => {
  await page.goto('/movie/9001-midnight-ferry');
  await expect(page.locator('[data-embed-link]')).toHaveAttribute('href', '/widgets/movie/9001');
  await page.goto('/person/4-dex-halloran');
  await expect(page.locator('[data-embed-link]')).toHaveAttribute('href', '/widgets/person/4');

  await page.goto('/widgets/movie/9001');
  await expect(page.locator('h1')).toHaveText('Embed Midnight Ferry');
  await expect(page.locator('[data-refresh]')).toHaveText('6 hours');
  await expect(page.locator('#code-iframe')).toHaveValue(/<iframe src="https:\/\/castcasket\.com\/embed\/movie\/9001"/);
  await expect(page.locator('#code-md')).toHaveValue(/badge\/movie\/9001\.svg/);
  await expect(page.locator('#code-card')).toHaveValue(/9001\.svg\?style=card/);
  await expect(page.locator('[data-preview-widget]')).toHaveAttribute('src', '/embed/movie/9001');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect((await request.get('/widgets/movie/123456')).status()).toBe(404);
  expect((await request.get('/widgets/season/1')).status()).toBe(404);

  await page.goto('/widgets');
  await expect(page.locator('[data-tiers] li')).toHaveCount(4);
  expect(await (await request.get('/sitemaps/pages.xml')).text()).toContain('/widgets</loc>');
});
