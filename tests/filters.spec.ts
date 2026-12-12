/**
 * Genres, filters and paging: /api/v1/genres, filters and pages on every
 * list, filtered search, a person's filmography (/person/{id}/credits), and
 * the web pages that use them (filter bar, two-ended slider, "Show more",
 * genre chips on person pages).
 *
 * Runs after castcasket/extras, which assert exact list contents.
 * Fixtures: Midnight Ferry (9001, drama, 50% gone), Harbor Lights (9100,
 * comedy + "Sci-Fi & Fantasy", 1 of 6 gone), Quiet Harbor (9002, romance +
 * drama, nobody gone), Last Reel (9003, western, 75% gone). Mo Quill (20)
 * has 30 credits: drama and comedy movies, western shows.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';

// Its own IP, so the per-IP lookup limit (120 a minute) isn't shared with other spec files.
test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.52' } });

const get = async (request: APIRequestContext, path: string) => {
  const res = await request.get(path);
  expect(res.status(), path).toBe(200);
  return res.json();
};
const titles = (body: { items: { title: string }[] }) => body.items.map((i) => i.title);

test.beforeAll(async ({ request }) => {
  // Look everything up so it's saved (with genres) for the lists and search tallies.
  for (const path of ['/api/v1/movie/9001', '/api/v1/movie/9002', '/api/v1/movie/9003', '/api/v1/tv/9100']) await request.get(path);
  await expect
    .poll(async () => (await get(request, '/api/v1/lists/recent-losses?genre=western')).total, { timeout: 15_000 })
    .toBeGreaterThan(0);
});

test('genres: one list for movies and shows', async ({ request }) => {
  const { items } = await get(request, '/api/v1/genres');
  expect(items).toContainEqual({ slug: 'science-fiction', name: 'Science fiction', movie: [878], tv: [10765] });
  expect(items).toContainEqual({ slug: 'drama', name: 'Drama', movie: [18], tv: [18] });
  const movie = await get(request, '/api/v1/movie/9002');
  expect(movie.genres).toEqual(['Romance', 'Drama']);
  expect(movie.genreIds).toEqual([10749, 18]);
});

test('lists: genres on items, filters and pages', async ({ request }) => {
  const all = await get(request, '/api/v1/lists/recent-losses');
  expect(all).toMatchObject({ page: 1, limit: 30, hasMore: false, filters: { genre: null, kind: null, deadMin: null, deadMax: null } });
  expect(all.total).toBe(all.items.length);
  const harbor = all.items.find((i: { id: number }) => i.id === 9100);
  // A "Sci-Fi & Fantasy" show counts as both.
  expect(harbor.genres).toEqual(['comedy', 'fantasy', 'science-fiction']);

  expect(titles(await get(request, '/api/v1/lists/recent-losses?genre=drama'))).toEqual(['Midnight Ferry']);
  expect(titles(await get(request, '/api/v1/lists/recent-losses?genre=science-fiction'))).toEqual(['Harbor Lights']);
  expect(titles(await get(request, '/api/v1/lists/recent-losses?kind=tv'))).toEqual(['Harbor Lights']);
  // Share of the cast gone: Midnight Ferry 50%, Last Reel 75%, Harbor Lights 17%.
  expect(titles(await get(request, '/api/v1/lists/recent-losses?deadMin=40&deadMax=60'))).toEqual(['Midnight Ferry']);
  expect(titles(await get(request, '/api/v1/lists/recent-losses?deadMin=70')).sort()).toEqual(['Last Reel']);
  expect(titles(await get(request, '/api/v1/lists/recent-losses?yearMax=1960'))).toEqual(['Midnight Ferry']);
  expect(titles(await get(request, '/api/v1/lists/last-one-standing?genre=western'))).toEqual(['Last Reel']);
  const none = await get(request, '/api/v1/lists/last-one-standing?genre=comedy');
  expect(none).toMatchObject({ items: [], total: 0, totalPages: 0, hasMore: false });
  expect(titles(await get(request, '/api/v1/lists/still-here?genre=romance'))).toEqual(['Quiet Harbor']);
  // Genres to offer: only those in the list, with the other filters applied, and the picked one even at 0.
  const losses = (await get(request, '/api/v1/lists/recent-losses')).genres.map((g: { slug: string }) => g.slug);
  expect(losses).toEqual(expect.arrayContaining(['drama', 'comedy', 'western', 'fantasy', 'science-fiction']));
  expect(losses).not.toContain('horror');
  expect((await get(request, '/api/v1/lists/recent-losses?kind=tv')).genres).toEqual([
    { slug: 'comedy', name: 'Comedy', count: 1 },
    { slug: 'fantasy', name: 'Fantasy', count: 1 },
    { slug: 'science-fiction', name: 'Science fiction', count: 1 },
  ]);
  expect((await get(request, '/api/v1/lists/last-one-standing?genre=comedy')).genres).toEqual([
    { slug: 'western', name: 'Western', count: 1 },
    { slug: 'comedy', name: 'Comedy', count: 0 },
  ]);
  expect((await get(request, '/api/v1/lists/recent-deaths')).genres.map((g: { slug: string }) => g.slug)).toContain('drama');

  // Paging: one per page.
  const first = await get(request, '/api/v1/lists/recent-losses?limit=1');
  expect(first).toMatchObject({ page: 1, limit: 1, total: all.total, totalPages: all.total, hasMore: true });
  const second = await get(request, '/api/v1/lists/recent-losses?limit=1&page=2');
  expect(second.items).toHaveLength(1);
  expect(second.items[0].id).not.toBe(first.items[0].id);
  expect(second.items[0].id).toBe(all.items[1].id);

  // People who were in a saved title of that genre.
  const deaths = await get(request, '/api/v1/lists/recent-deaths?genre=drama');
  expect(deaths.items.map((d: { name: string }) => d.name)).toContain('Elsie Marchetti');
  expect((await get(request, '/api/v1/lists/recent-deaths?genre=western')).items).toEqual([]);
  // The cast range doesn't apply to people, so it's ignored there.
  expect((await get(request, '/api/v1/lists/recent-deaths?deadMin=90')).filters.deadMin).toBeNull();

  for (const bad of ['genre=nope', 'kind=book', 'deadMin=120', 'deadMin=80&deadMax=20', 'page=0']) {
    const res = await request.get(`/api/v1/lists/recent-losses?${bad}`);
    expect(res.status(), bad).toBe(400);
    expect((await res.json()).error).toBeTruthy();
  }
});

test('search: genres, saved tallies and filters', async ({ request }) => {
  const all = await get(request, '/api/v1/search?q=all');
  const ferry = all.results.find((r: { id: number }) => r.id === 9001);
  expect(ferry).toMatchObject({ genres: ['drama'], tally: { castTotal: 12, alive: 5, dead: 5, unknown: 2, percentDead: 50 } });
  expect(all).toMatchObject({ hidden: 0, hasMore: false, filters: { genre: null } });

  const comedy = await get(request, '/api/v1/search?q=all&genre=comedy');
  expect(titles({ items: comedy.results })).toEqual(['Harbor Lights']);
  expect(comedy).toMatchObject({ hidden: 1, filters: { genre: 'comedy' } });
  // People aren't filtered.
  expect(comedy.people.map((p: { name: string }) => p.name)).toEqual(['Ada Whitlock']);
  expect(titles({ items: (await get(request, '/api/v1/search?q=all&kind=movie')).results })).toEqual(['Midnight Ferry']);
  expect(titles({ items: (await get(request, '/api/v1/search?q=all&deadMin=40&deadMax=60')).results })).toEqual(['Midnight Ferry']);
  expect(await get(request, '/api/v1/search?q=all&deadMin=90')).toMatchObject({ results: [], hidden: 2 });
  // Only genres that are in the results, for the picker.
  expect(all.genres.map((g: { slug: string }) => g.slug)).toEqual(['comedy', 'drama', 'fantasy', 'science-fiction']);
  expect((await get(request, '/api/v1/search?q=all&kind=movie')).genres).toEqual([{ slug: 'drama', name: 'Drama', count: 1 }]);
  expect((await request.get('/api/v1/search?q=all&genre=nope')).status()).toBe(400);
});

test('search reads on until enough results match a filter', async ({ request }) => {
  const plain = await get(request, '/api/v1/search?q=many');
  expect(plain).toMatchObject({ page: 1, nextPage: 2, scannedPages: 1, hasMore: true, totalPages: 3 });
  expect(plain.results).toHaveLength(20);
  // The first page is all dramas, so that's the only genre to offer.
  expect(plain.genres).toEqual([{ slug: 'drama', name: 'Drama', count: 20 }]);

  // Westerns are only on page 3: it reads all three pages.
  const westerns = await get(request, '/api/v1/search?q=many&genre=western');
  expect(westerns).toMatchObject({ page: 1, scannedPages: 3, nextPage: null, hasMore: false, hidden: 55 });
  expect(westerns.results).toHaveLength(5);
  expect(westerns.genres.map((g: { slug: string }) => g.slug)).toEqual(['drama', 'comedy', 'western']);

  // Enough dramas on page 1: it stops there.
  const dramas = await get(request, '/api/v1/search?q=many&genre=drama');
  expect(dramas).toMatchObject({ scannedPages: 1, nextPage: 2 });
  expect(dramas.results).toHaveLength(20);
  // Starting further on.
  expect(await get(request, '/api/v1/search?q=many&genre=comedy&page=2')).toMatchObject({ page: 2, scannedPages: 2, nextPage: null });
});

test("person credits: their whole filmography by genre, type and year, in pages", async ({ request }) => {
  const person = await get(request, '/api/v1/person/20');
  expect(person.creditCount).toBe(30);
  expect(person.genres).toEqual([
    { slug: 'comedy', name: 'Comedy', count: 10 },
    { slug: 'drama', name: 'Drama', count: 10 },
    { slug: 'western', name: 'Western', count: 10 },
  ]);
  expect(person.knownFor[0]).toMatchObject({ title: 'Quill Film 1', genres: ['drama'] });

  const first = await get(request, '/api/v1/person/20/credits');
  expect(first).toMatchObject({ id: 20, name: 'Mo Quill', path: '/person/20-mo-quill', sort: 'popular', page: 1, limit: 24, total: 30, totalPages: 2, hasMore: true });
  expect(first.items).toHaveLength(24);
  expect(first.genres).toEqual(person.genres);
  const second = await get(request, '/api/v1/person/20/credits?page=2');
  expect(second.items).toHaveLength(6);
  expect(second.hasMore).toBe(false);

  const drama = await get(request, '/api/v1/person/20/credits?genre=drama');
  expect(drama.total).toBe(10);
  expect(drama.items.every((c: { genres: string[]; kind: string }) => c.genres.includes('drama') && c.kind === 'movie')).toBe(true);
  expect((await get(request, '/api/v1/person/20/credits?genre=western&kind=movie')).total).toBe(0);
  expect((await get(request, '/api/v1/person/20/credits?kind=tv')).total).toBe(10);
  expect((await get(request, '/api/v1/person/20/credits?yearMin=2000&yearMax=2004')).total).toBe(5);
  expect((await get(request, '/api/v1/person/20/credits?sort=newest&limit=2')).items.map((c: { year: number }) => c.year)).toEqual([2009, 2008]);
  expect((await get(request, '/api/v1/person/20/credits?sort=oldest&limit=1')).items[0].year).toBe(1980);
  expect((await request.get('/api/v1/person/20/credits?sort=random')).status()).toBe(400);
  expect((await request.get('/api/v1/person/20/credits?genre=nope')).status()).toBe(400);
});

test('list pages: filter bar, two-ended slider and show more', async ({ page }) => {
  await page.goto('/lists/recent-losses?limit=1');
  const items = page.locator('[data-list] > li');
  await expect(items).toHaveCount(1);
  await expect(page.locator('[data-more-note]')).toContainText('Showing 1 of');
  await page.locator('[data-more]').click();
  await expect(items).toHaveCount(2);
  await expect(page.locator('[data-more-note]')).toContainText('Showing 2 of');

  await page.goto('/lists/recent-losses');
  await expect(page.locator('[data-apply]')).toBeHidden();
  // The picker offers only genres in this list.
  await expect(page.locator('[data-filter-genre] option[value=western]')).toHaveCount(1);
  await expect(page.locator('[data-filter-genre] option[value=horror]')).toHaveCount(0);
  await page.locator('label:has(input[name=kind][value=tv])').click();
  await expect(page.locator('[data-filter-genre] option[value=western]')).toHaveCount(0);
  await expect(page.locator('[data-filter-genre] option[value=comedy]')).toHaveText('Comedy (1)');
  await page.locator('label:has(input[name=kind][value=""])').click();
  await expect(page.locator('[data-filter-genre] option[value=western]')).toHaveCount(1);
  await page.locator('[data-filter-genre]').selectOption('drama');
  await expect(page).toHaveURL(/genre=drama/);
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('Midnight Ferry');
  await expect(items.first().locator('[data-genres]')).toHaveText('Drama');
  await expect(page.locator('[data-clear-filters]')).toBeVisible();

  await page.locator('[data-clear-filters]').click();
  await expect(page).not.toHaveURL(/genre=/);
  await expect(items).not.toHaveCount(1);

  // Drag the low end of the slider to 70%: only Last Reel (75% gone) is left.
  await page.locator('input[name=deadMin]').fill('70');
  await expect(page.locator('[data-range-label]')).toHaveText('70–100% gone · 0–30% alive');
  await expect(page).toHaveURL(/deadMin=70/);
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('Last Reel');
  // The thumbs can't cross.
  await page.locator('input[name=deadMax]').fill('40');
  await expect(page.locator('input[name=deadMax]')).toHaveValue('70');

  // Without scripts the bar is a plain form.
  await page.goto('/lists/most-gone?genre=comedy');
  await expect(page.locator('[data-empty]')).toContainText('Nothing matches these filters');
});

test('search page: filters, tallies and genres', async ({ page }) => {
  await page.goto('/search?q=all');
  const results = page.locator('[data-results] > li');
  await expect(results).toHaveCount(2);
  await expect(page.locator('[data-result="movie:9001"] [data-tally]')).toContainText('50% gone');
  await expect(page.locator('[data-result="tv:9100"] [data-genres]')).toHaveText('Comedy, Fantasy, Science fiction');
  await page.locator('[data-filter-genre]').selectOption('comedy');
  await expect(page).toHaveURL(/q=all&genre=comedy|genre=comedy.*q=all/);
  await expect(results).toHaveCount(1);
  await expect(results.first()).toContainText('Harbor Lights');
  await expect(page.locator('[data-hidden-note]')).toContainText('1 result hidden');

  // A genre only further into the results: the page reads on to find them.
  await page.goto('/search?q=many');
  await expect(page.locator('[data-filter-genre] option')).toHaveText(['Any genre', 'Drama (20)']);
  await page.goto('/search?q=many&genre=western');
  await expect(results).toHaveCount(5);
  await expect(page.locator('[data-more]')).toHaveCount(0);

  await page.goto('/search?q=all&kind=movie');
  await expect(results).toHaveCount(1);
  await expect(page.locator('[data-people-results]')).toHaveCount(0);
});

test('person page: genre chips filter their movies and shows', async ({ page }) => {
  await page.goto('/person/20-mo-quill');
  const credits = page.locator('[data-known-for] > li');
  await expect(credits).toHaveCount(24);
  await expect(page.locator('[data-genre-chips]')).toContainText('Western 10');
  await page.locator('[data-more]').click();
  await expect(credits).toHaveCount(30);

  await page.locator('label:has([data-genre-chip=western])').click();
  await expect(page).toHaveURL(/genre=western/);
  await expect(credits).toHaveCount(10);
  await expect(credits.first()).toContainText('Quill Show');
  await page.locator('label:has(input[name=kind][value=movie])').click();
  await expect(page.locator('[data-empty]')).toContainText('None of their movies or shows match');
  await page.locator('[data-clear-filters]').click();
  await expect(credits).toHaveCount(24);
});
