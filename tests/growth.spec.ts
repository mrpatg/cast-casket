/**
 * Growth tracking: where visitors and accounts come from (cc_src cookie,
 * visit_day, signup_source), the sitemap index with people, "Report a
 * mistake", the follow prompt, share links tagged ?ref=share, and the owner's
 * growth report (/api/v1/admin/growth) and its lines in the site report.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';

const BASE = 'http://localhost:8788';
const IP = '203.0.113.61';
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': IP } });

const ADMIN = { authorization: 'Bearer test-admin-token' };
const READ = { authorization: 'Bearer test-read-token' };
const ORIGIN = { origin: BASE };
const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

type Growth = {
  visits: { last7d: number; bySource: { source: string; channel: string; visits7d: number; signups30d: number; activated30d: number }[]; byLanding: { landing: string; visits30d: number; signups30d: number }[] };
  funnel: { visits: number; signups: number; activated: number; signupRate: number | null };
  shares: { visits7d: number };
  sitemap: { files: string[]; urls: { pages: number; titles: number; people: number; total: number }; people: { alive: number; dead: number } };
  reports: { open: number };
};

const growth = async (request: APIRequestContext): Promise<Growth> => {
  const res = await request.get('/api/v1/admin/growth', { headers: READ });
  expect(res.status()).toBe(200);
  return res.json();
};
const source = (g: Growth, name: string) => g.visits.bySource.find((s) => s.source === name) ?? { source: name, channel: '', visits7d: 0, signups30d: 0, activated30d: 0 };

test('arrivals: the first page view counts its source and sets the cookie; tagged links always count; bots never', async ({ request, playwright }) => {
  const before = await growth(request);
  const visitor = await playwright.request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'cf-connecting-ip': IP } });
  const first = await visitor.get('/movie/9001-midnight-ferry', { headers: { referer: 'https://www.google.com/' } });
  expect(first.status()).toBe(200);
  const cookie = first.headers()['set-cookie'] ?? '';
  expect(cookie).toContain('cc_src=google%7Cmovie');
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Max-Age=2592000');
  // Same visitor, next page: not a new arrival, no new cookie.
  const second = await visitor.get('/person/1-ada-whitlock', { headers: { referer: 'https://www.google.com/' } });
  expect(second.headers()['set-cookie'] ?? '').not.toContain('cc_src');

  // A shared link counts every time, even for someone who has the cookie.
  await visitor.get('/?ref=share');
  await visitor.get('/?ref=share');
  // Campaign tags keep their name; bots and JSON calls are left out.
  const other = await playwright.request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'cf-connecting-ip': IP } });
  await other.get('/lists?utm_source=Newsletter');
  await other.get('/', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)', referer: 'https://www.bing.com/' } });
  await other.get('/api/v1/movie/9001', { headers: { referer: 'https://www.bing.com/' } });

  await expect.poll(async () => source(await growth(request), 'share').visits7d - source(before, 'share').visits7d).toBe(2);
  const after = await growth(request);
  expect(source(after, 'google').visits7d - source(before, 'google').visits7d).toBe(1);
  expect(source(after, 'google').channel).toBe('search');
  expect(source(after, 'share').channel).toBe('share');
  expect(source(after, 'campaign-newsletter').visits7d - source(before, 'campaign-newsletter').visits7d).toBe(1);
  expect(source(after, 'campaign-newsletter').channel).toBe('campaign');
  expect(source(after, 'bing').visits7d).toBe(source(before, 'bing').visits7d);
  expect(after.shares.visits7d - before.shares.visits7d).toBe(2);
  expect(after.visits.last7d - before.visits.last7d).toBe(4);
  expect(after.visits.byLanding.find((l) => l.landing === 'movie')?.visits30d).toBeGreaterThan(0);
  await visitor.dispose();
  await other.dispose();
});

test('signups keep their source; following 3 things counts as activated', async ({ request, playwright }) => {
  const before = await growth(request);
  const visitor = await playwright.request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'cf-connecting-ip': IP } });
  await visitor.get('/person/3-cora-pennington', { headers: { referer: 'https://old.reddit.com/r/television/' } });
  const res = await visitor.post('/api/auth/sign-up/email', { data: { name: 'Reddit Reader', email: `reddit-${unique()}@example.com`, password: 'correct-horse-9' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  const auth = { authorization: `Bearer ${res.headers()['set-auth-token']}` };
  for (const data of [{ kind: 'person', id: 3 }, { kind: 'person', id: 4 }, { kind: 'movie', id: 9001 }]) {
    expect((await request.post('/api/v1/me/favorites', { headers: auth, data })).ok()).toBe(true);
  }
  // An app sign-up (no cookie) is "unknown".
  const app = await request.post('/api/auth/sign-up/email', { data: { name: 'App User', email: `app-${unique()}@example.com`, password: 'correct-horse-9' }, headers: { ...ORIGIN, cookie: '' } });
  expect(app.ok()).toBe(true);

  const after = await growth(request);
  expect(source(after, 'reddit').signups30d - source(before, 'reddit').signups30d).toBe(1);
  expect(source(after, 'reddit').activated30d - source(before, 'reddit').activated30d).toBe(1);
  expect(source(after, 'reddit').channel).toBe('community');
  expect(source(after, 'unknown').signups30d).toBeGreaterThan(source(before, 'unknown').signups30d);
  expect(after.funnel.signups - before.funnel.signups).toBeGreaterThanOrEqual(2);
  expect(after.funnel.activated - before.funnel.activated).toBeGreaterThanOrEqual(1);
  expect(after.visits.byLanding.find((l) => l.landing === 'person')!.signups30d).toBeGreaterThan(0);
  await visitor.dispose();
});

test('sitemap index lists pages, titles with a known death and the people in them', async ({ request }) => {
  await request.get('/movie/9001-midnight-ferry');
  await expect.poll(async () => (await (await request.get('/sitemaps/people-1.xml')).text()).includes('/person/3-cora-pennington</loc>')).toBe(true);
  const people = await (await request.get('/sitemaps/people-1.xml')).text();
  expect(people).toContain('<urlset');
  expect(people).toMatch(/\/person\/1-ada-whitlock<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  // Fenwick (6) has no death record and would be 130: unknown, so not listed.
  expect(people).not.toContain('/person/6-');

  const index = await request.get('/sitemap.xml');
  expect(index.headers()['content-type']).toContain('application/xml');
  const xml = await index.text();
  for (const f of ['pages.xml', 'titles-1.xml', 'people-1.xml']) expect(xml).toContain(`http://localhost:8788/sitemaps/${f}</loc>`);
  expect((await request.get('/sitemaps/people-99.xml')).status()).toBe(200);
  expect((await request.get('/sitemaps/nope.xml')).status()).toBe(404);

  const g = await growth(request);
  expect(g.sitemap.files).toEqual(expect.arrayContaining(['pages.xml', 'titles-1.xml', 'people-1.xml']));
  expect(g.sitemap.urls.people).toBeGreaterThanOrEqual(2);
  expect(g.sitemap.urls.total).toBe(g.sitemap.urls.pages + g.sitemap.urls.titles + g.sitemap.urls.people);
  expect(g.sitemap.people.dead).toBeGreaterThan(0);
  expect(g.sitemap.people.alive).toBeGreaterThan(0);
});

test('mistake reports: anyone can send, repeats add up, the owner reviews them', async ({ request }) => {
  const bad = await request.post('/api/v1/reports', { data: { kind: 'person', id: 4, problem: 'vibes' } });
  expect(bad.status()).toBe(400);
  const first = await request.post('/api/v1/reports', { data: { kind: 'person', id: 4, problem: 'status', note: '  Saw it   in the news.  ' } });
  expect(first.status()).toBe(201);
  const a = await first.json();
  expect(a.count).toBe(1);
  const again = await (await request.post('/api/v1/reports', { data: { kind: 'person', id: 4, problem: 'status' } })).json();
  expect(again).toMatchObject({ id: a.id, count: 2 });

  expect((await request.get('/api/v1/admin/reports')).status()).toBe(404);
  const list = await (await request.get('/api/v1/admin/reports', { headers: READ })).json();
  const item = list.items.find((r: { id: number }) => r.id === a.id);
  expect(item).toMatchObject({ kind: 'person', tmdbId: 4, problem: 'status', problemLabel: 'Alive or dead is wrong', note: 'Saw it in the news.', count: 2, status: 'open' });
  expect(item.path).toMatch(/^\/person\/4/);
  expect(list.counts.open).toBeGreaterThan(0);
  expect((await growth(request)).reports.open).toBeGreaterThan(0);

  expect((await request.patch(`/api/v1/admin/reports/${a.id}`, { headers: READ, data: { status: 'fixed' } })).status()).toBe(403);
  expect((await request.patch(`/api/v1/admin/reports/${a.id}`, { headers: ADMIN, data: {} })).status()).toBe(400);
  const fixed = await request.patch(`/api/v1/admin/reports/${a.id}`, { headers: ADMIN, data: { status: 'fixed', recheck: true } });
  expect(fixed.status()).toBe(200);
  expect((await fixed.json()).status).toBe('fixed');
  // Rechecked: the next view looks the person up again and still works.
  expect((await request.get('/person/4')).status()).toBe(200);
  const done = await (await request.get('/api/v1/admin/reports?status=fixed', { headers: ADMIN })).json();
  expect(done.items.map((r: { id: number }) => r.id)).toContain(a.id);
  expect((await request.get('/api/v1/admin/reports?status=nope', { headers: ADMIN })).status()).toBe(400);
  expect((await request.get('/api/v1/admin/reports/999999', { headers: ADMIN })).status()).toBe(404);
});

test('person page: follow prompt signs up and follows; report a mistake; share links are tagged', async ({ page, context }) => {
  await page.goto('/person/1-ada-whitlock');
  await expect(page.locator('[data-follow-prompt]')).toHaveCount(0); // died: no alert to offer
  await page.goto('/person/3-cora-pennington');
  const prompt = page.locator('[data-follow-prompt]');
  await expect(prompt).toContainText('Get an email if anything changes for Cora Pennington.');

  // Report a mistake from the page.
  await page.locator('[data-report] summary').click();
  await page.getByLabel('Wrong photo').check();
  await page.locator('[data-report-form] textarea').fill('That photo is someone else.');
  await page.locator('[data-report-form] button[type=submit]').click();
  await expect(page.locator('[data-report-result]')).toHaveText("Thanks. We'll check it.");

  // Share copies the clean link with ?ref=share.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined }));
  await page.locator('[data-share]').first().click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('http://localhost:8788/person/3-cora-pennington?ref=share');

  // Sign up from the prompt: back on the page, already following.
  await prompt.locator('[data-follow-prompt-signup]').click();
  await expect(page).toHaveURL(/\/signup\?next=%2Fperson%2F3-cora-pennington%3Ffollow%3D1$/);
  const form = page.locator('[data-auth-form]');
  await form.locator('input[name=name]').fill('Prompted');
  await form.locator('input[name=email]').fill(`prompted-${unique()}@example.com`);
  await form.locator('input[name=password]').fill('correct-horse-9');
  await page.locator('[data-auth-form] button').click();
  await expect(page).toHaveURL(/\/person\/3-cora-pennington$/);
  await expect(page.locator('[data-fav-main]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-follow-prompt]')).toHaveCount(0);
});

test('site report carries the growth numbers and a sitemap check', async ({ request }) => {
  const r = await (await request.get('/api/v1/admin/report', { headers: READ })).json();
  const ids = r.metrics.map((m: { id: string }) => m.id);
  expect(ids).toEqual(expect.arrayContaining(['growth.visits.7d', 'growth.signup-rate.30d', 'growth.activation-rate.30d', 'growth.share-visits.30d', 'growth.sitemap.urls', 'growth.reports.open']));
  expect(r.metrics.find((m: { id: string }) => m.id === 'growth.visits.7d')).toMatchObject({ group: 'Growth', window: '7d', previous: expect.any(Number) });
  expect(r.metrics.find((m: { id: string }) => m.id === 'growth.signup-rate.30d').unit).toBe('percent');
  expect(r.checks.find((c: { id: string }) => c.id === 'sitemap')).toMatchObject({ status: 'ok', critical: false, detail: expect.stringContaining('URLs in') });
  expect(r.series.map((s: { id: string }) => s.id)).toContain('growth.visits');
  expect(r.links.map((l: { rel: string }) => l.rel)).toContain('sitemap');
});
