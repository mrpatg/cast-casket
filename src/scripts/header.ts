/**
 * The signed-in header (components/AccountMenu.astro): name, photo and score
 * from GET /api/v1/me/stats. Kept for a couple of minutes in sessionStorage
 * so moving around the site doesn't ask again; dropped and fetched again when
 * you follow or pick something (the `castcasket:changed` event from
 * scripts/account.ts), and the numbers count up to show it.
 */
type Counts = { alive: number; dead: number; unknown?: number };
type Tally = Counts & {
  percentDead: number | null;
  label: string;
  people: Counts & { count: number };
  titles: Counts & { count: number; checked: number };
  picks: { lists: number; alive: number; dead: number };
};
type Stats = { user: { name: string; image: string | null }; profile: { public: boolean; path: string }; tally: Tally; admin?: boolean };

const KEY = 'castcasket:stats';
const FRESH_MS = 2 * 60 * 1000;
const menu = document.querySelector<HTMLElement>('[data-account-menu]');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString('en-US'));
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function remembered(): { at: number; data: Stats } | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

/** Counts a number up (or down) to its new value; pulses the pill when it changed. */
function countTo(el: HTMLElement, to: number) {
  const from = Number(el.dataset.value ?? to);
  el.dataset.value = String(to);
  if (calm || from === to) {
    el.textContent = fmt(to);
    return;
  }
  const start = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - start) / 700);
    el.textContent = fmt(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function render(s: Stats, previous: Stats | null) {
  if (!menu) return;
  const t = s.tally;
  const admin = menu.querySelector<HTMLElement>('[data-account-admin]');
  if (admin) admin.hidden = !s.admin;
  const name = menu.querySelector<HTMLElement>('[data-account-name]');
  if (name) name.textContent = s.user.name;
  const avatar = menu.querySelector<HTMLElement>('[data-account-avatar]');
  if (avatar) {
    if (s.user.image) {
      const img = document.createElement('img');
      img.src = s.user.image;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.className = 'h-full w-full object-cover';
      avatar.replaceChildren(img);
    } else {
      avatar.textContent = (s.user.name.trim()[0] ?? '?').toUpperCase();
      avatar.classList.add('font-display');
    }
  }
  const profile = menu.querySelector<HTMLAnchorElement>('[data-account-profile]');
  if (profile && s.profile.public) profile.href = s.profile.path;

  const counted = t.alive + t.dead > 0;
  const pill = menu.querySelector<HTMLAnchorElement>('[data-score]');
  const summary = `${plural(t.alive, 'person', 'people')} alive, ${t.dead.toLocaleString('en-US')} dead across everything you follow and pick`;
  if (pill) {
    pill.hidden = !counted;
    pill.title = summary;
    pill.setAttribute('aria-label', `Your tally: ${summary}`);
    const changed = previous && (previous.tally.alive !== t.alive || previous.tally.dead !== t.dead);
    if (changed && !calm) {
      pill.classList.remove('score-pulse');
      void pill.offsetWidth;
      pill.classList.add('score-pulse');
    }
  }
  // First time this visit: count up from zero, the "it's working" moment.
  for (const el of menu.querySelectorAll<HTMLElement>('[data-score-alive]')) {
    if (el.dataset.value === undefined) el.dataset.value = String(previous ? previous.tally.alive : 0);
    countTo(el, t.alive);
  }
  for (const el of menu.querySelectorAll<HTMLElement>('[data-score-dead]')) {
    if (el.dataset.value === undefined) el.dataset.value = String(previous ? previous.tally.dead : 0);
    countTo(el, t.dead);
  }
  menu.querySelector<HTMLElement>('[data-score-empty]')!.hidden = counted;
  menu.querySelector<HTMLElement>('[data-score-full]')!.hidden = !counted;
  const known = t.alive + t.dead;
  menu.querySelector<HTMLElement>('[data-score-bar-alive]')!.style.width = `${known ? (t.alive / known) * 100 : 0}%`;
  menu.querySelector<HTMLElement>('[data-score-bar-dead]')!.style.width = `${known ? (t.dead / known) * 100 : 0}%`;
  menu.querySelector<HTMLElement>('[data-score-pct]')!.textContent = t.percentDead === null ? '' : `${t.percentDead}% gone.`;
  menu.querySelector<HTMLElement>('[data-score-label]')!.textContent = t.label;
  const parts: string[] = [];
  if (t.people.count) parts.push(`${plural(t.people.count, 'person', 'people')} you follow: ${t.people.alive} alive, ${t.people.dead} dead`);
  if (t.titles.count) parts.push(`Casts of ${plural(t.titles.count, 'movie or show', 'movies and shows')}: ${t.titles.alive.toLocaleString('en-US')} alive, ${t.titles.dead.toLocaleString('en-US')} dead`);
  if (t.picks.alive + t.picks.dead) parts.push(`Your picks: ${t.picks.alive} alive, ${t.picks.dead} dead`);
  menu.querySelector('[data-score-parts]')!.replaceChildren(
    ...parts.map((p) => {
      const li = document.createElement('li');
      li.textContent = p;
      return li;
    }),
  );
}

async function load(force = false) {
  if (!menu) return;
  const old = remembered();
  if (!force && old && Date.now() - old.at < FRESH_MS) return render(old.data, old.data);
  try {
    const res = await fetch('/api/v1/me/stats');
    if (!res.ok) return;
    const data = (await res.json()) as Stats;
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), data }));
    // First load this visit counts up from zero; later ones from the last numbers.
    render(data, old?.data ?? null);
  } catch {
    /* the header still works without the score */
  }
}

if (menu) {
  load();
  document.addEventListener('castcasket:changed', () => {
    sessionStorage.removeItem(KEY);
    load(true);
  });
  // Close the menu on outside click or Escape.
  const details = menu.querySelector<HTMLDetailsElement>('[data-account-details]');
  document.addEventListener('click', (e) => {
    if (details?.open && !details.contains(e.target as Node)) details.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && details?.open) {
      details.open = false;
      details.querySelector('summary')?.focus();
    }
  });
  menu.querySelector('[data-sign-out]')?.addEventListener('click', async () => {
    sessionStorage.removeItem(KEY);
    await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    location.href = '/';
  });
}
