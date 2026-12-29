/**
 * Walks through CastCasket against fake TMDB and Wikidata data
 * (tests/fixtures/data.mjs): search, movie, show, season and episode pages,
 * the alive/dead verdicts, the cast filter, the JSON API and the cache.
 */
import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { clip, moreCredits, shortRole } from '../src/lib/format';
import { classics, homeExamples, recent } from '../src/config/examples';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;

test('health reports the database and TMDB key', async ({ request }) => {
  const res = await request.get('/health');
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ status: 'ok', db: 'ok', migrated: true, tmdb: 'configured' });
});

test('a migration that was never applied shows on /health, /status and the site report', async ({ request }) => {
  // Deploying with a plain `wrangler deploy` skips migrations; the site must say so, not quietly break.
  const exec = (sql: string) => execSync(`npx wrangler d1 execute DB --local --persist-to .wrangler/test-state --command "${sql}"`, { stdio: 'ignore' });
  exec("DELETE FROM d1_migrations WHERE name = '0008_title_genres.sql'");
  try {
    const res = await request.get('/health');
    expect(res.status()).toBe(503);
    expect(await res.json()).toMatchObject({ status: 'error', db: 'ok', migrated: false, pending: ['0008_title_genres.sql'] });
    const s = await (await request.get('/api/v1/status')).json();
    expect(s.status).toBe('degraded');
    expect(s.services.find((x: { name: string }) => x.name === 'Database migrations')).toMatchObject({ ok: false, detail: '1 not applied yet' });
  } finally {
    exec("INSERT INTO d1_migrations (name) VALUES ('0008_title_genres.sql')");
  }
  expect((await request.get('/health')).status()).toBe(200);
});

test('search from the home page lists movies, shows and people', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('still alive');
  await page.locator('#q-main').fill('all');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search\?q=all/);
  const results = page.locator('[data-results] li');
  await expect(results).toHaveCount(2);
  await expect(results.nth(0)).toContainText('Midnight Ferry');
  await expect(results.nth(0)).toContainText('1958');
  await expect(results.nth(1)).toContainText('Harbor Lights');
  const person = page.locator('[data-people-results] [data-person-result="1"]');
  await expect(person).toContainText('Ada Whitlock');
  await expect(person).toContainText('Midnight Ferry');
  await expect(person.getByRole('link')).toHaveAttribute('href', '/person/1-ada-whitlock');
  await expect(person.getByRole('button', { name: 'Follow Ada Whitlock' })).toBeVisible();
  await expect(person.getByRole('button', { name: 'Add Ada Whitlock to your picks' })).toBeVisible();
  await expect(results.nth(0).getByRole('button', { name: 'Follow Midnight Ferry' })).toBeVisible();
});

test('home page examples link straight to titles and mix classics with new ones', async ({ page }) => {
  await page.goto('/');
  const links = page.locator('[data-home-examples] a');
  await expect(links).toHaveCount(4);
  for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) {
    expect(href).toMatch(/^\/(movie|tv)\/\d+-[a-z0-9-]+$/);
  }
  const ids = (list: { kind: string; id: number }[]) => new Set(list.map((e) => `${e.kind}:${e.id}`));
  const old = ids(classics);
  const fresh = ids(recent);
  const seen = new Set<string>();
  for (let h = 0; h < 48; h++) {
    const set = homeExamples(new Date(Date.UTC(2026, 0, 1, h)));
    const keys = set.map((e) => `${e.kind}:${e.id}`);
    expect(new Set(keys).size).toBe(4);
    expect(keys.filter((k) => old.has(k))).toHaveLength(2);
    expect(keys.filter((k) => fresh.has(k))).toHaveLength(2);
    expect(set.filter((e) => e.kind === 'movie')).toHaveLength(2);
    keys.forEach((k) => seen.add(k));
  }
  // It rotates: two days of hours show far more than one set.
  expect(seen.size).toBeGreaterThan(20);
});

