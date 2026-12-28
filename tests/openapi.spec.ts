/**
 * API docs: /openapi.json must cover every route in src/pages/api/v1, live
 * responses must match its schemas (unknown fields fail, so new fields get
 * documented), the owner spec and the Admin section show only to the owner,
 * and /api renders every endpoint.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { check } from './schema-check';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const ORIGIN = { origin: 'http://localhost:8788' };
const OWNER_EMAIL = 'owner-docs@example.com'; // ADMIN_EMAILS in scripts/test-server.mjs
const ADMIN = { authorization: 'Bearer test-admin-token' };
// Its own IP, so the per-IP lookup limit (120 a minute) isn't shared with other spec files.
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.41' } });

const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

type Schema = Record<string, any>;
type Doc = { paths: Record<string, Record<string, Schema>>; components: { schemas: Record<string, Schema> }; tags: { name: string }[] };

/** Checks a response against the spec's schema for that path, method and status. */
async function matches(doc: Doc, path: string, method: string, res: { status(): number; json(): Promise<unknown> }) {
  const op = doc.paths[path]?.[method];
  expect(op, `${method.toUpperCase()} ${path} is not in the spec`).toBeTruthy();
  const status = String(res.status());
  const schema = op.responses[status]?.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} has no documented ${status} response`).toBeTruthy();
  const body = await res.json();
  const errors: string[] = [];
  check(doc, schema, body, `${method.toUpperCase()} ${path} ${status}`, errors);
  expect(errors, JSON.stringify(body).slice(0, 400)).toEqual([]);
  return body as any;
}

/* ---------- Routes on disk ---------- */

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? routeFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function routesOnDisk(): string[] {
  const root = join(process.cwd(), 'src/pages');
  return routeFiles(join(root, 'api/v1')).flatMap((file) => {
    const path = `/${relative(root, file)}`
      .replace(/\.ts$/, '')
      .replace(/\/index$/, '')
      .replace(/\[([^\]]+)\]/g, '{$1}');
    const methods = [...readFileSync(file, 'utf8').matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1].toLowerCase());
    return methods.map((m) => `${m} ${path}`);
  });
}

const opsOf = (doc: Doc) => Object.entries(doc.paths).flatMap(([p, item]) => Object.keys(item).map((m) => `${m} ${p}`));

async function signUp(request: APIRequestContext, name: string, email = `${name.toLowerCase()}-${unique()}@example.com`) {
  const res = await request.post('/api/auth/sign-up/email', { data: { name, email, password: 'correct-horse-9' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return { res, email, auth: { authorization: `Bearer ${res.headers()['set-auth-token']}` } };
}

async function confirmEmail(request: APIRequestContext, email: string) {
  let link: URL | null = null;
  await expect
    .poll(
      async () => {
        const sent = (await (await request.get(`${MOCK}/__emails`)).json()) as { to: string[]; text: string }[];
        const m = sent.filter((e) => e.to.includes(email)).map((e) => /https?:\/\/\S+\/api\/auth\/verify-email\S*/.exec(e.text)?.[0]).find(Boolean);
        link = m ? new URL(m) : null;
        return link !== null;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  await request.get(link!.pathname + link!.search, { maxRedirects: 0 });
}

let ownerAuth: { authorization: string } | null = null;
async function owner(request: APIRequestContext) {
  if (ownerAuth) return ownerAuth;
  const { auth } = await signUp(request, 'Owner', OWNER_EMAIL);
  await confirmEmail(request, OWNER_EMAIL);
  return (ownerAuth = auth);
}

/* ---------- Tests ---------- */

test('openapi: every API route is documented, admin routes only in the owner spec', async ({ request }) => {
  const res = await request.get('/openapi.json');
  expect(res.ok()).toBe(true);
  expect(res.headers()['access-control-allow-origin']).toBe('*');
  const pub = (await res.json()) as Doc & { openapi: string };
  expect(pub.openapi).toBe('3.1.0');
  const full = (await (await request.get('/openapi-admin.json', { headers: ADMIN })).json()) as Doc;

  const onDisk = routesOnDisk();
  const documented = new Set(opsOf(full));
  expect(onDisk.filter((r) => !documented.has(r)), 'routes missing from src/lib/openapi.ts').toEqual([]);
  const disk = new Set(onDisk);
  expect(opsOf(full).filter((r) => r.includes(' /api/v1') && !disk.has(r)), 'documented routes that no longer exist').toEqual([]);

  const publicOps = opsOf(pub);
  expect(publicOps.filter((r) => r.includes('/admin/'))).toEqual([]);
  expect(onDisk.filter((r) => !r.includes('/admin/') && !publicOps.includes(r))).toEqual([]);

  // Every $ref points at a schema, and every operation has a summary and an id.
  const refs = [...JSON.stringify(full).matchAll(/"#\/components\/schemas\/([^"]+)"/g)].map((m) => m[1]);
  expect(refs.filter((r) => !full.components.schemas[r])).toEqual([]);
  for (const [p, item] of Object.entries(full.paths)) for (const [m, op] of Object.entries(item)) expect(op.summary && op.operationId, `${m} ${p}`).toBeTruthy();

  const index = await (await request.get('/api/v1')).json();
  expect(index.openapi).toMatch(/\/openapi\.json$/);
  expect(index.docs).toMatch(/\/api$/);
});

test('openapi: public responses match the schemas', async ({ request }) => {
  const doc = (await (await request.get('/openapi.json')).json()) as Doc;
  await matches(doc, '/api/v1', 'get', await request.get('/api/v1'));
  await matches(doc, '/api/v1/search', 'get', await request.get('/api/v1/search?q=midnight'));
  await matches(doc, '/api/v1/search', 'get', await request.get('/api/v1/search?q=ada'));
  await matches(doc, '/api/v1/search', 'get', await request.get('/api/v1/search'));
  await matches(doc, '/api/v1/movie/{id}', 'get', await request.get('/api/v1/movie/9001'));
  await matches(doc, '/api/v1/movie/{id}', 'get', await request.get('/api/v1/movie/9001?region=GB'));
  await matches(doc, '/api/v1/movie/{id}', 'get', await request.get('/api/v1/movie/123456'));
  await matches(doc, '/api/v1/tv/{id}', 'get', await request.get('/api/v1/tv/9100'));
  await matches(doc, '/api/v1/tv/{id}/season/{season}', 'get', await request.get('/api/v1/tv/9100/season/1'));
  await matches(doc, '/api/v1/tv/{id}/season/{season}/episode/{episode}', 'get', await request.get('/api/v1/tv/9100/season/1/episode/2'));
  await matches(doc, '/api/v1/people/search', 'get', await request.get('/api/v1/people/search?q=ada'));
  await matches(doc, '/api/v1/person/{id}', 'get', await request.get('/api/v1/person/1'));
  await matches(doc, '/api/v1/person/{id}/credits', 'get', await request.get('/api/v1/person/20/credits?genre=drama&sort=newest&page=1&limit=5'));
  await matches(doc, '/api/v1/person/{id}/credits', 'get', await request.get('/api/v1/person/20/credits?sort=nope'));
  await matches(doc, '/api/v1/genres', 'get', await request.get('/api/v1/genres'));
  await matches(doc, '/api/v1/embed/{kind}/{id}', 'get', await request.get('/api/v1/embed/movie/9001'));
  await matches(doc, '/api/v1/embed/{kind}/{id}', 'get', await request.get('/api/v1/embed/person/1'));
  await matches(doc, '/api/v1/embed/{kind}/{id}', 'get', await request.get('/api/v1/embed/movie/123456'));
  await matches(doc, '/api/v1/embed', 'get', await request.get('/api/v1/embed?items=movie:9001,person:1,movie:123456'));
  await matches(doc, '/api/v1/embed', 'get', await request.get('/api/v1/embed?items=nope'));
  await matches(doc, '/api/v1/search', 'get', await request.get('/api/v1/search?q=all&genre=comedy&kind=tv&deadMin=10&deadMax=90&yearMin=1900&yearMax=2000'));
  await matches(doc, '/api/v1/search', 'get', await request.get('/api/v1/search?q=all&genre=nope'));
  await matches(doc, '/api/v1/lists/{name}', 'get', await request.get('/api/v1/lists/recent-losses?genre=drama&kind=movie&deadMin=10&deadMax=90&page=1&limit=5'));
  await matches(doc, '/api/v1/lists/{name}', 'get', await request.get('/api/v1/lists/recent-deaths?genre=drama'));
  await matches(doc, '/api/v1/lists/{name}', 'get', await request.get('/api/v1/lists/most-gone?deadMin=90&deadMax=10'));
  for (const name of ['recent-losses', 'recent-deaths', 'most-gone', 'last-one-standing', 'still-here', 'nope']) {
    await matches(doc, '/api/v1/lists/{name}', 'get', await request.get(`/api/v1/lists/${name}`));
  }
  await matches(doc, '/api/v1/deaths', 'get', await request.get('/api/v1/deaths'));
  await matches(doc, '/api/v1/deaths/{year}', 'get', await request.get('/api/v1/deaths/2010?sort=date&limit=5'));
  await matches(doc, '/api/v1/deaths/{year}', 'get', await request.get('/api/v1/deaths/2010?month=13'));
  await matches(doc, '/api/v1/deaths/{year}', 'get', await request.get('/api/v1/deaths/1949'));
  await matches(doc, '/api/v1/changelog', 'get', await request.get('/api/v1/changelog'));
  await matches(doc, '/api/v1/status', 'get', await request.get('/api/v1/status'));
  await matches(doc, '/health', 'get', await request.get('/health'));
  await matches(doc, '/api/v1/alerts/unsubscribe', 'post', await request.post('/api/v1/alerts/unsubscribe?token=nope'));
});

test('openapi: account responses match the schemas (bearer token, like the app)', async ({ request }) => {
  const doc = (await (await request.get('/openapi.json')).json()) as Doc;
  await matches(doc, '/api/v1/me', 'get', await request.get('/api/v1/me'));
  const { res, email, auth } = await signUp(request, 'Specs');
  await matches(doc, '/api/auth/sign-up/email', 'post', res);
  const signIn = await request.post('/api/auth/sign-in/email', { data: { email, password: 'correct-horse-9' }, headers: ORIGIN });
  await matches(doc, '/api/auth/sign-in/email', 'post', signIn);
  expect(signIn.headers()['set-auth-token']).toBeTruthy();
  await matches(doc, '/api/auth/get-session', 'get', await request.get('/api/auth/get-session', { headers: auth }));

  await matches(doc, '/api/v1/me/favorites', 'post', await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'person', id: 1 } }));
  await matches(doc, '/api/v1/me/favorites', 'post', await request.post('/api/v1/me/favorites', { headers: auth, data: { kind: 'movie', id: 9001 } }));
  await matches(doc, '/api/v1/me/favorites', 'get', await request.get('/api/v1/me/favorites', { headers: auth }));
  await matches(doc, '/api/v1/me/favorites/{kind}/{id}', 'delete', await request.delete('/api/v1/me/favorites/movie/9001', { headers: auth }));

  const list = await matches(doc, '/api/v1/me/picks', 'post', await request.post('/api/v1/me/picks', { headers: auth, data: { name: 'Spec crew', note: 'For the docs' } }));
  await matches(doc, '/api/v1/me/picks/{id}/people', 'post', await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: auth, data: { personId: 1, note: 'Lead' } }));
  await matches(doc, '/api/v1/me/picks/{id}/people', 'post', await request.post(`/api/v1/me/picks/${list.id}/people`, { headers: auth, data: { personId: 3 } }));
  await matches(doc, '/api/v1/me/picks/{id}', 'patch', await request.patch(`/api/v1/me/picks/${list.id}`, { headers: auth, data: { order: [3, 1] } }));
  await matches(doc, '/api/v1/me/picks/{id}/people/{personId}', 'delete', await request.delete(`/api/v1/me/picks/${list.id}/people/3`, { headers: auth }));
  await matches(doc, '/api/v1/me/picks', 'get', await request.get('/api/v1/me/picks', { headers: auth }));
  await matches(doc, '/api/v1/picks/{id}', 'get', await request.get(`/api/v1/picks/${list.id}`));

  const other = await signUp(request, 'Follower');
  await matches(doc, '/api/v1/me/followed-picks', 'post', await request.post('/api/v1/me/followed-picks', { headers: other.auth, data: { id: list.id } }));
  await matches(doc, '/api/v1/me/followed-picks', 'get', await request.get('/api/v1/me/followed-picks', { headers: other.auth }));
  await matches(doc, '/api/v1/me', 'get', await request.get('/api/v1/me', { headers: other.auth }));
  await matches(doc, '/api/v1/me/followed-picks/{id}', 'delete', await request.delete(`/api/v1/me/followed-picks/${list.id}`, { headers: other.auth }));

  await matches(doc, '/api/v1/me/profile', 'get', await request.get('/api/v1/me/profile', { headers: auth }));
  const handle = `specs-${unique().slice(-8)}`;
  await matches(doc, '/api/v1/me/profile', 'put', await request.put('/api/v1/me/profile', { headers: auth, data: { public: true, handle, bio: 'Docs' } }));
  await matches(doc, '/api/v1/users/{handle}', 'get', await request.get(`/api/v1/users/${handle}`));
  await matches(doc, '/api/v1/users/{handle}', 'get', await request.get('/api/v1/users/no-such-person-here'));
  await matches(doc, '/api/v1/me/stats', 'get', await request.get('/api/v1/me/stats', { headers: auth }));
  await matches(doc, '/api/v1/me/alerts', 'get', await request.get('/api/v1/me/alerts', { headers: auth }));
  await matches(doc, '/api/v1/me/alerts', 'put', await request.put('/api/v1/me/alerts', { headers: auth, data: { deathAlerts: true } }));
  await matches(doc, '/api/v1/me/picks/{id}', 'delete', await request.delete(`/api/v1/me/picks/${list.id}`, { headers: auth }));
});

test('openapi: owner spec and admin responses only for the owner', async ({ request }) => {
  expect((await request.get('/openapi-admin.json')).status()).toBe(404);
  expect((await request.get('/openapi-admin.json', { headers: { authorization: 'Bearer wrong' } })).status()).toBe(404);
  const stranger = await signUp(request, 'Stranger');
  expect((await request.get('/openapi-admin.json', { headers: stranger.auth })).status()).toBe(404);

  const viaToken = await request.get('/openapi-admin.json', { headers: ADMIN });
  expect(viaToken.status()).toBe(200);
  expect(viaToken.headers()['cache-control']).toContain('no-store');
  expect((await request.get('/openapi-admin.json', { headers: await owner(request) })).status()).toBe(200);

  const doc = (await viaToken.json()) as Doc;
  await matches(doc, '/api/v1/admin/usage', 'get', await request.get('/api/v1/admin/usage', { headers: ADMIN }));
  await matches(doc, '/api/v1/admin/report', 'get', await request.get('/api/v1/admin/report', { headers: { authorization: 'Bearer test-read-token' } }));
  await matches(doc, '/api/v1/admin/report', 'get', await request.get('/api/v1/admin/report'));
  await matches(doc, '/api/v1/admin/jobs', 'post', await request.post('/api/v1/admin/jobs', { headers: { authorization: 'Bearer test-read-token' }, data: { type: 'genres' } }));
  await matches(doc, '/api/v1/admin/users', 'get', await request.get('/api/v1/admin/users', { headers: ADMIN }));
  await matches(doc, '/api/v1/admin/content', 'post', await request.post('/api/v1/admin/content', { headers: ADMIN, data: {} }));
  await matches(doc, '/api/v1/admin/content', 'get', await request.get('/api/v1/admin/content', { headers: ADMIN }));
  await matches(doc, '/api/v1/admin/users', 'get', await request.get('/api/v1/admin/users'));
  const job = await matches(doc, '/api/v1/admin/jobs', 'post', await request.post('/api/v1/admin/jobs', { headers: ADMIN, data: { type: 'seed', params: { kind: 'tv', limit: 1 } } }));
  await matches(doc, '/api/v1/admin/jobs', 'post', await request.post('/api/v1/admin/jobs', { headers: ADMIN, data: { type: 'nope' } }));
  await matches(doc, '/api/v1/admin/jobs/{id}', 'patch', await request.patch(`/api/v1/admin/jobs/${job.id}`, { headers: ADMIN, data: { action: 'cancel' } }));
  await matches(doc, '/api/v1/admin/jobs/{id}', 'get', await request.get(`/api/v1/admin/jobs/${job.id}`, { headers: ADMIN }));
  await matches(doc, '/api/v1/admin/jobs/{id}', 'get', await request.get('/api/v1/admin/jobs/999999', { headers: ADMIN }));
  await matches(doc, '/api/v1/admin/jobs', 'get', await request.get('/api/v1/admin/jobs', { headers: ADMIN }));
  await matches(doc, '/api/v1/admin/jobs', 'get', await request.get('/api/v1/admin/jobs'));
  // The spec documents itself, and the errors a dashboard will meet.
  await matches(doc, '/openapi-admin.json', 'get', await request.get('/openapi-admin.json', { headers: ADMIN }));
  await matches(doc, '/openapi-admin.json', 'get', await request.get('/openapi-admin.json'));
  await matches(doc, '/api/v1/admin/jobs', 'post', await request.post('/api/v1/admin/jobs', { headers: { ...ADMIN, 'content-type': 'text/plain' }, data: 'seed' }));
  await matches(doc, '/api/v1/admin/jobs/{id}', 'patch', await request.patch(`/api/v1/admin/jobs/${job.id}`, { headers: { ...ADMIN, 'content-type': 'application/json' }, data: '{nope' }));
  await matches(doc, '/api/v1/admin/jobs/{id}', 'patch', await request.patch(`/api/v1/admin/jobs/${job.id}`, { headers: ADMIN, data: {} }));
  const usage = await matches(doc, '/api/v1/admin/usage', 'get', await request.get('/api/v1/admin/usage?month=2026-13', { headers: ADMIN }));
  expect(usage.period.month).toBe(new Date().toISOString().slice(0, 7));
  const tag = (doc as unknown as { tags: { name: string; description: string }[] }).tags.find((t) => t.name === 'Admin');
  expect(tag?.description).toContain('session');
});

test('/api page: renders every endpoint from the spec, links it, Admin only for the owner', async ({ page, request }) => {
  const doc = (await (await request.get('/openapi.json')).json()) as Doc;
  const res = await page.goto('/api');
  expect(res?.status()).toBe(200);
  expect(res?.headers()['cache-control']).toContain('public');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CastCasket API');
  await expect(page.locator('[data-openapi-link]')).toHaveAttribute('href', '/openapi.json');
  await expect(page.locator('[data-op]')).toHaveCount(opsOf(doc).length);
  await expect(page.locator('[data-admin-docs]')).toHaveCount(0);
  await expect(page.locator('footer a[href="/api"]')).toBeVisible();

  const op = page.locator('[data-op="GET /api/v1/movie/{id}"]');
  await op.locator('summary').click();
  await expect(op).toContainText('region');
  await op.getByRole('link', { name: 'TitlePage' }).first().click();
  await expect(page).toHaveURL(/#schema-TitlePage$/);
  await expect(page.locator('#schema-TitlePage')).toContainText('lastSurvivor');

  // Table of contents: every endpoint is listed, and a link opens the endpoint it points at.
  const sidebar = page.locator('[data-api-toc="sidebar"]');
  await expect(sidebar.locator('[data-toc-op]')).toHaveCount(opsOf(doc).length);
  await expect(sidebar.locator('a[href="#schema-TitlePage"]')).toHaveCount(1);
  const listOp = page.locator('[data-op="GET /api/v1/lists/{name}"]');
  await expect(listOp).not.toHaveAttribute('open', '');
  await sidebar.locator(`a[href="#${await listOp.getAttribute('id')}"]`).click();
  await expect(listOp).toHaveAttribute('open', '');
  await expect(sidebar.locator('[aria-current="true"]')).toHaveCount(1);

  // Phones get a folding Contents box instead of the sidebar.
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(sidebar).toBeHidden();
  const inline = page.locator('[data-api-toc="inline"]');
  await inline.locator('summary').first().click();
  const searchOp = page.locator('[data-op="GET /api/v1/search"]');
  await inline.locator(`a[href="#${await searchOp.getAttribute('id')}"]`).click();
  await expect(searchOp).toHaveAttribute('open', '');
  await expect(inline).not.toHaveAttribute('open', '');
  await page.setViewportSize({ width: 1280, height: 800 });

  // Signed in but not the owner: no Admin section.
  await page.setExtraHTTPHeaders((await signUp(request, 'Peek')).auth);
  await page.goto('/api');
  await expect(page.locator('[data-admin-docs]')).toHaveCount(0);

  // The owner (ADMIN_EMAILS, confirmed email) sees it.
  await page.setExtraHTTPHeaders(await owner(request));
  const mine = await page.goto('/api');
  expect(mine?.headers()['cache-control']).toContain('no-store');
  await expect(page.locator('[data-admin-docs]')).toBeVisible();
  await expect(page.locator('[data-admin-docs] [data-op="GET /api/v1/admin/usage"]')).toBeVisible();
  await expect(page.locator('[data-admin-docs] a[href="/openapi-admin.json"]')).toBeVisible();
});
