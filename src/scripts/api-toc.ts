/**
 * The /api page's table of contents (components/ApiToc.astro): a link to an endpoint opens its
 * folded card, the phone "Contents" box folds up after a pick, and the sidebar marks the
 * section being read.
 */

/** Opens the endpoint (or anything folded) that the hash points at. */
function openTarget(hash: string) {
  if (!hash || hash === '#') return;
  const el = document.getElementById(decodeURIComponent(hash.slice(1)));
  if (el instanceof HTMLDetailsElement && el.hasAttribute('data-op')) el.open = true;
}

document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a[href^="#"]');
  if (!(a instanceof HTMLAnchorElement)) return;
  openTarget(a.hash);
  // Same hash twice fires no hashchange, so open on the click too; then fold the phone box.
  const inline = a.closest('[data-api-toc="inline"]');
  if (inline instanceof HTMLDetailsElement) inline.open = false;
});
window.addEventListener('hashchange', () => openTarget(location.hash));
openTarget(location.hash);

// Sidebar: mark the section nearest the top of the screen.
const sidebar = document.querySelector('[data-api-toc="sidebar"]');
if (sidebar && 'IntersectionObserver' in window) {
  const links = new Map<string, HTMLElement>();
  sidebar.querySelectorAll<HTMLElement>('[data-toc-section]').forEach((l) => links.set(l.dataset.tocSection!, l));
  const sections = [...links.keys()].map((id) => document.getElementById(id)).filter((s): s is HTMLElement => !!s);
  const visible = new Set<HTMLElement>();
  const mark = () => {
    const current = sections.find((s) => visible.has(s));
    for (const [id, l] of links) {
      if (current?.id === id) l.setAttribute('aria-current', 'true');
      else l.removeAttribute('aria-current');
    }
  };
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target as HTMLElement);
        else visible.delete(e.target as HTMLElement);
      }
      mark();
    },
    { rootMargin: '-80px 0px -55% 0px' },
  );
  sections.forEach((s) => io.observe(s));
}
