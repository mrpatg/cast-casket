/**
 * Postman collection: /postman.json is made from /openapi.json, so it has one
 * request per spec operation, the collection variables, a bearer token on
 * signed-in requests and a script that saves the token on sign-in. /api offers
 * both files as downloads.
 */
import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.42' } });

type Item = { name: string; item?: Item[]; request?: any; event?: any[] };
const requests = (items: Item[]): Item[] => items.flatMap((i) => (i.item ? requests(i.item) : [i]));

test('postman: collection covers every endpoint in the spec', async ({ request }) => {
  const spec = await (await request.get('/openapi.json')).json();
  const res = await request.get('/postman.json');
  expect(res.ok()).toBe(true);
  expect(res.headers()['content-type']).toContain('application/json');
  const col = await res.json();
  expect(col.info.schema).toBe('https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
  expect(col.variable.map((v: any) => v.key)).toEqual(['baseUrl', 'token']);

  const reqs = requests(col.item);
  const fromSpec = Object.entries(spec.paths as Record<string, Record<string, unknown>>)
    .flatMap(([p, item]) => Object.keys(item).filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).map((m) => `${m.toUpperCase()} ${p.replace(/\{([^}]+)\}/g, ':$1')}`))
    .sort();
  const fromCollection = reqs.map((r) => `${r.request.method} /${r.request.url.path.join('/')}`).sort();
  expect(fromCollection).toEqual(fromSpec);
  // Folders follow the spec's tags.
  for (const folder of col.item) expect(spec.tags.map((t: any) => t.name)).toContain(folder.name);

  // Path variables and JSON bodies.
  const movie = reqs.find((r) => r.request.url.path.join('/') === 'api/v1/movie/:id');
  expect(movie?.request.url.variable.map((v: any) => v.key)).toEqual(['id']);
  const signIn = reqs.find((r) => r.request.url.path.join('/') === 'api/auth/sign-in/email')!;
  expect(JSON.parse(signIn.request.body.raw)).toHaveProperty('email');
  expect(signIn.event?.[0].script.exec.join('\n')).toContain("pm.collectionVariables.set('token'");
  // Signed-in requests send {{token}}; public ones don't.
  const me = reqs.find((r) => r.request.url.path.join('/').startsWith('api/v1/me/'))!;
  expect(me.request.auth.bearer[0].value).toBe('{{token}}');
  expect(movie?.request.auth).toBeUndefined();
  // Nothing owner-only leaks in.
  expect(fromCollection.some((r) => r.includes('/admin'))).toBe(false);
});

test('/api page: offers the spec and the Postman collection as downloads', async ({ page }) => {
  await page.goto('/api');
  await expect(page.locator('[data-download="openapi"]')).toHaveAttribute('href', '/openapi.json');
  await expect(page.locator('[data-download="openapi"]')).toHaveAttribute('download', 'castcasket.openapi.json');
  await expect(page.locator('[data-download="postman"]')).toHaveAttribute('href', '/postman.json');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-download="postman"]').click()]);
  expect(download.suggestedFilename()).toBe('castcasket.postman_collection.json');
});
