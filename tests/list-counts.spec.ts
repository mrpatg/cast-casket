/**
 * A list's total and genre counts are saved, and recounted by one request at a
 * time while everyone else gets the old ones (src/lib/cache.ts cachedHeavy()).
 * Uses the second server: the main one doesn't keep counts, so tests see writes at once.
 */
import { execSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';

test.use({ baseURL: `http://localhost:${process.env.TEST_DEMAND_PORT ?? '8790'}` });

function sql<T>(query: string): T[] {
  const out = execSync(`npx wrangler d1 execute DB --local --json --persist-to .wrangler/test-state-demand --command "${query}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}
const KEY = 'list-counts:most-gone:[]';
const saved = () => sql<{ value: string; expires_at: number }>(`SELECT value, expires_at FROM cache WHERE key = '${KEY}'`)[0];
const now = () => Math.floor(Date.now() / 1000);
/** Past the edge copy, which this server keeps a second (each limit is its own copy too). */
let limit = 10;
const mostGone = async (request: APIRequestContext) => {
  const res = await request.get(`/api/v1/lists/most-gone?limit=${++limit}`);
  expect(res.status()).toBe(200);
  return res.json();
};
const old = (expiresAt: number) => sql(`UPDATE cache SET value = '{\\"total\\":500,\\"genres\\":{\\"drama\\":400}}', expires_at = ${expiresAt} WHERE key = '${KEY}'`);

test.beforeAll(() => {
  sql(
    `INSERT OR REPLACE INTO title (key, kind, tmdb_id, name, path, start_year, genre_ids, cast_total, alive, dead, unknown, percent_dead, checked_at, first_seen_at) VALUES ('movie:990001', 'movie', 990001, 'Counted One', '/movie/990001', 1950, '|18|35|', 10, 1, 9, 0, 90, ${now()}, ${now()}), ('movie:990002', 'movie', 990002, 'Counted Two', '/movie/990002', 1951, '|18|', 10, 2, 8, 0, 80, ${now()}, ${now()}); DELETE FROM cache WHERE key LIKE 'list-counts:%'`,
  );
});
test.afterAll(() => {
  sql("DELETE FROM title WHERE tmdb_id IN (990001, 990002); DELETE FROM cache WHERE key LIKE 'list-counts:%'");
});

test('list counts are saved once and give every genre its total', async ({ request }) => {
  const all = await mostGone(request);
  const drama = all.genres.find((g: { slug: string }) => g.slug === 'drama').count;
  expect(all.total).toBeGreaterThanOrEqual(2);
  expect(drama).toBeGreaterThanOrEqual(2);
  expect(JSON.parse(saved().value)).toMatchObject({ total: all.total, genres: { drama } });
  expect(saved().expires_at).toBeGreaterThan(now() + 5 * 3600);
  // A genre's total comes from the same saved counts.
  old(now() + 3600);
  expect((await (await request.get('/api/v1/lists/most-gone?genre=drama')).json()).total).toBe(400);
});

test('expired counts are still served while one request recounts', async ({ request }) => {
  old(now() - 3600);
  expect((await mostGone(request)).total).toBe(500);
  await expect.poll(() => JSON.parse(saved().value).total, { timeout: 15_000 }).toBeLessThan(500);
  expect(saved().expires_at).toBeGreaterThan(now() + 5 * 3600);
});

test("a recount another request has claimed isn't repeated", async ({ request }) => {
  // Claimed with old counts: served as they are, and nobody recounts.
  old(now() + 600);
  expect((await mostGone(request)).total).toBe(500);
  expect(JSON.parse(saved().value).total).toBe(500);
  // Claimed, and never counted before: the list still answers, without genres.
  sql(`UPDATE cache SET value = 'null' WHERE key = '${KEY}'`);
  const uncounted = await mostGone(request);
  expect(uncounted.items.length).toBeGreaterThanOrEqual(2);
  expect(uncounted.genres).toEqual([]);
  expect(saved().value).toBe('null');
});

test('only one list is recounted at a time', async ({ request }) => {
  // Another list is being counted: the old counts are served, and this list's turn comes later.
  old(now() - 3600);
  sql(`INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES ('heavy-running', 'null', ${now() + 60})`);
  expect((await mostGone(request)).total).toBe(500);
  expect(saved().expires_at).toBeLessThan(now());
  // Once that's done, this one is counted, and the turn is given back.
  sql("UPDATE cache SET expires_at = 0 WHERE key = 'heavy-running'");
  await mostGone(request);
  await expect.poll(() => JSON.parse(saved().value).total, { timeout: 15_000 }).toBeLessThan(500);
  expect(sql<{ expires_at: number }>("SELECT expires_at FROM cache WHERE key = 'heavy-running'")[0].expires_at).toBeLessThanOrEqual(now());
});

test('"Most gone", "Last one standing" and "Still here" are read from their own indexes, already in order', () => {
  const plan = (query: string) => sql<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`).map((r) => r.detail).join('; ');
  const standing = plan('SELECT * FROM title WHERE last_survivor_id IS NOT NULL ORDER BY dead DESC, start_year, key LIMIT 30');
  const here = plan('SELECT * FROM title WHERE dead = 0 AND alive >= 5 AND start_year <= 2006 ORDER BY start_year, alive DESC, key LIMIT 30');
  const gone = plan('SELECT * FROM title WHERE alive + dead >= 8 ORDER BY percent_dead DESC, dead DESC, key LIMIT 30');
  expect(gone).toContain('USING INDEX title_most_gone');
  expect(standing).toContain('USING INDEX title_last_standing');
  expect(here).toContain('USING INDEX title_still_here');
  expect(gone + standing + here).not.toContain('TEMP B-TREE');
});

