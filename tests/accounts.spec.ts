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
  await expect(page.locator('[data-account-name]')).toHaveText('Pat');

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
  await expect(page.locator('[data-fav-titles] [data-title="movie:9001"]')).toContainText('5 alive · 5 dead');
  await page.locator('[data-tab="picks"]').click();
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

async function webSignUp(page: import('@playwright/test').Page, name: string) {
  await page.goto('/signup');
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Email').fill(`${name.toLowerCase()}-${unique()}@example.com`);
  await page.getByLabel('Password').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('[data-account-name]')).toHaveText(name);
}

test('header: account menu with the alive/dead tally, account tabs, sign out', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': '203.0.113.23' });
  // Signed out: a plain "Sign in".
  await page.goto('/');
  await expect(page.locator('[data-account-link]')).toHaveText('Sign in');
  await expect(page.locator('[data-score]')).toHaveCount(0);

  await webSignUp(page, 'Tally');
  // Nothing followed yet: no score, and the menu says how to start one.
  await expect(page.locator('[data-score]')).toBeHidden();
  const json = { 'content-type': 'application/json' };
  await page.request.post('/api/v1/me/favorites', { data: { kind: 'person', id: 1 }, headers: json });
  await page.request.post('/api/v1/me/favorites', { data: { kind: 'movie', id: 9001 }, headers: json });

  // API: Ada (dead) plus Midnight Ferry's cast (5 alive, 5 dead, 2 unknown).
  const stats = await (await page.request.get('/api/v1/me/stats')).json();
  expect(stats).toMatchObject({
    user: { name: 'Tally', image: null },
    profile: { public: false },
    tally: {
      alive: 5,
      dead: 6,
      percentDead: 55,
      people: { count: 1, alive: 0, dead: 1 },
      titles: { count: 1, checked: 1, alive: 5, dead: 5, unknown: 2 },
      picks: { lists: 0, alive: 0, dead: 0 },
      byTitle: { 'movie:9001': { alive: 5, dead: 5, percentDead: 50 } },
    },
  });
  const anon = await playwrightRequest.newContext({ baseURL: 'http://localhost:8788' });
  expect((await anon.get('/api/v1/me/stats')).status()).toBe(401);
  await anon.dispose();

  // The header shows it (sessionStorage is fresh in a new page load after this).
  await page.evaluate(() => sessionStorage.clear());
  await page.goto('/movie/9001-midnight-ferry');
  const pill = page.locator('[data-score]');
  await expect(pill).toBeVisible();
  await expect(pill.locator('[data-score-alive]')).toHaveText('5');
  await expect(pill.locator('[data-score-dead]')).toHaveText('6');
  await expect(pill).toHaveAttribute('title', /5 people alive, 6 dead/);

  // Following someone alive counts again right away.
  await page.locator('[data-person="3"] [data-fav-kind]').click();
  await expect(pill.locator('[data-score-alive]')).toHaveText('6');

  // The menu explains the numbers and leads to the account tabs.
  await page.locator('[data-account-link]').click();
  const panel = page.locator('[data-account-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-score-parts]')).toContainText('2 people you follow: 1 alive, 1 dead');
  await expect(panel.locator('[data-score-parts]')).toContainText('Casts of 1 movie or show: 5 alive, 5 dead');
  await panel.getByRole('link', { name: 'Settings and alerts' }).click();
  await expect(page).toHaveURL(/\/account\?tab=settings$/);
  await expect(page.locator('[data-tab="settings"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-profile-settings]')).toBeVisible();
  await expect(page.locator('[data-fav-people]')).toBeHidden();
  await expect(page.locator('[data-tally-alive]')).toContainText('6');
  await expect(page.locator('[data-tally-dead]')).toContainText('6');
  // No sign-out button on the page itself any more; it's in the menu.
  await expect(page.locator('main [data-sign-out]')).toHaveCount(0);
  await page.locator('[data-tab="following"]').click();
  await expect(page.locator('[data-fav-people] [data-person="3"]')).toBeVisible();
  // Old links to a section open its tab.
  await page.goto('/account#followed-picks');
  await expect(page.locator('#followed-picks-heading')).toBeVisible();

  await page.locator('[data-account-link]').click();
  await page.locator('[data-account-panel] [data-sign-out]').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('[data-account-link]')).toHaveText('Sign in');
});