test('suggestions include people', async ({ page }) => {
  await page.goto('/');
  await page.locator('#q-main').pressSequentially('ada');
  const suggestion = page.locator('[data-search-list] a').first();
  await expect(suggestion).toContainText('Ada Whitlock');
  await expect(suggestion).toContainText('Person · Midnight Ferry');
  await suggestion.click();
  await expect(page).toHaveURL(/\/person\/1-ada-whitlock$/);
});

test('suggestions appear while typing', async ({ page }) => {
  await page.goto('/');
  await page.locator('#q-main').pressSequentially('harb');
  const suggestion = page.locator('[data-search-list] a').first();
  await expect(suggestion).toContainText('Harbor Lights');
  await expect(suggestion).toContainText('TV show');
  await suggestion.click();
  await expect(page).toHaveURL(/\/tv\/9100-harbor-lights$/);
});

test('movie page: summary, verdict, cast statuses and links', async ({ page }) => {
  const res = await page.goto('/movie/9001');
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/\/movie\/9001-midnight-ferry$/);
  await expect(page.locator('[data-title]')).toHaveText('Midnight Ferry');
  await expect(page.locator('[data-summary]')).toHaveText('Released in 1958 · 94 min · 12 cast members');
  await expect(page.locator('[data-verdict]')).toHaveText('About half and half');
  await expect(page.locator('[data-percent-dead]')).toHaveText('50%');
  await expect(page.locator('[data-count-alive]')).toHaveText('5');
  await expect(page.locator('[data-count-dead]')).toHaveText('5');
  await expect(page.getByText('Top-billed 10')).toBeVisible();
  await expect(page.getByText('More gone than here')).toBeVisible();
  await expect(page.getByText('Most recent death', { exact: true })).toBeVisible();
  await expect(page.locator('[data-stats]')).toContainText('Elsie Marchetti');

  const ada = page.locator('[data-person="1"]');
  await expect(ada).toHaveAttribute('data-status', 'dead');
  await expect(ada).toContainText('Died May 3, 1990 at 70');
  await expect(ada.getByRole('link', { name: 'Wikipedia' })).toHaveAttribute('href', 'https://en.wikipedia.org/wiki/Ada_Whitlock');
  await expect(ada.getByRole('link', { name: 'IMDb' })).toHaveAttribute('href', 'https://www.imdb.com/name/nm9000001/');

  // Year-only dates show as years with an approximate age.
  await expect(page.locator('[data-person="2"]')).toContainText('Died 2001 at about 76');
  await expect(page.locator('[data-person="3"]')).toHaveAttribute('data-status', 'alive');
  // Born 1890 with no death record is unknown, not alive.
  await expect(page.locator('[data-person="6"]')).toHaveAttribute('data-status', 'unknown');
  // Not in Wikidata: TMDB's person record fills in.
  const gus = page.locator('[data-person="7"]');
  await expect(gus).toHaveAttribute('data-status', 'dead');
  await expect(gus.getByRole('link', { name: 'IMDb' })).toHaveAttribute('href', 'https://www.imdb.com/name/nm9000007/');
  await expect(page.locator('[data-person="8"]')).toHaveAttribute('data-status', 'unknown');

  await expect(page.getByRole('link', { name: 'IMDb' }).first()).toHaveAttribute('href', 'https://www.imdb.com/title/tt9000001/');
});

test('cast filter shows only the chosen status', async ({ page }) => {
  await page.goto('/movie/9001-midnight-ferry');
  await page.getByRole('button', { name: /^Dead/ }).click();
  await expect(page.locator('[data-status]:visible')).toHaveCount(5);
  await expect(page.locator('[data-status="alive"]:visible')).toHaveCount(0);
  await page.getByRole('button', { name: /^Unknown/ }).click();
  await expect(page.locator('[data-status]:visible')).toHaveCount(2);
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(page.locator('[data-status]:visible')).toHaveCount(12);
});

