/**
 * Bad dates on record (src/lib/people.ts lifeOf()): deaths in the future,
 * dates known only to the century or year, and impossible ages. Uses the
 * server with the live saving rule, so nothing here is saved; the list test
 * adds its own rows and takes them out again.
 */
import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

test.use({ baseURL: `http://localhost:${process.env.TEST_DEMAND_PORT ?? '8790'}`, extraHTTPHeaders: { 'user-agent': 'Googlebot/2.1' } });

const sql = (query: string) => execSync(`npx wrangler d1 execute DB --local --persist-to .wrangler/test-state-demand --command "${query}"`, { stdio: 'ignore' });

test('impossible dates never reach a cast', async ({ request }) => {
  const movie = await (await request.get('/api/v1/movie/9010')).json();
  const by = (id: number) => movie.cast.find((c: { id: number }) => c.id === id);
  // Dies in 2069, says TMDB: alive.
  expect(by(31)).toMatchObject({ status: 'alive', died: null, diedPrecision: null });
  // Died in "the 20th century": dead, with no date or age.
  expect(by(32)).toMatchObject({ status: 'dead', born: '1850-05-05', died: null, age: null });
  // TMDB writes a year-only date as January 1.
  expect(by(33)).toMatchObject({ status: 'dead', died: '1999-01-01', diedPrecision: 'year', bornPrecision: 'year', ageApproximate: true });
  // Aged 936.
  expect(by(34)).toMatchObject({ status: 'dead', died: '2010-05-17', age: null });
  // Born in "the 20th century" doesn't make someone 26 and alive.
  expect(by(35)).toMatchObject({ status: 'unknown', born: null, age: null });
  expect(movie.stats).toMatchObject({ alive: 1, dead: 3, unknown: 1 });
  expect(movie.latestDeath).toMatchObject({ id: 34, died: '2010-05-17', diedPrecision: 'day', age: null });
});

test('pages say what is known about the date, and no more', async ({ request }) => {
  const page = async (path: string) => (await (await request.get(path)).text()).replace(/\s+/g, ' ');
  expect(await page('/person/31')).toContain('Yes. Vera Futura is alive');
  expect(await page('/person/32')).toContain('No. Silas Century has died (date unknown).');
  expect(await page('/person/33')).toContain('No. Tess Yearling died in 1999 at the age of about 79.');
  expect(await page('/person/33.md')).toContain('died in 1999 at the age of about 79');
  expect(await page('/movie/9010-wrong-calendar.md')).toMatch(/Silas Century.*: died \(date unknown\)/);
  expect(await page('/movie/9010-wrong-calendar')).toContain('Died (date unknown) · 1850–?');
});

test('a future death already saved stays off the recent lists', async ({ request }) => {
  const title = (id: number, date: string) => `('movie:${id}', 'movie', ${id}, 'Saved ${id}', '/movie/${id}-saved', 1, 0, 1, 0, 100, ${id}, 'Person ${id}', '${date}', 1, 1)`;
  const today = new Date().toISOString().slice(0, 10);
  try {
    sql(
      `INSERT INTO title (key, kind, tmdb_id, name, path, cast_total, alive, dead, unknown, percent_dead, latest_death_id, latest_death_name, latest_death_date, checked_at, first_seen_at) VALUES ${title(9901, '2069-10-22')}, ${title(9902, today)}; ` +
        `INSERT INTO death (person_id, name, died, died_precision, first_seen_at) VALUES (9901, 'Person 9901', '2069-10-22', 'day', 1), (9902, 'Person 9902', '${today}', 'day', 1)`,
    );
    for (const name of ['recent-losses', 'recent-deaths']) {
      const list = await (await request.get(`/api/v1/lists/${name}`)).json();
      const ids = list.items.map((i: { id: number }) => i.id);
      expect(ids, name).toContain(9902);
      expect(ids, name).not.toContain(9901);
    }
  } finally {
    sql('DELETE FROM title WHERE tmdb_id IN (9901, 9902); DELETE FROM death WHERE person_id IN (9901, 9902)');
  }
});
