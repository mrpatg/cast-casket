/**
 * "Last one standing" callouts and list, share images and the status page.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

test('last one standing: callout, API field, answer sentence and list', async ({ page, request }) => {
  const movie = await (await request.get('/api/v1/movie/9003')).json();
  expect(movie.lastSurvivor).toEqual({ id: 3, name: 'Cora Pennington', character: 'Lead 3', age: expect.any(Number), scope: 'cast' });
  // Not when more than one is alive.
  expect((await (await request.get('/api/v1/movie/9001')).json()).lastSurvivor).toBeNull();

  await page.goto('/movie/9003-last-reel');
  await expect(page.locator('[data-last-survivor]')).toContainText('Last one standing: Cora Pennington');
  await expect(page.locator('[data-last-survivor]')).toContainText('only cast member on record still alive');
  await expect(page.locator('[data-last-survivor] a')).toHaveAttribute('href', '/person/3-cora-pennington');
  await expect(page.locator('[data-latest-death]')).toHaveAttribute('href', /^\/person\/\d+-[a-z-]+$/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Cora Pennington is the last surviving cast member\./);

  await expect
    .poll(async () => (await (await request.get('/api/v1/lists/last-one-standing')).json()).items.map((i: { title: string }) => i.title), { timeout: 15_000 })
    .toEqual(['Last Reel']);
  await page.goto('/lists/last-one-standing');
  await expect(page.locator('[data-list]')).toContainText('Last one standing: Cora Pennington');
});

test('link previews: Open Graph and Twitter tags in the server HTML', async ({ request }) => {
  // Crawlers (Messenger, iMessage, Slack, X) don't run scripts: read the raw HTML, as they do.
  const meta = async (path: string) => {
    const res = await request.get(path, { headers: { 'user-agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' } });
    expect(res.status(), path).toBe(200);
    const html = await res.text();
    const tags: Record<string, string> = {};
    for (const m of html.matchAll(/<meta (?:property|name)="((?:og|twitter):[\w:]+)" content="([^"]*)"/g)) tags[m[1]] ??= m[2];
    return tags;
  };

  // A movie with a backdrop: the page's header image, wide card.
  const movie = await meta('/movie/9001-midnight-ferry');
  expect(movie).toMatchObject({
    'og:type': 'video.movie',
    'og:url': 'http://localhost:8788/movie/9001-midnight-ferry',
    'og:image': 'http://127.0.0.1:8799/t/p/w1280/midnight-bg.jpg',
    'og:image:width': '1280',
    'og:image:height': '720',
    'twitter:card': 'summary_large_image',
    'twitter:image': 'http://127.0.0.1:8799/t/p/w1280/midnight-bg.jpg',
  });
  expect(movie['og:title']).toContain('Midnight Ferry (1958)');
  expect(movie['twitter:title']).toBe(movie['og:title']);
  expect(movie['og:description']).toMatch(/cast members of Midnight Ferry/);
  expect(movie['twitter:description']).toBe(movie['og:description']);
  expect(movie['og:image:alt']).toBe('Midnight Ferry');

  // A show without a backdrop: its share card.
  const tv = await meta('/tv/9100-harbor-lights');
  expect(tv).toMatchObject({ 'og:type': 'video.tv_show', 'og:image': 'http://localhost:8788/og/tv/9100.png', 'og:image:width': '1200', 'twitter:card': 'summary_large_image' });

  // A season without either: the poster, small card.
  const season = await meta('/tv/9100-harbor-lights/season/1');
  expect(season['og:image']).toMatch(/\/w342\/harbor\.jpg$/);
  expect(season['twitter:card']).toBe('summary');

  // People get their card; every other page gets the site card.
  expect(await meta('/person/1-ada-whitlock')).toMatchObject({ 'og:type': 'profile', 'og:image': 'http://localhost:8788/og/person/1.png' });
  for (const path of ['/', '/about', '/lists/recent-deaths']) {
    expect(await meta(path), path).toMatchObject({ 'og:type': 'website', 'og:image': 'http://localhost:8788/og/site/default.png', 'twitter:card': 'summary_large_image' });
  }
});

test('share images: PNG cards for titles, people and picks', async ({ page, request }) => {
  for (const path of ['/og/movie/9001.png', '/og/tv/9100.png', '/og/person/1.png', '/og/site/default.png']) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['content-type']).toBe('image/png');
    const body = await res.body();
    expect(body.subarray(1, 4).toString()).toBe('PNG');
    expect(body.length).toBeGreaterThan(5000);
  }
  // Picks: a shared lineup gets its own card.
  const signup = await request.post('/api/auth/sign-up/email', { data: { name: 'Card', email: `card-${Date.now()}@example.com`, password: 'correct-horse-9' }, headers: { origin: 'http://localhost:8788' } });
  const auth = { authorization: `Bearer ${signup.headers()['set-auth-token']}` };
  const list = await (await request.post('/api/v1/me/picks', { headers: auth, data: { name: 'Card table' } })).json();
  await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: auth, data: { personId: 1 } });
  await page.goto(list.path);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', new RegExp(`/og/picks/${list.id}\\.png$`));
  const card = await request.get(`/og/picks/${list.id}.png`);
  expect(card.status()).toBe(200);
  expect(card.headers()['content-type']).toBe('image/png');

  expect((await request.get('/og/movie/424242.png')).status()).toBe(404);
  expect((await request.get('/og/picks/nope-nope.png')).status()).toBe(404);
  expect((await request.get('/og/movie/9001.jpg')).status()).toBe(404);
  expect((await request.get('/og/nope/1.png')).status()).toBe(404);
  expect((await request.get('/og/site/other.png')).status()).toBe(404);
});

test('status page and API', async ({ page, request }) => {
  await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000');
  await expect
    .poll(async () => (await (await request.get('/api/v1/status')).json()).lastCronRun !== null, { timeout: 15_000 })
    .toBe(true);
  const s = await (await request.get('/api/v1/status')).json();
  expect(s).toMatchObject({ status: 'ok', counts: { titles: expect.any(Number), deaths: expect.any(Number) } });
  expect(s.services.map((x: { name: string; ok: boolean }) => [x.name, x.ok])).toEqual([
    ['Database', true],
    ['Database migrations', true],
    ['Movie and TV data (TMDB)', true],
    ['Background refresh', true],
    ['Accounts', true],
    ['Email', true],
  ]);
  await page.goto('/status');
  await expect(page.getByRole('heading', { name: 'Everything is working' })).toBeVisible();
  await expect(page.locator('[data-last-run]')).toContainText('Followed people checked');
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Status' })).toBeVisible();
});

test('owner usage and cost report: token only, Cloudflare usage priced, own counters', async ({ request }) => {
  expect((await request.get('/api/v1/admin/usage')).status()).toBe(404);
  expect((await request.get('/api/v1/admin/usage', { headers: { authorization: 'Bearer wrong' } })).status()).toBe(404);

  const auth = { authorization: 'Bearer test-admin-token' };
  const r = await (await request.get('/api/v1/admin/usage', { headers: auth })).json();
  expect(r).toMatchObject({ site: 'CastCasket', version: 1, currency: 'USD' });
  expect(r.period.month).toBe(new Date().toISOString().slice(0, 7));
  const line = (p: string, s: string) => r.lines.find((l: { provider: string; service: string }) => l.provider === p && l.service === s);
  // Fake Cloudflare: 12M requests (2M over at $0.30/M) and 40M CPU ms (10M over at $0.02/M) = $0.80.
  expect(line('cloudflare', 'workers')).toMatchObject({ usage: { requests: 12_000_000, cpuMs: 40_000_000 }, estimatedUsd: 0.8 });
  // 60M rows written (10M over at $1/M) = $10.
  expect(line('cloudflare', 'd1')).toMatchObject({ usage: { rowsWritten: 60_000_000, storageBytes: r.storage.databaseBytes }, estimatedUsd: 10 });
  // Earlier tests looked titles up, sent emails and drew share images.
  expect(line('tmdb', 'api').usage.calls).toBeGreaterThan(0);
  expect(line('wikidata', 'sparql').usage.queries).toBeGreaterThan(0);
  expect(line('resend', 'email').usage.emails).toBeGreaterThan(0);
  expect(line('castcasket', 'share-images').usage.drawn).toBeGreaterThan(0);
  expect(r.fixed.map((f: { name: string }) => f.name)).toEqual(['Cloudflare Workers Paid', 'castcasket.com domain']);
  expect(r.totals).toMatchObject({ usageUsd: 10.8, fixedUsd: 5.87, estimatedUsd: 16.67 });
  expect(r.totals.projectedUsd).toBeGreaterThanOrEqual(r.totals.estimatedUsd);

  // Which kinds of pages requests went to, and the lookups they caused (src/lib/paths.ts).
  const moviePaths = r.traffic.paths.filter((x: { path: string }) => x.path === 'api-movie' || x.path === 'movie');
  expect(moviePaths.reduce((n: number, x: { browsers: number; bots: number }) => n + x.browsers + x.bots, 0)).toBeGreaterThan(0);
  expect(moviePaths.reduce((n: number, x: { tmdb: number }) => n + x.tmdb, 0)).toBeGreaterThan(0);

  // Storage comes from D1 itself; limits compare usage with the plan.
  expect(r.storage, JSON.stringify(r.warnings)).not.toBeNull();
  // The live size, not the fake Cloudflare figures (2 MB latest, 9 MB peak).
  expect(r.storage.databaseBytes).toBeGreaterThan(0);
  expect(r.storage.databaseBytes).toBeLessThan(2_000_000);
  expect(r.storage.tables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'title', rows: expect.any(Number) }), expect.objectContaining({ name: 'cache' })]));
  const limit = (key: string) => r.limits.find((l: { key: string }) => l.key === key);
  expect(limit('cloudflare.d1.database-size')).toMatchObject({ limit: 10e9, unit: 'bytes', kind: 'hard', status: 'ok' });
  // The fake Cloudflare numbers are past what the plan includes.
  expect(limit('cloudflare.workers.requests')).toMatchObject({ used: 12_000_000, limit: 10_000_000, share: 1.2, status: 'over', period: 'month' });
  expect(limit('cloudflare.d1.rows-written')).toMatchObject({ status: 'over' });
  expect(limit('resend.emails-day')).toMatchObject({ limit: 100, period: 'day' });
  expect(r.limits[0].status).toBe('over');
  expect(r.limitStatus).toBe('over');
  expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/^Workers requests this month: 120% of the included amount\.$/)]));

  // Traffic: edge figures from the fake zone, a day per date, and the site's own activity.
  expect(line('cloudflare', 'cdn')).toMatchObject({ usage: { requests: 1000, cachedRequests: 600, bytes: 10_000_000 }, estimatedUsd: 0 });
  expect(r.traffic.edge).toMatchObject({ requests: 1000, cacheRatio: 0.6, pageViews: 500, uniqueVisitors: 40, threats: 1, statusCodes: { '200': 990, '404': 10 } });
  expect(r.traffic.edge.countries[0]).toEqual({ country: 'US', requests: 900, bytes: 1 });
  expect(r.traffic.daily).toHaveLength(r.period.days);
  expect(r.traffic.daily[0]).toMatchObject({ date: r.period.start, requests: 12_000_000, d1RowsWritten: 60_000_000, edgeRequests: 1000, uniqueVisitors: 40 });
  // Earlier tests signed people up, followed titles and made pick lists.
  expect(r.traffic.site.users).toBeGreaterThan(0);
  expect(r.traffic.site.newUsers).toBe(r.traffic.site.users);
  expect(r.traffic.site.newFollows).toBeGreaterThan(0);
  expect(r.traffic.site.newPickLists).toBeGreaterThan(0);

  expect((await (await request.get('/api/v1/admin/usage?month=2026-01', { headers: auth })).json()).period).toMatchObject({ start: '2026-01-01', end: '2026-01-31', current: false });
});

test('owner user metrics: token only, aggregates with no personal data', async ({ request }) => {
  expect((await request.get('/api/v1/admin/users')).status()).toBe(404);
  expect((await request.get('/api/v1/admin/users', { headers: { authorization: 'Bearer wrong' } })).status()).toBe(404);
  const admin = { authorization: 'Bearer test-admin-token' };
  const report = async () => {
    const res = await request.get('/api/v1/admin/users', { headers: admin });
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toContain('no-store');
    return res.json();
  };
  const before = await report();

  // A new user who follows a movie, a show and a person, makes a pick list and opts in to alerts (email unconfirmed).
  const email = `metrics-${Date.now()}@example.com`;
  const signup = await request.post('/api/auth/sign-up/email', { data: { name: 'Metrics Person', email, password: 'correct-horse-9' }, headers: { origin: 'http://localhost:8788' } });
  const auth = { authorization: `Bearer ${signup.headers()['set-auth-token']}` };
  for (const data of [{ kind: 'movie', id: 9001 }, { kind: 'tv', id: 9100 }, { kind: 'person', id: 1 }]) {
    expect((await request.post('/api/v1/me/favorites', { headers: auth, data })).ok()).toBe(true);
  }
  const list = await (await request.post('/api/v1/me/picks', { headers: auth, data: { name: 'Metrics lineup' } })).json();
  await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: auth, data: { personId: 2 } });

  const r = await report();
  expect(r).toMatchObject({ site: 'CastCasket', version: 1 });
  expect(r.users.total).toBe(before.users.total + 1);
  expect(r.users.unverified).toBe(before.users.unverified + 1);
  expect(r.users.verified + r.users.unverified).toBe(r.users.total);
  // Every test user signed up just now.
  expect(r.signups).toMatchObject({ last1d: r.users.total, last7d: r.users.total, last30d: r.users.total });
  expect(r.signups.daily).toHaveLength(30);
  expect(r.signups.daily.at(-1).date).toBe(new Date().toISOString().slice(0, 10));
  expect(r.signups.daily.reduce((s: number, d: { signups: number }) => s + d.signups, 0)).toBe(r.users.total);
  expect(r.signInMethods.email).toBe(before.signInMethods.email + 1);
  expect(r.signInMethods).toMatchObject({ google: 0, both: 0, other: {} });
  expect(r.active.last1d).toBe(before.active.last1d + 1);
  expect(r.active.signedIn).toBeGreaterThanOrEqual(r.active.last1d);

  expect(r.follows.total).toBe(before.follows.total + 3);
  expect(r.follows.byKind.movie).toBe(before.follows.byKind.movie + 1);
  expect(r.follows.byKind.tv).toBe(before.follows.byKind.tv + 1);
  expect(r.follows.byKind.person).toBe(before.follows.byKind.person + 1);
  expect(r.follows.usersWithAny).toBe(before.follows.usersWithAny + 1);
  const d = r.follows.distribution;
  expect(d.none + d['1'] + d['2-5'] + d['6-20'] + d['21+']).toBe(r.users.total);
  expect(r.follows.averagePerFollower).toBeGreaterThanOrEqual(1);
  expect(r.topFollowed.titles).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'movie', id: 9001, name: 'Midnight Ferry', followers: expect.any(Number) })]));
  expect(r.topFollowed.people).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'person', id: 1, name: 'Ada Whitlock' })]));
  expect(r.topFollowed.people.length).toBeLessThanOrEqual(10);
  expect(r.picks.lists).toBe(before.picks.lists + 1);
  expect(r.picks.people).toBe(before.picks.people + 1);
  expect(r.alerts).toMatchObject({ optedIn: expect.any(Number), optedInVerified: expect.any(Number), emailsSentLast30d: expect.any(Number) });
  expect(r.alerts.optedInVerified).toBeLessThanOrEqual(r.alerts.optedIn);
  // Public profiles aren't in this database yet.
  expect(r.profiles).toHaveProperty('public');

  // Nothing personal: no emails, names or ids of users.
  const text = JSON.stringify(r);
  expect(text).not.toContain(email);
  expect(text).not.toContain('Metrics Person');
  expect(text).not.toMatch(/@example\.com/);
});

test('privacy, terms and the Google branding logo', async ({ page, request }) => {
  await page.goto('/privacy');
  await expect(page.locator('h1')).toHaveText('Privacy policy');
  await expect(page.locator('article')).toContainText('profile picture');
  await expect(page.locator('article')).toContainText('Resend');
  await expect(page.locator('footer a[href="/terms"]')).toBeVisible();
  await page.goto('/terms');
  await expect(page.locator('h1')).toHaveText('Terms of service');
  await expect(page.locator('footer a[href="/privacy"]')).toBeVisible();

  const sitemap = await (await request.get('/sitemaps/pages.xml')).text();
  expect(sitemap).toContain('/privacy</loc>');
  expect(sitemap).toContain('/terms</loc>');

  const logo = await request.get('/castcasket-logo-120.png');
  expect(logo.status()).toBe(200);
  expect(logo.headers()['content-type']).toBe('image/png');
  const png = await logo.body();
  expect(png.readUInt32BE(16)).toBe(120);
  expect(png.readUInt32BE(20)).toBe(120);
});

test('changelog page and API', async ({ page, request }) => {
  await page.goto('/changelog');
  await expect(page.locator('h1')).toHaveText("What's new");
  await expect(page.locator('[data-build]')).toContainText('Running build');
  const first = page.locator('[data-change]').first();
  await expect(first.locator('a[href*="/pull/"]')).toHaveAttribute('href', /github\.com\/mrpatg\/cast-casket\/pull\/\d+$/);
  await expect(page.locator('[data-change="1"]')).toContainText('The new CastCasket');
  await expect(page.locator('[data-change="original"] a')).toHaveCount(0);
  await expect(page.locator('footer a[href="/changelog"]')).toBeVisible();

  const api = await (await request.get('/api/v1/changelog')).json();
  expect(api.build).toHaveProperty('version');
  expect(api.items.length).toBeGreaterThan(10);
  // Every file in src/config/changelog/ is listed; only original.ts has no PR number.
  const files = readdirSync('src/config/changelog').map((f) => f.replace(/\.ts$/, ''));
  const items: { date: string; pr: number | null }[] = api.items;
  expect(items.map((i) => String(i.pr ?? 'original')).sort()).toEqual(files.sort());
  for (const i of items) expect(i.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // Newest first by day merged, then PR number (an older PR can merge on a later day).
  expect(items).toEqual([...items].sort((a, b) => b.date.localeCompare(a.date) || (b.pr ?? 0) - (a.pr ?? 0)));
  expect(api.items.find((i: { pr: number | null }) => i.pr === 11).url).toBe('https://github.com/mrpatg/cast-casket/pull/11');
  expect((await (await request.get('/api/v1')).json()).endpoints.changelog).toBe('/api/v1/changelog');
  expect(await (await request.get('/sitemaps/pages.xml')).text()).toContain('/changelog</loc>');
});

test('footer: links grouped by topic, theme switch lives there (not the header)', async ({ page }) => {
  await page.goto('/about');
  await expect(page.locator('header [data-theme-switch]')).toHaveCount(0);
  const footer = page.locator('footer');
  for (const [group, hrefs] of [
    ['Explore', ['/lists', '/about', '/changelog']],
    ['Developers', ['/api', '/status']],
    ['Legal', ['/privacy', '/terms']],
  ] as const) {
    for (const href of hrefs) await expect(footer.getByRole('navigation', { name: group }).locator(`a[href="${href}"]`)).toBeVisible();
  }
  await expect(footer.getByRole('link', { name: 'View on GitHub' })).toHaveAttribute('href', 'https://github.com/mrpatg/cast-casket');
  await expect(footer.getByRole('link', { name: 'Android app Beta' })).toHaveAttribute('href', 'https://github.com/mrpatg/castcasket-mobile');
  const dark = footer.locator('[data-footer-theme]').getByRole('button', { name: 'Dark' });
  await dark.click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator('footer [data-footer-theme]').getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.locator('footer [data-theme-switch]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('style guide tokens: served at /styleguide.json and in step with global.css', async ({ request }) => {
  const res = await request.get('/styleguide.json');
  expect(res.ok()).toBe(true);
  expect(res.headers()['content-type']).toContain('application/json');
  const tokens = await res.json();
  expect(tokens.version).toBe(1);
  expect(tokens.name).toBe('CastCasket');
  expect(tokens.colors.light.primary).toBe('#8a3b2e');
  expect(tokens.colors.dark.primary).toBe('#e48c74');
  expect(tokens.logo.files.svg).toBe('/favicon.svg');
  expect((await request.get(tokens.logo.files.png120)).ok()).toBe(true);

  // Status colors and radii must match the stylesheet the website uses.
  const css = readFileSync(join(process.cwd(), 'src/styles/global.css'), 'utf8');
  const light = css.slice(css.indexOf(':root {'), css.indexOf(':root[data-theme=dark]'));
  const darkStart = css.indexOf(':root[data-theme=dark] {');
  const dark = css.slice(darkStart, css.indexOf('}', darkStart));
  const value = (block: string, name: string) => block.match(new RegExp(`--status-${name}: (#[0-9a-f]{6})`))?.[1];
  for (const name of ['success', 'warning', 'danger', 'alive', 'dead']) {
    expect(tokens.colors.light[name], `light ${name}`).toBe(value(light, name));
    expect(tokens.colors.dark[name], `dark ${name}`).toBe(value(dark, name));
  }
  const radius = (name: string) => Number(css.match(new RegExp(`--radius-${name}: ([0-9.]+)rem`))?.[1]) * 16;
  expect([tokens.radius.badge, tokens.radius.chip, tokens.radius.button, tokens.radius.input, tokens.radius.card]).toEqual(['md', 'lg', 'xl', '2xl', '3xl'].map(radius));
});