test('dead cast are easy to spot: gone row, photo badges, and the bar filters the cast', async ({ page }) => {
  await page.goto('/movie/9001-midnight-ferry');
  // Everyone who died, in billing order, right under the verdict, including June (billed below the main cast).
  const gone = page.locator('[data-gone] [data-gone-person]');
  expect(await gone.evaluateAll((els) => els.map((e) => e.getAttribute('data-gone-person')))).toEqual(['1', '2', '5', '7', '10']);
  await expect(page.locator('[data-gone]')).toContainText('June Calloway');
  // Main cast photos carry their status; a note points to the dead billed lower.
  await expect(page.locator('[data-main-status="dead"]')).toHaveCount(4);
  await expect(page.locator('[data-main-status="dead"] [data-main-badge]').first()).toHaveText('† Dead');
  await expect(page.locator('[data-main-status="alive"] [data-main-badge]').first()).toHaveText('Alive');
  await expect(page.locator('[data-gone-below]')).toHaveText(/1 more cast member has died/);
  // Tapping the violet part of the bar shows only the dead.
  await page.locator('[data-status-bar] [data-filter-link="dead"]').click();
  await expect(page.locator('[data-filter-button="dead"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-status]:visible')).toHaveCount(5);
  await page.locator('[data-stats] li [data-filter-link="unknown"]').click();
  await expect(page.locator('[data-status]:visible')).toHaveCount(2);
  await page.locator('[data-gone-below] a').click();
  await expect(page.locator('[data-filter-button="dead"]')).toHaveAttribute('aria-pressed', 'true');
});

test('on phones the verdict comes before the blurb and where to watch', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': '203.0.113.32' });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/movie/9001-midnight-ferry');
  const y = async (sel: string) => (await page.locator(sel).boundingBox())!.y;
  const stats = await y('[data-stats]');
  expect(stats).toBeLessThan(await y('[data-overview-phone]'));
  expect(stats).toBeLessThan(await y('[data-watch]'));
  expect(await y('[data-overview-phone]')).toBeLessThan(await y('[data-watch]'));
});

test('show, season and episode pages', async ({ page }) => {
  await page.goto('/tv/9100');
  await expect(page).toHaveURL(/\/tv\/9100-harbor-lights$/);
  await expect(page.locator('[data-summary]')).toHaveText('Ran 1975–1982 · 140 episodes · 2 seasons · 6 cast members');
  await expect(page.locator('[data-verdict]')).toHaveText('Nearly everyone is still here');
  await expect(page.locator('[data-percent-dead]')).toHaveText('17%');
  await expect(page.locator('[data-person="3"]')).toContainText('140 eps');

  await page.getByRole('link', { name: /Season 1/ }).click();
  await expect(page).toHaveURL(/\/tv\/9100-harbor-lights\/season\/1$/);
  await expect(page.locator('[data-title]')).toHaveText('Season 1');
  await expect(page.locator('[data-summary]')).toHaveText('Aired in 1975 · 3 episodes · 3 cast members');

  await page.getByRole('link', { name: /2\. The Storm/ }).click();
  await expect(page).toHaveURL(/\/season\/1\/episode\/2$/);
  await expect(page.locator('[data-title]')).toHaveText('S1 E2 · The Storm');
  const otto = page.locator('[data-person="22"]');
  await expect(otto).toContainText('Guest star');
  await expect(otto).toHaveAttribute('data-status', 'dead');
  // No TMDB photo: the Wikimedia Commons one is used.
  await expect(otto.locator('img')).toHaveAttribute('src', /commons\.wikimedia\.org.*width=300/);
  await expect(page.getByRole('link', { name: 'Season 1' })).toBeVisible();
});

test('unknown titles get a 404 page', async ({ page }) => {
  const res = await page.goto('/movie/123456');
  expect(res?.status()).toBe(404);
  await expect(page.locator('[data-error]')).toContainText('Nothing here');
  expect((await page.goto('/tv/not-a-number'))?.status()).toBe(404);
});