// These two tests make many limited requests; each gets its own IP so later tests keep their rate-limit budget.
test('account page: start a named list, pick from search, come back with Back and see it', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': '203.0.113.21' });
  await webSignUp(page, 'Lister');
  const res = await page.goto('/account');
  expect(res?.headers()['cache-control']).toBe('private, no-store');
  // Follows come first; pick lists have their own tab, and the form says plainly that the text is the new list's name.
  await expect(page.locator('[data-tab="following"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#picks-heading')).toBeHidden();
  await page.locator('[data-tab="picks"]').click();
  await expect(page).toHaveURL(/\/account\?tab=picks$/);
  await expect(page.locator('#picks-heading')).toHaveText('Your pick lists');
  await expect(page.locator('[data-no-picks]')).toBeVisible();
  const name = page.getByLabel('Start a new pick list');
  await expect(name).toHaveAttribute('placeholder', /^List name/);
  await name.fill('Ferry favorites');
  await page.getByRole('button', { name: 'Create list' }).click();
  await expect(page).toHaveURL(/\/picks\/\w+$/);
  const picksUrl = page.url();

  await page.locator('[data-owner-panel] [data-focus-search]').click();
  await page.locator('#q-header').fill('ada');
  await page.locator('#q-header').press('Enter');
  await expect(page).toHaveURL(/\/search\?q=ada/);
  await page.locator('[data-person-result="1"] [data-pick-person]').click();
  await expect(page.locator('[data-pick-new-label]')).toHaveText('Or start a new list');
  await page.locator('#pick-dialog').getByRole('button', { name: /Ferry favorites/ }).click();
  await expect(page.locator('#toast')).toContainText('Added to Ferry favorites.');

  // Back, back: the account page must not be the old copy without the list.
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/\/account\?tab=picks$/);
  await expect(page.locator('[data-my-picks] a', { hasText: 'Ferry favorites' })).toContainText('1 of 20');
  await page.locator('[data-my-picks] a', { hasText: 'Ferry favorites' }).click();
  await expect(page).toHaveURL(picksUrl);
  // The owner sees how many follow it, but no Follow button of their own.
  await expect(page.locator('[data-picks-followers]')).toHaveText('0 followers');
  await expect(page.locator('[data-follow-picks]')).toHaveCount(0);
});

