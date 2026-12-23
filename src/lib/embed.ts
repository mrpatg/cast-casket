/**
 * Embeds: a movie, show or person on someone else's site, kept up to date.
 *
 * - /embed/v1.js + a <div class="castcasket">: the main embed, drawn in a Shadow DOM
 *   from one batched request per page (/api/v1/embed?items=…)
 * - /embed/{kind}/{id}: the same card as an <iframe> page, for sites that strip scripts
 * - /badge/{kind}/{id}.svg: an image badge for <img> or Markdown (`?style=card` for a bigger one)
 * - /api/v1/embed/{kind}/{id}: the same data as JSON, with the code to paste
 * - /widgets/{kind}/{id}: the page with previews and that code
 *
 * How often each refreshes is its refresh tier (site.embed): a cast that just
 * lost someone is re-checked hourly, an all-gone cast weekly. The data is
 * kept in the edge cache for the tier's seconds (cachedEmbed()), so views
 * never cost more than one lookup per tier per data center. Titles read the
 * saved tally (D1) and are only looked up again when it's older than the tier.
 */
import { site } from '../config/site';
import { tokens } from '../config/tokens';
import { inDemand } from './demand';
import { escapeHtml as esc } from './email';
import { formatDate, formatSavedDate } from './format';
import { savedTallies, type ListTitle } from './lists';
import { personPage, type PersonPage } from './person';
import { moviePage, tvPage, type CastStats, type TitlePage } from './titles';
import { UpstreamError } from './tmdb';

export const EMBED_KINDS = ['movie', 'tv', 'person'] as const;
export type EmbedKind = (typeof EMBED_KINDS)[number];
export const isEmbedKind = (v: string | undefined): v is EmbedKind => !!v && (EMBED_KINDS as readonly string[]).includes(v);

export type RefreshTier = keyof typeof site.embed.tiers;
export type EmbedTheme = 'auto' | 'light' | 'dark';
export type BadgeStyle = 'flat' | 'card';

export interface Embed {
  kind: EmbedKind;
  id: number;
  name: string;
  /** Page on this site, e.g. /movie/603-the-matrix. */
  path: string;
  /** Full link to the page, tagged ?ref=embed. */
  url: string;
  /** Poster or photo (small). */
  image: string | null;
  /** e.g. "Movie · 1999", "TV · 1994–2004" or "Born Sep 2, 1964 · aged 62". */
  subtitle: string;
  /** e.g. "12% of the cast has died" or "Still alive". */
  headline: string;
  /** Short value for the flat badge, e.g. "12% gone", "alive · 62". */
  short: string;
  tone: CastStats['tone'];
  /** Movies and shows: the cast tally. Null for people. */
  stats: Pick<CastStats, 'total' | 'alive' | 'dead' | 'unknown' | 'percentDead'> | null;
  /** People: their status and dates. Null for movies and shows. */
  person: { status: PersonPage['status']; born: string | null; died: string | null; age: number | null; ageApproximate: boolean } | null;
  /** One more line: latest death, last one standing, or what they're known for. */
  note: string | null;
  /** When the numbers were last checked. */
  checkedAt: string;
  refresh: { tier: RefreshTier; seconds: number; nextCheck: string };
  embed: { script: string; loader: string; widget: string; badge: string; card: string; iframe: string; html: string; markdown: string };
}

const DAY_MS = 86400_000;
const recent = (date: string | null | undefined, now: number) => !!date && now - Date.parse(date) <= site.embed.newsDays * DAY_MS;

/** Which refresh tier a title's tally falls in. */
export function titleTier(t: { alive: number; dead: number; startYear: number | null; latestDeath: string | null }, now = Date.now()): RefreshTier {
  if (recent(t.latestDeath, now)) return 'news';
  if (t.alive === 0 && t.dead > 0) return 'settled';
  if (t.alive > 0 && t.startYear !== null && new Date(now).getUTCFullYear() - t.startYear >= site.embed.watchYears) return 'watch';
  return 'active';
}