test('API: search, movie, show, season, episode', async ({ request }) => {
  const index = await request.get('/api/v1');
  expect((await index.json()).endpoints.movie).toBe('/api/v1/movie/{tmdbId}');

  const noQuery = await request.get('/api/v1/search');
  expect(noQuery.status()).toBe(400);

  const search = await request.get('/api/v1/search?q=midnight');
  expect(search.headers()['access-control-allow-origin']).toBe('*');
  const s = await search.json();
  expect(s.results).toEqual([expect.objectContaining({ kind: 'movie', id: 9001, title: 'Midnight Ferry', year: 1958, path: '/movie/9001-midnight-ferry' })]);
  expect(s.people).toEqual([]);
  const withPeople = await (await request.get('/api/v1/search?q=ada')).json();
  expect(withPeople.results).toEqual([]);
  expect(withPeople.people).toEqual([expect.objectContaining({ id: 1, name: 'Ada Whitlock', knownFor: ['Midnight Ferry'], path: '/person/1-ada-whitlock' })]);

  const movie = await (await request.get('/api/v1/movie/9001')).json();
  expect(movie).toMatchObject({
    kind: 'movie',
    id: 9001,
    released: '1958-04-02',
    stats: { total: 12, alive: 5, dead: 5, unknown: 2, percentDead: 50, verdict: 'About half and half', tone: 'mixed' },
    latestDeath: { id: 5, name: 'Elsie Marchetti', died: '2025-11-20', age: 95 },
    links: { imdb: 'https://www.imdb.com/title/tt9000001/', wikipedia: 'https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/Q9000001' },
  });
  const ada = movie.cast.find((c: { id: number }) => c.id === 1);
  expect(ada).toMatchObject({ status: 'dead', born: '1920-02-11', died: '1990-05-03', age: 70, character: 'Role 1', photo: { source: 'tmdb' } });

  const tv = await (await request.get('/api/v1/tv/9100')).json();
  expect(tv).toMatchObject({ kind: 'tv', years: { start: 1975, end: 1982, running: false }, episodeCount: 140, seasonCount: 2 });
  expect(tv.seasons.map((x: { path: string }) => x.path)).toEqual(['/tv/9100-harbor-lights/season/1', '/tv/9100-harbor-lights/season/2']);

  const season = await (await request.get('/api/v1/tv/9100/season/1')).json();
  expect(season).toMatchObject({ kind: 'season', seasonNumber: 1, show: { id: 9100, title: 'Harbor Lights' } });
  expect(season.episodes).toHaveLength(3);

  const episode = await (await request.get('/api/v1/tv/9100/season/1/episode/2')).json();
  expect(episode).toMatchObject({ kind: 'episode', seasonNumber: 1, episodeNumber: 2, stats: { total: 3 } });
  expect(episode.cast.find((c: { id: number }) => c.id === 22)).toMatchObject({ guest: true, photo: { source: 'wikimedia' } });

  const missing = await request.get('/api/v1/movie/123456');
  expect(missing.status()).toBe(404);
  expect(await missing.json()).toEqual({ error: 'Not found on TMDB.' });
});

