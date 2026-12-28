/**
 * Share images (Open Graph / Twitter cards, 1200×630 PNG) for title, person
 * and picks pages: the verdict, the alive/dead split and photos. Each card is
 * a hand-laid-out SVG rasterized by resvg (WebAssembly) with Open Sans
 * (src/assets/og: TTF made from @fontsource/open-sans, OFL). Pages point
 * og:image at /og/… (src/pages/og/[kind]/[file].ts), which caches the PNG
 * at the edge for a day, so each image is drawn about once a day.
 */
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm?module';
import regular from '../assets/og/open-sans-400.bin';
import bold from '../assets/og/open-sans-700.bin';
import { site } from '../config/site';
import { escapeHtml as esc } from './email';
import { count } from './usage';
import type { CastStats } from './titles';

import { OG_HEIGHT, OG_WIDTH } from './og-meta';

export { OG_HEIGHT, OG_WIDTH };

let ready: Promise<void> | undefined;
/** Loads resvg once per isolate (also used by src/lib/accent.ts). */
export const init = () =>
  (ready ??= initWasm(resvgWasm).catch((err) => {
    ready = undefined;
    throw err;
  }));

const c = site.colors.light;
const COLORS = { canvas: c.canvas, surface: c.surface, ink: c.ink, primary: c.primary, muted: '#6b6368', alive: '#12804e', dead: '#6d4c9b', unknown: '#d9d3d6' };
const toneColor = (tone: CastStats['tone']) => ({ alive: COLORS.alive, dead: COLORS.dead, mixed: COLORS.ink, unknown: COLORS.muted })[tone];

/** Fetches an image and returns a data URL to embed. Null on failure. */
export async function dataUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), cf: { cacheTtl: 86400, cacheEverything: true } } as RequestInit);
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (!/^image\/(jpeg|png)/.test(type)) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(bin)}`;
  } catch {
    return null;
  }
}

/* ---------- Drawing helpers ---------- */

/** Rough Open Sans advance width per character, in em (good enough to wrap and shrink). */
const EM = { 400: 0.54, 700: 0.58 };
const fits = (s: string, size: number, weight: 400 | 700, width: number) => s.length * size * EM[weight] <= width;

/** Splits text into at most `maxLines` lines that fit `width`, ending with "…" when cut. */
function wrap(text: string, size: number, weight: 400 | 700, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (fits(next, size, weight, width) || !line) line = next;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1]}…`;
  }
  return lines.map((l) => {
    let s = l;
    while (!fits(s, size, weight, width) && s.length > 2) s = `${s.slice(0, -2)}…`;
    return s;
  });
}

type TextOpts = { weight?: 400 | 700; color?: string };
const text = (x: number, y: number, s: string, size: number, opts: TextOpts = {}) =>
  `<text x="${x}" y="${y}" font-family="Open Sans" font-size="${size}" font-weight="${opts.weight ?? 400}" fill="${opts.color ?? COLORS.ink}">${esc(s)}</text>`;

/** Lines of text starting at top `y`; returns the SVG and the y just below. */
function block(x: number, y: number, lines: string[], size: number, opts: TextOpts = {}) {
  const lh = Math.round(size * 1.18);
  return { svg: lines.map((l, i) => text(x, y + size + i * lh, l, size, opts)).join(''), bottom: y + size + (lines.length - 1) * lh + Math.round(size * 0.35) };
}

function bar(x: number, y: number, w: number, stats: Pick<CastStats, 'alive' | 'dead' | 'unknown'>) {
  const total = stats.alive + stats.dead + stats.unknown || 1;
  let at = x;
  const seg = (n: number, color: string) => {
    if (!n) return '';
    const sw = (n / total) * w;
    const r = `<rect x="${at}" y="${y}" width="${sw}" height="22" fill="${color}"/>`;
    at += sw;
    return r;
  };
  return `<clipPath id="bar"><rect x="${x}" y="${y}" width="${w}" height="22" rx="11"/></clipPath><g clip-path="url(#bar)"><rect x="${x}" y="${y}" width="${w}" height="22" fill="${COLORS.unknown}"/>${seg(stats.alive, COLORS.alive)}${seg(stats.dead, COLORS.dead)}</g>`;
}

const photo = (src: string, x: number, y: number, w: number, h: number, r: number, id: string) =>
  `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath><image href="${src}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`;

