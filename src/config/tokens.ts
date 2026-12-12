/**
 * Design tokens: the site's look as data, for the Android app and anything
 * else that isn't this website. Served at /styleguide.json (src/pages/styleguide.json.ts);
 * the guide is docs/mobile/style-guide.md, the Compose theme docs/mobile/CastCasketTheme.kt.
 *
 * Brand colors come from site.colors. Status colors and radii mirror
 * src/styles/global.css (tests/extras.spec.ts checks they match). Derived
 * colors (muted, line, primarySoft, the soft status fills) are what
 * global.css's color-mix() gives, flattened to hex so apps don't need oklab.
 * Change global.css or site.ts, then update this file.
 */
import { site } from './site';

export const tokens = {
  version: 1,
  name: site.name,
  colors: {
    light: {
      primary: site.colors.light.primary,
      onPrimary: site.colors.light.primaryForeground,
      /** Primary at 12% on canvas: selected chips, hover fills, tags. */
      primarySoft: '#eadbd5',
      canvas: site.colors.light.canvas,
      surface: site.colors.light.surface,
      ink: site.colors.light.ink,
      /** Ink 62% on canvas: secondary text, captions, the "unknown" status. */
      muted: '#686364',
      /** Ink 12% on canvas: borders, dividers, card outlines. */
      line: '#d9d5d2',
      alive: '#12804e',
      dead: '#6e4a86',
      unknown: '#686364',
      /** 12% status fills on surface, for badges and chips. */
      aliveSoft: '#e5efe8',
      deadSoft: '#ede8f0',
      unknownSoft: '#ebeaea',
      /** Unknown segment of the status bar (ink 20%) and the empty track (ink 10%). */
      unknownBar: '#cdcbcc',
      track: '#e6e5e5',
      success: '#13804f',
      warning: '#b45309',
      danger: '#c0362c',
      onDanger: '#ffffff',
      /** Shadow tint, as RGB. */
      shadow: '#1d1820',
    },
    dark: {
      primary: site.colors.dark.primary,
      onPrimary: site.colors.dark.primaryForeground,
      primarySoft: '#291e1f',
      canvas: site.colors.dark.canvas,
      surface: site.colors.dark.surface,
      ink: site.colors.dark.ink,
      muted: '#938e8e',
      line: '#292629',
      alive: '#5ccf8f',
      dead: '#c3a3dc',
      unknown: '#938e8e',
      aliveSoft: '#282d2a',
      deadSoft: '#302831',
      unknownSoft: '#2d282b',
      unknownBar: '#433d40',
      track: '#302b2f',
      success: '#5ccf8f',
      warning: '#f5a524',
      danger: '#ff7b6e',
      onDanger: '#1c1416',
      shadow: '#000000',
    },
  },
  /**
   * Per-title accent (src/lib/accent.ts): movie, show and person pages take
   * the dominant saturated hue of their poster or photo and replace primary
   * with it. Gray images keep the brand primary.
   */
  accent: {
    light: { saturation: [35, 75], lightness: 34, onAccent: '#ffffff' },
    dark: { saturation: [35, 75], lightness: 72, onAccent: '#161218' },
    minSaturation: 0.25,
    lightnessRange: [0.12, 0.9],
  },
  typography: {
    family: 'Open Sans',
    note: 'Open Sans everywhere (variable font, weights 400-700). Headings are bold with -0.02em letter spacing.',
    /** Sizes and line heights in px (1rem = 16px; use sp on Android). */
    styles: {
      display: { size: 48, lineHeight: 52, weight: 700, letterSpacing: -0.02, use: 'Home hero' },
      headline1: { size: 36, lineHeight: 40, weight: 700, letterSpacing: -0.02, use: 'Percent dead, big numbers' },
      headline2: { size: 30, lineHeight: 36, weight: 700, letterSpacing: -0.02, use: 'Page titles' },
      headline3: { size: 24, lineHeight: 32, weight: 700, letterSpacing: -0.02, use: 'Verdict, section titles' },
      title: { size: 20, lineHeight: 28, weight: 700, letterSpacing: -0.02, use: 'Card titles' },
      titleSmall: { size: 18, lineHeight: 28, weight: 700, letterSpacing: -0.02, use: 'Logo wordmark, small headings' },
      body: { size: 16, lineHeight: 24, weight: 400, letterSpacing: 0, use: 'Body text' },
      bodySmall: { size: 14, lineHeight: 20, weight: 400, letterSpacing: 0, use: 'Most UI text, cast details' },
      caption: { size: 12, lineHeight: 16, weight: 400, letterSpacing: 0, use: 'Meta lines, links row' },
      name: { size: 16, lineHeight: 22, weight: 600, letterSpacing: 0, use: 'Cast member name' },
      button: { size: 14, lineHeight: 20, weight: 600, letterSpacing: 0, use: 'Buttons' },
      overline: { size: 12, lineHeight: 16, weight: 600, letterSpacing: 0.05, uppercase: true, use: 'Section labels ("The verdict", "Gone")' },
      badge: { size: 11, lineHeight: 14, weight: 600, letterSpacing: 0.025, uppercase: true, use: 'Alive / Dead / Unknown badge' },
    },
  },
  /** 4px grid. Names are Tailwind steps. */
  spacing: { '0.5': 2, '1': 4, '1.5': 6, '2': 8, '3': 12, '4': 16, '5': 20, '6': 24, '8': 32, '10': 40, '12': 48, '16': 64 },
  layout: { gutter: 16, cardPadding: 20, castCardPadding: 12, maxContentWidth: 1152, minTouchTarget: 44 },
  /**
   * Text on cards in grids and lists: most lines shown (then "…") and the
   * character cap behind it. The API sends full text; cut it on the device.
   */
  cardText: site.cardText,
  /** Corner radii in px, mirroring global.css. */
  radius: {
    badge: 5,
    chip: 8,
    button: 10,
    input: 12,
    card: 16,
    full: 9999,
    note: 'Crisp, not pill-shaped: cards 16, inputs and inner panels 12, buttons 10, chips and photos 8, badges 5. Only dots, avatars, legend chips and the status bar are fully round.',
  },
  shadow: {
    soft: '0 1px 2px rgb(shadow / 0.05), 0 8px 24px -8px rgb(shadow / 0.1)',
    lift: '0 2px 4px rgb(shadow / 0.06), 0 18px 40px -12px rgb(shadow / 0.2)',
    android: { soft: 1, lift: 6, note: 'Elevation in dp. In dark mode rely on the surface color, not shadows.' },
  },
  status: {
    alive: { label: 'Alive', color: 'alive', rule: 'Birth date, no death date, age 105 or under' },
    dead: { label: 'Dead', color: 'dead', mark: '†', photo: 'grayscale 85%, sepia 15%', rule: 'Death date on record' },
    unknown: { label: 'Unknown', color: 'unknown', rule: 'Anything else; left out of percentages' },
    order: ['alive', 'dead', 'unknown'],
  },
  logo: {
    viewBox: '0 0 32 32',
    tileRadius: 7,
    casketPath: 'M12 5h8l4 7-3 15H11L8 12z',
    crossPath: 'M16 10v9M13 13h6',
    strokeWidth: 2,
    tile: 'primary',
    stroke: 'onPrimary',
    wordmark: { text: ['Cast', 'Casket'], colors: ['ink', 'primary'], weight: 700 },
    files: { svg: '/favicon.svg', png120: '/castcasket-logo-120.png' },
  },
} as const;