test('where to watch: thin strip under the header, by country, hidden when none', async ({ page, request }) => {
  // Its own IP, so later tests keep their rate-limit budget.
  const ip = { 'cf-connecting-ip': '203.0.113.31' };
  await page.setExtraHTTPHeaders(ip);
  await page.goto('/movie/9001-midnight-ferry');
  const strip = page.locator('[data-watch]');
  await expect(strip).toHaveAttribute('data-watch', 'US');
  // Streaming first, in TMDB's priority order, then rent or buy (each service once).
  expect(await strip.locator('[data-watch-stream] img').evaluateAll((els) => els.map((e) => e.getAttribute('alt')))).toEqual(['FlixBox', 'Streamly', 'Free Reels']);
  expect(await strip.locator('[data-watch-paid] img').evaluateAll((els) => els.map((e) => e.getAttribute('alt')))).toEqual(['Corner Video', 'Disc Shop']);
  await expect(strip.locator('[data-watch-credit]')).toContainText('JustWatch');
  await expect(strip.locator('[data-watch-credit]')).toHaveAttribute('href', 'https://www.themoviedb.org/movie/9001-midnight-ferry/watch?locale=US');
  // Between the header and the cast.
  const [stripY, statsY] = await Promise.all([strip.boundingBox(), page.locator('[data-stats]').boundingBox()]);
  expect(stripY!.y).toBeLessThan(statsY!.y);
  const box = await strip.boundingBox();
  expect(box!.height).toBeLessThan(60);

  // The visitor's country picks the list; nothing there means no strip.
  await page.setExtraHTTPHeaders({ ...ip, 'cf-ipcountry': 'GB' });
  await page.goto('/movie/9001-midnight-ferry');
  await expect(page.locator('[data-watch]')).toHaveAttribute('data-watch', 'GB');
  await expect(page.locator('[data-watch-stream]')).toHaveCount(0);
  await page.setExtraHTTPHeaders({ ...ip, 'cf-ipcountry': 'FR' });
  await page.goto('/movie/9001-midnight-ferry');
  await expect(page.locator('[data-title]')).toHaveText('Midnight Ferry');
  await expect(page.locator('[data-watch]')).toHaveCount(0);
  await page.setExtraHTTPHeaders(ip);
  await page.goto('/movie/9002');
  await expect(page.locator('[data-watch]')).toHaveCount(0);

  // Shows, and their seasons, use the show's list.
  await page.goto('/tv/9100-harbor-lights/season/1');
  expect(await page.locator('[data-watch-stream] img').evaluateAll((els) => els.map((e) => e.getAttribute('alt')))).toEqual(['Free Reels']);

  // API: ?region=, default US; one TMDB call per title covers every country.
  const us = await (await request.get('/api/v1/movie/9001', { headers: ip })).json();
  expect(us.watch).toMatchObject({ region: 'US', attribution: 'JustWatch', rent: [{ id: 10, name: 'Corner Video' }], buy: [{ id: 11, name: 'Disc Shop' }] });
  expect(us.watch.stream.map((p: { name: string }) => p.name)).toEqual(['FlixBox', 'Streamly', 'Free Reels']);
  const gb = await (await request.get('/api/v1/movie/9001?region=gb', { headers: ip })).json();
  expect(gb.watch).toMatchObject({ region: 'GB', stream: [], rent: [], buy: [{ name: 'Disc Shop' }] });
  expect((await (await request.get('/api/v1/movie/9001?region=FR', { headers: ip })).json()).watch).toBeNull();
  const calls = await (await request.get(`${MOCK}/__calls`)).json();
  expect(calls['/movie/9001/watch/providers']).toBe(1);
});

test('lookups are cached (edge cache), not looked up twice', async ({ request }) => {
  await request.get('/api/v1/movie/9001');
  await request.get('/movie/9001-midnight-ferry');
  const calls = await (await request.get(`${MOCK}/__calls`)).json();
  expect(calls['/movie/9001']).toBe(1);
  expect(calls['/person/7']).toBe(1);
});

test('title pages: search title, answer, checked date and structured data', async ({ page }) => {
  await page.goto('/movie/9001-midnight-ferry');
  await expect(page).toHaveTitle("Midnight Ferry (1958) cast: who's still alive? · CastCasket");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /^5 of the 10 cast members of Midnight Ferry with records are still alive, and 5 have died \(50%\)\. The most recent death was Elsie Marchetti on Nov 20, 2025, aged 95\./);
  await expect(page.locator('[data-answer]')).toContainText('Cast status checked');
  const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
  const movie = JSON.parse(ld[0]);
  expect(movie).toMatchObject({ '@type': 'Movie', name: 'Midnight Ferry', datePublished: '1958-04-02' });
  expect(movie.actor.find((a: { name: string }) => a.name === 'Ada Whitlock')).toMatchObject({ birthDate: '1920-02-11', deathDate: '1990-05-03' });
  // Year-only dates aren't claimed as exact days.
  expect(movie.actor.find((a: { name: string }) => a.name === 'Bram Tolliver').deathDate).toBeUndefined();
  expect(JSON.parse(ld[1])['@type']).toBe('BreadcrumbList');
  await page.goto('/tv/9100-harbor-lights');
  await expect(page).toHaveTitle("Harbor Lights (1975–1982) cast: who's still alive? · CastCasket");
});

