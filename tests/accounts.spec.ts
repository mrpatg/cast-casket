/**
 * Accounts, favorites and picks: the website flow, and the same API the
 * Android app uses (bearer token from Better Auth's set-auth-token header).

 */
import { expect, request as playwrightRequest, test, type APIRequestContext } from '@playwright/test';

const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

async function appSignUp(request: APIRequestContext, name: string) {
  const res = await request.post('/api/auth/sign-up/email', {
    data: { name, email: `${name.toLowerCase()}-${unique()}@example.com`, password: 'correct-horse-9' },
    headers: { origin: 'http://localhost:8788' },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const token = res.headers()['set-auth-token'];
  expect(token).toBeTruthy();
  return { authorization: `Bearer ${token}` };
}

test('API: signed out is refused, changes must be JSON', async ({ request }) => {
  expect((await request.get('/api/v1/me')).status()).toBe(401);
  const auth = await appSignUp(request, 'Formless');
  const res = await request.post('/api/v1/me/picks', { headers: { ...auth, 'content-type': 'application/x-www-form-urlencoded' }, data: 'name=x' });
  expect(res.status()).toBe(415);
});

test('API (app): sign up with a bearer token, favorites, picks, order, sharing', async ({ request }) => {
  const auth = await appSignUp(request, 'Droid');
  const me = await (await request.get('/api/v1/me', { headers: auth })).json();
  expect(me).toMatchObject({ user: { name: 'Droid' }, favorites: [], picks: [] });

  expect((await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'person', id: 1 } })).ok()).toBe(true);
  expect((await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'movie', id: 9001 } })).ok()).toBe(true);
  const favs = (await (await request.get('/api/v1/me/favorites', { headers: auth })).json()).items;
  expect(favs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'person', id: 1, name: 'Ada Whitlock', status: 'dead', died: '1990-05-03', path: '/person/1-ada-whitlock' }),
      expect.objectContaining({ kind: 'movie', id: 9001, name: 'Midnight Ferry', path: '/movie/9001-midnight-ferry' }),
    ]),
  );
  expect((await request.delete('/api/v1/me/favorites/movie/9001', { headers: auth })).ok()).toBe(true);
  expect((await (await request.get('/api/v1/me', { headers: auth })).json()).favorites).toEqual([{ kind: 'person', id: 1 }]);

  const created = await (await request.post('/api/v1/me/picks', { headers: auth, data: { name: '  Ferry   crew ', note: 'Best of the boat' } })).json();
  expect(created).toMatchObject({ name: 'Ferry crew', note: 'Best of the boat', mine: true, people: [], headline: 'No picks yet', maxPeople: 20 });
  const id = created.id as string;
  for (const personId of [3, 1, 4]) {
    const r = await request.post(`/api/v1/me/picks/${id}/people`, { headers: auth, data: { personId, note: `Role ${personId} in Midnight Ferry` } });
    expect(r.ok()).toBe(true);
  }
  // Adding someone twice is a no-op; made-up ids are refused by TMDB.
  await request.post(`/api/v1/me/picks/${id}/people`, { headers: auth, data: { personId: 3 } });
  expect((await request.post(`/api/v1/me/picks/${id}/people`, { headers: auth, data: { personId: 424242 } })).status()).toBe(404);

  const reordered = await (await request.patch(`/api/v1/me/picks/${id}`, { headers: auth, data: { order: [1, 4] } })).json();
  expect(reordered.people.map((p: { id: number }) => p.id)).toEqual([1, 4, 3]);
  expect(reordered).toMatchObject({ headline: '2 of 3 still alive', stats: { alive: 2, dead: 1 } });
  expect(reordered.people[0]).toMatchObject({ name: 'Ada Whitlock', status: 'dead', note: 'Role 1 in Midnight Ferry', path: '/person/1-ada-whitlock' });

  // Anyone can view it; only the owner can change it.
  // A fresh client with no cookies or token.
  const anon = await playwrightRequest.newContext({ baseURL: 'http://localhost:8788' });
  const shared = await (await anon.get(`/api/v1/picks/${id}`)).json();
  await anon.dispose();
  expect(shared).toMatchObject({ name: 'Ferry crew', mine: false, owner: { name: 'Droid' }, shareUrl: `https://castcasket.com/picks/${id}` });
  const other = await appSignUp(request, 'Stranger');
  expect((await request.delete(`/api/v1/me/picks/${id}/people/1`, { headers: other })).status()).toBe(404);
  expect((await request.delete(`/api/v1/me/picks/${id}`, { headers: other })).status()).toBe(404);

  const removed = await (await request.delete(`/api/v1/me/picks/${id}/people/4`, { headers: auth })).json();
  expect(removed.people.map((p: { id: number }) => p.id)).toEqual([1, 3]);
  expect((await request.delete(`/api/v1/me/picks/${id}`, { headers: auth })).ok()).toBe(true);
  expect((await request.get(`/api/v1/picks/${id}`)).status()).toBe(404);
});

