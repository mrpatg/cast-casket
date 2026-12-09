/** Date and number formatting for pages (API responses keep ISO dates). */
type Precision = 'day' | 'month' | 'year' | null;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1940-04-25" → "Apr 25, 1940"; respects month/year-only precision. */
export function formatDate(date: string | null | undefined, precision: Precision = 'day'): string {
  if (!date) return '';
  const [y, m, d] = date.split('-').map(Number);
  if (precision === 'year' || !m) return String(y);
  if (precision === 'month' || !d) return `${MONTHS[m - 1]} ${y}`;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export const yearOf = (date: string | null | undefined) => (date ? date.slice(0, 4) : '');

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The rest of someone's credits after the one shown, kept short:
 * "and 1 more", "and 37 more movies", "and 6 more (4 movies, 2 shows)".
 * `movies` and `shows` count the remaining titles only.
 */
export function moreCredits(movies: number, shows: number): string {
  const total = movies + shows;
  if (total <= 0) return '';
  if (total === 1) return 'and 1 more';
  if (!shows) return `and ${total} more movies`;
  if (!movies) return `and ${total} more shows`;
  return `and ${total} more (${plural(movies, 'movie')}, ${plural(shows, 'show')})`;
}

/** First of several roles ("Self / Host / Narrator" → "Self"), cut to `max` characters. */
export function shortRole(character: string | null | undefined, max = 40): string {
  const first = (character ?? '').split(' / ')[0].trim();
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
}