test('looked-up titles fill the lists, home page and sitemap', async ({ page, request }) => {
  await expect
    .poll(async () => (await (await request.get('/api/v1/lists/recent-losses')).json()).items.map((i: { title: string }) => i.title))
    .toEqual(['Midnight Ferry', 'Harbor Lights']);
  const deaths = (await (await request.get('/api/v1/lists/recent-deaths')).json()).items;
  expect(deaths).toEqual([
    expect.objectContaining({
      id: 5, name: 'Elsie Marchetti', path: '/person/5-elsie-marchetti', died: '2025-11-20', titles: [{ title: 'Midnight Ferry', path: '/movie/9001-midnight-ferry', character: 'Role 5' }],
      latest: { title: 'Midnight Ferry', path: '/movie/9001-midnight-ferry', character: 'Role 5', kind: 'movie', year: expect.any(Number) },
      credits: { movies: 1, shows: 0 },
    }),
  ]);
  const gone = (await (await request.get('/api/v1/lists/most-gone')).json()).items;
  expect(gone.map((i: { id: number }) => i.id)).toEqual([9001]);
  expect((await request.get('/api/v1/lists/nope')).status()).toBe(404);

  await page.goto('/lists/recent-losses');
  await expect(page.locator('[data-list] li').first()).toContainText('Midnight Ferry');
  await page.goto('/lists/recent-deaths');
  await expect(page.locator('[data-death="5"]')).toContainText('Died Nov 20, 2025, aged 95');
  await expect(page.locator('[data-death="5"] [data-death-credits]')).toHaveText('Midnight Ferry as Role 5');
  // Every death links to that person's page, by name and by photo.
  await expect(page.locator('[data-death="5"] [data-death-person]')).toHaveAttribute('href', '/person/5-elsie-marchetti');
  await expect(page.locator('[data-death="5"] a[aria-label="About Elsie Marchetti"]')).toHaveAttribute('href', '/person/5-elsie-marchetti');
  await page.goto('/');
  await expect(page.locator('[data-home-deaths] [data-death-person]').first()).toHaveAttribute('href', '/person/5-elsie-marchetti');
  await expect(page.locator('[data-home-losses]')).toContainText('Harbor Lights');
  await expect(page.locator('[data-home-deaths]')).toContainText('Elsie Marchetti');

  // /sitemap.xml is an index: pages, titles and people in their own files.
  const index = await (await request.get('/sitemap.xml')).text();
  expect(index).toContain('<sitemapindex');
  expect(index).toContain('/sitemaps/titles-1.xml</loc>');
  const titles = await (await request.get('/sitemaps/titles-1.xml')).text();
  expect(titles).toContain('/movie/9001-midnight-ferry</loc><lastmod>');
  expect(titles).toContain('/tv/9100-harbor-lights</loc>');
  expect(await (await request.get('/sitemaps/pages.xml')).text()).toContain('/lists/most-gone</loc>');
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap: https://castcasket.com/sitemap.xml');

  // Status counts come from the shared read cache (off in tests) next to a live database check.
  const status = await (await request.get('/api/v1/status')).json();
  expect(status.services[0]).toEqual({ name: 'Database', ok: true, detail: 'Connected' });
  expect(status.counts.titles).toBeGreaterThanOrEqual(2);
  // The home page asks for items only: no list answer carries the internal "partial" flag.
  expect((await (await request.get('/api/v1/lists/recent-losses')).json()).partial).toBeUndefined();
});

