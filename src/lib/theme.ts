/**
 * Light and dark mode.
 *
 * Everyone follows their device's setting ("system") until they pick Light or
 * Dark with the switch in the header (src/components/ThemeSwitch.astro). The
 * choice is kept in a cookie for a year, per browser, so it works signed in
 * or out and needs no database. BaseLayout reads it while rendering and sets
 * `data-theme` on <html>, so the page never flashes the wrong colors.
 */
import type { AstroCookies } from 'astro';
import { site, type Palette } from '../config/site';

export const THEMES = ['system', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEMES)[number];
export const THEME_COOKIE = 'theme';

export const isThemeChoice = (v: unknown): v is ThemeChoice => typeof v === 'string' && (THEMES as readonly string[]).includes(v);

/** The visitor's saved choice, or "system". */
export function themeChoice(cookies: AstroCookies): ThemeChoice {
  const v = cookies.get(THEME_COOKIE)?.value;
  return isThemeChoice(v) ? v : 'system';
}

/** Remembers a choice ("system" forgets it). */
export function saveThemeChoice(cookies: AstroCookies, choice: ThemeChoice, secure: boolean) {
  if (choice === 'system') cookies.delete(THEME_COOKIE, { path: '/' });
  else cookies.set(THEME_COOKIE, choice, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true, secure });
}

const vars = (p: Palette) =>
  `--site-primary:${p.primary};--site-primary-foreground:${p.primaryForeground};--site-canvas:${p.canvas};--site-surface:${p.surface};--site-ink:${p.ink};`;

/**
 * CSS for the two palettes from site.colors: light by default, dark when
 * chosen or when the device prefers dark and nothing was chosen. Printing
 * always uses the light palette.
 */
export function themeCss(): string {
  const light = vars(site.colors.light);
  const dark = vars(site.colors.dark);
  return [
    `:root{${light}color-scheme:light}`,
    `:root[data-theme=dark]{${dark}color-scheme:dark}`,
    `@media (prefers-color-scheme: dark){:root:not([data-theme=light]){${dark}color-scheme:dark}}`,
    `@media print{:root,:root[data-theme=dark]{${light}color-scheme:light}}`,
  ].join('\n');
}
