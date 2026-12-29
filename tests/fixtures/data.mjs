/**
 * Made-up titles and people for the regression tests (none of them are real),
 * shaped like TMDB and Wikidata responses. scripts/mock-upstream.mjs serves them.
 *
 * Movie 9001 "Midnight Ferry": 12 cast. Dead: 1, 2, 5, 7 (TMDB fallback), 10.
 * Alive: 3, 4, 9, 11, 12. Unknown: 6 (born 1890, no death), 8 (no records).
* Movie 9002 "Quiet Harbor" (1990): everyone alive, found by the scheduled refresh.
 * → 50% dead, "About half and half"; top-billed 10 → 5 of 8 gone.
 */
const person = (id, name, profile = true) => ({ id, name, profile_path: profile ? `/p${id}.jpg` : null });

export const people = {
  1: { name: 'Ada Whitlock', wd: { born: '1920-02-11', died: '1990-05-03', article: 'https://en.wikipedia.org/wiki/Ada_Whitlock', imdb: 'nm9000001' } },
  2: { name: 'Bram Tolliver', wd: { born: '1925-01-01', bornP: 9, died: '2001-01-01', diedP: 9 } },
  3: { name: 'Cora Pennington', wd: { born: '1950-07-01', article: 'https://en.wikipedia.org/wiki/Cora_Pennington', imdb: 'nm9000003' } },
  4: { name: 'Dex Halloran', wd: { born: '1948-03-15' } },
  5: { name: 'Elsie Marchetti', wd: { born: '1930-01-01', died: '2025-11-20', article: 'https://en.wikipedia.org/wiki/Elsie_Marchetti' } },
  6: { name: 'Fenwick Abernathy', wd: { born: '1890-06-01' } },
  7: { name: 'Gus Okafor', tmdb: { birthday: '1910-01-01', deathday: '1999-01-01', imdb_id: 'nm9000007' } },
  8: { name: 'Hattie Crane', tmdb: {} },
  9: { name: 'Ivo Sandoval', wd: { born: '1960-09-09' } },
  10: { name: 'June Calloway', wd: { born: '1915-04-04', died: '1980-12-12' } },
  11: { name: 'Kit Ramsay', wd: { born: '1955-05-05' } },
  12: { name: 'Lou Feather', wd: { born: '1952-02-02' } },
  20: { name: 'Mo Quill', wd: { born: '1970-10-10' } },
  21: { name: 'Nell Ostrander', wd: { born: '1940-03-03', died: '2010-08-08', article: 'https://en.wikipedia.org/wiki/Nell_Ostrander' } },
  // Died ten days before the test run, for death alerts (alerts only cover recent deaths).
  23: { name: 'Pearl Dunmore', wd: { born: '1931-08-08', died: new Date(Date.now() - 10 * 86400 * 1000).toISOString().slice(0, 10) } },
  // Bad dates (tests/dates.spec.ts): a death in the future, dates known only to the century, impossible ages.
  31: { name: 'Vera Futura', tmdb: { birthday: '1980-04-04', deathday: '2069-10-22' } },
  32: { name: 'Silas Century', wd: { born: '1850-05-05', died: '2000-01-01', diedP: 7 } },
  33: { name: 'Tess Yearling', tmdb: { birthday: '1920-01-01', deathday: '1999-01-01' } },
  34: { name: 'Orla Ancient', wd: { born: '1074-05-05', died: '2010-05-17' } },
  35: { name: 'Nico Vague', wd: { born: '2000-01-01', bornP: 7 } },
  // Only for tests/search-pages.spec.ts, so no other test has looked them up.
  36: { name: 'Rhea Unasked', wd: { born: '1961-02-02' } },
  22: { name: 'Otto Brisk', wd: { born: '1935-11-11', died: '2015-06-06', image: 'http://commons.wikimedia.org/wiki/Special:FilePath/Otto%20Brisk.jpg' } },
};

const movieCast = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((id, i) => ({ ...person(id, people[id].name, id !== 8), character: `Role ${id}`, order: i }));

const agg = (id, i, eps) => ({ ...person(id, people[id].name), roles: [{ character: `Character ${id}`, episode_count: eps }], total_episode_count: eps, order: i });