test('the scheduled refresh adds popular titles nobody has looked up', async ({ request }) => {
  expect((await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000')).ok()).toBe(true);
  await expect
    .poll(async () => (await (await request.get('/api/v1/lists/still-here')).json()).items.map((i: { title: string }) => i.title), { timeout: 15_000 })
    .toEqual(['Quiet Harbor']);
});

test('every cron run sweeps a slice of the cache for expired rows', async ({ request }) => {
  // Its own IP, so polling doesn't use up the shared per-IP lookup limit the later tests need.
  const lastRun = async () => (await (await request.get('/api/v1/status', { headers: { 'cf-connecting-ip': '203.0.113.7' } })).json()).lastCronRun;
  const before = (await lastRun())?.at;
  // 2026-12-12 12:00 UTC: not the midnight run, and it still cleans.
  expect((await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797076800000')).ok()).toBe(true);
  await expect.poll(async () => (await lastRun())?.at !== before, { timeout: 15_000 }).toBe(true);
  expect(typeof (await lastRun()).purged).toBe('number');
});

test('works at 375px wide in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const path of ['/', '/search?q=all', '/movie/9001-midnight-ferry', '/tv/9100-harbor-lights/season/1', '/lists/recent-deaths', '/lists/most-gone']) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

test('recent death rows sum up the rest of a career in a few words', () => {
  expect(moreCredits(0, 0)).toBe('');
  expect(moreCredits(1, 0)).toBe('and 1 more');
  expect(moreCredits(0, 1)).toBe('and 1 more');
  expect(moreCredits(37, 0)).toBe('and 37 more movies');
  expect(moreCredits(0, 22)).toBe('and 22 more shows');
  expect(moreCredits(4, 1)).toBe('and 5 more (4 movies, 1 show)');
  expect(shortRole('Self / Host / Narrator')).toBe('Self');
  expect(shortRole(null)).toBe('');
  expect(shortRole('A'.repeat(60))).toBe(`${'A'.repeat(39)}…`);
});

test('card text is cut to a fixed length at a word break', () => {
  expect(clip('Short title', 100)).toBe('Short title');
  expect(clip(null, 10)).toBe('');
  expect(clip('one  two\nthree', 100)).toBe('one two three');
  const long = clip('alpha beta gamma delta epsilon zeta', 20);
  expect(long.length).toBeLessThanOrEqual(20);
  expect(long).toBe('alpha beta gamma…');
  expect(clip('x'.repeat(300), 100)).toBe(`${'x'.repeat(99)}…`);
});

test('long titles and overviews stay inside fixed-size cards, desktop and phone', async ({ page }) => {
  for (const [width, scheme] of [[1280, 'light'], [375, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/search?q=longwinded');
    const cards = page.locator('[data-results] [data-result]');
    await expect(cards).toHaveCount(3);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px`).toBeLessThanOrEqual(0);
    // Titles: at most two lines, and the server cut the text too (full text in the tooltip).
    for (const title of await page.locator('[data-results] [data-card-title]').all()) {
      const { lines, text, full } = await title.evaluate((el) => ({
        lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
        text: el.textContent ?? '',
        full: el.getAttribute('title') ?? '',
      }));
      expect(lines, `${width}px ${full.slice(0, 20)}`).toBeLessThanOrEqual(2);
      expect(text.length).toBeLessThanOrEqual(100);
    }
    for (const o of await page.locator('[data-results] [data-card-overview]').all()) {
      expect(((await o.textContent()) ?? '').length).toBeLessThanOrEqual(240);
    }
    // Cards in a row share a height, and none is taller than a poster card should be.
    const heights = await cards.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    for (const h of heights) expect(h, `${width}px`).toBeLessThan(220);
    const widths = await cards.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right));
    for (const r of widths) expect(r).toBeLessThanOrEqual(width);
  }
});

test('a lookup TMDB refuses as too many requests is tried again', async ({ request }) => {
  const busy = (n: number) => request.get(`${MOCK}/__tmdb?path=/search/multi&busy=${n}`);
  await busy(2);
  expect((await request.get('/api/v1/search?q=busy-twice')).status()).toBe(200);
  // Still refused after that: the visitor hears about it.
  await busy(3);
  const res = await request.get('/api/v1/search?q=busy-longer');
  await busy(0);
  expect(res.status()).toBe(502);
  expect((await res.json()).error).toContain('429');
});
