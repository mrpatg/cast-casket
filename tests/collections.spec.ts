/**
 * Special collections (src/lib/collections.ts): owner API (create, draft,
 * schedule, publish, feature, end, archive, items, delete), the public
 * pages and API, the home page spot, the sitemap, the owner preview and
 * /admin/collections, and the site report metrics. Responses are checked
 * against the owner OpenAPI spec.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';
import { check } from './schema-check';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const ORIGIN = { origin: 'http://localhost:8788' };
const ADMIN = { authorization: 'Bearer test-admin-token' };
const READ = { authorization: 'Bearer test-read-token' };
const OWNER_EMAIL = 'owner-collections@example.com'; // ADMIN_EMAILS in scripts/test-server.mjs
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.61' } });

const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400 * 1000).toISOString();

type Doc = { paths: Record<string, Record<string, any>>; components: { schemas: Record<string, any> } };
let spec: Doc | null = null;
async function matches(request: APIRequestContext, path: string, method: string, res: { status(): number; json(): Promise<unknown> }) {
  spec ??= (await (await request.get('/openapi-admin.json', { headers: ADMIN })).json()) as Doc;
  const schema = spec.paths[path]?.[method]?.responses[String(res.status())]?.content?.['application/json']?.schema;
  expect(schema, `${method} ${path} ${res.status()} not documented`).toBeTruthy();
  const body = await res.json();
  const errors: string[] = [];
  check(spec, schema, body, `${method} ${path}`, errors);
  expect(errors, JSON.stringify(body).slice(0, 400)).toEqual([]);
  return body as any;
}

const create = (request: APIRequestContext, data: Record<string, unknown>, headers = ADMIN) => request.post('/api/v1/admin/collections', { headers, data });
const patch = (request: APIRequestContext, id: number, data: Record<string, unknown>) => request.patch(`/api/v1/admin/collections/${id}`, { headers: ADMIN, data });
const publicList = async (request: APIRequestContext, view = 'live') => (await (await request.get(`/api/v1/collections?view=${view}&limit=100`)).json()).items as { slug: string; state: string }[];

async function signUp(request: APIRequestContext, name: string, email = `${name.toLowerCase()}-${unique()}@example.com`) {
  const res = await request.post('/api/auth/sign-up/email', { data: { name, email, password: 'correct-horse-9' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return { email, auth: { authorization: `Bearer ${res.headers()['set-auth-token']}` } };
}

async function confirmEmail(request: APIRequestContext, email: string) {
  let link: URL | null = null;
  await expect
    .poll(async () => {
      const sent = (await (await request.get(`${MOCK}/__emails`)).json()) as { to: string[]; text: string }[];
      const m = sent.filter((e) => e.to.includes(email)).map((e) => /https?:\/\/\S+\/api\/auth\/verify-email\S*/.exec(e.text)?.[0]).find(Boolean);
      link = m ? new URL(m) : null;
      return link !== null;
    }, { timeout: 15_000 })
    .toBe(true);
  await request.get(link!.pathname + link!.search, { maxRedirects: 0 });
}

test('collections API: owner only, read token reads, input is checked', async ({ request }) => {
  expect((await request.get('/api/v1/admin/collections')).status()).toBe(404);
  const stranger = await signUp(request, 'Curious');
  expect((await request.get('/api/v1/admin/collections', { headers: stranger.auth })).status()).toBe(404);
  expect((await create(request, { name: 'Nope' }, stranger.auth)).status()).toBe(404);

  await matches(request, '/api/v1/admin/collections', 'get', await request.get('/api/v1/admin/collections', { headers: READ }));
  const ro = await create(request, { name: 'Read only' }, READ);
  expect(ro.status()).toBe(403);

  expect((await request.post('/api/v1/admin/collections', { headers: { ...ADMIN, 'content-type': 'text/plain' }, data: 'name=x' })).status()).toBe(415);
  expect((await create(request, {})).status()).toBe(400);
  expect((await create(request, { name: 'Bad slug', slug: 'Not A Slug' })).status()).toBe(400);
  expect((await create(request, { name: 'Bad dates', startsAt: '2026-12-10', endsAt: '2026-12-01' })).status()).toBe(400);
  expect((await create(request, { name: 'Bad date', startsAt: 'next tuesday' })).status()).toBe(400);
  expect((await create(request, { name: 'Bad item', items: ['film:1'] })).status()).toBe(400);
  const missing = await create(request, { name: 'Missing person', items: ['person:424242'] });
  expect(missing.status()).toBe(400);
  expect((await missing.json()).error).toContain('TMDB has no person');
  expect((await request.get('/api/v1/admin/collections/999999', { headers: ADMIN })).status()).toBe(404);
  expect((await request.get('/api/v1/admin/collections/abc', { headers: ADMIN })).status()).toBe(404);
});

