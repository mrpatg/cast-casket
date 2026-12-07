/**
 * "Last one standing" callouts and list, share images and the status page.
 */
import { expect, test } from '@playwright/test';

test('last one standing: callout, API field, answer sentence and list', async ({ page, request }) => {
  const movie = await (await request.get('/api/v1/movie/9003')).json();
  expect(movie.lastSurvivor).toEqual({ id: 3, name: 'Cora Pennington', character: 'Lead 3', age: expect.any(Number), scope: 'cast' });
  // Not when more than one is alive.
  expect((await (await request.get('/api/v1/movie/9001')).json()).lastSurvivor).toBeNull();

  await page.goto('/movie/9003-last-reel');
  await expect(page.locator('[data-last-survivor]')).toContainText('Last one standing: Cora Pennington');
  await expect(page.locator('[data-last-survivor]')).toContainText('only cast member on record still alive');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Cora Pennington is the last surviving cast member\./);

  await expect
    .poll(async () => (await (await request.get('/api/v1/lists/last-one-standing')).json()).items.map((i: { title: string }) => i.title), { timeout: 15_000 })
    .toEqual(['Last Reel']);
  await page.goto('/lists/last-one-standing');
  await expect(page.locator('[data-list]')).toContainText('Last one standing: Cora Pennington');
});

test('share images: PNG cards for titles, people and picks, linked from og:image', async ({ page, request }) => {
  await page.goto('/movie/9001-midnight-ferry');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'http://localhost:8788/og/movie/9001.png');
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  await page.goto('/person/1-ada-whitlock');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/person\/1\.png$/);

  for (const path of ['/og/movie/9001.png', '/og/tv/9100.png', '/og/person/1.png']) {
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
});

test('status page and API', async ({ page, request }) => {
  await request.get('/cdn-cgi/handler/scheduled');
  await expect
    .poll(async () => (await (await request.get('/api/v1/status')).json()).lastCronRun !== null, { timeout: 15_000 })
    .toBe(true);
  const s = await (await request.get('/api/v1/status')).json();
  expect(s).toMatchObject({ status: 'ok', counts: { titles: expect.any(Number), deaths: expect.any(Number) } });
  expect(s.services.map((x: { name: string; ok: boolean }) => [x.name, x.ok])).toEqual([
    ['Database', true],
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