/** Which refresh tier a person falls in. */
export function personTier(p: { status: PersonPage['status']; died: string | null; age: number | null }, now = Date.now()): RefreshTier {
  if (p.status === 'dead') return recent(p.died, now) ? 'news' : 'settled';
  if (p.status === 'alive' && p.age !== null && p.age >= site.embed.watchAge) return 'watch';
  return 'active';
}

/** The iframe's suggested size; the card fills it. */
export const WIDGET_WIDTH = 420;
export const WIDGET_HEIGHT = 180;

/** Copy-paste code and addresses for one embed. */
export function embedCode(kind: EmbedKind, id: number, name: string, path: string) {
  const widget = `${site.url}/embed/${kind}/${id}`;
  const badge = `${site.url}/badge/${kind}/${id}.svg`;
  const card = `${badge}?style=card`;
  const page = `${site.url}${path}?ref=embed`;
  const alt = `${name} on ${site.name}`;
  const height = WIDGET_HEIGHT;
  const loader = `${site.url}/embed/v1.js`;
  return {
    script: `<div class="castcasket" data-kind="${kind}" data-id="${id}"><a href="${page}">${esc(alt)}</a></div>\n<script async src="${loader}"></script>`,
    loader,
    widget,
    badge,
    card,
    iframe: `<iframe src="${widget}" title="${esc(alt)}" width="${WIDGET_WIDTH}" height="${height}" style="border:0;max-width:100%" loading="lazy"></iframe>`,
    html: `<a href="${page}"><img src="${badge}" alt="${esc(alt)}"></a>`,
    markdown: `[![${alt.replace(/[[\]]/g, '')}](${badge})](${page})`,
  };
}

const yearsOf = (start: number | null, end: number | null, kind: 'movie' | 'tv') => {
  if (!start) return null;
  if (kind === 'movie') return String(start);
  return end && end !== start ? `${start}–${end}` : end ? String(start) : `${start}–`;
};

/** Same tones as statsFor() in titles.ts, from the counts alone. */
function toneFor(alive: number, dead: number): CastStats['tone'] {
  const known = alive + dead;
  if (!known) return 'unknown';
  const pct = Math.round((dead / known) * 100);
  return dead === 0 || pct < 45 ? 'alive' : pct <= 55 ? 'mixed' : 'dead';
}

const titleHeadline = (s: Pick<CastStats, 'percentDead' | 'alive' | 'dead'>) =>
  s.percentDead === null ? 'No records yet' : s.dead === 0 ? 'Everyone is still alive' : s.alive === 0 ? 'The whole cast has died' : `${s.percentDead}% of the cast has died`;
const titleShort = (s: Pick<CastStats, 'percentDead' | 'alive' | 'dead'>) =>
  s.percentDead === null ? 'no records' : s.dead === 0 ? 'all alive' : s.alive === 0 ? 'all gone' : `${s.percentDead}% gone`;

function finish(base: Omit<Embed, 'url' | 'embed' | 'refresh'>, tier: RefreshTier): Embed {
  const seconds = site.embed.tiers[tier];
  return {
    ...base,
    url: `${site.url}${base.path}?ref=embed`,
    refresh: { tier, seconds, nextCheck: new Date(Date.now() + seconds * 1000).toISOString() },
    embed: embedCode(base.kind, base.id, base.name, base.path),
  };
}

