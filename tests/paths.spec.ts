/**
 * Requests counted by kind of page (src/lib/paths.ts), and the embed JSON
 * reusing saved tallies (src/lib/embed.ts savedEmbed()). Uses the server with
 * the live saving rule, like tests/demand.spec.ts.
 */
import { execSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';

const BASE = `http://localhost:${process.env.TEST_DEMAND_PORT ?? '8790'}`;
const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const BROWSER = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36' };

test.use({ baseURL: BASE });

function sql<T>(query: string): T[] {
  const out = execSync(`npx wrangler d1 execute DB --local --json --persist-to .wrangler/test-state-demand --command "${query}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}
const paths = () => Object.fromEntries(sql<{ key: string; count: number }>("SELECT key, count FROM usage_counter WHERE key LIKE 'path:%'").map((r) => [r.key.slice(5), r.count]));
const wikidata = async (request: APIRequestContext) => ((await (await request.get(`${MOCK}/__calls`)).json()) as Record<string, number>)['/sparql'] ?? 0;

test('requests are counted by kind of page and by bot or browser, with the lookups they cause', async ({ request }) => {
  // Other tests may have looked this person up already.
  sql("DELETE FROM cache WHERE key = 'person:11'");
  const before = paths();
  await request.get('/lists', { headers: BROWSER });
  await request.get('/api/v1/embed/person/11', { headers: BROWSER });
  await request.get('/api/v1/genres', { headers: { 'user-agent': 'Googlebot/2.1' } });
  await request.get('/made-up/path:x', { headers: BROWSER });
  await request.get('/api/v1/made-up', { headers: BROWSER });
  await expect.poll(() => (paths()['lists:browser'] ?? 0) - (before['lists:browser'] ?? 0), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => (paths()['embed-json:wikidata'] ?? 0) - (before['embed-json:wikidata'] ?? 0), { timeout: 15_000 }).toBe(1);
  const after = paths();
  expect(after['embed-json:browser'] - (before['embed-json:browser'] ?? 0)).toBe(1);
  expect(after['embed-json:tmdb'] - (before['embed-json:tmdb'] ?? 0)).toBeGreaterThan(0);
  expect(after['api-genres:bot'] - (before['api-genres:bot'] ?? 0)).toBe(1);
  expect(after['other:browser'] - (before['other:browser'] ?? 0)).toBe(2);
  expect(Object.keys(after).filter((k) => k.includes('made-up'))).toEqual([]);
});

test('many kinds of counts waiting at once are all written', async ({ request }) => {
  // Over 33 counters at three parameters each is more than D1 takes in one statement.
  const urls = ['/lists', '/collections', '/account', '/picks/x', '/u/x', '/widgets', '/search', '/admin/x', '/sitemap.xml', '/embed/v1.js', '/nope', '/badge/x', '/og/x', '/person/x', '/movie/x', '/tv/x', ...['movie', 'tv', 'person', 'lists', 'picks', 'users', 'me'].map((k) => `/api/v1/${k}/x`)];
  const total = () => Object.entries(paths()).filter(([k]) => /:(browser|bot)$/.test(k)).reduce((n, [, c]) => n + c, 0);
  await new Promise((r) => setTimeout(r, 4000));
  const before = total();
  await Promise.all(urls.flatMap((u) => [BROWSER, { 'user-agent': 'Googlebot/2.1' }].map((headers) => request.get(u, { headers, maxRedirects: 0 }))));
  await expect.poll(() => total() - before, { timeout: 15_000 }).toBe(urls.length * 2);
});

test('the embed JSON reuses a saved tally for a title few people open; real embeds still refresh', async ({ request }) => {
  // Save it (3 views), then make the saved tally three days old and different, with nobody watching.
  const day = new Date().toISOString().slice(0, 10);
  sql(`INSERT OR REPLACE INTO interest_day (kind, tmdb_id, day, views) VALUES ('movie', 9001, '${day}', 3)`);
  await request.get('/api/v1/movie/9001');
  await expect.poll(() => sql("SELECT key FROM title WHERE key = 'movie:9001'").length, { timeout: 15_000 }).toBe(1);
  const old = Math.floor(Date.now() / 1000) - 3 * 86_400;
  sql(`DELETE FROM interest_day; UPDATE title SET dead = 1, alive = 9, percent_dead = 10, checked_at = ${old} WHERE key = 'movie:9001'`);

  const before = await wikidata(request);
  const json = await (await request.get('/api/v1/embed/movie/9001')).json();
  expect(json.stats.dead).toBe(1);
  expect(Date.parse(json.checkedAt)).toBe(old * 1000);
  expect(await wikidata(request)).toBe(before);

  // A badge on someone's site doesn't get the old copy, and its fresh one is shared with the JSON.
  expect(await (await request.get('/badge/movie/9001.svg?style=card')).text()).toContain('5 alive · 5 dead');
  expect((await (await request.get('/api/v1/embed/movie/9001')).json()).stats.dead).toBe(5);
});