/** The card background and brand line; `left` is where the text column starts. */
function frame(inner: string, left: number) {
  const host = esc(site.url.replace(/^https:\/\//, ''));
  const brand = `<text x="${left}" y="138" font-family="Open Sans" font-size="30" font-weight="700" fill="${COLORS.ink}">Cast<tspan fill="${COLORS.primary}">Casket</tspan><tspan font-weight="400" fill="${COLORS.muted}">  ${host}</tspan></text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}"><rect width="100%" height="100%" fill="${COLORS.canvas}"/><rect x="56" y="56" width="${OG_WIDTH - 112}" height="${OG_HEIGHT - 112}" rx="36" fill="${COLORS.surface}"/>${brand}${inner}</svg>`;
}

async function png(svg: string): Promise<Uint8Array> {
  await init();
  count('og');
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: OG_WIDTH },
    font: { fontBuffers: [new Uint8Array(regular), new Uint8Array(bold)], loadSystemFonts: false, defaultFontFamily: 'Open Sans' },
  });
  return r.render().asPng();
}

/* ---------- Cards ---------- */

const PHOTO = { x: 104, y: 104, w: 280, h: 422 };
const TEXT_RIGHT = OG_WIDTH - 104;

export interface TitleCard {
  title: string;
  /** e.g. "TV · 1994–2004 · 236 episodes". */
  line: string;
  poster: string | null;
  stats: CastStats;
  extra: string | null;
}

export async function titleImage(t: TitleCard): Promise<Uint8Array> {
  const poster = await dataUrl(t.poster);
  const x = poster ? PHOTO.x + PHOTO.w + 48 : 104;
  const w = TEXT_RIGHT - x;
  const size = fits(t.title, 64, 700, w) ? 64 : 52;
  const title = block(x, 166, wrap(t.title, size, 700, w, 2), size, { weight: 700 });
  const line = block(x, title.bottom, [t.line], 28, { color: COLORS.muted });
  const big = t.stats.percentDead === null ? 'No records yet' : `${t.stats.percentDead}% of the cast has died`;
  const counts = `${t.stats.alive} alive · ${t.stats.dead} dead${t.stats.unknown ? ` · ${t.stats.unknown} unknown` : ''}`;
  const inner = [
    poster ? photo(poster, PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h, 20, 'poster') : '',
    title.svg,
    line.svg,
    text(x, 420, wrap(big, 44, 700, w, 1)[0], 44, { weight: 700, color: toneColor(t.stats.tone) }),
    bar(x, 444, w, t.stats),
    text(x, 506, wrap(t.extra ? `${counts} · ${t.extra}` : counts, 26, 400, w, 1)[0], 26, { color: COLORS.muted }),
  ].join('');
  return png(frame(inner, x));
}

export interface PersonCard {
  name: string;
  status: 'alive' | 'dead' | 'unknown';
  /** e.g. "Alive, aged 78" or "Died Mar 3, 2024, aged 81". */
  line: string;
  photo: string | null;
  knownFor: string;
}

export async function personImage(p: PersonCard): Promise<Uint8Array> {
  const img = await dataUrl(p.photo);
  const x = img ? PHOTO.x + PHOTO.w + 48 : 104;
  const w = TEXT_RIGHT - x;
  const color = p.status === 'alive' ? COLORS.alive : p.status === 'dead' ? COLORS.dead : COLORS.muted;
  const verdict = p.status === 'alive' ? 'Still alive' : p.status === 'dead' ? 'Has died' : 'No records yet';
  const size = fits(p.name, 68, 700, w) ? 68 : 54;
  const name = block(x, 176, wrap(p.name, size, 700, w, 2), size, { weight: 700 });
  const inner = [
    img ? photo(img, PHOTO.x, PHOTO.y, PHOTO.w, PHOTO.h, 20, 'photo') : '',
    name.svg,
    `<circle cx="${x + 13}" cy="388" r="13" fill="${color}"/>`,
    text(x + 40, 404, verdict, 44, { weight: 700, color }),
    text(x, 456, wrap(p.line, 30, 400, w, 1)[0], 30),
    p.knownFor ? text(x, 500, wrap(`Known for ${p.knownFor}`, 24, 400, w, 1)[0], 24, { color: COLORS.muted }) : '',
  ].join('');
  return png(frame(inner, x));
}

export interface PicksCard {
  name: string;
  owner: string;
  headline: string;
  stats: CastStats;
  people: { photo: string | null; status: 'alive' | 'dead' | 'unknown' }[];
}