test("a failed list keeps the database's own reason for the owner", async ({ request }) => {
  sql("DELETE FROM cache WHERE key = 'diag:list-error'; ALTER TABLE title RENAME TO title_away");
  try {
    expect((await request.get('/api/v1/lists/recent-losses?limit=77')).status()).toBe(500);
  } finally {
    sql('ALTER TABLE title_away RENAME TO title');
  }
  const error = JSON.parse(sql<{ value: string }>("SELECT value FROM cache WHERE key = 'diag:list-error'")[0].value);
  sql("DELETE FROM cache WHERE key = 'diag:list-error'");
  expect(error).toMatchObject({ list: 'recent-losses', step: 'items' });
  expect(error.message).toMatch(/^D1_ERROR: no such table/);
});

test('each sitemap file reads only its own rows, and people saved since are in it', async ({ request }) => {
  const row = (id: number) => `(${id}, 'Sitemap ${id}', 'alive', ${now()}, 1)`;
  sql(`INSERT OR REPLACE INTO person_index (person_id, name, status, checked_at, with_dead) VALUES ${[990010, 990020, 990030].map(row).join(', ')}`);
  // Two files, the second starting at 990020.
  sql(`INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES ('heavy:sitemap:people', '{\\"starts\\":[1,990020],\\"total\\":3}', ${now() + 600})`);
  sql(`INSERT INTO person_index (person_id, name, status, checked_at, with_dead) VALUES ${[990015, 990040].map(row).join(', ')}`);
  try {
    const ids = async (n: number) => [...(await (await request.get(`/sitemaps/people-${n}.xml`)).text()).matchAll(/person\/(9900\d\d)/g)].map((m) => Number(m[1]));
    expect(await ids(1)).toEqual([990010, 990015]);
    expect(await ids(2)).toEqual([990020, 990030, 990040]);
    expect(await ids(3)).toEqual([]);
    expect(await (await request.get('/sitemap.xml')).text()).toContain('/sitemaps/people-2.xml</loc>');
    // A file is kept a day, not the second this server keeps other reads, so crawlers don't re-read its rows; an empty one isn't.
    sql(`DELETE FROM person_index WHERE person_id = 990040; UPDATE cache SET value = '{\\"starts\\":[1,990020,990030],\\"total\\":3}' WHERE key = 'heavy:sitemap:people'`);
    await expect.poll(() => ids(3), { timeout: 15_000 }).toEqual([990030]);
    expect(await ids(2)).toEqual([990020, 990030, 990040]);
  } finally {
    sql("DELETE FROM person_index WHERE person_id BETWEEN 990010 AND 990040; DELETE FROM cache WHERE key LIKE 'heavy:sitemap:%'");
  }
});
