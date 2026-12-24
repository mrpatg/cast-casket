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
  expect(movie.embed.script).toBe(
    '<div class="castcasket" data-kind="movie" data-id="9001"><a href="https://castcasket.com/movie/9001-midnight-ferry?ref=embed">Midnight Ferry on CastCasket</a></div>\n<script async src="https://castcasket.com/embed/v1.js"></script>',
  );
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
  await expect(page.locator('#code-script')).toHaveValue(/<script async src="https:\/\/castcasket\.com\/embed\/v1\.js"><\/script>/);
  // The page's own preview is the script widget.
  await expect(page.locator('[data-preview-script] .castcasket[data-cc-ready]')).toHaveCount(1);
  await expect(page.locator('#code-iframe')).toHaveValue(/<iframe src="https:\/\/castcasket\.com\/embed\/movie\/9001"/);
  await expect(page.locator('#code-md')).toHaveValue(/badge\/movie\/9001\.svg/);
  await expect(page.locator('#code-card')).toHaveValue(/9001\.svg\?style=card/);
  await expect(page.locator('[data-preview-widget]')).toHaveAttribute('src', '/embed/movie/9001');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect((await request.get('/widgets/movie/123456')).status()).toBe(404);
  expect((await request.get('/widgets/season/1')).status()).toBe(404);

  await page.goto('/widgets');
  await expect(page.locator('[data-tiers] li')).toHaveCount(4);
  // Sectioned, with the code in copyable blocks instead of inline in the text.
  await expect(page.locator('[data-section]')).toHaveCount(3);
  await expect(page.locator('[data-kinds] li')).toHaveCount(3);
  await expect(page.locator('#dev-widget')).toContainText('<script async src="https://castcasket.com/embed/v1.js"></script>');
  await expect(page.locator('#dev-batch')).toContainText('/api/v1/embed?items=movie:603,person:6384');
  // Cloudflare challenges /api/v1/embed/{kind}/{id}, so nothing here may send developers to it.
  await expect(page.locator('#dev-one')).toContainText('/api/v1/embed?items=movie:603');
  expect(await page.content()).not.toContain('/api/v1/embed/');
  await expect(page.locator('[data-params] tbody tr')).toHaveCount(6);
  await page.locator('[data-copy="dev-markdown"]').click();
  await expect(page.getByText('Code copied.')).toBeVisible();
  expect(await (await request.get('/sitemaps/pages.xml')).text()).toContain('/widgets</loc>');
});

test('embed: batch endpoint', async ({ request }) => {
  const res = await request.get('/api/v1/embed?items=movie:9001,person:1,movie:9001,movie:123456');
  expect(res.status()).toBe(200);
  expect(res.headers()['access-control-allow-origin']).toBe('*');
  const { items } = await res.json();
  expect(items.map((i: { key: string }) => i.key)).toEqual(['movie:9001', 'person:1', 'movie:123456']);
  expect(items[0].embed.name).toBe('Midnight Ferry');
  expect(items[0].html).toContain('class="card"');
  expect(items[0].html).toContain('50% of the cast has died');
  expect(items[1].embed.refresh.tier).toBe('settled');
  expect(items[2]).toEqual({ key: 'movie:123456', embed: null, html: null, pending: false });

  // Only a few uncached ones are worked out per call; the rest wait for the next ask.
  const fresh = await (await request.get('/api/v1/embed?items=person:9,person:10,person:11,person:12,person:20,person:21,person:22')).json();
  expect(fresh.items.filter((i: { pending: boolean }) => i.pending).length).toBe(2);
  expect(fresh.items.filter((i: { html: string | null }) => i.html).length).toBe(5);

  for (const q of ['', '?items=', '?items=season:1', '?items=movie:abc', `?items=${Array.from({ length: 21 }, (_, i) => `movie:${i + 1}`).join(',')}`]) {
    expect((await request.get(`/api/v1/embed${q}`)).status(), q).toBe(400);
  }
});

test('embed: loader script draws every widget on a page from one request, in Shadow DOM', async ({ page, request, baseURL }) => {
  const js = await request.get('/embed/v1.js');
  expect(js.headers()['content-type']).toContain('javascript');
  expect(js.headers()['cache-control']).toContain('max-age=86400');
  expect(await js.text()).toContain('CastCasket');

  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/embed')) calls.push(r.url());
  });
  // Someone else's page: two widgets and their own styles that mustn't leak in.
  await page.goto('/widgets');
  await page.setContent(`<!DOCTYPE html><style>p{color:rgb(255,0,0)!important;font-size:40px}</style>
    <div class="castcasket" data-kind="movie" data-id="9001"><a href="${baseURL}/movie/9001">Midnight Ferry</a></div>
    <div class="castcasket" data-kind="person" data-id="4" data-theme="dark"><a href="${baseURL}/person/4">Dex Halloran</a></div>
    <div class="castcasket" data-kind="movie" data-id="9001"></div>
    <script async src="${baseURL}/embed/v1.js"></script>`);
  await expect(page.locator('.castcasket[data-cc-ready]')).toHaveCount(3);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('items=movie:9001,person:4');
  const shadow = await page.locator('.castcasket').first().evaluate((el) => {
    const head = el.shadowRoot!.querySelector('.head')!;
    return { text: el.shadowRoot!.textContent, color: getComputedStyle(head).color, link: el.shadowRoot!.querySelector('a')!.getAttribute('href') };
  });
  expect(shadow.text).toContain('50% of the cast has died');
  expect(shadow.color).not.toBe('rgb(255, 0, 0)');
  expect(shadow.link).toBe('https://castcasket.com/movie/9001-midnight-ferry?ref=embed');
  expect(await page.locator('.castcasket').nth(1).evaluate((el) => el.shadowRoot!.textContent)).toContain('Still alive');

  // Widgets added later: CastCasket.load().
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.className = 'castcasket';
    d.dataset.kind = 'person';
    d.dataset.id = '1';
    document.body.appendChild(d);
    (window as unknown as { CastCasket: { load(): void } }).CastCasket.load();
  });
  await expect(page.locator('.castcasket[data-cc-ready]')).toHaveCount(4);
});
