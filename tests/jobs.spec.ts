/**
 * Background jobs (src/lib/jobs.ts): owner-only API and page, the
 * popularity seeder reading TMDB's daily export, the TMDB changes job,
 * pause/resume/cancel/retry, and the cron run history with timed steps.
 */
import { execSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const ORIGIN = { origin: 'http://localhost:8788' };
const ADMIN = { authorization: 'Bearer test-admin-token' };
const OWNER_EMAIL = 'owner-jobs@example.com'; // ADMIN_EMAILS in scripts/test-server.mjs
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.52' } });

function sql<T>(query: string): T[] {
  const out = execSync('npx wrangler d1 execute DB --local --json --persist-to .wrangler/test-state --command "$SQL"', { env: { ...process.env, SQL: query }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}

type Job = {
  id: number;
  status: string;
  phase: string;
  batchSize: number;
  runs: number;
  progress: { total: number; done: number; skipped: number; failed: number; remaining: number; percent: number | null };
  lastError: string | null;
  cursor?: Record<string, unknown>;
};

const unique = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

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

const getJob = async (request: APIRequestContext, id: number) => (await (await request.get(`/api/v1/admin/jobs/${id}`, { headers: ADMIN })).json()) as Job;
const queue = (request: APIRequestContext, data: unknown) => request.post('/api/v1/admin/jobs', { headers: ADMIN, data });
const patch = (request: APIRequestContext, id: number, data: unknown) => request.patch(`/api/v1/admin/jobs/${id}`, { headers: ADMIN, data });

/** Runs the cron job and waits until it has been recorded. */
async function cron(request: APIRequestContext) {
  const before = ((await (await request.get('/api/v1/admin/jobs', { headers: ADMIN })).json()).runs[0]?.at as string | undefined) ?? '';
  // 01:30: with no time of its own, a run in the first ten minutes of a real hour would queue the hourly jobs too.
  expect((await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000')).ok()).toBe(true);
  await expect
    .poll(async () => ((await (await request.get('/api/v1/admin/jobs', { headers: ADMIN })).json()).runs[0]?.at ?? '') !== before, { timeout: 30_000 })
    .toBe(true);
}

/** Pauses every other active job so these tests see only their own. */
async function quiet(request: APIRequestContext) {
  const { jobs } = await (await request.get('/api/v1/admin/jobs', { headers: ADMIN })).json();
  for (const j of jobs as Job[]) if (j.status === 'queued' || j.status === 'running') await patch(request, j.id, { action: 'cancel' });
}

test('jobs API: owner only, JSON only, checks its input', async ({ request }) => {
  expect((await request.get('/api/v1/admin/jobs')).status()).toBe(404);
  expect((await request.get('/api/v1/admin/jobs', { headers: { authorization: 'Bearer wrong' } })).status()).toBe(404);
  const stranger = await signUp(request, 'Nosy');
  expect((await request.get('/api/v1/admin/jobs', { headers: stranger.auth })).status()).toBe(404);
  expect((await request.post('/api/v1/admin/jobs', { headers: stranger.auth, data: { type: 'seed', params: { kind: 'movie' } } })).status()).toBe(404);
  expect((await request.get('/api/v1/admin/jobs/1', { headers: stranger.auth })).status()).toBe(404);

  const res = await request.get('/api/v1/admin/jobs', { headers: ADMIN });
  expect(res.status()).toBe(200);
  expect(res.headers()['cache-control']).toContain('no-store');
  const o = await res.json();
  expect(o.types.map((t: { type: string }) => t.type).sort()).toEqual(['best-known', 'changes', 'deaths', 'genres', 'seed']);
  expect(o.limits).toMatchObject({ cronEveryMinutes: 10, maxItemsPerRun: 20 });

  expect((await request.post('/api/v1/admin/jobs', { headers: { ...ADMIN, 'content-type': 'text/plain' }, data: 'type=seed' })).status()).toBe(415);
  expect((await queue(request, { type: 'nope' })).status()).toBe(400);
  expect((await queue(request, { type: 'seed', params: {} })).status()).toBe(400);
  expect((await queue(request, { type: 'seed', params: { kind: 'movie', limit: 0 } })).status()).toBe(400);
  expect((await queue(request, { type: 'seed', params: { kind: 'movie' }, batchSize: 500 })).status()).toBe(400);
  expect((await queue(request, { type: 'changes', params: { days: 30 } })).status()).toBe(400);
  expect((await request.get('/api/v1/admin/jobs/999999', { headers: ADMIN })).status()).toBe(404);
});

test('seeder: reads the export, keeps the most popular, saves them, skips saved and missing', async ({ request }) => {
  await quiet(request);
  const res = await queue(request, { type: 'seed', params: { kind: 'movie', limit: 4 } });
  expect(res.status()).toBe(200);
  const queued = (await res.json()) as Job;
  expect(queued).toMatchObject({ status: 'queued', phase: 'load', batchSize: 10, progress: { total: 0 } });

  // Run 1 reads the export: adult and video entries left out, top 4 by popularity.
  await cron(request);
  let job = await getJob(request, queued.id);
  expect(job).toMatchObject({ status: 'running', phase: 'process', runs: 1, progress: { total: 4, remaining: 4 } });
  expect(job.cursor).toMatchObject({ file: expect.stringMatching(/^movie_ids_\d\d_\d\d_\d{4}\.json\.gz$/), lines: 7 });

  // Run 2 works through them: 9999 is gone from TMDB (skipped), the rest are saved or already were.
  await cron(request);
  job = await getJob(request, queued.id);
  expect(job.status).toBe('done');
  expect(job.progress).toMatchObject({ total: 4, remaining: 0, failed: 0, percent: 100 });
  expect(job.progress.done + job.progress.skipped).toBe(4);
  expect(job.progress.skipped).toBeGreaterThanOrEqual(1);

  // Saved like a visit: Third (9003) is in the lists' data now.
  const o = await (await request.get('/api/v1/admin/jobs', { headers: ADMIN })).json();
  expect(o.runs[0].jobs).toEqual([expect.objectContaining({ id: queued.id, phase: 'process', items: 4, status: 'done' })]);
  expect(o.runs[0].steps.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(['refresh', 'alerts', 'jobs']));
  expect(o.runs[0].steps.every((s: { ok: boolean }) => s.ok)).toBe(true);

  // A second seeder of the same titles skips them all.
  const again = (await (await queue(request, { type: 'seed', params: { kind: 'movie', limit: 3 } })).json()) as Job;
  await cron(request);
  await cron(request);
  expect((await getJob(request, again.id)).progress).toMatchObject({ total: 3, done: 0, skipped: 3 });

  // The public status page doesn't show job details.
  const status = await (await request.get('/api/v1/status')).json();
  expect(status.lastCronRun.jobs).toBeUndefined();
  expect(status.lastCronRun.steps).toBeUndefined();
});

test('jobs can be paused, resumed, resized and cancelled', async ({ request }) => {
  await quiet(request);
  const job = (await (await queue(request, { type: 'seed', params: { kind: 'tv', limit: 5 }, batchSize: 2 })).json()) as Job;
  expect((await (await patch(request, job.id, { action: 'pause' })).json()).status).toBe('paused');
  await cron(request);
  expect(await getJob(request, job.id)).toMatchObject({ status: 'paused', runs: 0 });
  expect((await patch(request, job.id, { action: 'pause' })).status()).toBe(400);
  expect((await patch(request, job.id, { batchSize: 99 })).status()).toBe(400);
  expect((await (await patch(request, job.id, { batchSize: 5 })).json()).batchSize).toBe(5);
  expect((await patch(request, job.id, { action: 'jump' })).status()).toBe(400);
  expect((await patch(request, job.id, {})).status()).toBe(400);

  expect((await (await patch(request, job.id, { action: 'resume' })).json()).status).toBe('running');
  await cron(request);
  expect(await getJob(request, job.id)).toMatchObject({ phase: 'process', runs: 1, progress: { total: 1 } });
  expect((await patch(request, job.id, { action: 'retry' })).status()).toBe(400);
  expect((await (await patch(request, job.id, { action: 'cancel' })).json()).status).toBe('cancelled');
  expect((await patch(request, job.id, { action: 'cancel' })).status()).toBe(400);
  expect((await patch(request, job.id, { action: 'resume' })).status()).toBe(400);
  await cron(request);
  expect(await getJob(request, job.id)).toMatchObject({ status: 'cancelled', runs: 1 });
});

test('changes job: re-checks saved titles that changed', async ({ request }) => {
  await quiet(request);
  await request.get('/api/v1/movie/9001');
  const job = (await (await queue(request, { type: 'changes', params: { days: 2 } })).json()) as Job;
  await cron(request);
  let j = await getJob(request, job.id);
  // 9001 is saved, 4242 never was.
  expect(j).toMatchObject({ phase: 'process', cursor: { stage: 'done' } });
  expect(j.progress.total).toBeGreaterThanOrEqual(1);
  await cron(request);
  j = await getJob(request, job.id);
  expect(j).toMatchObject({ status: 'done', progress: { failed: 0, skipped: 0, remaining: 0 } });
  expect(j.progress.done).toBe(j.progress.total);
});

test('new deaths: people TMDB changed are asked about again, day by day, and no day is skipped', async ({ request }) => {
  await quiet(request);
  await request.get('/api/v1/movie/9001');
  await expect.poll(() => sql('SELECT person_id FROM death WHERE person_id = 1').length, { timeout: 15_000 }).toBe(1);
  // As if Ada (1) had just died: still on record as alive. Her movie was checked two hours ago, so nothing else re-checks it.
  const checkedAt = Math.floor(Date.now() / 1000) - 7200;
  sql(`DELETE FROM job WHERE type = 'deaths'; DELETE FROM death WHERE person_id = 1; UPDATE person_index SET status = 'alive' WHERE person_id = 1; UPDATE title SET checked_at = ${checkedAt} WHERE key = 'movie:9001'`);
  const day = (back: number) => new Date(Date.now() - back * 86400_000).toISOString().slice(0, 10);
  for (const params of [{ from: day(20) }, { to: day(0) }, { from: day(1), to: day(2) }, { from: 'soon' }]) expect((await queue(request, { type: 'deaths', params })).status(), JSON.stringify(params)).toBe(400);
  const job = (await (await queue(request, { type: 'deaths', params: { from: day(3), to: day(2) } })).json()) as Job;
  await cron(request);
  // Two days, one page each: she's found once.
  expect(await getJob(request, job.id)).toMatchObject({ phase: 'process', cursor: { died: 1 }, progress: { total: 1 } });
  expect(sql("SELECT name, photo IS NOT NULL AS photo FROM death WHERE person_id = 1")).toEqual([{ name: 'Ada Whitlock', photo: 1 }]);
  expect(sql('SELECT status FROM person_index WHERE person_id = 1')).toEqual([{ status: 'dead' }]);
  await cron(request);
  expect(await getJob(request, job.id)).toMatchObject({ status: 'done', progress: { done: 1, failed: 0 } });
  expect(sql<{ n: number }>("SELECT checked_at AS n FROM title WHERE key = 'movie:9001'")[0].n).toBeGreaterThan(checkedAt);

  // The first run of an hour queues the days not read yet, from the last one read, whatever the changes job is doing.
  const changes = (await (await queue(request, { type: 'changes' })).json()) as Job;
  const hour = '/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797120000000';
  const latest = () => sql<{ id: number; params: string }>("SELECT id, params FROM job WHERE type = 'deaths' ORDER BY id DESC LIMIT 1")[0];
  expect((await request.get(hour)).ok()).toBe(true);
  const next = latest();
  expect(next.id).toBeGreaterThan(changes.id);
  expect(JSON.parse(next.params)).toEqual({ from: day(2), to: day(1) });
  // Yesterday has been read: nothing more until tomorrow.
  await request.get(hour);
  await request.get(hour);
  expect(latest().id).toBe(next.id);

  // Wikidata down: nothing is counted as read or dropped, and the job tries again.
  await quiet(request);
  const again = (await (await queue(request, { type: 'deaths' })).json()) as Job;
  sql("UPDATE person_index SET status = 'alive' WHERE person_id = 1");
  await request.get(`${MOCK}/__wikidata?fail`);
  await cron(request);
  await request.get(`${MOCK}/__wikidata`);
  expect(await getJob(request, again.id)).toMatchObject({ status: 'running', phase: 'load' });
  expect(sql("SELECT key FROM cache WHERE key = 'person:1'")).toHaveLength(1);
  await cron(request);
  expect(await getJob(request, again.id)).toMatchObject({ phase: 'process', cursor: { died: 1 } });
  await quiet(request);
});

test('genre backfill: a job type of its own, finishes at once when no title is missing genres', async ({ request }) => {
  await quiet(request);
  // Every title saved in these tests already has genres, so the hourly check queues nothing.
  await cron(request);
  const { jobs } = await (await request.get('/api/v1/admin/jobs', { headers: ADMIN })).json();
  expect(jobs.filter((j: { type: string; status: string }) => j.type === 'genres' && j.status !== 'done')).toEqual([]);
  const job = (await (await queue(request, { type: 'genres' })).json()) as Job;
  expect(job).toMatchObject({ status: 'queued', phase: 'load' });
  await cron(request);
  expect(await getJob(request, job.id)).toMatchObject({ status: 'done', progress: { total: 0, failed: 0 } });
});

test('/admin/jobs: 404 for others, the owner sees jobs and can pause one', async ({ page, request }) => {
  expect((await request.get('/admin/jobs')).status()).toBe(404);
  const stranger = await signUp(request, 'Peeker');
  expect((await request.get('/admin/jobs', { headers: stranger.auth })).status()).toBe(404);

  await quiet(request);
  const job = (await (await queue(request, { type: 'seed', params: { kind: 'tv', limit: 2 } })).json()) as Job;
  await signUp(request, 'Owner', OWNER_EMAIL);
  await confirmEmail(request, OWNER_EMAIL);
  // Signing in through the page's own request context sets the session cookie for the page.
  expect((await page.request.post('/api/auth/sign-in/email', { data: { email: OWNER_EMAIL, password: 'correct-horse-9' }, headers: ORIGIN })).ok()).toBe(true);

  const res = await page.goto('/admin/jobs');
  expect(res?.status()).toBe(200);
  expect(res?.headers()['cache-control']).toContain('no-store');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Background jobs');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  const card = page.locator(`[data-job="${job.id}"]`);
  await expect(card).toHaveAttribute('data-job-status', 'queued');
  await expect(page.locator('[data-run]').first()).toBeVisible();
  await card.locator('[data-action="pause"]').click();
  await expect(page.locator(`[data-job="${job.id}"]`)).toHaveAttribute('data-job-status', 'paused');

  // Queue one from the form (changes job).
  await page.locator('[data-queue-form] select[name=type]').selectOption('changes');
  await expect(page.locator('[data-queue-form] input[name=days]')).toBeVisible();
  await page.getByRole('button', { name: 'Queue it' }).click();
  await expect(page.locator('[data-job]').first()).toContainText('TMDB changes');
  const { jobs } = await (await request.get('/api/v1/admin/jobs', { headers: ADMIN })).json();
  expect(jobs.find((j: { type: string; createdBy: string; status: string }) => j.type === 'changes' && j.status === 'queued')?.createdBy).toBe('session');
  await quiet(request);
});
