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
