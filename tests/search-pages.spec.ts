/**
 * What search engines are pointed at: the sitemap lists titles with a known
 * death and the people in them (src/lib/sitemap.ts), and pages with no life
 * records are noindex, but not when a lookup failed (noLifeRecords()).
 */
import { execSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';

const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;
const DEMAND = `http://localhost:${process.env.TEST_DEMAND_PORT ?? '8790'}`;
const NOINDEX = '<meta name="robots" content="noindex"';

function sql<T>(query: string): T[] {
  const out = execSync(`npx wrangler d1 execute DB --local --json --persist-to ${process.env.TEST_STATE ?? '.wrangler/test-state'} --command "${query}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return (JSON.parse(out) as { results: T[] }[]).pop()!.results;
}
const text = async (request: APIRequestContext, path: string) => (await request.get(path)).text();
const flag = (id: number) => sql<{ f: number }>(`SELECT with_dead AS f FROM person_index WHERE person_id = ${id}`)[0]?.f;

test('the sitemap lists titles with a known death and the people in them, nothing else', async ({ request }) => {
  // Quiet Harbor: five people, all alive.
  await request.get('/movie/9002-quiet-harbor');
  await expect.poll(() => sql("SELECT key FROM title WHERE key = 'movie:9002'").length).toBe(1);
  // Cora (3) is only known from it until Midnight Ferry, where people have died, is saved.
  sql("DELETE FROM title WHERE key = 'movie:9001'; UPDATE person_index SET with_dead = 0 WHERE person_id = 3; INSERT OR REPLACE INTO person_index (person_id, name, status, checked_at) VALUES (990050, 'Only Alive', 'alive', 1), (990051, 'Long Gone', 'dead', 1)");
  sql("DELETE FROM cache WHERE key LIKE 'heavy:sitemap:%'");
  try {
    let people = await text(request, '/sitemaps/people-1.xml');
    expect(people).not.toContain('/person/3-');
    expect(people).not.toContain('/person/990050-');
    expect(people).toContain('/person/990051-long-gone</loc>');

    await request.get('/movie/9001-midnight-ferry');
    await expect.poll(() => flag(3)).toBe(1);
    people = await text(request, '/sitemaps/people-1.xml');
    expect(people).toContain('/person/3-cora-pennington</loc>');
    const titles = await text(request, '/sitemaps/titles-1.xml');
    expect(titles).toContain('/movie/9001-midnight-ferry</loc>');
    expect(titles).not.toContain('/movie/9002-');
  } finally {
    sql("DELETE FROM person_index WHERE person_id IN (990050, 990051); DELETE FROM cache WHERE key LIKE 'heavy:sitemap:%'");
  }
});

test('pages with no life records are noindex; the rest, all-alive casts included, are not', async ({ request }) => {
  expect(await text(request, '/movie/9011-nobody-knows')).toContain(NOINDEX);
  expect(await text(request, '/person/8-hattie-crane')).toContain(NOINDEX);
  for (const path of ['/movie/9001-midnight-ferry', '/movie/9002-quiet-harbor', '/person/1-ada-whitlock', '/person/3-cora-pennington', '/person/6-fenwick-abernathy']) {
    expect(await text(request, path), path).not.toContain(NOINDEX);
  }
});

test("a page isn't noindex just because a source didn't answer", async ({ request }) => {
  await request.get(`${MOCK}/__wikidata?fail`);
  try {
    // Lou Feather (12) has a record, but this server has never looked them up.
    const page = await request.get(`${DEMAND}/person/12-lou-feather`);
    expect(page.status()).toBe(200);
    const html = await page.text();
    expect(html).toContain('No birth or death record found');
    expect(html).not.toContain(NOINDEX);
  } finally {
    await request.get(`${MOCK}/__wikidata`);
  }
});
