/**
 * A page accent color taken from a poster or photo, so each movie, show and
 * person page picks up its own colors. The image is shrunk to 12×18 pixels
 * with resvg (src/lib/og.ts), and the most common saturated hue wins. The
 * result is two shades of that hue, one readable on the light theme and
 * one on the dark theme. Kept in the edge cache for up to 180 days per image
 * (colors saved in D1 before Dec 22 2026 are still read); gray or
 * unreadable images give null (the site's own colors stay).
 */
import { Resvg } from '@resvg/resvg-wasm';
import { edgeCached, getOne } from './cache';
import { dataUrl, init } from './og';

export interface Accent {
  /** CSS colors for text/buttons on the light and dark themes. */
  light: string;
  dark: string;
  /** Hue 0–360, for anything else that wants it. */
  hue: number;
}

function hsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

/** Picks the accent from RGBA pixels. Exported for tests of the color logic. */
export function accentFromPixels(px: Uint8Array): Accent | null {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, x: 0, y: 0, s: 0 }));
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const [h, s, l] = hsl(px[i], px[i + 1], px[i + 2]);
    if (s < 0.25 || l < 0.12 || l > 0.9) continue;
    const w = s * (1 - Math.abs(l - 0.5));
    const b = bins[Math.floor(h / 15) % 24];
    b.weight += w;
    b.x += Math.cos((h * Math.PI) / 180) * w;
    b.y += Math.sin((h * Math.PI) / 180) * w;
    b.s += s * w;
  }
  const best = bins.reduce((a, b) => (b.weight > a.weight ? b : a));
  // Too little color (a mostly gray or black-and-white image): keep the site colors.
  if (best.weight < (px.length / 4) * 0.04) return null;
  const hue = Math.round(((Math.atan2(best.y, best.x) * 180) / Math.PI + 360) % 360);
  const sat = Math.round(Math.min(75, Math.max(35, (best.s / best.weight) * 100)));
  return { hue, light: `hsl(${hue} ${sat}% 34%)`, dark: `hsl(${hue} ${sat}% 72%)` };
}

async function compute(url: string): Promise<Accent | null> {
  const src = await dataUrl(url);
  if (!src) throw new Error('image unavailable');
  await init();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="18"><image href="${src}" width="12" height="18" preserveAspectRatio="none"/></svg>`;
  return accentFromPixels(new Resvg(svg).render().pixels);
}

/** The accent for an image URL, or null. Never throws; failures aren't cached. */
export async function accentFor(url: string | null | undefined): Promise<Accent | null> {
  if (!url) return null;
  try {
    const key = `accent:${url}`;
    // Wrapped so a gray image (null) is still cached.
    return (await edgeCached(key, 180 * 86400, async () => (await getOne<{ accent: Accent | null }>(key)) ?? { accent: await compute(url) })).accent;
  } catch {
    return null;
  }
}

/** Inline style for a themed wrapper (see .accented in global.css). */
export const accentStyle = (a: Accent | null) => (a ? `--accent-light:${a.light};--accent-dark:${a.dark}` : undefined);
