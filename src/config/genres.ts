/**
 * One genre list for movies and shows. TMDB keeps separate genre lists for
 * each, and some TV genres are combined ("Action & Adventure", "Sci-Fi &
 * Fantasy", "War & Politics"), so each genre here names the TMDB ids it
 * covers in both. A show tagged "Sci-Fi & Fantasy" counts as both science
 * fiction and fantasy.
 *
 * Filters take the slug (`?genre=drama`); list items, search results and
 * credits carry slugs in `genres`. Served at /api/v1/genres.
 */
export interface Genre {
  slug: string;
  name: string;
  /** TMDB movie genre ids. */
  movie: number[];
  /** TMDB TV genre ids. */
  tv: number[];
}

export const GENRES: Genre[] = [
  { slug: 'action', name: 'Action', movie: [28], tv: [10759] },
  { slug: 'adventure', name: 'Adventure', movie: [12], tv: [10759] },
  { slug: 'animation', name: 'Animation', movie: [16], tv: [16] },
  { slug: 'comedy', name: 'Comedy', movie: [35], tv: [35] },
  { slug: 'crime', name: 'Crime', movie: [80], tv: [80] },
  { slug: 'documentary', name: 'Documentary', movie: [99], tv: [99] },
  { slug: 'drama', name: 'Drama', movie: [18], tv: [18] },
  { slug: 'family', name: 'Family', movie: [10751], tv: [10751] },
  { slug: 'fantasy', name: 'Fantasy', movie: [14], tv: [10765] },
  { slug: 'history', name: 'History', movie: [36], tv: [] },
  { slug: 'horror', name: 'Horror', movie: [27], tv: [] },
  { slug: 'kids', name: 'Kids', movie: [], tv: [10762] },
  { slug: 'music', name: 'Music', movie: [10402], tv: [] },
  { slug: 'mystery', name: 'Mystery', movie: [9648], tv: [9648] },
  { slug: 'news', name: 'News', movie: [], tv: [10763] },
  { slug: 'reality', name: 'Reality', movie: [], tv: [10764] },
  { slug: 'romance', name: 'Romance', movie: [10749], tv: [] },
  { slug: 'science-fiction', name: 'Science fiction', movie: [878], tv: [10765] },
  { slug: 'soap', name: 'Soap', movie: [], tv: [10766] },
  { slug: 'talk', name: 'Talk', movie: [], tv: [10767] },
  { slug: 'thriller', name: 'Thriller', movie: [53], tv: [] },
  { slug: 'tv-movie', name: 'TV movie', movie: [10770], tv: [] },
  { slug: 'war', name: 'War', movie: [10752], tv: [10768] },
  { slug: 'politics', name: 'Politics', movie: [], tv: [10768] },
  { slug: 'western', name: 'Western', movie: [37], tv: [37] },
];

const bySlug = new Map(GENRES.map((g) => [g.slug, g]));

export const genre = (slug: string | null | undefined): Genre | undefined => (slug ? bySlug.get(slug) : undefined);
export const genreName = (slug: string) => bySlug.get(slug)?.name ?? slug;

/** Every TMDB id (movie and TV) that counts as this genre. */
export const genreIds = (g: Genre) => [...new Set([...g.movie, ...g.tv])];

/** Genre slugs for a movie's or show's TMDB genre ids, in this list's order. */
export function genreSlugs(kind: 'movie' | 'tv', ids: readonly number[] | null | undefined): string[] {
  if (!ids?.length) return [];
  const set = new Set(ids);
  return GENRES.filter((g) => g[kind].some((id) => set.has(id))).map((g) => g.slug);
}

/** A genre in a set of results, with how many of them have it (for genre pickers). */
export interface GenreCount {
  slug: string;
  name: string;
  count: number;
}

/**
 * Genre counts, most first (ties in this list's order), leaving out genres
 * nobody has. `keep` (the picked genre) stays in with 0 so a picker can still show it.
 */
export function genreCountsOf(counts: Map<string, number>, keep?: string | null): GenreCount[] {
  const order = new Map(GENRES.map((g, i) => [g.slug, i]));
  if (keep && order.has(keep) && !counts.get(keep)) counts.set(keep, 0);
  return [...counts]
    .filter(([slug, n]) => order.has(slug) && (n > 0 || slug === keep))
    .sort((a, b) => b[1] - a[1] || order.get(a[0])! - order.get(b[0])!)
    .map(([slug, count]) => ({ slug, name: genreName(slug), count }));
}

/** Counts genre slugs across items (each item's own slug list). */
export function tallyGenres(lists: Iterable<readonly string[]>, keep?: string | null): GenreCount[] {
  const counts = new Map<string, number>();
  for (const l of lists) for (const g of l) counts.set(g, (counts.get(g) ?? 0) + 1);
  return genreCountsOf(counts, keep);
}
