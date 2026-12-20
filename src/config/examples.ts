import { slugify } from '../lib/http';

/**
 * The "Try" examples under the home page search. A few are shown at a time,
 * half classics and half newer titles, and the set changes every hour
 * (`homeExamples()`). Each one links straight to its movie or show page.
 * Ids are TMDB ids, checked against castcasket.com.
 */
export interface Example {
  kind: 'movie' | 'tv';
  id: number;
  title: string;
}

export const classics: Example[] = [
  { kind: 'movie', id: 238, title: 'The Godfather' },
  { kind: 'movie', id: 289, title: 'Casablanca' },
  { kind: 'movie', id: 630, title: 'The Wizard of Oz' },
  { kind: 'movie', id: 578, title: 'Jaws' },
  { kind: 'movie', id: 105, title: 'Back to the Future' },
  { kind: 'movie', id: 11, title: 'Star Wars' },
  { kind: 'movie', id: 2108, title: 'The Breakfast Club' },
  { kind: 'movie', id: 621, title: 'Grease' },
  { kind: 'movie', id: 1366, title: 'Rocky' },
  { kind: 'movie', id: 1585, title: "It's a Wonderful Life" },
  { kind: 'movie', id: 85, title: 'Raiders of the Lost Ark' },
  { kind: 'movie', id: 15121, title: 'The Sound of Music' },
  { kind: 'movie', id: 239, title: 'Some Like It Hot' },
  { kind: 'movie', id: 872, title: "Singin' in the Rain" },
  { kind: 'movie', id: 601, title: 'E.T. the Extra-Terrestrial' },
  { kind: 'movie', id: 620, title: 'Ghostbusters' },
  { kind: 'movie', id: 13, title: 'Forrest Gump' },
  { kind: 'movie', id: 680, title: 'Pulp Fiction' },
  { kind: 'tv', id: 141, title: 'Cheers' },
  { kind: 'tv', id: 1678, title: 'The Golden Girls' },
  { kind: 'tv', id: 918, title: 'M*A*S*H' },
  { kind: 'tv', id: 253, title: 'Star Trek' },
  { kind: 'tv', id: 1400, title: 'Seinfeld' },
  { kind: 'tv', id: 1668, title: 'Friends' },
  { kind: 'tv', id: 1920, title: 'Twin Peaks' },
  { kind: 'tv', id: 3452, title: 'Frasier' },
  { kind: 'tv', id: 4087, title: 'The X-Files' },
  { kind: 'tv', id: 456, title: 'The Simpsons' },
];

export const recent: Example[] = [
  { kind: 'movie', id: 872585, title: 'Oppenheimer' },
  { kind: 'movie', id: 346698, title: 'Barbie' },
  { kind: 'movie', id: 693134, title: 'Dune: Part Two' },
  { kind: 'movie', id: 361743, title: 'Top Gun: Maverick' },
  { kind: 'movie', id: 545611, title: 'Everything Everywhere All at Once' },
  { kind: 'movie', id: 402431, title: 'Wicked' },
  { kind: 'movie', id: 1022789, title: 'Inside Out 2' },
  { kind: 'movie', id: 1233413, title: 'Sinners' },
  { kind: 'tv', id: 100088, title: 'The Last of Us' },
  { kind: 'tv', id: 136315, title: 'The Bear' },
  { kind: 'tv', id: 95396, title: 'Severance' },
  { kind: 'tv', id: 126308, title: 'Shōgun' },
  { kind: 'tv', id: 76331, title: 'Succession' },
  { kind: 'tv', id: 119051, title: 'Wednesday' },
  { kind: 'tv', id: 66732, title: 'Stranger Things' },
  { kind: 'tv', id: 111803, title: 'The White Lotus' },
  { kind: 'tv', id: 125935, title: 'Abbott Elementary' },
  { kind: 'tv', id: 107113, title: 'Only Murders in the Building' },
];

export const examplePath = (e: Example) => `/${e.kind}/${e.id}-${slugify(e.title)}`;

/** Small seeded shuffle (mulberry32), so one hour shows one set everywhere. */
function shuffled<T>(items: T[], seed: number): T[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** One movie and one show from a pool, so every set mixes both. */
function pickPair(pool: Example[], seed: number): Example[] {
  const order = shuffled(pool, seed);
  const movie = order.find((e) => e.kind === 'movie');
  const show = order.find((e) => e.kind === 'tv');
  return [movie, show].filter((e): e is Example => !!e);
}

/** Four examples for this hour: classic, new, classic, new, movies and shows mixed. */
export function homeExamples(now: Date = new Date()): (Example & { path: string })[] {
  const hour = Math.floor(now.getTime() / 3_600_000);
  const old = pickPair(classics, hour * 2 + 1);
  const fresh = pickPair(recent, hour * 2 + 2);
  // Alternate which comes first so the movie isn't always in front.
  if (hour % 2) old.reverse();
  else fresh.reverse();
  return [old[0], fresh[0], old[1], fresh[1]].map((e) => ({ ...e, path: examplePath(e) }));
}