export const tmdb = {
  '/search/multi': {
    page: 1,
    total_pages: 1,
    total_results: 3,
    results: [
      { id: 9001, media_type: 'movie', title: 'Midnight Ferry', release_date: '1958-04-02', overview: 'A ferry crosses at midnight.', poster_path: '/midnight.jpg', genre_ids: [18] },
      { id: 9100, media_type: 'tv', name: 'Harbor Lights', first_air_date: '1975-09-10', overview: 'Life in a harbor town.', poster_path: '/harbor.jpg', genre_ids: [35, 10765] },
      { id: 1, media_type: 'person', name: 'Ada Whitlock', profile_path: '/p1.jpg', known_for: [{ title: 'Midnight Ferry' }] },
    ],
  },
  '/movie/9001': {
    id: 9001,
    title: 'Midnight Ferry',
    overview: 'A ferry crosses at midnight.',
    release_date: '1958-04-02',
    runtime: 94,
    status: 'Released',
    poster_path: '/midnight.jpg',
    backdrop_path: '/midnight-bg.jpg',
    genres: [{ id: 18, name: 'Drama' }],
    imdb_id: 'tt9000001',
    credits: { cast: movieCast },
    external_ids: { imdb_id: 'tt9000001', wikidata_id: 'Q9000001' },
  },
  '/tv/9100': {
    id: 9100,
    name: 'Harbor Lights',
    overview: 'Life in a harbor town.',
    first_air_date: '1975-09-10',
    last_air_date: '1982-05-20',
    status: 'Ended',
    in_production: false,
    number_of_episodes: 140,
    number_of_seasons: 2,
    poster_path: '/harbor.jpg',
    genres: [{ id: 35, name: 'Comedy' }, { id: 10765, name: 'Sci-Fi & Fantasy' }],
    seasons: [
      { season_number: 1, name: 'Season 1', episode_count: 3, air_date: '1975-09-10' },
      { season_number: 2, name: 'Season 2', episode_count: 2, air_date: '1976-09-10' },
    ],
    aggregate_credits: { cast: [agg(3, 0, 140), agg(4, 1, 138), agg(21, 2, 120), agg(9, 3, 60), agg(11, 4, 12), agg(20, 5, 3)] },
    external_ids: { imdb_id: 'tt9000100', wikidata_id: 'Q9000100' },
  },
  '/tv/9100/season/1': {
    id: 91001,
    season_number: 1,
    name: 'Season 1',
    air_date: '1975-09-10',
    episodes: [
      { episode_number: 1, season_number: 1, name: 'Pilot', air_date: '1975-09-10' },
      { episode_number: 2, season_number: 1, name: 'The Storm', air_date: '1975-09-17' },
      { episode_number: 3, season_number: 1, name: 'Fog', air_date: '1975-09-24' },
    ],
    aggregate_credits: { cast: [agg(3, 0, 3), agg(4, 1, 3), agg(21, 2, 2)] },
  },
  '/tv/9100/season/1/episode/2': {
    episode_number: 2,
    season_number: 1,
    name: 'The Storm',
    air_date: '1975-09-17',
    runtime: 25,
    overview: 'A storm hits the harbor.',
    credits: {
      cast: [{ ...person(3, people[3].name), character: 'Character 3', order: 0 }, { ...person(4, people[4].name), character: 'Character 4', order: 1 }],
      guest_stars: [{ ...person(22, people[22].name, false), character: 'The Captain', order: 0 }],
    },
  },
};

