/**
 * Shareable person, movie and show pages: photos, poster colors, main cast,
 * follow counts, the interest log and chart, and the same data in the API.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';

// Its own IP: person pages count toward the per-IP lookup limit (120 a minute),
// and on a fast runner the earlier files already use up the shared one.
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '198.51.100.20' } });

async function signUp(request: APIRequestContext, name: string) {
  const res = await request.post('/api/auth/sign-up/email', {
    data: { name, email: `${name.toLowerCase()}-${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`, password: 'correct-horse-9' },
    headers: { origin: 'http://localhost:8788' },
  });
  expect(res.ok()).toBe(true);
  return { authorization: `Bearer ${res.headers()['set-auth-token']}` };
}

test('person page: main photo with three more, credits linked, counts, chart, share', async ({ page, request }) => {
  await page.goto('/person/1-ada-whitlock');
  const thumbs = page.locator('[data-photos] button');
  await expect(thumbs).toHaveCount(4);
  await thumbs.nth(1).click();
  await expect(page.locator('[data-main-photo]')).toHaveAttribute('src', /\/p1b\.jpg$/);
  await expect(page.locator('[data-known-for] a').first()).toHaveAttribute('href', '/movie/9001-midnight-ferry');
  await expect(page.locator('[data-community]')).toContainText('following');
  await expect(page.locator('[data-interest-chart]')).toBeVisible();
  // The poster/photo color themes the page (fake images are teal).
  await expect(page.locator('.accented').first()).toHaveAttribute('style', /--accent-light:hsl\(17\d /);

  const api = await (await request.get('/api/v1/person/1')).json();
  expect(api.photos).toHaveLength(4);
  expect(api.accent).toMatchObject({ hue: expect.any(Number) });
  expect(api.community).toMatchObject({ followers: expect.any(Number), picks: expect.any(Number), views30d: expect.any(Number), history: expect.any(Array) });
});

test('follows, picks and views are logged per day and drawn on the chart', async ({ page, request }) => {
  const before = (await (await request.get('/api/v1/person/3')).json()).community;
  const auth = await signUp(request, 'Fan');
  expect((await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'person', id: 3 } })).ok()).toBe(true);
  const list = await (await request.post('/api/v1/me/picks', { headers: auth, data: { name: 'Faves' } })).json();
  await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: auth, data: { personId: 3 } });
  // Following a title counts toward the people in it.
  await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'movie', id: 9002 } });

  // Views from browsers count; bots and link previews don't.
  await request.get('/person/3-cora-pennington', { headers: { 'user-agent': 'Twitterbot/1.0' } });
  await page.goto('/person/3-cora-pennington');

  let after = before;
  await expect
    .poll(async () => {
      after = (await (await request.get('/api/v1/person/3')).json()).community;
      return after.followers === before.followers + 1 && after.picks === before.picks + 1 && after.titleFollowers === before.titleFollowers + 1;
    }, { timeout: 10_000 })
    .toBe(true);
  const today = new Date().toISOString().slice(0, 10);
  const day = after.history.at(-1);
  expect(day).toMatchObject({ day: today, followers: after.followers, picks: after.picks });
  expect(day.views).toBeGreaterThanOrEqual(1);
  expect(after.views30d).toBe(after.history.reduce((s: number, h: { views: number }) => s + h.views, 0));

  await page.reload();
  const chart = page.locator('[data-interest-chart]');
  await expect(chart.locator('rect')).not.toHaveCount(0);
  await expect(chart).toContainText('Quiet Harbor');
  await expect(page.getByRole('button', { name: 'Follow Cora Pennington' }).locator('[data-follow-count]')).toHaveText(String(after.followers));
});

test('movie page: themed hero, main cast linked to people, follow with a live count', async ({ page, request }) => {
  await page.goto('/movie/9001-midnight-ferry');
  await expect(page.locator('.accented').first()).toHaveAttribute('style', /--accent-light/);
  const mainCast = page.locator('[data-main-cast] a');
  await expect(mainCast).toHaveCount(8);
  await expect(mainCast.first()).toHaveAttribute('href', '/person/1-ada-whitlock');
  await expect(page.getByRole('heading', { name: 'Full cast' })).toBeVisible();

  const movie = await (await request.get('/api/v1/movie/9001')).json();
  expect(movie.community).toMatchObject({ followers: expect.any(Number), views30d: expect.any(Number) });
  expect(movie.accent).toMatchObject({ light: expect.stringMatching(/^hsl\(/), dark: expect.stringMatching(/^hsl\(/) });

  // Signed in, Follow bumps the count right away.
  await page.goto('/signup?next=/movie/9001-midnight-ferry');
  await page.getByLabel('Display name').fill('Count');
  await page.getByLabel('Email').fill(`count-${Date.now()}@example.com`);
  await page.getByLabel('Password').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/movie\/9001-midnight-ferry$/);
  const follow = page.getByRole('button', { name: 'Follow Midnight Ferry' });
  const count = follow.locator('[data-follow-count]');
  const n = Number(await count.textContent());
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect(count).toHaveText(String(n + 1));
  await expect(follow).toContainText('Following');
});

test('person pages count toward the per-IP lookup limit', async ({ request }) => {
  const headers = { 'cf-connecting-ip': '198.51.100.44' };
  let status = 0;
  // LOOKUP_LIMITER allows 120 a minute per IP; twice that, in case the minute turns over halfway.
  for (let i = 0; i < 245 && status !== 429; i++) status = (await request.get('/person/1-ada-whitlock', { headers, maxRedirects: 0 })).status();
  expect(status).toBe(429);
});