test('a collection goes from draft to scheduled to live to ended to archived', async ({ request }) => {
  // Save the movie's tally first, so the collection shows it.
  expect((await request.get('/api/v1/movie/9001')).ok()).toBe(true);
  const slug = `holiday-${unique()}`;
  const res = await create(request, {
    name: '  Holiday   classics ',
    slug,
    description: 'Who from the holiday favorites is still with us.',
    items: ['movie:9001 Watch it on Christmas Eve', 'https://www.themoviedb.org/tv/9100-harbor-lights', { kind: 'person', id: 1, note: 'The ferry captain' }, 'person:3', 'person:3'],
    featured: true,
    featureRank: 5,
  });
  expect(res.status(), await res.text()).toBe(200);
  const c = await matches(request, '/api/v1/admin/collections', 'post', res);
  expect(c).toMatchObject({ name: 'Holiday classics', slug, state: 'draft', published: false, public: false, featured: true, createdBy: 'token', path: `/collections/${slug}` });
  expect(c.counts).toEqual({ people: 2, movies: 1, shows: 1, total: 4 });
  expect(c.items.map((i: { kind: string; id: number }) => `${i.kind}:${i.id}`)).toEqual(['movie:9001', 'tv:9100', 'person:1', 'person:3']);
  expect(c.items[0]).toMatchObject({ name: 'Midnight Ferry', note: 'Watch it on Christmas Eve', year: 1958 });

  // A draft is private.
  expect((await request.get(`/api/v1/collections/${slug}`)).status()).toBe(404);
  expect((await request.get(`/collections/${slug}`)).status()).toBe(404);
  expect((await publicList(request)).some((x) => x.slug === slug)).toBe(false);
  expect(await (await request.get('/sitemaps/pages.xml')).text()).not.toContain(`/collections/${slug}`);

  // Taken slug.
  expect((await create(request, { name: 'Again', slug })).status()).toBe(409);

  // Published with a start ahead: scheduled, still private, listed as the next change.
  let up = await matches(request, '/api/v1/admin/collections/{id}', 'patch', await patch(request, c.id, { action: 'publish', startsAt: day(2) }));
  expect(up).toMatchObject({ state: 'scheduled', published: true, public: false });
  expect(up.nextChange.change).toBe('goes-live');
  expect((await request.get(`/api/v1/collections/${slug}`)).status()).toBe(404);
  const overview = await (await request.get('/api/v1/admin/collections', { headers: ADMIN })).json();
  expect(overview.upcoming.some((u: { id: number; change: string }) => u.id === c.id && u.change === 'goes-live')).toBe(true);

  // Start moved into the past: live, public, featured on the home page, in the sitemap.
  up = await (await patch(request, c.id, { startsAt: day(-1), endsAt: day(20) })).json();
  expect(up).toMatchObject({ state: 'live', public: true });
  expect(up.nextChange.change).toBe('ends');
  const pub = await matches(request, '/api/v1/collections/{slug}', 'get', await request.get(`/api/v1/collections/${slug}`));
  expect(pub.state).toBe('live');
  expect(pub.people.map((p: { id: number; status: string }) => [p.id, p.status])).toEqual([[1, 'dead'], [3, 'alive']]);
  expect(pub.people[0].note).toBe('The ferry captain');
  expect(pub.headline).toBe('1 of 2 still alive');
  expect(pub.titles[0]).toMatchObject({ kind: 'movie', id: 9001, note: 'Watch it on Christmas Eve' });
  expect(pub.titles[0].tally?.castTotal).toBeGreaterThan(0);
  expect(pub.titleStats.checked).toBeGreaterThanOrEqual(1);
  await matches(request, '/api/v1/collections', 'get', await request.get('/api/v1/collections'));
  expect((await publicList(request)).find((x) => x.slug === slug)?.state).toBe('live');
  expect(await (await request.get('/sitemaps/pages.xml')).text()).toContain(`/collections/${slug}</loc>`);
  expect(await (await request.get('/sitemaps/pages.xml')).text()).toContain('/collections</loc>');

  // Ended: off the live list and home page, in the archive, page still up.
  up = await (await patch(request, c.id, { startsAt: day(-10), endsAt: day(-1) })).json();
  expect(up.state).toBe('ended');
  expect(up.problems.join(' ')).toContain('no longer live');
  expect((await publicList(request)).some((x) => x.slug === slug)).toBe(false);
  expect((await publicList(request, 'archive')).find((x) => x.slug === slug)?.state).toBe('ended');
  expect((await request.get(`/api/v1/collections/${slug}`)).status()).toBe(200);
  // Publishing again needs a new end date.
  expect((await patch(request, c.id, { action: 'publish' })).status()).toBe(400);

  // Archived by hand, then back to a draft: private again.
  expect((await (await patch(request, c.id, { action: 'archive' })).json()).state).toBe('archived');
  expect((await request.get(`/api/v1/collections/${slug}`)).status()).toBe(200);
  expect((await (await patch(request, c.id, { action: 'unarchive', endsAt: null })).json()).state).toBe('live');
  expect((await (await patch(request, c.id, { action: 'unpublish' })).json()).state).toBe('draft');
  expect((await request.get(`/api/v1/collections/${slug}`)).status()).toBe(404);
  expect((await patch(request, c.id, {})).status()).toBe(400);
  expect((await patch(request, c.id, { action: 'explode' })).status()).toBe(400);

  // Delete.
  await matches(request, '/api/v1/admin/collections/{id}', 'delete', await request.delete(`/api/v1/admin/collections/${c.id}`, { headers: ADMIN }));
  expect((await request.get(`/api/v1/admin/collections/${c.id}`, { headers: ADMIN })).status()).toBe(404);
});