test('pick lists can be followed (page and API) but never picked', async ({ page }) => {
  const ip = { 'cf-connecting-ip': '203.0.113.22' };
  await page.setExtraHTTPHeaders(ip);
  const request = await playwrightRequest.newContext({ baseURL: 'http://localhost:8788', extraHTTPHeaders: ip });
  const owner = await appSignUp(request, 'Maker');
  const list = await (await request.post('/api/v1/me/picks', { headers: owner, data: { name: 'Boat people' } })).json();
  await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: owner, data: { personId: 3 } });
  expect(list).toMatchObject({ followers: 0, following: false });
  // You can't follow your own list, or one that doesn't exist.
  expect((await request.post('/api/v1/me/followed-picks', { headers: owner, data: { id: list.id } })).status()).toBe(400);
  expect((await request.post('/api/v1/me/followed-picks', { headers: owner, data: { id: 'nope' } })).status()).toBe(404);

  // Signed out, Follow goes to sign in.
  await page.goto(list.path);
  await expect(page.locator('[data-pick-person]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Follow Boat people' }).click();
  await expect(page).toHaveURL(/\/signin\?next=%2Fpicks%2F/);

  await webSignUp(page, 'Fan');
  await page.goto(list.path);
  const follow = page.getByRole('button', { name: 'Follow Boat people' });
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect(follow.locator('[data-follow-count]')).toHaveText('1');
  await expect(page.locator('#toast')).toContainText('Following this list.');
  await page.reload();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/account?tab=picks');
  await expect(page.locator('[data-followed-picks] a', { hasText: 'Boat people' })).toContainText("Maker’s picks");
  const shared = await (await request.get(`/api/v1/picks/${list.id}`)).json();
  expect(shared.followers).toBe(1);

  // Unfollow from the list page.
  await page.goto(list.path);
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  await expect(follow.locator('[data-follow-count]')).toHaveText('0');
  // The button changes at once; this comes when the server has answered.
  await expect(page.getByText('Unfollowed.')).toBeVisible();
  await page.goto('/account?tab=picks');
  await expect(page.locator('[data-followed-picks]')).toHaveCount(0);

  // API: follow, listed in /me, and gone when the owner deletes the list.
  const fan = await appSignUp(request, 'Droidfan');
  const followed = await (await request.post('/api/v1/me/followed-picks', { headers: fan, data: { id: list.id } })).json();
  expect(followed).toMatchObject({ id: list.id, followers: 1, following: true, mine: false });
  expect((await (await request.get('/api/v1/me', { headers: fan })).json()).followedPicks).toMatchObject([{ id: list.id, name: 'Boat people', count: 1, owner: { name: 'Maker' } }]);
  expect((await request.delete(`/api/v1/me/picks/${list.id}`, { headers: owner })).ok()).toBe(true);
  expect((await (await request.get('/api/v1/me/followed-picks', { headers: fan })).json()).items).toEqual([]);
  expect((await (await request.delete(`/api/v1/me/followed-picks/${list.id}`, { headers: fan })).json()).removed).toBe(false);
  await request.dispose();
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

test('Google sign-in from the app: an ID token is checked on the spot, with no redirect', async ({ request }) => {
  const res = await request.post('/api/auth/sign-in/social', {
    data: { provider: 'google', idToken: { token: 'not-a-google-token' } },
  });
  expect(res.status()).toBe(401);
  expect(await res.json()).toMatchObject({ code: 'INVALID_TOKEN' });
  expect(res.headers()['set-auth-token']).toBeUndefined();
});

test('"+ Pick" clicked before your lists have loaded waits for them', async ({ page, request }) => {
  const res = await request.post('/api/auth/sign-up/email', { data: { name: 'Quick', email: `quick-${unique()}@example.com`, password: 'correct-horse-9' }, headers: { origin: 'http://localhost:8788' } });
  expect(res.ok()).toBe(true);
  await request.post('/api/v1/me/picks', { headers: { authorization: `Bearer ${res.headers()['set-auth-token']}` }, data: { name: 'Quick list' } });
  const [name, ...value] = (res.headers()['set-cookie'] ?? '').split(';')[0].split('=');
  await page.context().addCookies([{ name, value: value.join('='), url: 'http://localhost:8788' }]);
  // A slow /api/v1/me: the click lands first.
  await page.route('**/api/v1/me', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.goto('/search?q=ada');
  await page.locator('[data-person-result="1"] [data-pick-person]').click();
  await expect(page.locator('#pick-dialog').getByRole('button', { name: /Quick list/ })).toBeVisible({ timeout: 5000 });
});

test('an expired session cookie never bounces a visitor to sign in', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': '203.0.113.24' }); // its own per-IP lookup budget
  // A leftover cookie: the page thinks you might be signed in, the API says no.
  await page.context().addCookies([{ name: 'better-auth.session_token', value: 'expired.token', url: 'http://localhost:8788' }]);
  const me = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/me');
  await page.goto('/search?q=harbor');
  expect((await me).status()).toBe(401);
  await page.locator('a[href^="/tv/9100"]').first().click();
  await page.waitForURL(/\/tv\/9100/);
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(/\/tv\/9100/);
  // Asking to follow still goes to sign in, and comes back here.
  await page.locator('[data-fav-kind="tv"]').first().click();
  await expect(page).toHaveURL(/\/signin\?next=%2Ftv%2F9100/);
});
