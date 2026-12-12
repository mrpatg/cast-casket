/**
 * Filters and "Show more" on lists, search and person credits, without a
 * full page load. Everything works without this script too: filter forms
 * are plain GET forms and "Show more" is a link to the next page.
 *
 * - `form[data-filters]`: changing a field reloads the `[data-browse]`
 *   region's `[data-browse-results]` (same page, new query string) and updates the URL.
 * - `a[data-more]`: fetches the next page and appends its `[data-items]`
 *   children to the current list, then replaces the link with the next one.
 * - `[data-range]`: the two-ended slider (two range inputs) keeps its thumbs
 *   from crossing and updates its label as it moves.
 */

async function fetchPage(url: string): Promise<Document> {
  const res = await fetch(url, { headers: { accept: 'text/html' } });
  if (!res.ok) throw new Error(String(res.status));
  return new DOMParser().parseFromString(await res.text(), 'text/html');
}

const contentChanged = () => document.dispatchEvent(new CustomEvent('castcasket:content'));

/** The form's values as a query string, leaving out empty fields and the slider's full range. */
function queryOf(form: HTMLFormElement): string {
  const q = new URLSearchParams();
  for (const [k, v] of new FormData(form)) {
    const s = String(v).trim();
    if (!s || (k === 'deadMin' && s === '0') || (k === 'deadMax' && s === '100')) continue;
    q.set(k, s);
  }
  return q.toString();
}

/** The form's own fields (not kept ones like the search words). */
const fields = (form: HTMLFormElement) =>
  [...form.querySelectorAll('select, input:not([type=hidden])')] as (HTMLInputElement | HTMLSelectElement)[];

/** Is any filter (not a kept field like the search words) set? */
function filtersSet(form: HTMLFormElement): boolean {
  return fields(form).some((el) => {
    if (el instanceof HTMLInputElement && el.type === 'radio') return el.checked && el.value !== '';
    if (el instanceof HTMLInputElement && el.type === 'range') return el.value !== (el.name === 'deadMax' ? '100' : '0');
    return el.value.trim() !== '';
  });
}

let pending: AbortController | null = null;

async function reload(form: HTMLFormElement) {
  const region = form.closest<HTMLElement>('[data-browse]');
  const query = queryOf(form);
  const url = `${form.getAttribute('action') || location.pathname}${query ? `?${query}` : ''}${region?.id ? `#${region.id}` : ''}`;
  if (!region?.id) return location.assign(url);
  pending?.abort();
  const mine = (pending = new AbortController());
  region.setAttribute('aria-busy', 'true');
  try {
    const doc = await fetchPage(url);
    if (mine.signal.aborted) return;
    const fresh = doc.getElementById(region.id)?.querySelector('[data-browse-results]');
    const current = region.querySelector('[data-browse-results]');
    if (!fresh || !current) return location.assign(url);
    current.replaceWith(document.importNode(fresh, true));
    // The genre picker offers only genres with results, which change with the other filters.
    const freshGenres = doc.getElementById(region.id)?.querySelector('[data-filter-genre]');
    const genres = region.querySelector('[data-filter-genre]') as HTMLElement | null;
    if (freshGenres && genres && document.activeElement !== genres) genres.innerHTML = freshGenres.innerHTML;
    history.replaceState(history.state, '', url);
    const clear = region.querySelector<HTMLElement>('[data-clear-filters]');
    if (clear) clear.hidden = !filtersSet(form);
    contentChanged();
  } catch {
    if (!mine.signal.aborted) location.assign(url);
  } finally {
    if (pending === mine) region.removeAttribute('aria-busy');
  }
}

/* ---------- Filter forms ---------- */

// Fields apply as they change, so the Apply button is only for pages without this script.
for (const b of document.querySelectorAll<HTMLElement>('form[data-filters] [data-apply]')) b.hidden = true;

const timers = new WeakMap<HTMLFormElement, number>();
document.addEventListener('input', (e) => {
  const input = e.target as HTMLInputElement;
  const form = input.closest<HTMLFormElement>('form[data-filters]');
  if (!form) return;
  if (input.closest('[data-range]')) updateRange(input.closest<HTMLElement>('[data-range]')!, input);
  // Typing a year or dragging the slider waits a moment; picks reload at once.
  const wait = input.type === 'range' || input.type === 'number' ? 400 : 0;
  clearTimeout(timers.get(form));
  timers.set(form, window.setTimeout(() => reload(form), wait));
});
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (!form.matches('form[data-filters]')) return;
  e.preventDefault();
  clearTimeout(timers.get(form));
  reload(form);
});
document.addEventListener('click', (e) => {
  const clear = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-clear-filters]');
  if (!clear) return;
  const form = clear.closest('[data-browse]')?.querySelector<HTMLFormElement>('form[data-filters]');
  if (!form) return;
  e.preventDefault();
  for (const el of fields(form)) {
    if (el instanceof HTMLSelectElement) el.selectedIndex = 0;
    else if (el.type === 'range') el.value = el.name === 'deadMax' ? '100' : '0';
    else if (el.type === 'radio') el.checked = el.value === '';
    else el.value = '';
  }
  for (const r of form.querySelectorAll<HTMLElement>('[data-range]')) updateRange(r);
  reload(form);
});

/* ---------- Two-ended slider ---------- */

function updateRange(range: HTMLElement, moved?: HTMLInputElement) {
  const min = range.querySelector<HTMLInputElement>('input[name=deadMin]')!;
  const max = range.querySelector<HTMLInputElement>('input[name=deadMax]')!;
  let lo = Number(min.value);
  let hi = Number(max.value);
  if (lo > hi) {
    if (moved === min) min.value = String((lo = hi));
    else max.value = String((hi = lo));
  }
  range.style.setProperty('--lo', `${lo}%`);
  range.style.setProperty('--hi', `${hi}%`);
  const label = range.querySelector('[data-range-label]');
  if (label) label.textContent = rangeLabel(lo, hi);
}

/** Same words as components/BrowseFilters.astro. */
export function rangeLabel(lo: number, hi: number): string {
  if (lo === 0 && hi === 100) return 'Any share';
  if (lo === hi) return `${lo}% gone`;
  return `${lo}–${hi}% gone · ${100 - hi}–${100 - lo}% alive`;
}

for (const r of document.querySelectorAll<HTMLElement>('[data-range]')) updateRange(r);

/* ---------- Show more ---------- */

document.addEventListener('click', async (e) => {
  const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-more]');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const results = link.closest('[data-browse-results]');
  const items = results?.querySelector('[data-items]');
  if (!results || !items) return;
  e.preventDefault();
  if (link.getAttribute('aria-busy')) return;
  link.setAttribute('aria-busy', 'true');
  link.textContent = 'Loading…';
  try {
    const doc = await fetchPage(link.href);
    const next = doc.querySelector('[data-browse-results]');
    const nextItems = next?.querySelector('[data-items]');
    if (!next || !nextItems) throw new Error('no results');
    for (const c of Array.from(nextItems.children)) items.appendChild(document.importNode(c, true));
    const nextMore = next.querySelector('[data-more-nav]');
    const more = results.querySelector('[data-more-nav]');
    if (nextMore && more) more.replaceWith(document.importNode(nextMore, true));
    else more?.remove();
    contentChanged();
  } catch {
    location.assign(link.href);
  }
});