test('items: add, move, replace, remove, and copy from a pick list', async ({ request }) => {
  const c = await (await create(request, { name: `Items ${unique()}`, publish: true })).json();
  expect(c.state).toBe('live');
  expect(c.problems.join(' ')).toContain('Empty');
  const path = `/api/v1/admin/collections/${c.id}/items`;

  let d = await matches(request, '/api/v1/admin/collections/{id}/items', 'post', await request.post(path, { headers: ADMIN, data: { kind: 'person', id: 5 } }));
  d = await (await request.post(path, { headers: ADMIN, data: { ref: 'movie:9002 Second' } })).json();
  d = await (await request.post(path, { headers: ADMIN, data: { kind: 'person', id: 9, position: 0 } })).json();
  expect(d.items.map((i: { kind: string; id: number }) => `${i.kind}:${i.id}`)).toEqual(['person:9', 'person:5', 'movie:9002']);
  // Moving one keeps its note.
  d = await (await request.post(path, { headers: ADMIN, data: { ref: 'movie:9002', position: 0 } })).json();
  expect(d.items[0]).toMatchObject({ kind: 'movie', id: 9002, note: 'Second' });

  d = await matches(request, '/api/v1/admin/collections/{id}/items/{ref}', 'delete', await request.delete(`${path}/person:5`, { headers: ADMIN }));
  expect(d.counts.total).toBe(2);
  expect((await request.delete(`${path}/person:5`, { headers: ADMIN })).status()).toBe(404);

  d = await matches(request, '/api/v1/admin/collections/{id}/items', 'put', await request.put(path, { headers: ADMIN, data: { items: 'tv:9100 The show\nperson:1' } }));
  expect(d.items.map((i: { kind: string; id: number; note: string | null }) => [`${i.kind}:${i.id}`, i.note])).toEqual([['tv:9100', 'The show'], ['person:1', null]]);

  // From a pick list: its people and notes come first.
  const user = await signUp(request, 'Picker');
  const list = await (await request.post('/api/v1/me/picks', { headers: user.auth, data: { name: 'Ferry crew' } })).json();
  await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: user.auth, data: { personId: 3, note: 'Deckhand' } });
  await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: user.auth, data: { personId: 4 } });
  const copy = await (await create(request, { name: `Copied ${unique()}`, fromPickList: list.id, items: ['movie:9001'] })).json();
  expect(copy.items.map((i: { kind: string; id: number; note: string | null }) => [`${i.kind}:${i.id}`, i.note])).toEqual([['person:3', 'Deckhand'], ['person:4', null], ['movie:9001', null]]);
  expect((await create(request, { name: 'No list', fromPickList: 'nope' })).status()).toBe(404);
});

