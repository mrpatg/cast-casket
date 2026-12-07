/** Only allows same-site relative paths, so redirects can't be pointed at other sites. */
export function safeRedirect(target: string | null | undefined, fallback: string): string {
  if (!target || !target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return fallback;
  return target;
}

/** Parses "603" or "603-the-matrix" into 603; null if it isn't a positive id. */
export function parseId(value: string | undefined): number | null {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isSafeInteger(n) && n > 0 && /^\d+(-|$)/.test(value ?? '') ? n : null;
}

/** "The Matrix" → "the-matrix", for readable URLs (the id is what counts). */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