function fromSaved(t: ListTitle): Embed {
  const stats = { total: t.castTotal, alive: t.alive, dead: t.dead, unknown: t.unknown, percentDead: t.percentDead };
  const tone = toneFor(t.alive, t.dead);
  const note = t.lastSurvivor
    ? `Last one standing: ${t.lastSurvivor.name}`
    : t.latestDeath
      ? `Latest loss: ${t.latestDeath.name}, ${formatSavedDate(t.latestDeath.died)}`
      : null;
  const base = {
    kind: t.kind,
    id: t.id,
    name: t.title,
    path: t.path,
    image: t.poster?.replace(/\/w\d+\//, '/w185/') ?? null,
    subtitle: [t.kind === 'tv' ? 'TV' : 'Movie', yearsOf(t.year, t.endYear, t.kind)].filter(Boolean).join(' · '),
    headline: titleHeadline(stats),
    short: titleShort(stats),
    tone,
    stats,
    person: null,
    note,
    checkedAt: t.checkedAt,
  };
  return finish(base, titleTier({ alive: t.alive, dead: t.dead, startYear: t.year, latestDeath: t.latestDeath?.died ?? null }));
}

/** A looked-up page, in the shape of a saved tally. */
const asSaved = (p: TitlePage): ListTitle => ({
  kind: p.kind as 'movie' | 'tv',
  id: p.id,
  title: p.title,
  path: p.path,
  year: p.years?.start ?? (p.released ? Number(p.released.slice(0, 4)) : null),
  endYear: p.years?.running ? null : (p.years?.end ?? null),
  poster: p.poster,
  genres: [],
  castTotal: p.stats.total,
  alive: p.stats.alive,
  dead: p.stats.dead,
  unknown: p.stats.unknown,
  percentDead: p.stats.percentDead,
  latestDeath: p.latestDeath ? { id: p.latestDeath.id, name: p.latestDeath.name, died: p.latestDeath.died } : null,
  lastSurvivor: p.lastSurvivor?.scope === 'cast' ? { id: p.lastSurvivor.id, name: p.lastSurvivor.name } : null,
  checkedAt: new Date().toISOString(),
});

async function titleEmbed(kind: 'movie' | 'tv', id: number): Promise<Embed> {
  const saved = (await savedTallies([`${kind}:${id}`])).get(`${kind}:${id}`);
  if (saved) {
    const fresh = fromSaved(saved);
    // The saved tally is good while it's younger than its own tier.
    if (Date.now() - Date.parse(saved.checkedAt) < fresh.refresh.seconds * 1000) return fresh;
    try {
      return fromSaved(asSaved(kind === 'movie' ? await moviePage(id, undefined, false) : await tvPage(id, undefined, false)));
    } catch (err) {
      // TMDB trouble: the older tally beats no badge.
      console.error('embed refresh failed', kind, id, err);
      return fresh;
    }
  }
  // Never looked up: look it up now (the page functions save it if it's wanted, src/lib/demand.ts).
  return fromSaved(asSaved(kind === 'movie' ? await moviePage(id, undefined, false) : await tvPage(id, undefined, false)));
}

async function personEmbed(id: number): Promise<Embed> {
  const p = await personPage(id, false);
  const age = p.age !== null ? `aged ${p.ageApproximate ? 'about ' : ''}${p.age}` : null;
  const subtitle =
    p.status === 'dead'
      ? [p.died ? `Died ${formatDate(p.died, p.diedPrecision ?? 'day')}` : 'Died (date unknown)', age].filter(Boolean).join(' · ')
      : p.born
        ? [`Born ${formatDate(p.born, p.bornPrecision ?? 'day')}`, age].filter(Boolean).join(' · ')
        : 'No birth or death date on record';
  const knownFor = p.knownFor.slice(0, 3).map((k) => k.title);
  const base = {
    kind: 'person' as const,
    id: p.id,
    name: p.name,
    path: p.path,
    image: p.photo?.small ?? null,
    subtitle,
    headline: p.status === 'alive' ? 'Still alive' : p.status === 'dead' ? 'Has died' : 'No records yet',
    short: p.status === 'alive' ? (p.age !== null ? `alive · ${p.age}` : 'alive') : p.status === 'dead' ? (p.died ? `died ${p.died.slice(0, 4)}` : 'died') : 'unknown',
    tone: p.status as CastStats['tone'],
    stats: null,
    person: { status: p.status, born: p.born, died: p.died, age: p.age, ageApproximate: p.ageApproximate },
    note: knownFor.length ? `Known for ${knownFor.join(', ')}` : null,
    checkedAt: new Date().toISOString(),
  };
  return finish(base, personTier(p));
}

/**
 * What the single JSON endpoint answers when the edge cache is empty. Embeds
 * and badges on other sites don't use it (they have the batch, the iframe and
 * the images), but crawlers do, so a title few people open is answered from
 * its saved tally, up to `site.embed.jsonReuse` old, without asking TMDB or
 * Wikidata. Null when there's nothing to reuse. `checkedAt` says how old it is.
 */
export async function savedEmbed(kind: EmbedKind, id: number): Promise<Embed | null> {
  if (kind === 'person') return null;
  const saved = (await savedTallies([`${kind}:${id}`])).get(`${kind}:${id}`);
  if (!saved || Date.now() - Date.parse(saved.checkedAt) > site.embed.jsonReuse * 1000) return null;
  return (await inDemand(kind, id)) ? null : fromSaved(saved);
}

/** The embed for a movie, show or person. Throws UpstreamError (404) for unknown ids. */
export function embedData(kind: EmbedKind, id: number): Promise<Embed> {
  return kind === 'person' ? personEmbed(id) : titleEmbed(kind, id);
}

/* ---------- Edge cache ---------- */

const edge = () => (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

/** The edge-cache key for one embed: the single JSON endpoint's own address. */
export const embedKey = (origin: string, kind: EmbedKind, id: number) => `${origin}/api/v1/embed/${kind}/${id}`;

/** Seconds until an embed is due to be worked out again (at least 60). */
export const secondsLeft = (e: Embed) => Math.max(60, Math.round((Date.parse(e.refresh.nextCheck) - Date.now()) / 1000));

/** Browser cache header for something built from these embeds: until the soonest is due, at most site.embed.browserMaxAge. */
export const browserCache = (...embeds: Embed[]) => `public, max-age=${Math.min(site.embed.browserMaxAge, ...embeds.map(secondsLeft))}`;

/** The edge-cached embed, or null when it isn't cached in this data center. */
export async function cachedEmbedOnly(origin: string, kind: EmbedKind, id: number): Promise<Embed | null> {
  const hit = await edge()?.match(new Request(embedKey(origin, kind, id))).catch(() => undefined);
  if (!hit) return null;
  try {
    return (await hit.json()) as Embed;
  } catch {
    return null;
  }
}

/**
 * The embed from the edge cache, or worked out and kept there for its tier
 * (so every format, the batch and the single JSON share one copy). `guard`
 * runs only on a miss (the per-IP lookup limit): true stops with a 429.
 */
export async function cachedEmbed(origin: string, kind: EmbedKind, id: number, guard?: () => Promise<boolean>): Promise<Embed> {
  const hit = await cachedEmbedOnly(origin, kind, id);
  if (hit) return hit;
  if (await guard?.()) throw new UpstreamError('Too many lookups. Please wait a minute and try again.', 429);
  const e = await embedData(kind, id);
  await edge()
    ?.put(new Request(embedKey(origin, kind, id)), new Response(JSON.stringify(e), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${e.refresh.seconds}` } }))
    .catch(() => undefined);
  return e;
}

/* ---------- Drawing ---------- */

const palette = (dark: boolean) => {
  const t = dark ? tokens.colors.dark : tokens.colors.light;
  return { canvas: t.canvas, surface: t.surface, ink: t.ink, muted: t.muted, line: t.line, primary: t.primary, alive: t.alive, dead: t.dead, unknown: t.unknownBar, track: t.track };
};
const toneOf = (c: ReturnType<typeof palette>, tone: CastStats['tone']) => ({ alive: c.alive, dead: c.dead, mixed: c.primary, unknown: c.muted })[tone];

/** Rough Verdana advance per character at 11px (shields-style badges). */
const charWidth = (ch: string) => (/[il.,:;'|!]/.test(ch) ? 3.5 : /[mwMW@%]/.test(ch) ? 10 : /[A-Z0-9]/.test(ch) ? 7.5 : ch === ' ' ? 3.9 : 6.6);
const textWidth = (s: string) => [...s].reduce((w, ch) => w + charWidth(ch), 0);
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** A shields-style badge: name on the left, the verdict on the right. */
function flatBadge(e: Embed): string {
  const c = palette(false);
  const label = clip(e.name, 32);
  const value = e.short;
  const lw = Math.round(textWidth(label) + 14);
  const vw = Math.round(textWidth(value) + 14);
  const w = lw + vw;
  const t = (x: number, s: string, width: number) =>
    `<text x="${x}" y="14" textLength="${width}" lengthAdjust="spacingAndGlyphs" fill="#fff">${esc(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${esc(`${e.name}: ${e.headline}`)}"><title>${esc(`${e.name}: ${e.headline} (${site.name})`)}</title><clipPath id="r"><rect width="${w}" height="20" rx="3"/></clipPath><g clip-path="url(#r)"><rect width="${lw}" height="20" fill="${c.ink}"/><rect x="${lw}" width="${vw}" height="20" fill="${toneOf(c, e.tone)}"/></g><g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11">${t(7, label, lw - 14)}${t(lw + 7, value, vw - 14)}</g></svg>`;
}

/** A 400×112 card: name, years, the verdict, a status bar and counts. No photos (an <img> SVG can't load them). */
function cardBadge(e: Embed, dark: boolean): string {
  const c = palette(dark);
  const W = 400;
  const H = 112;
  const font = `font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif"`;
  const s = e.stats;
  const total = s ? s.alive + s.dead + s.unknown || 1 : 1;
  const bw = W - 32;
  const bar = s
    ? `<clipPath id="b"><rect x="16" y="74" width="${bw}" height="8" rx="4"/></clipPath><g clip-path="url(#b)"><rect x="16" y="74" width="${bw}" height="8" fill="${c.unknown}"/><rect x="16" y="74" width="${(s.alive / total) * bw}" height="8" fill="${c.alive}"/><rect x="${16 + (s.alive / total) * bw}" y="74" width="${(s.dead / total) * bw}" height="8" fill="${c.dead}"/></g>`
    : '';
  const foot = s ? `${s.alive} alive · ${s.dead} dead${s.unknown ? ` · ${s.unknown} unknown` : ''}` : clip(e.note ?? '', 44);
  const mark = e.person?.status === 'dead' ? '† ' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${e.name}: ${e.headline}`)}"><title>${esc(`${e.name}: ${e.headline} (${site.name})`)}</title><rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="12" fill="${c.surface}" stroke="${c.line}"/><g ${font}><text x="16" y="28" font-size="16" font-weight="700" fill="${c.ink}">${esc(mark + clip(e.name, 34))}</text><text x="16" y="46" font-size="12" fill="${c.muted}">${esc(clip(e.subtitle, 56))}</text><text x="16" y="66" font-size="14" font-weight="700" fill="${toneOf(c, e.tone)}">${esc(e.headline)}</text>${bar}<text x="16" y="${s ? 100 : 86}" font-size="11" fill="${c.muted}">${esc(foot)}</text><text x="${W - 16}" y="${s ? 100 : 100}" font-size="11" font-weight="700" text-anchor="end" fill="${c.ink}">Cast<tspan fill="${c.primary}">Casket</tspan></text></g></svg>`;
}

export function badgeSvg(e: Embed, style: BadgeStyle, theme: EmbedTheme): string {
  return style === 'card' ? cardBadge(e, theme === 'dark') : flatBadge(e);
}

const themeVars = (dark: boolean) => {
  const c = palette(dark);
  return `--canvas:${c.canvas};--surface:${c.surface};--ink:${c.ink};--muted:${c.muted};--line:${c.line};--primary:${c.primary};--alive:${c.alive};--dead:${c.dead};--unknown:${c.unknown}`;
};

const CARD_CSS = `*{box-sizing:border-box;margin:0}
.card{display:flex;gap:14px;height:100%;padding:14px;background:var(--surface);border:1px solid var(--line);border-radius:14px;color:var(--ink);text-decoration:none;overflow:hidden;font:14px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;text-align:left}
.card:hover{border-color:var(--primary)}.card:focus-visible{outline:2px solid var(--primary);outline-offset:1px}
img,.noimg{flex:none;width:84px;height:126px;border-radius:8px;object-fit:cover;background:var(--line)}img.gone{filter:grayscale(.85) sepia(.15)}
.body{min-width:0;flex:1;display:flex;flex-direction:column}.name{font-size:17px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub,.counts,.note,.brand{font-size:12px;color:var(--muted)}.sub{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.head{margin-top:8px;font-size:15px;font-weight:700}.t-alive{color:var(--alive)}.t-dead,.dead{color:var(--dead)}.t-mixed{color:var(--primary)}.t-unknown{color:var(--muted)}
.bar{display:flex;height:8px;margin-top:6px;border-radius:4px;overflow:hidden;background:var(--unknown)}.bar i{display:block;height:100%}.bar .a{background:var(--alive)}.bar .d{background:var(--dead)}
.counts{margin-top:4px}.note{margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand{margin-top:auto;padding-top:4px;display:flex;justify-content:space-between;gap:8px}.brand b{color:var(--ink)}.brand b span{color:var(--primary)}`;

/**
 * Styles for the script widget's Shadow DOM (served inside /embed/v1.js):
 * light, dark by the device, or what the element's data-theme says.
 */
export const shadowCss = () =>
  `:host{display:block;max-width:420px;${themeVars(false)}}@media (prefers-color-scheme:dark){:host(:not([data-theme="light"])){${themeVars(true)}}}:host([data-theme="dark"]){${themeVars(true)}}\n${CARD_CSS}\n.card{height:auto}`; // In the host page the card sizes to its content (height:100% misbehaves in quirks-mode pages).

/** The card itself: a whole-card link to the page. Same markup in the iframe and the script widget. */
export function cardHtml(e: Embed): string {
  const s = e.stats;
  const total = s ? s.alive + s.dead + s.unknown || 1 : 1;
  const pct = (n: number) => `${((n / total) * 100).toFixed(1)}%`;
  const bar = s ? `<div class="bar" aria-hidden="true"><i class="a" style="width:${pct(s.alive)}"></i><i class="d" style="width:${pct(s.dead)}"></i></div><p class="counts">${s.alive} alive · ${s.dead} dead${s.unknown ? ` · ${s.unknown} unknown` : ''}</p>` : '';
  const mark = e.person?.status === 'dead' ? '<span class="dead">† </span>' : '';
  const img = e.image
    ? `<img src="${esc(e.image)}" alt="" width="84" height="126" loading="lazy" class="${e.person?.status === 'dead' ? 'gone' : ''}">`
    : `<div class="noimg" aria-hidden="true"></div>`;
  return `<a class="card" href="${esc(e.url)}" target="_blank" rel="noopener">${img}<div class="body"><p class="name">${mark}${esc(e.name)}</p><p class="sub">${esc(e.subtitle)}</p><p class="head t-${e.tone}">${esc(e.headline)}</p>${bar}${e.note ? `<p class="note">${esc(e.note)}</p>` : ''}<p class="brand"><b>Cast<span>Casket</span></b><span>Checked ${esc(formatDate(e.checkedAt.slice(0, 10)))}</span></p></div></a>`;
}

/** The iframe page (the no-script fallback): the card, light/dark by the device unless `theme` says. No scripts. */
export function widgetHtml(e: Embed, theme: EmbedTheme): string {
  const colors = theme === 'auto' ? `:root{${themeVars(false)}}@media (prefers-color-scheme:dark){:root{${themeVars(true)}}}` : `:root{${themeVars(theme === 'dark')}}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(`${e.name}: ${e.headline}`)} · ${site.name}</title><link rel="canonical" href="${site.url}${e.path}"><style>${colors}
html,body{background:transparent;height:100%;margin:0}body{padding:2px;box-sizing:border-box}
${CARD_CSS}</style></head><body>${cardHtml(e)}</body></html>`;
}

/**
 * The loader script, /embed/v1.js: finds every `.castcasket[data-kind][data-id]`,
 * asks for all of them in one request (/api/v1/embed?items=…, 20 per call),
 * and draws each card in its own Shadow DOM so neither page's CSS leaks. The
 * link inside the element stays as the fallback (and a plain backlink) if
 * anything fails. Items the server hasn't worked out yet come back pending
 * and are asked for again shortly. `CastCasket.load()` picks up elements
 * added later. Breaking changes get /embed/v2.js.
 */
export function loaderScript(origin: string): string {
  return `/* ${site.name} embeds v1: ${site.url}/widgets */
(function(){var w=window,C=w.CastCasket=w.CastCasket||{};if(C.load)return;var O=${JSON.stringify(origin)},M=${MAX_BATCH},CSS=${JSON.stringify(shadowCss())};
function draw(els,item){for(var i=0;i<els.length;i++){var el=els[i],r=el.shadowRoot||el.attachShadow({mode:"open"});r.innerHTML="<style>"+CSS+"</style>"+item.html;el.setAttribute("data-cc-ready","")}}
function ask(map,keys,tries){for(var i=0;i<keys.length;i+=M)(function(chunk){fetch(O+"/api/v1/embed?items="+chunk.join(",")).then(function(r){return r.ok?r.json():null}).then(function(d){if(!d)return;var again=[];d.items.forEach(function(it){if(it.html)draw(map[it.key]||[],it);else if(it.pending)again.push(it.key)});if(again.length&&tries<3)setTimeout(function(){ask(map,again,tries+1)},1500*(tries+1))}).catch(function(){})})(keys.slice(i,i+M))}
C.load=function(root){var els=(root||document).querySelectorAll(".castcasket[data-kind][data-id]:not([data-cc-seen])"),map={},keys=[];for(var i=0;i<els.length;i++){var el=els[i],k=el.getAttribute("data-kind")+":"+parseInt(el.getAttribute("data-id"),10);el.setAttribute("data-cc-seen","");if(!/^(movie|tv|person):[1-9]\\d*$/.test(k)||!el.attachShadow)continue;if(!map[k]){map[k]=[];keys.push(k)}map[k].push(el)}if(keys.length)ask(map,keys,0)};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",function(){C.load()});else C.load()})();
`;
}

/** Most items in one /api/v1/embed?items= call. */
export const MAX_BATCH = 20;

/** ?theme= and ?style= read safely. */
export const parseTheme = (v: string | null): EmbedTheme => (v === 'light' || v === 'dark' ? v : 'auto');
export const parseStyle = (v: string | null): BadgeStyle => (v === 'card' ? 'card' : 'flat');

/** Why an embed is in its tier, for the embed page. */
export const TIER_REASONS: Record<RefreshTier, string> = {
  news: 'someone died in the last few weeks, so the records are still settling',
  watch: 'it has an older cast (or person) still with us',
  active: 'it has living cast members (or is a living person)',
  settled: 'everyone on record has died, so it rarely changes',
};

/** 3600 → "hour", 21600 → "6 hours", 86400 → "day", 604800 → "week". */
export function everyText(seconds: number): string {
  const units: [number, string][] = [[604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [size, name] of units) if (seconds % size === 0) return seconds === size ? name : `${seconds / size} ${name}s`;
  return `${seconds} seconds`;
}