test('pages: /collections, a collection page, the home page spot and the owner preview', async ({ page, request }) => {
  const slug = `cheers-${unique()}`;
  const c = await (await create(request, { name: 'Harbor Lights: who is still here', slug, description: 'The whole crew.', items: ['person:1', 'person:3', 'tv:9100'], featured: true, featureRank: 100, publish: true })).json();
  const archived = await (await create(request, { name: `Old ${unique()}`, items: ['person:10'], publish: true })).json();
  await patch(request, archived.id, { action: 'archive' });

  await page.goto('/');
  const home = page.locator('[data-home-featured]');
  await expect(home).toBeVisible();
  await expect(home.locator(`[data-collection="${slug}"]`)).toContainText('Harbor Lights: who is still here');

  await page.goto('/collections');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Collections');
  await expect(page.locator(`[data-live-collections] [data-collection="${slug}"]`)).toBeVisible();
  await expect(page.locator(`[data-archive-collections] [data-collection="${archived.slug}"]`)).toContainText('From the archive');

  const res = await page.goto(`/collections/${slug}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor Lights: who is still here');
  await expect(page.locator('[data-collection-headline]')).toHaveText('1 of 2 still alive');
  await expect(page.locator('[data-collection-people] [data-person]')).toHaveCount(2);
  await expect(page.locator('[data-collection-people] [data-person="1"]')).toHaveAttribute('data-status', 'dead');
  await expect(page.locator('[data-collection-titles] [data-list-title="tv:9100"]')).toBeVisible();
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').first().textContent()) ?? '{}');
  expect(ld).toMatchObject({ '@type': 'ItemList', name: 'Harbor Lights: who is still here', numberOfItems: 3 });
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

  // Views are counted for the owner.
  await expect
    .poll(async () => (await (await request.get(`/api/v1/admin/collections/${c.id}`, { headers: ADMIN })).json()).views.last7d, { timeout: 10_000 })
    .toBeGreaterThan(0);

  // A draft: 404 to everyone else, a preview for the signed-in owner, who also gets /admin/collections.
  const draft = await (await create(request, { name: `Draft ${unique()}`, items: ['person:3'] })).json();
  expect((await request.get(`/collections/${draft.slug}`)).status()).toBe(404);
  expect((await request.get('/admin/collections')).status()).toBe(404);
  await signUp(request, 'Owner', OWNER_EMAIL);
  await confirmEmail(request, OWNER_EMAIL);
  expect((await page.request.post('/api/auth/sign-in/email', { data: { email: OWNER_EMAIL, password: 'correct-horse-9' }, headers: ORIGIN })).ok()).toBe(true);
  const preview = await page.goto(`/collections/${draft.slug}`);
  expect(preview?.status()).toBe(200);
  expect(preview?.headers()['cache-control']).toContain('no-store');
  await expect(page.locator('[data-preview]')).toContainText('Preview (draft)');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');

  const admin = await page.goto('/admin/collections');
  expect(admin?.status()).toBe(200);
  const card = page.locator(`[data-admin-collection="${draft.id}"]`);
  await expect(card).toHaveAttribute('data-state', 'draft');
  await card.locator('[data-action="publish"]').click();
  await expect(page.locator(`[data-admin-collection="${draft.id}"]`)).toHaveAttribute('data-state', 'live');

  // Create one from the form.
  const name = `Form ${unique()}`;
  await page.locator('[data-create-form] input[name=name]').fill(name);
  await page.locator('[data-create-form] textarea[name=items]').fill('person:1 Captain\nmovie:9001');
  await page.locator('[data-create-form]').getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.locator('[data-admin-collection]', { hasText: name })).toHaveAttribute('data-state', 'draft');
  const all = await (await request.get('/api/v1/admin/collections', { headers: ADMIN })).json();
  expect(all.collections.find((x: { name: string }) => x.name === name)).toMatchObject({ createdBy: 'session', counts: { people: 1, movies: 1, shows: 0, total: 2 } });

  // Unfeature everything this test made, so other tests see a quiet home page.
  for (const x of all.collections) if (x.featured) await patch(request, x.id, { featured: false });
});
