/**
 * Blog posts (src/lib/posts.ts): the owner API (create from front matter,
 * mentions and their checks, preview, schedule, publish, archive, delete),
 * the public API and pages (/blog, /blog/{slug} with embed cards, RSS,
 * sitemap), "Written about this" on the pages a post mentions, the home
 * page section, the owner preview, /admin, /admin/posts and the editor, and
 * the Admin link in the header menu. Responses are checked against the owner
 * OpenAPI spec.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';
import { check } from './schema-check';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const ORIGIN = { origin: 'http://localhost:8788' };
const ADMIN = { authorization: 'Bearer test-admin-token' };
const READ = { authorization: 'Bearer test-read-token' };
const OWNER_EMAIL = 'owner-blog@example.com'; // ADMIN_EMAILS in scripts/test-server.mjs
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.71' } });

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

const create = (request: APIRequestContext, data: Record<string, unknown>, headers = ADMIN) => request.post('/api/v1/admin/posts', { headers, data });
const patch = (request: APIRequestContext, id: number, data: Record<string, unknown>) => request.patch(`/api/v1/admin/posts/${id}`, { headers: ADMIN, data });
const publicSlugs = async (request: APIRequestContext, q = '') => ((await (await request.get(`/api/v1/posts?limit=100${q}`)).json()).items as { slug: string }[]).map((p) => p.slug);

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

test('posts API: owner only, read token reads, input is checked', async ({ request }) => {
  expect((await request.get('/api/v1/admin/posts')).status()).toBe(404);
  const stranger = await signUp(request, 'Reader');
  expect((await request.get('/api/v1/admin/posts', { headers: stranger.auth })).status()).toBe(404);
  expect((await create(request, { title: 'Nope', body: 'x' }, stranger.auth)).status()).toBe(404);

  await matches(request, '/api/v1/admin/posts', 'get', await request.get('/api/v1/admin/posts', { headers: READ }));
  expect((await create(request, { title: 'Read only', body: 'x' }, READ)).status()).toBe(403);
  expect((await request.post('/api/v1/admin/posts', { headers: { ...ADMIN, 'content-type': 'text/plain' }, data: 'title=x' })).status()).toBe(415);

  expect((await create(request, { body: 'No title here.' })).status()).toBe(400);
  expect((await create(request, { title: 'No body' })).status()).toBe(400);
  expect((await create(request, { title: 'Bad slug', slug: 'Not A Slug', body: 'x' })).status()).toBe(400);
  expect((await create(request, { title: 'Bad date', body: 'x', publishAt: 'next tuesday' })).status()).toBe(400);
  const missing = await create(request, { title: 'Missing person', body: '{{person:424242}}' });
  expect(missing.status()).toBe(400);
  expect((await missing.json()).error).toContain('TMDB has no person');
  const noList = await create(request, { title: 'No list', body: 'See [this](list:not-a-list).' });
  expect(noList.status()).toBe(400);
  expect((await noList.json()).error).toContain('no list called');
  expect((await create(request, { title: 'Bad cover', body: '{{movie:9001}}', cover: 'person:3' })).status()).toBe(400);
  // Nothing half-made was left behind.
  const all = await (await request.get('/api/v1/admin/posts', { headers: ADMIN })).json();
  expect(all.posts.some((p: { title: string }) => ['Missing person', 'No list', 'Bad cover'].includes(p.title))).toBe(false);

  expect((await request.get('/api/v1/admin/posts/999999', { headers: ADMIN })).status()).toBe(404);
  expect((await request.get('/api/v1/admin/posts/abc', { headers: ADMIN })).status()).toBe(404);
  expect((await request.get('/api/v1/posts?about=film:1')).status()).toBe(400);
  expect((await request.get('/api/v1/posts?limit=500')).status()).toBe(400);
  expect((await request.get('/api/v1/posts/no-such-post')).status()).toBe(404);
});

test('a post goes from draft to scheduled to live to archived, and links back from what it mentions', async ({ request }) => {
  // Save the movie's tally first, so its card shows it.
  expect((await request.get('/api/v1/movie/9001')).ok()).toBe(true);
  const slug = `ferry-${unique()}`;
  const markdown = [
    '---',
    `title: "The ferry crew: who is still with us"`,
    `slug: ${slug}`,
    `summary: "Sixty-odd years on, one of them is still here."`,
    'publish: 2030-01-01',
    'status: draft, waiting for approval',
    '---',
    '',
    '# The crossing',
    '',
    'Ada Whitlock played the captain in [Midnight Ferry](movie:9001).',
    '',
    '{{movie:9001}}',
    '',
    '{{person:1 The ferry captain}}',
    '',
    '{{person:3}}',
    '',
    'Also see [the show](/tv/9100-harbor-lights) and [the list](list:recent-deaths).',
    '',
    '<script>alert(1)</script>',
    '',
    '[bad](javascript:alert(1))',
  ].join('\n');

  // Preview renders without saving.
  const pv = await matches(request, '/api/v1/admin/posts/preview', 'post', await request.post('/api/v1/admin/posts/preview', { headers: ADMIN, data: { body: markdown } }));
  expect(pv.title).toBe('The ferry crew: who is still with us');
  expect(pv.mentions.map((m: { kind: string; ref: string }) => `${m.kind}:${m.ref}`)).toEqual(['movie:9001', 'person:1', 'person:3', 'tv:9100', 'list:recent-deaths']);
  expect(pv.html).toContain('data-embed="movie:9001"');
  expect(pv.html).not.toContain('<script>');
  expect(pv.html).toContain('&lt;script&gt;');
  expect(pv.html).not.toContain('javascript:');
  expect(pv.cover).toMatchObject({ ref: 'movie:9001', wide: true });
  expect((await (await request.get('/api/v1/admin/posts', { headers: ADMIN })).json()).posts.some((p: { slug: string }) => p.slug === slug)).toBe(false);

  // Created from front matter: a draft with its planned date.
  const res = await create(request, { body: markdown, note: 'Drafted for review' });
  expect(res.status(), await res.text()).toBe(200);
  const p = await matches(request, '/api/v1/admin/posts', 'post', res);
  expect(p).toMatchObject({ slug, title: 'The ferry crew: who is still with us', state: 'draft', published: false, public: false, createdBy: 'token', note: 'Drafted for review', path: `/blog/${slug}` });
  expect(p.publishAt).toBe('2030-01-01T00:00:00.000Z');
  expect(p.body.startsWith('# The crossing')).toBe(true);
  expect(p.mentions[0]).toMatchObject({ kind: 'movie', ref: '9001', name: 'Midnight Ferry', year: 1958, path: '/movie/9001-midnight-ferry' });
  expect(p.coverChoices).toContain('movie:9001');
  expect(p.cover.ref).toBe('movie:9001');

  // A draft is private.
  expect((await request.get(`/api/v1/posts/${slug}`)).status()).toBe(404);
  expect((await request.get(`/blog/${slug}`)).status()).toBe(404);
  expect(await publicSlugs(request)).not.toContain(slug);
  expect(await publicSlugs(request, '&about=movie:9001')).not.toContain(slug);
  expect(await (await request.get('/sitemaps/pages.xml')).text()).not.toContain(`/blog/${slug}`);
  expect((await create(request, { title: 'Again', slug, body: 'x' })).status()).toBe(409);

  // Published with a date ahead: scheduled, still private.
  let up = await matches(request, '/api/v1/admin/posts/{id}', 'patch', await patch(request, p.id, { action: 'publish' }));
  expect(up).toMatchObject({ state: 'scheduled', published: true, public: false });
  const overview = await (await request.get('/api/v1/admin/posts', { headers: ADMIN })).json();
  expect(overview.upcoming.some((u: { id: number }) => u.id === p.id)).toBe(true);
  expect((await request.get(`/api/v1/posts/${slug}`)).status()).toBe(404);

  // Date moved into the past: live everywhere.
  up = await (await patch(request, p.id, { publishAt: day(-1) })).json();
  expect(up).toMatchObject({ state: 'live', public: true });
  const pub = await matches(request, '/api/v1/posts/{slug}', 'get', await request.get(`/api/v1/posts/${slug}`));
  expect(pub).toMatchObject({ slug, state: 'live', author: 'CastCasket' });
  expect(pub.html).toContain('href="http');
  expect(pub.html).not.toContain('<cc-embed');
  expect(pub).not.toHaveProperty('note');
  const list = await matches(request, '/api/v1/posts', 'get', await request.get('/api/v1/posts?about=person:1'));
  expect(list.about).toBe('person:1');
  expect(list.items.map((x: { slug: string }) => x.slug)).toContain(slug);
  expect(await publicSlugs(request, '&about=list:recent-deaths')).toContain(slug);
  expect(await publicSlugs(request, '&about=person:4')).not.toContain(slug);
  expect(await (await request.get('/sitemaps/pages.xml')).text()).toContain(`/blog/${slug}</loc>`);
  const rss = await request.get('/blog/rss.xml');
  expect(rss.headers()['content-type']).toContain('application/rss+xml');
  const feed = await rss.text();
  expect(feed).toContain(`/blog/${slug}</link>`);
  expect(feed).toContain('<content:encoded><![CDATA[');

  // The page: embeds as cards, JSON-LD, "Written about this" on the mentioned pages.
  const html = await (await request.get(`/blog/${slug}`)).text();
  expect(html).toContain('data-embed="movie:9001"');
  expect(html).toContain('data-embed="person:1"');
  expect(html).toContain('The ferry captain');
  expect(html).toContain('"@type":"BlogPosting"');
  expect(html).not.toContain('<script>alert(1)</script>');
  expect(html).toContain('<h2>The crossing</h2>');
  expect(await (await request.get('/movie/9001-midnight-ferry')).text()).toContain(`data-post-card="${slug}"`);
  expect(await (await request.get('/person/1-ada-whitlock')).text()).toContain(`data-post-card="${slug}"`);
  expect(await (await request.get('/lists/recent-deaths')).text()).toContain(`data-post-card="${slug}"`);
  expect(await (await request.get('/blog')).text()).toContain(`data-post-card="${slug}"`);
  expect(await (await request.get('/')).text()).toContain('data-home-posts');

  // A new body re-renders and keeps only what it mentions now.
  up = await (await patch(request, p.id, { body: 'Just the show now. {{tv:9100}} is inline text.\n\n{{tv:9100}}' })).json();
  expect(up.mentions.map((m: { kind: string; ref: string }) => `${m.kind}:${m.ref}`)).toEqual(['tv:9100']);
  expect(await publicSlugs(request, '&about=movie:9001')).not.toContain(slug);
  expect(await publicSlugs(request, '&about=tv:9100')).toContain(slug);

  // Archived: still readable, off everything else.
  up = await (await patch(request, p.id, { action: 'archive' })).json();
  expect(up).toMatchObject({ state: 'archived', public: true });
  expect(await publicSlugs(request)).not.toContain(slug);
  const archived = await request.get(`/blog/${slug}`);
  expect(archived.status()).toBe(200);
  expect(await archived.text()).toContain('data-archived');
  expect(await (await request.get('/sitemaps/pages.xml')).text()).not.toContain(`/blog/${slug}`);

  // Deleted.
  await matches(request, '/api/v1/admin/posts/{id}', 'delete', await request.delete(`/api/v1/admin/posts/${p.id}`, { headers: ADMIN }));
  expect((await request.get(`/blog/${slug}`)).status()).toBe(404);
  expect((await request.get(`/api/v1/admin/posts/${p.id}`, { headers: ADMIN })).status()).toBe(404);
});

test('publishing a draft whose planned date has passed dates it now', async ({ request }) => {
  const p = await (await create(request, { title: `Late ${unique()}`, body: '{{person:3}}', publishAt: day(-3) })).json();
  expect(p.state).toBe('draft');
  expect(p.problems.join(' ')).toContain('publish date has passed');
  const up = await (await patch(request, p.id, { action: 'publish' })).json();
  expect(up.state).toBe('live');
  expect(up.publishAt).toBeNull();
  expect(Date.now() - Date.parse(up.date)).toBeLessThan(120_000);
  await request.delete(`/api/v1/admin/posts/${p.id}`, { headers: ADMIN });
});

test('the owner previews drafts, uses /admin and writes a post in the editor', async ({ page, request }) => {
  const draft = await (await create(request, { title: `Draft ${unique()}`, body: 'Hello.\n\n{{person:3}}' })).json();
  expect((await request.get(`/blog/${draft.slug}`)).status()).toBe(404);
  expect((await request.get('/admin')).status()).toBe(404);
  expect((await request.get('/admin/posts')).status()).toBe(404);
  await signUp(request, 'Owner', OWNER_EMAIL);
  await confirmEmail(request, OWNER_EMAIL);
  expect((await page.request.post('/api/auth/sign-in/email', { data: { email: OWNER_EMAIL, password: 'correct-horse-9' }, headers: ORIGIN })).ok()).toBe(true);

  const stats = await (await page.request.get('/api/v1/me/stats')).json();
  expect(stats.admin).toBe(true);

  const preview = await page.goto(`/blog/${draft.slug}`);
  expect(preview?.status()).toBe(200);
  expect(preview?.headers()['cache-control']).toContain('no-store');
  await expect(page.locator('[data-preview]')).toContainText('Preview (draft)');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.locator('[data-account-admin]')).toHaveJSProperty('hidden', false);

  const hub = await page.goto('/admin');
  expect(hub?.status()).toBe(200);
  await expect(page.locator('[data-hub="posts"]')).toBeVisible();
  await page.goto('/admin/posts');
  await expect(page.locator(`[data-admin-post="${draft.id}"]`)).toHaveAttribute('data-state', 'draft');

  // Write one in the editor: insert a card from search, preview, save as draft, then publish.
  await page.goto('/admin/posts/new');
  const title = `Editor ${unique()}`;
  await page.locator('[name=title]').fill(title);
  await page.locator('[name=summary]').fill('Written in the editor.');
  await page.locator('[data-body]').fill('Opening line.\n');
  await page.locator('[data-insert-search]').fill('Midnight');
  await page.locator('[data-insert-ref="movie:9001"]').click();
  await expect(page.locator('[data-body]')).toHaveValue(/\{\{movie:9001\}\}/);
  await expect(page.locator('[data-preview-body] [data-embed="movie:9001"]')).toBeVisible();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.locator('[data-form-ok]')).toHaveText('Saved.');
  await expect(page.locator('[data-state-badge]')).toHaveText('draft');
  await page.getByRole('button', { name: 'Publish or schedule' }).click();
  await expect(page.locator('[data-state-badge]')).toHaveText('live');
  const all = await (await request.get('/api/v1/admin/posts', { headers: ADMIN })).json();
  const made = all.posts.find((x: { title: string }) => x.title === title);
  expect(made).toMatchObject({ createdBy: 'session', state: 'live', summary: 'Written in the editor.' });
  expect(made.mentions.map((m: { ref: string }) => m.ref)).toEqual(['9001']);

  // Leave nothing live for the other tests.
  for (const x of all.posts) await request.delete(`/api/v1/admin/posts/${x.id}`, { headers: ADMIN });
});