test('API: person search and person details', async ({ request }) => {
  const s = await (await request.get('/api/v1/people/search?q=ada')).json();
  expect(s.results[0]).toMatchObject({ id: 1, name: 'Ada Whitlock', knownFor: ['Midnight Ferry'] });
  const p = await (await request.get('/api/v1/person/1')).json();
  expect(p).toMatchObject({ id: 1, status: 'dead', died: '1990-05-03', age: 70, knownFor: [{ kind: 'movie', id: 9001, character: 'Role 1' }] });
});

test('website: sign up, favorite, pick from a cast list, share', async ({ page, browser }) => {
  await page.goto('/movie/9001-midnight-ferry');
  // Signed out, the star sends you to sign in and back.
  await page.locator('[data-person="1"] [data-fav-kind]').click();
  await expect(page).toHaveURL(/\/signin\?next=%2Fmovie%2F9001-midnight-ferry/);
  await page.getByRole('link', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Display name').fill('Pat');
  await page.getByLabel('Email').fill(`pat-${unique()}@example.com`);
  await page.getByLabel('Password').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/movie\/9001-midnight-ferry$/);
  await expect(page.locator('[data-account-link]')).toHaveText('My picks');

  const star = page.locator('[data-person="1"] [data-fav-kind]');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  const titleStar = page.getByRole('button', { name: 'Follow Midnight Ferry' });
  await titleStar.click();
  await expect(titleStar).toHaveAttribute('aria-pressed', 'true');

  await page.locator('[data-person="3"] [data-pick-person]').click();
  const dialog = page.locator('#pick-dialog');
  await expect(dialog).toContainText('Add Cora Pennington to');
  await dialog.getByPlaceholder(/New list/).fill('Dream cast');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.locator('#toast')).toContainText('Added to Dream cast.');

  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Hi, Pat' })).toBeVisible();
  await expect(page.locator('[data-find-more] [data-focus-search]')).toBeVisible();
  await expect(page.locator('[data-fav-people] [data-person="1"]')).toHaveAttribute('data-status', 'dead');
  await expect(page.locator('[data-fav-titles]')).toContainText('Midnight Ferry');
  await page.locator('[data-my-picks] a', { hasText: 'Dream cast' }).click();
  await expect(page).toHaveURL(/\/picks\/\w+$/);
  await expect(page.locator('[data-picks-headline]')).toHaveText('Still alive');
  await expect(page.locator('[data-picks-people] [data-person="3"]')).toContainText('Role 3 in Midnight Ferry');

  // Owner tools point to the site search; add someone from its results with "Pick".
  await expect(page.locator('[data-owner-panel] input[name="q"]')).toHaveCount(0);
  const picksUrl = page.url();
  await page.locator('[data-owner-panel] [data-focus-search]').click();
  await expect(page.locator('#q-header')).toBeFocused();
  await page.locator('#q-header').fill('ada');
  await page.locator('#q-header').press('Enter');
  await expect(page).toHaveURL(/\/search\?q=ada/);
  await page.locator('[data-person-result="1"] [data-pick-person]').click();
  await page.locator('#pick-dialog').getByRole('button', { name: /Dream cast/ }).click();
  await expect(page.locator('#toast')).toContainText('Added to Dream cast.');
  await page.goto(picksUrl);
  await expect(page.locator('[data-picks-headline]')).toHaveText('1 of 2 still alive');

  // Signed out, the share page shows the lineup without owner tools.
  const url = page.url();
  const guest = await browser.newPage();
  await guest.goto(url);
  await expect(guest.locator('[data-picks-name]')).toHaveText('Dream cast');
  await expect(guest.getByText("Pat's picks")).toBeVisible();
  await expect(guest.locator('[data-owner-panel]')).toHaveCount(0);
  await guest.close();
});

test('person page answers "is X still alive?"', async ({ page }) => {
  await page.goto('/person/1');
  await expect(page).toHaveURL(/\/person\/1-ada-whitlock$/);
  await expect(page).toHaveTitle(/^Is Ada Whitlock still alive\?/);
  await expect(page.locator('[data-person-answer]')).toHaveText('Is Ada Whitlock still alive? No. Ada Whitlock died on May 3, 1990 at the age of 70.');
  await expect(page.getByRole('link', { name: /Midnight Ferry/ })).toHaveAttribute('href', '/movie/9001-midnight-ferry');
});

test('Google sign-in: button on sign-in and sign-up, redirect to Google with our callback', async ({ page, request }) => {
  const res = await request.post('/api/auth/sign-in/social', {
    data: { provider: 'google', callbackURL: '/account', errorCallbackURL: '/signin' },
    headers: { origin: 'http://localhost:8788' },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const url = new URL((await res.json()).url);
  expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  expect(url.searchParams.get('client_id')).toBe('test-google-client.apps.googleusercontent.com');
  expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:8788/api/auth/callback/google');
  expect(url.searchParams.get('scope')).toContain('email');

  for (const path of ['/signin', '/signup']) {
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  }
  // The button asks the server for Google's address and goes there.
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ body: 'google', contentType: 'text/plain' }));
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.waitForURL(/accounts\.google\.com/);

  // Coming back with an error shows a message.
  await page.goto('/signin?error=access_denied');
  await expect(page.getByRole('alert')).toContainText('Google sign-in didn’t work');
});
