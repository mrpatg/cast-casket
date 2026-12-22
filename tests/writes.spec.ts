/**
 * Database writes stay low when crawlers open every page (src/lib/lists.ts
 * saveTitle(), src/lib/usage.ts count()), and the usage report's month-end
 * projection follows recent days (src/lib/projection.ts).
 */
import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { projectTotal, storageGbMonth } from '../src/lib/projection';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const ip = { 'cf-connecting-ip': '203.0.113.90' };

/** Runs SQL on the test database and returns the last statement's rows. */
function sql<T>(query: string): T[] {
  const out = execSync(`npx wrangler d1 execute DB --local --json --persist-to .wrangler/test-state --command "${query}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}
const now = () => Math.floor(Date.now() / 1000);

test('an unchanged title is saved again only after a day, a changed one after an hour', async ({ request }) => {
  const view = () => request.get('/api/v1/movie/9001', { headers: ip });
  const saved = () => sql<{ checked_at: number; dead: number; first_seen_at: number }>("SELECT checked_at, dead, first_seen_at FROM title WHERE key = 'movie:9001'")[0];
  expect((await view()).ok()).toBe(true);
  await expect.poll(() => saved()?.dead).toBeGreaterThan(0);
  const { dead } = saved();

  // Two hours old and unchanged: left alone.
  const twoHours = now() - 7200;
  sql(`UPDATE title SET checked_at = ${twoHours} WHERE key = 'movie:9001'`);
  await view();
  await new Promise((r) => setTimeout(r, 1500));
  expect(saved().checked_at).toBe(twoHours);

  // Two hours old with a different tally on record: saved at once.
  sql("UPDATE title SET dead = 0 WHERE key = 'movie:9001'");
  await view();
  await expect.poll(() => saved().dead).toBe(dead);
  expect(saved().checked_at).toBeGreaterThan(twoHours);

  // Over a day old: saved again. Its people are rewritten only where something differs.
  const recent = now() - 86_400;
  sql(`UPDATE title SET checked_at = ${now() - 90_000} WHERE key = 'movie:9001'; UPDATE person_index SET checked_at = ${recent}; UPDATE person_index SET status = 'alive' WHERE person_id = 1; UPDATE person_index SET checked_at = ${now() - 8 * 86_400} WHERE person_id = 2; UPDATE death SET name = 'Old name' WHERE person_id = 1`);
  await view();
  await expect.poll(() => saved().checked_at).toBeGreaterThan(recent);
  const people = new Map(sql<{ person_id: number; status: string; checked_at: number }>('SELECT person_id, status, checked_at FROM person_index WHERE person_id IN (1, 2, 5)').map((p) => [p.person_id, p]));
  expect(people.get(1)).toMatchObject({ status: 'dead' });
  expect(people.get(1)!.checked_at).toBeGreaterThan(recent);
  expect(people.get(2)!.checked_at).toBeGreaterThan(recent);
  expect(people.get(5)!.checked_at).toBe(recent);
  expect(sql<{ name: string }>('SELECT name FROM death WHERE person_id = 1')[0].name).not.toBe('Old name');
});

test('usage counts are written together and none are lost', async ({ request }) => {
  const counted = () => sql<{ n: number }>("SELECT COALESCE(SUM(count), 0) AS n FROM usage_counter WHERE key = 'tmdb'")[0].n;
  const called = async () =>
    Object.entries((await (await request.get(`${MOCK}/__calls`)).json()) as Record<string, number>)
      .filter(([path]) => path.startsWith('/'))
      .reduce((a, [, n]) => a + n, 0);
  // Let counts from earlier tests land first.
  await new Promise((r) => setTimeout(r, 4500));
  const [counts, calls] = [counted(), await called()];
  await Promise.all(['uno', 'dos', 'tres', 'cuatro'].map((q) => request.get(`/api/v1/search?q=${q}`, { headers: ip })));
  const made = (await called()) - calls;
  expect(made).toBeGreaterThanOrEqual(4);
  // Not written yet: they wait to share one write.
  expect(counted()).toBeLessThanOrEqual(counts + made);
  await expect.poll(counted, { timeout: 10_000 }).toBe(counts + made);
});

test('a person page counts as one view', async ({ request }) => {
  const views = () => sql<{ n: number }>("SELECT COALESCE(SUM(views), 0) AS n FROM interest_day WHERE kind = 'person' AND tmdb_id = 9")[0].n;
  const before = views();
  const res = await request.get('/person/9', { headers: { ...ip, 'user-agent': 'Mozilla/5.0' } });
  expect(res.status()).toBe(200);
  await expect.poll(views).toBeGreaterThan(before);
  await new Promise((r) => setTimeout(r, 1000));
  expect(views()).toBe(before + 1);
});

test('the projection follows the last full days, not the month so far', () => {
  const p = { month: '2026-12', end: '2026-12-22', daysInMonth: 31 };
  const noon = new Date('2026-12-22T12:00:00Z');
  const day = (d: number, value: number) => ({ date: `2026-12-${String(d).padStart(2, '0')}`, value });
  // Quiet until the 18th, then 10 a day; today's part-day doesn't count as a full one. 9.5 days left.
  const daily = [...Array.from({ length: 18 }, (_, i) => day(i + 1, 1)), day(19, 10), day(20, 10), day(21, 10), day(22, 4)];
  expect(projectTotal(52, daily, p, noon, 3)).toBeCloseTo(52 + 95);
  // On the 1st there's only today to go by.
  expect(projectTotal(5, [day(1, 5)], { ...p, end: '2026-12-01' }, new Date('2026-12-01T12:00:00Z'), 3)).toBeCloseTo(5 + 10 * 30.5);
  // A day with no traffic counts as zero.
  expect(projectTotal(20, [day(19, 10), day(21, 10)], p, noon, 3)).toBeCloseTo(20 + (20 / 3) * 9.5);
});

test('storage is averaged over the month, not charged at its peak', () => {
  const p = { month: '2026-12', end: '2026-12-22', daysInMonth: 31 };
  const daily = new Map([['2026-12-18', 8.4e9], ['2026-12-19', 6e9], ['2026-12-22', 1e9]]);
  const s = storageGbMonth(daily, p, 1e9);
  expect(s.soFar).toBeCloseTo(15.4 / 31);
  expect(s.projected).toBeCloseTo((15.4 + 9) / 31);
});