tmdb['/movie/9002'] = {
  id: 9002,
  title: 'Quiet Harbor',
  overview: 'Nothing happens, peacefully.',
  release_date: '1990-06-01',
  runtime: 88,
  status: 'Released',
  poster_path: '/quiet.jpg',
  genres: [{ id: 10749, name: 'Romance' }, { id: 18, name: 'Drama' }],
  credits: { cast: [3, 4, 9, 11, 12].map((id, i) => ({ ...person(id, people[id].name), character: `Part ${id}`, order: i })) },
  external_ids: {},
};
// Everyone but Cora Pennington has died: "last one standing".
tmdb['/movie/9003'] = {
  id: 9003,
  title: 'Last Reel',
  overview: 'One of them is still around.',
  release_date: '1965-03-03',
  runtime: 101,
  status: 'Released',
  poster_path: '/last.jpg',
  genres: [{ id: 37, name: 'Western' }],
  credits: { cast: [1, 10, 21, 3].map((id, i) => ({ ...person(id, people[id].name), character: `Lead ${id}`, order: i })) },
  external_ids: {},
};
// Nobody in it has a birth or death date anywhere: noindex (tests/search-pages.spec.ts).
tmdb['/movie/9011'] = {
  id: 9011,
  title: 'Nobody Knows',
  overview: 'No records of anyone.',
  release_date: '1930-03-03',
  runtime: 60,
  status: 'Released',
  poster_path: null,
  genres: [{ id: 18, name: 'Drama' }],
  credits: { cast: [{ ...person(8, people[8].name), character: 'Stranger', order: 0 }] },
  external_ids: {},
};
// People with bad dates on record (tests/dates.spec.ts).
tmdb['/movie/9010'] = {
  id: 9010,
  title: 'Wrong Calendar',
  overview: 'Nobody knows what day it is.',
  release_date: '1970-03-03',
  runtime: 90,
  status: 'Released',
  poster_path: '/calendar.jpg',
  genres: [{ id: 18, name: 'Drama' }],
  credits: { cast: [31, 32, 33, 34, 35].map((id, i) => ({ ...person(id, people[id].name), character: `Guest ${id}`, order: i })) },
  external_ids: {},
};
// Where to watch (JustWatch via TMDB): made-up services. 9002 and 9003 have none.
const svc = (id, name, prio) => ({ provider_id: id, provider_name: name, logo_path: `/svc${id}.png`, display_priority: prio });
tmdb['/movie/9001/watch/providers'] = {
  id: 9001,
  results: {
    US: {
      link: 'https://www.themoviedb.org/movie/9001-midnight-ferry/watch?locale=US',
      flatrate: [svc(2, 'Streamly', 2), svc(1, 'FlixBox', 1)],
      free: [svc(3, 'Free Reels', 5)],
      rent: [svc(10, 'Corner Video', 1)],
      buy: [svc(10, 'Corner Video', 1), svc(11, 'Disc Shop', 2)],
    },
    GB: { link: 'https://www.themoviedb.org/movie/9001-midnight-ferry/watch?locale=GB', buy: [svc(11, 'Disc Shop', 1)] },
  },
};
tmdb['/movie/9002/watch/providers'] = { id: 9002, results: {} };
tmdb['/tv/9100/watch/providers'] = {
  id: 9100,
  results: { US: { link: 'https://www.themoviedb.org/tv/9100-harbor-lights/watch?locale=US', ads: [svc(3, 'Free Reels', 1)] } },
};
const discover = { page: 1, total_pages: 1, total_results: 2, results: [{ id: 9001, media_type: 'movie', title: 'Midnight Ferry' }, { id: 9002, media_type: 'movie', title: 'Quiet Harbor' }] };
tmdb['/trending/all/day'] = discover;
tmdb['/movie/top_rated'] = { ...discover, results: discover.results.map(({ media_type, ...r }) => r) };
tmdb['/tv/top_rated'] = { page: 1, total_pages: 1, total_results: 0, results: [] };
tmdb['/tv/popular'] = tmdb['/tv/top_rated'];

// Every person has a TMDB page; birthday/deathday only for the ones Wikidata doesn't know (7, 8).
for (const [id, p] of Object.entries(people)) {
  const n = Number(id);
  const inMovie = n <= 12;
  tmdb[`/person/${id}`] = {
    id: n,
    name: p.name,
    profile_path: n === 8 || n === 22 ? null : `/p${id}.jpg`,
    birthday: p.tmdb?.birthday ?? null,
    deathday: p.tmdb?.deathday ?? null,
    imdb_id: p.tmdb?.imdb_id ?? null,
    biography: `${p.name} is a made-up actor for tests.`,
    external_ids: {},
    // Ada (1) has four photos; the rest just the profile one.
    images: { profiles: n === 1 ? ['/p1.jpg', '/p1b.jpg', '/p1c.jpg', '/gray1d.jpg', '/p1e.jpg'].map((f, i) => ({ file_path: f, vote_average: 5 - i })) : [] },
    combined_credits: {
      cast: [
        ...(inMovie ? [{ id: 9001, media_type: 'movie', title: 'Midnight Ferry', character: `Role ${id}`, release_date: '1958-04-02', vote_count: 10, genre_ids: [18] }] : []),
        // Cora (3) has a release twenty days ago, for the interest chart's markers.
        ...(n === 3 ? [{ id: 9002, media_type: 'movie', title: 'Quiet Harbor', character: 'Part 3', release_date: new Date(Date.now() - 20 * 86400 * 1000).toISOString().slice(0, 10), vote_count: 5, genre_ids: [10749, 18] }] : []),
      ],
    },
  };
}

// Mo Quill (20) has a long career for the filmography filters and paging:
// 30 made-up credits, every third a show; genres cycle drama, comedy, western.
tmdb['/person/20'].combined_credits.cast = Array.from({ length: 30 }, (_, i) => {
  const tv = i % 3 === 2;
  const genre = [18, 35, 37][i % 3];
  const year = 1980 + i;
  return tv
    ? { id: 9500 + i, media_type: 'tv', name: `Quill Show ${i + 1}`, character: `Host ${i + 1}`, first_air_date: `${year}-05-01`, vote_count: 100 - i, genre_ids: [genre], episode_count: 10 }
    : { id: 9500 + i, media_type: 'movie', title: `Quill Film ${i + 1}`, character: `Lead ${i + 1}`, release_date: `${year}-05-01`, vote_count: 100 - i, genre_ids: [genre] };
});

