/**
 * Year in review (src/lib/years.ts) and the best-known lookups behind it
 * (src/lib/best-known.ts): the page, its filters, the index, API, sitemap,
 * share card and the background job. 1987 is filled with made-up people.
 */
import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

const ADMIN = { authorization: 'Bearer test-admin-token' };
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.87' } });

function sql<T>(query: string): T[] {
  const out = execSync('npx wrangler d1 execute DB --local --json --persist-to .wrangler/test-state --command "$SQL"', { env: { ...process.env, SQL: query }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 60 people: person i died in month 1–6 aged 40 + i, person 1 the best known; 60 only has the year. */
const PEOPLE = Array.from({ length: 60 }, (_, k) => k + 1);
const known = (i: number) => JSON.stringify({ kind: i % 2 ? 'movie' : 'tv', id: 700000 + i, title: `Picture ${i}`, year: 1960, role: `Part ${i}` });

test.beforeAll(async ({ request }) => {
  await request.get('/api/v1/movie/9003');
  await request.get('/api/v1/movie/9001');
  const rows = PEOPLE.map((i) => {
    const died = i === 60 ? '1987-01-01' : `1987-${pad(((i - 1) % 6) + 1)}-${pad((i % 28) + 1)}`;
    return `(${800000 + i}, 'Person ${pad(i)}', '${died}', '${i === 60 ? 'year' : 'day'}', ${40 + i}, 1, ${1000 - i}, '${known(i)}')`;
  });
  const credits = [1, 2, 3, 4, 5].map((i) => `(${800000 + i}, 'movie:9003')`);
  sql(`INSERT OR REPLACE INTO death (person_id, name, died, died_precision, age, first_seen_at, fame, known_for) VALUES ${rows.join(',')};
    INSERT OR REPLACE INTO death_credit (person_id, title_key) VALUES ${credits.join(',')}`);
});
test.afterAll(() => {
  sql('DELETE FROM death WHERE person_id > 800000; DELETE FROM death_credit WHERE person_id > 800000');
});

test('a year in review: best known, months, ages, titles, and everyone filtered in place', async ({ page }) => {
  await page.goto('/deaths/1987');
  await expect(page).toHaveTitle(/^Actors who died in 1987/);
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/deaths\/1987\.png$/);
  await expect(page.locator('[data-year-answer]')).toHaveText(/^60 people .* died in 1987\. Among the best known: Person 01, Person 02 and Person 03\. Half were 71 or older\.$/);
  await expect(page.locator('[data-best] li')).toHaveCount(12);
  await expect(page.locator('[data-best] li').first()).toContainText('Picture 1 (1960) as Part 1');
  await expect(page.locator('[data-hardest-hit]')).toContainText('Last Reel');
  await expect(page.locator('[data-hardest-hit]')).toContainText('Lost 5 of its cast');
  await expect(page.locator('[data-hardest-hit]')).toContainText('and 1 more');
  // Known only to the year: not a January death.
  await expect(page.locator('[data-count-bars="1987 deaths by month"]')).toContainText('1 more is known only to the year.');
  // The charts count everyone that year: they say so, and sit right above the list of everyone.
  await expect(page.locator('[data-counts-note]')).toHaveText('All 60 people on record who died in 1987, not only the best known. Choose a month or an age to see who.');
  await expect(page.locator('[data-year-review] h2')).toHaveText(['The best known', 'Best known by month', 'Casts that lost the most people', '1987 in numbers', 'Everyone who died in 1987', 'How we count']);
  await expect(page.locator('[data-months] dt')).toHaveText(['January', 'February', 'March', 'April', 'May', 'June']);

  const people = page.locator('#everyone [data-items] li');
  await expect(people).toHaveCount(48);
  await page.locator('#everyone [data-more]').click();
  await expect(people).toHaveCount(60);
  await page.locator('select[name=month]').selectOption('2');
  await expect(page.locator('#everyone [data-total]')).toHaveText('10 people');
  await expect(page).toHaveURL(/month=2/);
  await page.locator('select[name=age]').selectOption('under-50');
  await expect(page.locator('#everyone [data-total]')).toHaveText('2 people');

  // A filtered page on its own: only the list, and not for search engines.
  await page.goto('/deaths/1987?month=1&sort=date');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('[data-best]')).toHaveCount(0);
  await expect(people.first()).toContainText('Jan 28, 1987');
});

test('years are indexed, in the sitemap once ready, and linked', async ({ page, request }) => {
  await page.goto('/deaths');
  await expect(page.locator('[data-year="1987"]')).toContainText('60 people');
  await expect(page.locator('[data-year="1987"]')).toContainText('Person 01, Person 02, Person 03');
  const pages = await (await request.get('/sitemaps/pages.xml')).text();
  expect(pages).toContain('/deaths</loc>');
  expect(pages).toContain('/deaths/1987</loc>');
  // Too few people for search engines, but there.
  expect(pages).not.toContain('/deaths/1990</loc>');
  expect(await (await request.get('/deaths/1990')).text()).toContain('noindex');
  await page.goto('/person/1');
  await page.locator('[data-year-link]').click();
  await expect(page).toHaveURL(/\/deaths\/1990$/);
  for (const y of ['1949', '2199', 'nope', '1951']) expect((await request.get(`/deaths/${y}`)).status(), y).toBe(404);
  const card = await request.get('/og/deaths/1987.png');
  expect(card.headers()['content-type']).toBe('image/png');
  expect((await request.get('/og/deaths/1949.png')).status()).toBe(404);
});

test('the API gives the year and its people, and refuses bad filters', async ({ request }) => {
  const y = await (await request.get('/api/v1/deaths/1987?age=90-plus&limit=5&page=2')).json();
  expect(y).toMatchObject({ year: 1987, complete: true, ready: true, total: 60, medianAge: 71, monthUnknown: 1 });
  expect(y.months.map((m: { count: number }) => m.count)).toEqual([10, 10, 10, 10, 10, 9, 0, 0, 0, 0, 0, 0]);
  expect(y.ages.map((a: { count: number }) => a.count)).toEqual([9, 15, 15, 10, 11]);
  expect(y.people).toMatchObject({ total: 11, page: 2, totalPages: 3 });
  expect(y.people.items[0].name).toBe('Person 55');
  expect(y.best[0].knownFor).toMatchObject({ title: 'Picture 1', path: '/movie/700001-picture-1' });
  const last = await (await request.get('/api/v1/deaths/1987?sort=date&limit=1&page=60')).json();
  expect(last.people.items[0].name).toBe('Person 60');
  for (const bad of ['month=0', 'month=x', 'age=old', 'sort=up', 'page=0']) expect((await request.get(`/api/v1/deaths/1987?${bad}`)).status(), bad).toBe(400);
});

test('the best-known job looks up each person once and weighs parts, not just hits', async ({ request }) => {
  await expect.poll(() => sql('SELECT person_id FROM death WHERE person_id IN (1, 21)').length, { timeout: 15_000 }).toBe(2);
  sql('UPDATE death SET fame = NULL, known_for = NULL WHERE person_id IN (1, 21)');
  const job = await (await request.post('/api/v1/admin/jobs', { headers: ADMIN, data: { type: 'best-known', priority: 100, batchSize: 20 } })).json();
  await expect
    .poll(
      async () => {
        await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000');
        return (await (await request.get(`/api/v1/admin/jobs/${job.id}`, { headers: ADMIN })).json()).status;
      },
      { timeout: 45_000 },
    )
    .toBe('done');
  const y = await (await request.get('/api/v1/deaths/2010')).json();
  const nell = y.people.items.find((p: { id: number }) => p.id === 21);
  expect(nell.knownFor).toEqual({ kind: 'movie', id: 9602, title: 'The Lighthouse Keeper', year: 1971, role: 'Marian', path: '/movie/9602-the-lighthouse-keeper' });
  expect(sql<{ n: number }>("SELECT COUNT(*) AS n FROM death WHERE fame IS NULL AND died >= '1950'")[0].n).toBe(0);
  // Saving the title again leaves what was found alone.
  await request.get('/api/v1/movie/9003');
  expect(sql<{ fame: number }>('SELECT fame FROM death WHERE person_id = 21')[0].fame).toBeGreaterThan(0);
});

test('a new way of scoring credits starts the best-known lookups over', async ({ request }) => {
  const latest = () => sql<{ id: number; status: string; params: string }>("SELECT id, status, params FROM job WHERE type = 'best-known' ORDER BY id DESC LIMIT 1")[0];
  const before = latest();
  // As left by an older version, halfway through, with an answer that's out of date.
  sql(`UPDATE job SET params = '{}', status = 'running', finished_at = NULL WHERE id = ${before.id}`);
  sql("UPDATE death SET fame = 9999, known_for = NULL WHERE person_id = 21");
  // The first run of an hour (12:00 UTC).
  expect((await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797120000000')).ok()).toBe(true);
  const after = latest();
  expect(after.id).toBeGreaterThan(before.id);
  expect(JSON.parse(after.params).scoring).toBeGreaterThan(1);
  expect(sql<{ status: string }>(`SELECT status FROM job WHERE id = ${before.id}`)[0].status).toBe('cancelled');
  await request.patch(`/api/v1/admin/jobs/${after.id}`, { headers: ADMIN, data: { batchSize: 20, priority: 100 } });
  await expect
    .poll(
      async () => {
        await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000');
        return (await (await request.get(`/api/v1/admin/jobs/${after.id}`, { headers: ADMIN })).json()).status;
      },
      { timeout: 45_000 },
    )
    .toBe('done');
  const [nell] = sql<{ fame: number; known_for: string }>('SELECT fame, known_for FROM death WHERE person_id = 21');
  expect(nell.fame).toBeLessThan(9999);
  expect(JSON.parse(nell.known_for).title).toBe('The Lighthouse Keeper');
  // Once is enough: the next hour leaves it alone.
  await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797123600000');
  expect(latest().id).toBe(after.id);
});
