/**
 * Titles and people are saved only once they're wanted (src/lib/demand.ts):
 * 3 real views in a week, or followed. Runs against its own server with the
 * live rule (playwright.config.ts); the other tests save everything at once.
 */
import { execSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';

const BASE = `http://localhost:${process.env.TEST_DEMAND_PORT ?? '8790'}`;
const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const BROWSER = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36' };
const BOT = { 'user-agent': 'Googlebot/2.1' };

test.use({ baseURL: BASE });

function sql<T>(query: string): T[] {
  const out = execSync(`npx wrangler d1 execute DB --local --json --persist-to .wrangler/test-state-demand --command "${query}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}
/** Rows a visit could have saved. */
const stored = () =>
  sql<{ titles: number; deaths: number; people: number; records: number; accents: number }>(
    "SELECT (SELECT COUNT(*) FROM title) AS titles, (SELECT COUNT(*) FROM death) AS deaths, (SELECT COUNT(*) FROM person_index) AS people, (SELECT COUNT(*) FROM cache WHERE key LIKE 'person:%') AS records, (SELECT COUNT(*) FROM cache WHERE key LIKE 'accent:%') AS accents",
  )[0];
const NOTHING = { titles: 0, deaths: 0, people: 0, records: 0, accents: 0 };
const views = (kind: string, id: number) => sql<{ n: number }>(`SELECT COALESCE(SUM(views), 0) AS n FROM interest_day WHERE kind = '${kind}' AND tmdb_id = ${id}`)[0].n;
const settle = () => new Promise((r) => setTimeout(r, 1500));
const sparql = async (request: APIRequestContext) => ((await (await request.get(`${MOCK}/__calls`)).json()) as Record<string, number>)['/sparql'] ?? 0;

test('bots and one-off visits save nothing, and still get the full page', async ({ request }) => {
  expect(stored()).toEqual(NOTHING);
  for (let i = 0; i < 4; i++) expect((await request.get('/movie/9001-midnight-ferry', { headers: BOT })).status()).toBe(200);
  expect((await request.get('/movie/9001-midnight-ferry.md', { headers: BOT })).status()).toBe(200);
  expect((await request.get('/og/movie/9001.png', { headers: BOT })).status()).toBe(200);
  expect((await request.get('/tv/9100-harbor-lights/season/1', { headers: BOT })).status()).toBe(200);
  expect((await request.get('/person/1', { headers: BOT })).status()).toBe(200);
  const movie = await (await request.get('/api/v1/movie/9001', { headers: BROWSER })).json();
  expect(movie.stats).toMatchObject({ total: 12, dead: 5 });
  expect(movie.accent).toMatchObject({ hue: expect.any(Number) });
  await settle();
  expect(stored()).toEqual(NOTHING);
});

test("people looked up for a page that isn't saved are kept in the edge cache", async ({ request }) => {
  // Person 7 comes from TMDB; the jobs on the other server may have asked for them too.
  const person7 = async () => ((await (await request.get(`${MOCK}/__calls`)).json()) as Record<string, number>)['/person/7'];
  const before = await sparql(request);
  const callsBefore = await person7();
  const again = await (await request.get('/api/v1/movie/9001', { headers: BOT })).json();
  expect(again.stats).toMatchObject({ total: 12, dead: 5 });
  // Only the people Wikidata and TMDB have nothing on may be asked about again.
  expect((await sparql(request)) - before).toBeLessThanOrEqual(1);
  expect(await person7()).toBe(callsBefore);
});

test('after 3 real views in a week the next visit saves the title', async ({ request }) => {
  const seen = views('movie', 9001);
  for (let i = seen; i < 3; i++) await request.get('/movie/9001-midnight-ferry', { headers: BROWSER });
  await expect.poll(() => views('movie', 9001)).toBe(3);
  await settle();
  expect(stored().titles).toBe(0);
  await request.get('/movie/9001-midnight-ferry', { headers: BOT });
  await expect.poll(() => stored().titles).toBe(1);
  expect(stored()).toMatchObject({ deaths: 5 });
  expect(stored().records).toBeGreaterThan(0);
  expect(stored().accents).toBe(0);
});

test('views over a week old no longer count', async ({ request }) => {
  const day = new Date(Date.now() - 8 * 86_400_000).toISOString().slice(0, 10);
  sql(`INSERT INTO interest_day (kind, tmdb_id, day, views) VALUES ('movie', 9002, '${day}', 50)`);
  expect((await request.get('/movie/9002-quiet-harbor', { headers: BOT })).status()).toBe(200);
  await settle();
  expect(sql("SELECT key FROM title WHERE key = 'movie:9002'")).toEqual([]);
});

test('a saved title is still corrected when a bot finds it changed, but not re-dated when it is the same', async ({ request }) => {
  const row = () => sql<{ dead: number; checked_at: number }>("SELECT dead, checked_at FROM title WHERE key = 'movie:9001'")[0];
  const old = Math.floor(Date.now() / 1000) - 3 * 86_400;
  sql(`DELETE FROM interest_day; UPDATE title SET checked_at = ${old} WHERE key = 'movie:9001'`);
  await request.get('/movie/9001-midnight-ferry', { headers: BOT });
  await settle();
  expect(row()).toEqual({ dead: 5, checked_at: old });
  // More people known than now, for the same cast: a cut-short lookup never replaces a fuller tally.
  sql("UPDATE title SET dead = 9 WHERE key = 'movie:9001'");
  await request.get('/movie/9001-midnight-ferry', { headers: BOT });
  await settle();
  expect(row().dead).toBe(9);
  sql("UPDATE title SET dead = 1 WHERE key = 'movie:9001'");
  await request.get('/movie/9001-midnight-ferry', { headers: BOT });
  await expect.poll(() => row().dead).toBe(5);
});

test('following a title saves it right away', async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE } });
  const up = await api.post('/api/auth/sign-up/email', { data: { name: 'Demand', email: `demand-${Date.now()}@example.com`, password: 'correct-horse-battery' } });
  expect(up.ok()).toBe(true);
  expect(sql("SELECT key FROM title WHERE key = 'tv:9100'")).toEqual([]);
  const res = await api.post('/api/v1/me/favorites', { data: { kind: 'tv', id: 9100 } });
  expect(res.ok(), await res.text()).toBe(true);
  await expect.poll(() => sql("SELECT key FROM title WHERE key = 'tv:9100'").length).toBe(1);
  await api.dispose();
});

test('the scheduled job saves what it looks up', async ({ request }) => {
  const before = stored().titles;
  expect((await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000')).ok()).toBe(true);
  await expect.poll(() => stored().titles, { timeout: 15_000 }).toBeGreaterThan(before);
});
