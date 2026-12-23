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

/** "on Apr 25, 1940", "in Apr 1940" or "in 1940", for sentences. */
export const onDate = (date: string | null | undefined, precision: Precision = 'day') =>
  `${precision === 'year' || precision === 'month' ? 'in' : 'on'} ${formatDate(date, precision)}`;

/** A saved date whose precision wasn't kept: year-only dates are saved as January 1, so that day shows as the year. */
export const formatSavedDate = (date: string | null | undefined) => formatDate(date, date?.endsWith('-01-01') ? 'year' : 'day');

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

/**
 * Cuts `text` to at most `max` characters, at a word break when there is one
 * nearby, with "…". Card grids use it (with site.cardText) behind their CSS
 * line clamps, so no title or description can run on and break the layout.
 */
export function clip(text: string | null | undefined, max: number): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–—]+$/, '')}…`;
}
