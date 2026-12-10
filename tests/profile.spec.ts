/**
 * Public profiles: private by default, opt in on the account page or the
 * API, headline death stats over follows and picks, share card.
 */
import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test';

// Own IPs: by now earlier tests (and the signed-in header's score requests) have used much of the default IP's rate-limit budget.
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.31' } });

const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

async function appSignUp(request: APIRequestContext, name: string) {
  const res = await request.post('/api/auth/sign-up/email', {
    data: { name, email: `p-${unique()}@example.com`, password: 'correct-horse-9' },
    headers: { origin: 'http://localhost:8788' },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return { authorization: `Bearer ${res.headers()['set-auth-token']}` };
}

const anonGet = async (path: string) => {
  const anon = await playwrightRequest.newContext({ baseURL: 'http://localhost:8788', extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.32' } });
  const res = await anon.get(path);
  const out = { status: res.status(), body: res.headers()['content-type']?.includes('json') ? await res.json() : null, type: res.headers()['content-type'] };
  await anon.dispose();
  return out;
};

test('API: profiles are private until turned on, then show death stats', async ({ request }) => {
  const name = `Mortimer ${unique().slice(-6)}`;
  const auth = await appSignUp(request, name);
  const settings = await (await request.get('/api/v1/me/profile', { headers: auth })).json();
  expect(settings).toMatchObject({ public: false, handle: expect.stringMatching(/^mortimer-\d+$/), bio: null });
  const handle = settings.handle as string;
  expect(settings.path).toBe(`/u/${handle}`);

  // Private: hidden from everyone but the owner.
  expect((await anonGet(`/api/v1/users/${handle}`)).status).toBe(404);
  expect((await anonGet(`/u/${handle}`)).status).toBe(404);
  expect((await anonGet(`/og/profile/${handle}.png`)).status).toBe(404);
  const preview = await (await request.get(`/api/v1/users/${handle}`, { headers: auth })).json();
  expect(preview).toMatchObject({ mine: true, public: false, headline: `${name} hasn't followed anyone yet` });

  // Follow two dead actors (1, 2), one living (3), and a movie; make a pick list.
  for (const id of [1, 2, 3]) expect((await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'person', id } })).ok()).toBe(true);
  expect((await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'movie', id: 9001 } })).ok()).toBe(true);
  const list = await (await request.post('/api/v1/me/picks', { headers: auth, data: { name: 'Ghost crew' } })).json();
  await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: auth, data: { personId: 4 } });

  const on = await (await request.put('/api/v1/me/profile', { headers: auth, data: { public: true, bio: '  Noir   and ferries ' } })).json();
  expect(on).toMatchObject({ public: true, handle, bio: 'Noir and ferries', shareUrl: `https://castcasket.com/u/${handle}` });

  const { status, body } = await anonGet(`/api/v1/users/${handle}`);
  expect(status).toBe(200);
  expect(body).toMatchObject({
    handle,
    name,
    mine: false,
    public: true,
    bio: 'Noir and ferries',
    headline: `Most of ${name}'s favorite actors are dead`,
    people: { stats: { alive: 1, dead: 2 } },
    picks: [{ id: list.id, name: 'Ghost crew', count: 1, stats: { alive: 1, dead: 0 } }],
  });
  expect(body).not.toHaveProperty('email');
  expect(JSON.stringify(body)).not.toContain('@example.com');
  const texts = body.facts.map((f: { text: string }) => f.text);
  expect(texts).toContain('2 of 3 favorite actors have died');
  expect(texts).toContain('Picks: 1 of 1 still alive');
  expect(texts.some((t: string) => t.startsWith('Most recent loss: Bram Tolliver'))).toBe(true);
  // The followed movie's cast is checked (looked up now if it wasn't saved) and counted.
  const movie = body.titles.items.find((t: { id: number }) => t.id === 9001);
  expect(movie.stats).toMatchObject({ dead: expect.any(Number), alive: expect.any(Number) });
  expect(movie.stats.dead).toBeGreaterThan(0);
  expect(texts.some((t: string) => /cast members? across 1 favorite title/.test(t))).toBe(true);
  expect(body.score.percentDead).toBeGreaterThan(0);
  expect(body.score.label).toEqual(expect.any(String));

  // Handles: rules, reserved names, someone else's.
  expect((await request.put('/api/v1/me/profile', { headers: auth, data: { handle: 'ab' } })).status()).toBe(400);
  expect((await request.put('/api/v1/me/profile', { headers: auth, data: { handle: 'bad--name' } })).status()).toBe(400);
  expect((await request.put('/api/v1/me/profile', { headers: auth, data: { handle: 'admin' } })).status()).toBe(409);
  expect((await request.put('/api/v1/me/profile', { headers: auth, data: { public: 'yes' } })).status()).toBe(400);
  const other = await appSignUp(request, 'Other Person');
  expect((await request.put('/api/v1/me/profile', { headers: other, data: { handle } })).status()).toBe(409);
  const renamed = `ghost-${unique().slice(-8)}`;
  expect((await (await request.put('/api/v1/me/profile', { headers: auth, data: { handle: renamed.toUpperCase() } })).json()).handle).toBe(renamed);
  expect((await anonGet(`/api/v1/users/${handle}`)).status).toBe(404);

  // Share card for a public profile.
  const card = await anonGet(`/og/profile/${renamed}.png`);
  expect(card.status).toBe(200);
  expect(card.type).toBe('image/png');

  // Back to private.
  await request.put('/api/v1/me/profile', { headers: auth, data: { public: false } });
  expect((await anonGet(`/api/v1/users/${renamed}`)).status).toBe(404);
});

