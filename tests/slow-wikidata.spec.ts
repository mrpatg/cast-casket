/**
 * Pages when Wikidata is slow or refuses lookups, and reuse of saved person
 * records after they expire (src/lib/people.ts). Uses the server with the
 * live saving rule, like tests/demand.spec.ts.
 */
import { execSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';

const BASE = `http://localhost:${process.env.TEST_DEMAND_PORT ?? '8790'}`;
const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const DAY = 86_400;

test.use({ baseURL: BASE });
test.afterEach(async ({ request }) => void (await request.get(`${MOCK}/__wikidata`)));

function sql<T>(query: string): T[] {
  const out = execSync(`npx wrangler d1 execute DB --local --json --persist-to .wrangler/test-state-demand --command "${query}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}
const now = () => Math.floor(Date.now() / 1000);
/** Saves a record that expires `expires` seconds from now (negative: ago). */
const row = (id: number, died: string | null, expires: number) => {
  const value = { born: '1950-01-01', bornPrecision: 'day', died, diedPrecision: died && 'day', wikidata: null, wikipedia: null, imdb: null, commonsImage: null, source: 'wikidata' };
  return `('person:${id}', '${JSON.stringify(value).replaceAll('"', '\\"')}', ${now() + expires})`;
};
/** Leaves only these person records, and nothing saved or wanted. */
const only = (...rows: string[]) => sql(`DELETE FROM interest_day; DELETE FROM favorite; DELETE FROM cache WHERE key LIKE 'person:%'; INSERT INTO cache (key, value, expires_at) VALUES ${rows.join(', ')}`);
const sparql = async (request: APIRequestContext) => ((await (await request.get(`${MOCK}/__calls`)).json()) as Record<string, number>)['/sparql'] ?? 0;
const get = async (request: APIRequestContext, path: string) => (await request.get(path, { headers: { 'user-agent': 'Googlebot/2.1' } })).json();

test('a page few people open uses records that expired this week without asking Wikidata', async ({ request }) => {
  only(row(1, '1990-05-03', -20 * DAY), row(10, '1980-12-12', -20 * DAY), row(21, '2010-08-08', -20 * DAY), row(3, null, -2 * DAY));
  const before = await sparql(request);
  const page = await get(request, '/api/v1/movie/9003');
  expect(page.stats).toMatchObject({ total: 4, dead: 3, alive: 1, unknown: 0 });
  expect(page.warnings).toEqual([]);
  expect(await sparql(request)).toBe(before);
});

test("a person's own page asks again, and renews the saved record", async ({ request }) => {
  only(row(4, null, -2 * DAY));
  const before = await sparql(request);
  const page = await get(request, '/api/v1/person/4');
  expect(page).toMatchObject({ status: 'alive', born: '1948-03-15' });
  expect(await sparql(request)).toBe(before + 1);
  await expect.poll(() => sql<{ expires_at: number }>("SELECT expires_at FROM cache WHERE key = 'person:4'")[0].expires_at).toBeGreaterThan(now());
});

test('when Wikidata refuses, expired records are used and nobody is warned', async ({ request }) => {
  only(row(20, null, -20 * DAY));
  await request.get(`${MOCK}/__wikidata?fail`);
  const page = await get(request, '/api/v1/person/20');
  expect(page).toMatchObject({ status: 'alive', born: '1950-01-01' });
  expect(page.warnings).toEqual([]);
});

test('a slow Wikidata holds a page up for 4 seconds at most, and its answer is kept', async ({ request }) => {
  only(row(1, '1990-05-03', DAY));
  await request.get(`${MOCK}/__wikidata?delay=7000`);
  const started = Date.now();
  const page = await get(request, '/api/v1/person/22');
  expect(Date.now() - started).toBeLessThan(6500);
  expect(page.status).toBe('unknown');
  expect(page.warnings.join()).toContain("Wikidata couldn't be reached");
  await new Promise((r) => setTimeout(r, 4500));
  await request.get(`${MOCK}/__wikidata?fail`);
  expect(await get(request, '/api/v1/person/22')).toMatchObject({ status: 'dead', died: '2015-06-06', warnings: [] });
});

test('the cleanup keeps expired person records for 30 days', async ({ request }) => {
  only(row(1, '1990-05-03', -29 * DAY), row(3, null, -31 * DAY));
  sql(`DELETE FROM cache WHERE key = 'cache:purge-cursor'; INSERT INTO cache (key, value, expires_at) VALUES ('old:thing', '1', ${now() - 60})`);
  expect((await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000')).ok()).toBe(true);
  await expect.poll(() => sql("SELECT key FROM cache WHERE key IN ('old:thing', 'person:1', 'person:3')"), { timeout: 20_000 }).toEqual([{ key: 'person:1' }]);
});
