/**
 * Favorites and picks buttons on every page. Talks only to the JSON API
 * (/api/v1/me/...), the same one the Android app uses. Signed out, the
 * buttons send you to sign in and come back.
 */
type Summary = { id: string; name: string; count: number; path: string };
type Me = { user: { name: string }; favorites: { kind: string; id: number }[]; picks: Summary[]; followedPicks?: (Summary & { owner: { name: string } })[] };

// From the session cookie alone (no lookup); turned off when the API says the session is gone.
let signedIn = document.body.dataset.signedIn === 'true';
let me: Me | null = null;

const toSignIn = () => {
  location.href = `/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
};

/**
 * Calls the JSON API. A 401 sends you to sign in only when you asked for
 * something (a click); background loads pass `quiet` and just stay signed out,
 * because a leftover or expired session cookie must never bounce a visitor
 * off the page they opened.
 */
async function api(method: string, path: string, body?: unknown, quiet = false) {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    signedIn = false; // later clicks go straight to sign in
    if (!quiet) toSignIn();
  }
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Something went wrong.');
  return data;
}

export function toast(text: string, link?: { href: string; label: string }) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.replaceChildren(document.createTextNode(text));
  if (link) {
    const a = document.createElement('a');
    a.href = link.href;
    a.textContent = link.label;
    a.className = 'ml-2 font-semibold underline';
    el.appendChild(a);
  }
  el.hidden = false;
  clearTimeout(Number(el.dataset.timer));
  el.dataset.timer = String(setTimeout(() => (el.hidden = true), 4000));
}

/** Drops the header score kept for this visit (scripts/header.ts), e.g. before a reload. */
export function forgetScore() {
  sessionStorage.removeItem('castcasket:stats');
}

/** Tells the header score (scripts/header.ts) to count again now. */
export function changed() {
  document.dispatchEvent(new CustomEvent('castcasket:changed'));
}

function markFavorites() {
  const keys = new Set((me?.favorites ?? []).map((f) => `${f.kind}:${f.id}`));
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-fav-kind]')) {
    b.setAttribute('aria-pressed', String(keys.has(`${b.dataset.favKind}:${b.dataset.favId}`)));
  }
}

document.addEventListener('click', async (e) => {
  // "Search" buttons on the account and picks pages: jump to the site search (the link itself goes home, which has one).
  const find = (e.target as Element).closest<HTMLAnchorElement>('[data-focus-search]');
  if (find) {
    const input = document.querySelector<HTMLInputElement>('[data-search-input]');
    if (!input) return;
    e.preventDefault();
    input.scrollIntoView({ block: 'center' });
    input.focus();
    return;
  }
  // "Copy" buttons on the embed pages (/widgets, /widgets/…): copy the code from the box they name.
  const copy = (e.target as Element).closest<HTMLButtonElement>('[data-copy]');
  if (copy) {
    const box = document.getElementById(copy.dataset.copy ?? '');
    if (!box) return;
    // A <textarea> (per-title embed codes) or a <pre> (CodeBlock on /widgets).
    let text: string;
    if (box instanceof HTMLTextAreaElement) {
      box.select();
      text = box.value;
    } else {
      getSelection()?.selectAllChildren(box);
      text = box.textContent ?? '';
    }
    await navigator.clipboard?.writeText(text).catch(() => {});
    toast('Code copied.');
    return;
  }
  const share = (e.target as Element).closest<HTMLButtonElement>('[data-share]');
  if (share) {
    // Share sheet where there is one (phones), else copy the page's clean link.
    // Tagged ?ref=share so the owner's growth report can count what sharing brings in.
    const url = withRef(share.dataset.url || document.querySelector<HTMLLinkElement>('link[rel=canonical]')?.href || location.href);
    if (navigator.share) {
      try {
        await navigator.share({ title: document.title, text: share.dataset.text, url });
        return;
      } catch {
        /* cancelled: copy instead */
      }
    }
    await navigator.clipboard?.writeText(url).catch(() => {});
    toast('Link copied.');
    return;
  }
  const fav = (e.target as Element).closest<HTMLButtonElement>('[data-fav-kind]');
  if (fav) {
    e.preventDefault();
    if (!signedIn) return toSignIn();
    const on = fav.getAttribute('aria-pressed') === 'true';
    const kind = fav.dataset.favKind!;
    const id = Number(fav.dataset.favId);
    fav.setAttribute('aria-pressed', String(!on));
    const bump = (by: number) => {
      const c = fav.querySelector<HTMLElement>('[data-follow-count]');
      if (!c) return;
      const n = Math.max(0, Number(c.textContent) + by);
      c.textContent = String(n);
      c.setAttribute('aria-label', `${n} followers`);
    };
    bump(on ? -1 : 1);
    try {
      if (on) await api('DELETE', `/api/v1/me/favorites/${kind}/${id}`);
      else await api('POST', '/api/v1/me/favorites', { kind, id });
      if (me) me.favorites = on ? me.favorites.filter((f) => !(f.kind === kind && f.id === id)) : [...me.favorites, { kind, id }];
      markFavorites();
      changed();
      toast(on ? 'Unfollowed.' : 'Following. Turn on death alerts to hear first.', on ? undefined : { href: '/account', label: 'Your follows' });
    } catch (err) {
      fav.setAttribute('aria-pressed', String(on));
      bump(on ? 1 : -1);
      toast((err as Error).message);
    }
    return;
  }
  const followList = (e.target as Element).closest<HTMLButtonElement>('[data-follow-picks]');
  if (followList) {
    // Follow someone's pick list (the button is drawn already pressed or not by the server).
    e.preventDefault();
    if (!signedIn) return toSignIn();
    const on = followList.getAttribute('aria-pressed') === 'true';
    const id = followList.dataset.followPicks!;
    const count = followList.querySelector<HTMLElement>('[data-follow-count]');
    const set = (pressed: boolean, by: number) => {
      followList.setAttribute('aria-pressed', String(pressed));
      if (!count) return;
      const n = Math.max(0, Number(count.textContent) + by);
      count.textContent = String(n);
      count.setAttribute('aria-label', `${n} followers`);
    };
    set(!on, on ? -1 : 1);
    try {
      if (on) await api('DELETE', `/api/v1/me/followed-picks/${encodeURIComponent(id)}`);
      else await api('POST', '/api/v1/me/followed-picks', { id });
      toast(on ? 'Unfollowed.' : 'Following this list.', on ? undefined : { href: '/account?tab=picks#followed-picks', label: 'Lists you follow' });
    } catch (err) {
      set(on, on ? 1 : -1);
      toast((err as Error).message);
    }
    return;
  }
  const pick = (e.target as Element).closest<HTMLButtonElement>('[data-pick-person]');
  if (pick) {
    e.preventDefault();
    if (!signedIn) return toSignIn();
    // Clicked before your lists arrived (e.g. right after a page load): wait for them.
    if (!me) {
      loadMe();
      await mePromise;
    }
    if (!signedIn) return toSignIn(); // the session turned out to be gone
    openPickDialog(pick);
  }
});

function openPickDialog(button: HTMLButtonElement) {
  const dialog = document.getElementById('pick-dialog') as HTMLDialogElement | null;
  if (!dialog) return;
  const personId = Number(button.dataset.pickPerson);
  dialog.querySelector('[data-pick-who]')!.textContent = button.dataset.pickName ?? '';
  const list = dialog.querySelector('[data-pick-lists]')!;
  list.replaceChildren(
    ...(me?.picks ?? []).map((p) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left ring-1 ring-line hover:bg-primary-soft disabled:opacity-50';
      b.disabled = p.count >= 20;
      b.innerHTML = '<span class="min-w-0 truncate font-semibold"></span><span class="shrink-0 text-xs text-muted"></span>';
      b.children[0].textContent = p.name;
      b.children[1].textContent = `${p.count}/20`;
      b.addEventListener('click', () => addTo(p, personId, button, dialog));
      li.appendChild(b);
      return li;
    }),
  );
  const form = dialog.querySelector<HTMLFormElement>('[data-pick-new]')!;
  const label = form.querySelector('[data-pick-new-label]');
  if (label) label.textContent = me?.picks.length ? 'Or start a new list' : 'Name your first pick list';
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const name = (form.elements.namedItem('name') as HTMLInputElement).value.trim();
    if (!name) return;
    try {
      const created = (await api('POST', '/api/v1/me/picks', { name })) as Summary & { people: unknown[] };
      const summary = { id: created.id, name: created.name, count: 0, path: `/picks/${created.id}` };
      me?.picks.unshift(summary);
      form.reset();
      await addTo(summary, personId, button, dialog);
    } catch (err) {
      toast((err as Error).message);
    }
  };
  dialog.showModal();
}

async function addTo(list: Summary, personId: number, button: HTMLButtonElement, dialog: HTMLDialogElement) {
  try {
    await api('POST', `/api/v1/me/picks/${list.id}/people`, { personId, note: button.dataset.pickNote || undefined });
    list.count += 1;
    button.dataset.picked = '';
    changed();
    dialog.close();
    toast(`Added to ${list.name}.`, { href: list.path, label: 'See picks' });
  } catch (err) {
    toast((err as Error).message);
  }
}

function withRef(raw: string): string {
  try {
    const u = new URL(raw, location.href);
    u.searchParams.set('ref', 'share');
    return u.href;
  } catch {
    return raw;
  }
}

/**
 * Back from signing up through a follow prompt (?follow=1): follow the page's
 * main subject once, then drop the parameter from the address.
 */
function followFromPrompt() {
  const params = new URLSearchParams(location.search);
  if (params.get('follow') !== '1') return;
  params.delete('follow');
  history.replaceState(history.state, '', `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`);
  const main = document.querySelector<HTMLButtonElement>('[data-fav-main]');
  if (main && main.getAttribute('aria-pressed') !== 'true') main.click();
}

let meRequested = false;
let mePromise: Promise<void> | null = null;
function loadMe() {
  if (!signedIn || meRequested || !document.querySelector('[data-fav-kind], [data-pick-person], [data-needs-me]')) return;
  meRequested = true;
  mePromise = api('GET', '/api/v1/me', undefined, true)
    .then((data) => {
      me = data as Me;
      markFavorites();
      followFromPrompt();
      document.dispatchEvent(new CustomEvent('castcasket:me', { detail: me }));
    })
    .catch(() => {});
}
loadMe();
// Results added without a page load (scripts/browse.ts: filters, "Show more").
document.addEventListener('castcasket:content', () => (me ? markFavorites() : loadMe()));