// Nell Ostrander (21) for the best-known lookups (tests/years.spec.ts): the lead in a modest movie beats a
// walk-on in a blockbuster, ten episodes of a hit show and a talk show as herself.
tmdb['/person/21'].combined_credits.cast = [
  { id: 9601, media_type: 'movie', title: 'Explosions Forever', character: 'Bystander', release_date: '2005-05-01', vote_count: 20000, order: 60 },
  { id: 9602, media_type: 'movie', title: 'The Lighthouse Keeper', character: 'Marian', release_date: '1971-05-01', vote_count: 900, order: 0 },
  { id: 9603, media_type: 'tv', name: 'Dragon Hit', character: 'Innkeeper', first_air_date: '2008-05-01', vote_count: 2500, episode_count: 10 },
  { id: 9604, media_type: 'tv', name: 'Late Talk', character: 'Self - Guest', first_air_date: '1990-05-01', vote_count: 50000, episode_count: 40 },
];

/** /search/person: people whose name contains the query. */
export function searchPeople(q) {
  const results = Object.entries(people)
    .filter(([, p]) => p.name.toLowerCase().includes(q.toLowerCase()))
    .map(([id, p]) => ({ id: Number(id), name: p.name, profile_path: `/p${id}.jpg`, known_for: [{ title: 'Midnight Ferry' }] }));
  return { page: 1, total_pages: 1, total_results: results.length, results };
}

/**
 * TMDB daily export files (background seeder, src/lib/jobs.ts): one JSON
 * object per line. Adult and video entries are left out by the seeder; 9999
 * isn't on the fake TMDB (404), so it's skipped.
 */
export function exportsFor(file) {
  if (file === 'tv_series_ids') return [{ id: 9100, original_name: 'Harbor Lights', popularity: 12.5 }];
  return [
    { adult: false, id: 9003, original_title: 'Third', popularity: 30.1, video: false },
    { adult: true, id: 9004, original_title: 'Adult', popularity: 99, video: false },
    { adult: false, id: 9001, original_title: 'Midnight Ferry', popularity: 50.2, video: false },
    { adult: false, id: 9005, original_title: 'A video', popularity: 80, video: true },
    { adult: false, id: 9999, original_title: 'Gone from TMDB', popularity: 20, video: false },
    { adult: false, id: 9002, original_title: 'Quiet Harbor', popularity: 40, video: false },
    { adult: false, id: 9006, original_title: 'Obscure', popularity: 0.5, video: false },
  ];
}

// TMDB change feeds (the "changes" job): 9001 and 9100 are saved by then; 4242 never is.
tmdb['/movie/changes'] = { page: 1, total_pages: 1, total_results: 2, results: [{ id: 9001, adult: false }, { id: 4242, adult: null }] };
tmdb['/tv/changes'] = { page: 1, total_pages: 1, total_results: 1, results: [{ id: 9100, adult: false }] };
tmdb['/person/changes'] = { page: 1, total_pages: 1, total_results: 2, results: [{ id: 1, adult: false }, { id: 2, adult: false }] };

/**
 * /search/multi?query=many: 3 pages of 20 made-up movies, for filtered search
 * reading on. Pages 1 and 2 are dramas; page 3 has 5 westerns and 15 comedies.
 */
export function manySearch(page) {
  const p = Math.min(Math.max(page, 1), 3);
  const results = Array.from({ length: 20 }, (_, i) => {
    const n = (p - 1) * 20 + i + 1;
    const genre = p < 3 ? 18 : i < 5 ? 37 : 35;
    return { id: 9700 + n, media_type: 'movie', title: `Many Film ${n}`, release_date: `${1950 + n}-01-01`, overview: '', poster_path: null, genre_ids: [genre] };
  });
  return { page: p, total_pages: 3, total_results: 60, results };
}

/** Search "longwinded": titles and overviews long enough to break a card that doesn't clamp them. */
const longWords = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
export const longSearch = {
  page: 1,
  total_pages: 1,
  total_results: 3,
  results: [
    { id: 9801, media_type: 'movie', title: `The Longwinded Picture ${longWords(60)}`, release_date: '1961-01-01', overview: longWords(400), poster_path: null, genre_ids: [18, 35, 10765, 99] },
    { id: 9802, media_type: 'tv', name: `Longwinded${'x'.repeat(300)}`, first_air_date: '1970-01-01', overview: 'y'.repeat(2000), poster_path: null, genre_ids: [35] },
    { id: 9803, media_type: 'movie', title: 'Longwinded Short', release_date: '1980-01-01', overview: 'Brief.', poster_path: null, genre_ids: [18] },
  ],
};
