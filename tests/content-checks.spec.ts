/**
 * Content checks (src/lib/content-checks.ts): the weekly run and its email,
 * what counts as a problem, the owner-only API and page, and
 * that every outside link on the site is on the list that gets checked.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { site } from '../src/config/site';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const ADMIN = { authorization: 'Bearer test-admin-token' };
const READ = { authorization: 'Bearer test-read-token' };
const API = '/api/v1/admin/content';
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.79' } });

type Report = {
  lastRunAt: string | null;
  accuracy: number | null;
  problems: number;
  checks: { id: string; status: string; checked: number; found: number; detail: string; items: { text: string; url?: string }[] }[];
  history: { day: string; accuracy: number | null; problems: number; skipped: number }[];
  reviews: { date: string }[];
};
const sql = (query: string) => execSync(`npx wrangler d1 execute DB --local --persist-to .wrangler/test-state --command "${query}"`, { stdio: 'ignore' });
const run = async (request: APIRequestContext) => {
  const res = await request.post(API, { headers: ADMIN, data: {} });
  expect(res.status()).toBe(200);
  return (await res.json()) as Report;
};
const read = async (request: APIRequestContext) => (await (await request.get(API, { headers: READ })).json()) as Report;
const find = (r: Report, id: string) => r.checks.find((c) => c.id === id)!;

test.afterEach(async ({ request }) => {
  await request.get(`${MOCK}/__content?mail`);
  await request.get(`${MOCK}/__wikidata`);
});

test('content checks: owner only, and the read-only token cannot run them', async ({ request }) => {
  expect((await request.get(API)).status()).toBe(404);
  expect((await request.post(API, { data: {} })).status()).toBe(404);
  expect((await request.get('/admin/content')).status()).toBe(404);
  expect((await request.post(API, { headers: READ, data: {} })).status()).toBe(403);
  expect((await request.get(API, { headers: READ })).status()).toBe(200);
});

test('content checks: the cron job runs them when a week has passed, and emails new problems once', async ({ request }) => {
  const emails = async () => ((await (await request.get(`${MOCK}/__emails`)).json()) as { to: string[]; subject: string; text: string }[]).filter((e) => e.subject.startsWith('Content check:') && e.text.includes('Contact address'));
  const cron = async () => expect((await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000')).ok()).toBe(true);
  // Last run eight days ago, all fine.
  sql("DELETE FROM content_check; DELETE FROM cache WHERE key = 'content-checks:attempt'; INSERT INTO content_check VALUES (date('now', '-8 days'), 'contact', 'ok', 1, 0, 'Fine', '[]', unixepoch() - 8 * 86400)");
  await request.get(`${MOCK}/__content`); // no mail records
  const before = (await emails()).length;
  await cron();
  await expect.poll(async () => (await emails()).length, { timeout: 30_000 }).toBeGreaterThan(before);
  const report = await read(request);
  expect(report.history).toHaveLength(2);
  expect(find(report, 'contact')).toMatchObject({ status: 'problem', found: 1 });
  const sent = await emails();
  expect(sent.at(-1)!.text).toContain("hello@castcasket.com can't receive email.");

  // Not due again: the next cron run leaves the results alone.
  await cron();
  expect((await read(request)).lastRunAt).toBe(report.lastRunAt);

  // Due again with the same problem: recorded, but no second email.
  sql("UPDATE content_check SET day = date('now', '-7 days'), ran_at = unixepoch() - 7 * 86400 WHERE day = date('now'); DELETE FROM cache WHERE key = 'content-checks:attempt'");
  await cron();
  await expect.poll(async () => (await read(request)).history.length, { timeout: 30_000 }).toBe(3);
  expect(find(await read(request), 'contact').status).toBe('problem');
  await new Promise((r) => setTimeout(r, 1000));
  expect((await emails()).length).toBe(sent.length);
});

test('content checks: wrong records, dates and links are found', async ({ request }) => {
  await request.get('/api/v1/movie/9001');
  await expect.poll(async () => (await (await request.get('/api/v1/status')).json()).counts.titles, { timeout: 15_000 }).toBeGreaterThan(0);
  await request.get(`${MOCK}/__content?mail`);
  let r = await run(request);
  expect(find(r, 'accuracy')).toMatchObject({ status: 'ok', found: 0 });
  expect(find(r, 'accuracy').checked).toBeGreaterThan(0);
  expect(r.accuracy).toBe(100);
  for (const id of ['dates', 'contact', 'links']) expect(find(r, id).status, id).toBe('ok');

  sql("UPDATE person_index SET status = 'alive' WHERE person_id = 1; INSERT INTO death (person_id, name, died, died_precision, first_seen_at) VALUES (9901, 'Future Person', '2069-10-22', 'day', 1)");
  try {
    await request.get(`${MOCK}/__content?mail&broken=justwatch`);
    // The sample is random, so it can miss her: check again until she's in it.
    for (let i = 0; i < 10; i++) {
      r = await run(request);
      if (find(r, 'accuracy').items.length) break;
    }
    expect(find(r, 'accuracy').items).toEqual([{ text: 'Ada Whitlock: saved as alive, Wikidata says dead', url: 'https://castcasket.com/person/1-ada-whitlock' }]);
    expect(r.accuracy).toBeLessThan(100);
    expect(find(r, 'dates')).toMatchObject({ status: 'problem', found: 1, items: [{ text: 'Future Person: died Oct 22, 2069' }] });
    expect(find(r, 'links')).toMatchObject({ status: 'problem', items: [{ text: 'Answers 404', url: 'https://www.justwatch.com/' }] });
  } finally {
    sql("UPDATE person_index SET status = 'dead' WHERE person_id = 1; DELETE FROM death WHERE person_id = 9901");
  }

  // Wikidata down: not checked, which is not a pass, and leaves a gap in the graph.
  await request.get(`${MOCK}/__wikidata?fail`);
  r = await run(request);
  expect(find(r, 'accuracy')).toMatchObject({ status: 'skipped', checked: 0 });
  expect(r.history.at(-1)).toMatchObject({ accuracy: null, skipped: expect.any(Number) });
  expect(r.history.at(-1)!.skipped).toBeGreaterThan(0);
});

test('content checks: a skipped check is tried again an hour later, as part of the same run', async ({ request }) => {
  await request.get(`${MOCK}/__wikidata?fail`);
  const before = await run(request);
  expect(find(before, 'accuracy').status).toBe('skipped');
  await request.get(`${MOCK}/__wikidata`);
  // Not within the hour: this cron run is recorded, and the check is still skipped.
  const lastCron = async () => (await (await request.get('/api/v1/status')).json()).lastCronRun?.at;
  const at = await lastCron();
  await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000');
  await expect.poll(lastCron, { timeout: 30_000 }).not.toBe(at);
  expect(find(await read(request), 'accuracy').status).toBe('skipped');
  sql("DELETE FROM cache WHERE key = 'content-checks:attempt'");
  await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000');
  await expect.poll(async () => find(await read(request), 'accuracy').status, { timeout: 30_000 }).toBe('ok');
  const after = await read(request);
  expect(after.accuracy).toBe(100);
  expect(after.lastRunAt).toBe(before.lastRunAt);
  expect(after.history).toHaveLength(before.history.length);
});

test('content checks: shown on the owner page', async ({ browser, request }) => {
  await run(request);
  const context = await browser.newContext({ extraHTTPHeaders: { ...ADMIN, 'cf-connecting-ip': '203.0.113.79' } });
  const page = await context.newPage();
  await page.goto('/admin/content');
  await expect(page.locator('[data-check]')).toHaveCount(7);
  await expect(page.locator('[data-check=contact]')).toHaveAttribute('data-check-status', 'ok');
  await expect(page.locator('[data-trend]')).toHaveCount(2);
  await expect(page.locator('[data-review]').last()).toContainText('PR 78');
  const reran = page.waitForResponse((r) => r.url().endsWith(API) && r.request().method() === 'POST');
  await page.locator('[data-run-now]').click();
  expect((await reran).status()).toBe(200);
  if (process.env.SHOTS) {
    sql("DELETE FROM content_check WHERE day < date('now')");
    await page.waitForLoadState('load');
    await page.reload();
    await page.screenshot({ path: `${process.env.SHOTS}/content.png`, fullPage: true });
  }
  await context.close();
});

test('content checks: every outside link on the site is on the list', () => {
  const files = ['src/pages', 'src/components', 'src/layouts'].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.astro')).map((f) => join(dir, f)));
  const linked = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/<a\b[^>]*?href="(https:\/\/[^"]+)"/g)].map((m) => m[1]));
  expect(linked.length).toBeGreaterThan(0);
  expect([...new Set(linked)].filter((l) => !site.contentChecks.links.includes(l))).toEqual([]);
  expect(site.contentChecks.links).toEqual(expect.arrayContaining([site.creator.url, site.creator.github, site.mobileApp.url]));
});