export async function picksImage(p: PicksCard): Promise<Uint8Array> {
  const faces = await Promise.all(p.people.slice(0, 10).map(async (x) => ({ ...x, src: await dataUrl(x.photo) })));
  const x = 104;
  const w = TEXT_RIGHT - x;
  const ring = (s: string) => (s === 'alive' ? COLORS.alive : s === 'dead' ? COLORS.dead : COLORS.unknown);
  const size = fits(p.name, 64, 700, w) ? 64 : 52;
  const D = 84;
  const row = faces
    .map((f, i) => {
      const fx = x + i * (D + 16);
      const [cx, cy] = [fx + D / 2, 324 + D / 2];
      const face = f.src ? photo(f.src, fx, 324, D, D, D / 2, `face${i}`) : `<circle cx="${cx}" cy="${cy}" r="${D / 2}" fill="${COLORS.unknown}"/>`;
      return `${face}<circle cx="${cx}" cy="${cy}" r="${D / 2 - 2.5}" fill="none" stroke="${ring(f.status)}" stroke-width="5"/>`;
    })
    .join('');
  const inner = [
    text(x, 196, wrap(`Picks by ${p.owner}`, 28, 400, w, 1)[0], 28, { color: COLORS.muted }),
    block(x, 206, wrap(p.name, size, 700, w, 1), size, { weight: 700 }).svg,
    row,
    text(x, 482, wrap(p.headline, 42, 700, w, 1)[0], 42, { weight: 700, color: toneColor(p.stats.tone) }),
    bar(x, 500, w, p.stats),
  ].join('');
  return png(frame(inner, x));
}

export interface ProfileCard {
  name: string;
  handle: string;
  avatar: string | null;
  headline: string;
  /** e.g. "An old soul · 62% of their favorites gone". */
  line: string;
  tone: CastStats['tone'];
  stats: Pick<CastStats, 'alive' | 'dead' | 'unknown'>;
  /** Posters of followed titles, then photos of followed people (portrait). */
  images: string[];
}

export async function profileImage(p: ProfileCard): Promise<Uint8Array> {
  const [avatar, ...thumbs] = await Promise.all([dataUrl(p.avatar), ...p.images.slice(0, 11).map((u) => dataUrl(u))]);
  const x = 104;
  const w = TEXT_RIGHT - x;
  const A = 128;
  const headW = avatar ? w - A - 32 : w;
  const by = text(x, 196, wrap(`${p.name} · @${p.handle}`, 28, 400, headW, 1)[0], 28, { color: COLORS.muted });
  const head = block(x, 206, wrap(p.headline, 50, 700, headW, 2), 50, { weight: 700, color: toneColor(p.tone) });
  const TW = 62;
  const TH = 93;
  const ty = Math.max(head.bottom + 14, 352);
  const row = thumbs
    .filter((t): t is string => !!t)
    .slice(0, Math.floor((w + 12) / (TW + 12)))
    .map((src, i) => photo(src, x + i * (TW + 12), ty, TW, TH, 10, `thumb${i}`))
    .join('');
  const inner = [
    avatar ? photo(avatar, TEXT_RIGHT - A, 96, A, A, A / 2, 'avatar') : '',
    by,
    head.svg,
    row,
    text(x, 488, wrap(p.line, 28, 700, w, 1)[0], 28, { weight: 700 }),
    bar(x, 506, w, p.stats),
  ].join('');
  return png(frame(inner, x));
}

export interface YearCard {
  year: number;
  /** e.g. "1,706 people so far". */
  line: string;
  /** Best known first. */
  people: { name: string; photo: string | null }[];
}

/** A year in review (/og/deaths/2026.png): the year, how many died and the best-known faces. */
export async function yearImage(y: YearCard): Promise<Uint8Array> {
  const x = 104;
  const w = TEXT_RIGHT - x;
  const W = 116;
  const H = 174;
  const faces = (await Promise.all(y.people.slice(0, 12).map((p) => dataUrl(p.photo)))).filter((f): f is string => !!f).slice(0, Math.floor((w + 14) / (W + 14)));
  const inner = [
    text(x, 226, `${y.year} in review`, 68, { weight: 700 }),
    text(x, 274, wrap(y.line, 30, 400, w, 1)[0], 30, { color: COLORS.muted }),
    ...faces.map((src, i) => photo(src, x + i * (W + 14), 306, W, H, 14, `face${i}`)),
    text(x, 520, wrap(y.people.slice(0, 4).map((p) => p.name).join(', '), 26, 700, w, 1)[0] ?? '', 26, { weight: 700, color: COLORS.dead }),
  ].join('');
  return png(frame(inner, x));
}

/** The site-wide card (/og/site/default.png): name, question and tagline. */
export async function siteImage(): Promise<Uint8Array> {
  const x = 104;
  const w = TEXT_RIGHT - x;
  const heading = block(x, 166, wrap(site.home.heading, 64, 700, w, 2), 64, { weight: 700 });
  const tagline = block(x, heading.bottom + 16, wrap(site.tagline, 30, 400, w, 3), 30, { color: COLORS.muted });
  const inner = [heading.svg, tagline.svg, bar(x, 500, w, { alive: 3, dead: 2, unknown: 0 })].join('');
  return png(frame(inner, x));
}
