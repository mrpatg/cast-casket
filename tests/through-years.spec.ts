/**
 * "The cast through the years" (src/lib/through-years.ts): the facts and the
 * chart are in the server HTML, the API and the text page agree with them, and
 * titles without enough dates don't get the section.
 */
import { expect, test } from '@playwright/test';

test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.93' } });

// Midnight Ferry came out Apr 2, 1958. Counted: 1, 2, 3, 4, 5, 7, 10, 11, 12. Left out: 6 and 8
// (status unknown) and 9 (born 1960). Exact birthdays: 1 (38), 5 (28), 10 (42), 4 (10), 3 (7), 12 (6), 11 (2).
test('API: ages at the release and survivors by year', async ({ request }) => {
  const { throughYears: y } = await (await request.get('/api/v1/movie/9001')).json();
  expect(y).toMatchObject({ year: 1958, counted: 9, averageAge: 19, youngest: { id: 11, ageThen: 2 }, oldest: { id: 10, ageThen: 42 } });
  // Deaths: 1980, 1990, 1999 and 2001 (year only), 2025.
  expect(y.milestones).toEqual([
    { years: 10, year: 1968, alive: 9 },
    { years: 25, year: 1983, alive: 8 },
    { years: 50, year: 2008, alive: 5 },
  ]);
  expect(y.halfGoneYear).toBe(2025);
  expect(y.firstDeath).toMatchObject({ id: 10, died: '1980-12-12', age: 65 });
  // Billing order; people known only by birth year are marked.
  expect(y.people.map((p: { id: number }) => p.id)).toEqual([1, 2, 3, 4, 5, 7, 10, 11]);
  expect(y.people.find((p: { id: number }) => p.id === 2)).toMatchObject({ ageThen: 33, approximate: true });
});

test('API: null for seasons, episodes and casts with few dates', async ({ request }) => {
  for (const path of ['tv/9100/season/1', 'tv/9100/season/1/episode/2', 'movie/9003', 'movie/9010']) {
    expect((await (await request.get(`/api/v1/${path}`)).json()).throughYears, path).toBeNull();
  }
  expect((await (await request.get('/api/v1/tv/9100')).json()).throughYears).toMatchObject({ year: 1975, counted: 6 });
});

test('page: facts are in the server HTML, on the text page too, and thin casts have no section', async ({ request }) => {
  const facts = [
    'When Midnight Ferry came out in 1958, the average age of the cast was 19. The youngest was Kit Ramsay, 2, and the oldest was June Calloway, 42.',
    'Of the 9 cast members with dates on record, all were still alive at the end of 1968, 8 at the end of 1983 and 5 at the end of 2008.',
    'The first of the cast to die after it came out was June Calloway, on Dec 12, 1980 at 65.',
    'By the end of 2025, at least half of the cast members with dates on record had died.',
  ];
  const html = await (await request.get('/movie/9001-midnight-ferry')).text();
  const text = await (await request.get('/movie/9001.md')).text();
  for (const f of facts) {
    expect(html).toContain(f);
    expect(text).toContain(f);
  }
  expect(await (await request.get('/movie/9003-last-reel')).text()).not.toContain('data-years');
});

test('Play the years: runs, pauses, and the slider jumps to a year', async ({ page }) => {
  await page.goto('/movie/9001-midnight-ferry');
  const years = page.locator('[data-years]');
  await expect(years.locator('[data-years-person="1"]')).toContainText('38');
  await expect(years.locator('[data-years-person="1"]')).toContainText('died 1990 at 70');
  const stage = years.locator('[data-years-stage]');
  await expect(stage).toBeHidden();

  const button = years.locator('[data-years-play]');
  await button.click();
  await expect(stage).toBeVisible();
  await expect(button).toHaveText('Pause');
  await expect(years.locator('[data-years-now]')).not.toHaveText('1958');
  await button.click();
  await expect(button).toHaveText('Play the years');

  await years.locator('[data-years-range]').fill('100');
  await expect(years.locator('[data-years-now]')).toHaveText('Today');
  await expect(years.locator('[data-years-alive]')).toHaveText('4');
  await expect(years.locator('[data-years-dead]')).toHaveText('5');
  await expect(years.locator('[data-years-caption]')).toHaveText('† Elsie Marchetti (Role 5) died Nov 20, 2025, aged 95.');
  await expect(years.locator('[data-years-face="5"]')).toHaveAttribute('data-gone', '');
  await expect(years.locator('[data-years-face="3"]')).not.toHaveAttribute('data-gone', '');
});

test.describe('with reduced motion', () => {
  test.use({ viewport: { width: 375, height: 800 }, colorScheme: 'dark' });
  test('nothing plays, and it fits a phone', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await page.goto('/movie/9001-midnight-ferry');
    const button = page.locator('[data-years-play]');
    await expect(button).toHaveText('Show the years');
    await button.click();
    await expect(page.locator('[data-years-now]')).toHaveText('Today');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