test('website: turn on a public profile from the account page and share it', async ({ page, browser }) => {
  const name = `Vera ${unique().slice(-6)}`;
  const res = await page.request.post('/api/auth/sign-up/email', {
    data: { name, email: `v-${unique()}@example.com`, password: 'correct-horse-9' },
    headers: { origin: 'http://localhost:8788' },
  });
  expect(res.ok()).toBe(true);
  await page.request.post('/api/v1/me/favorites', { data: { kind: 'person', id: 1 }, headers: { 'content-type': 'application/json' } });
  await page.request.post('/api/v1/me/favorites', { data: { kind: 'tv', id: 9100 }, headers: { 'content-type': 'application/json' } });

  await page.goto('/account?tab=settings');
  const section = page.locator('[data-profile-settings]');
  await expect(section).toContainText('Public profile');
  const toggle = section.getByLabel('Make my profile public');
  await expect(toggle).not.toBeChecked();
  const handle = `vera-${unique().slice(-8)}`;
  await section.getByLabel('Profile link').fill(handle);
  await section.getByLabel(/About you/).fill('Here for the old sitcoms');
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('#toast')).toContainText('Profile saved.');
  await toggle.check();
  await expect(page.locator('#toast')).toContainText('Your profile is public.');

  await section.getByRole('link', { name: 'View your profile' }).click();
  await expect(page).toHaveURL(new RegExp(`/u/${handle}$`));
  await expect(page.locator('[data-owner-note]')).toContainText('This is your public profile');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(page.locator('[data-profile-bio]')).toHaveText('Here for the old sitcoms');
  await expect(page.locator('[data-profile-headline]')).toBeVisible();
  await expect(page.locator('[data-profile-people] [data-person="1"]')).toHaveAttribute('data-status', 'dead');
  await expect(page.locator('[data-profile-titles] [data-title="tv:9100"]')).toContainText('Harbor Lights');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', new RegExp(`/og/profile/${handle}\\.png$`));
  await expect(page.getByRole('button', { name: 'Share' })).toBeVisible();

  // A stranger sees it without the owner note; uppercase links redirect to the real handle.
  const stranger = await browser.newPage();
  await stranger.goto(`/u/${handle.toUpperCase()}`);
  await expect(stranger).toHaveURL(new RegExp(`/u/${handle}$`));
  await expect(stranger.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(stranger.locator('[data-owner-note]')).toHaveCount(0);
  await expect(stranger.locator('body')).not.toContainText('@example.com');

  // Private again: strangers get a 404, the owner a preview.
  await page.goto('/account?tab=settings');
  await page.locator('[data-profile-settings]').getByLabel('Make my profile public').uncheck();
  await expect(page.locator('#toast')).toContainText('Your profile is private.');
  const gone = await stranger.goto(`/u/${handle}`);
  expect(gone?.status()).toBe(404);
  await stranger.close();
  await page.goto(`/u/${handle}`);
  await expect(page.locator('[data-owner-note]')).toContainText('Only you can see this');
});
