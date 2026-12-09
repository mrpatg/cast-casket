/**
 * Share image constants the page layout needs, kept apart from src/lib/og.ts
 * so pages don't pull in resvg.
 */
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
/** The site-wide card: link previews for pages without an image of their own. */
export const SITE_CARD = '/og/site/default.png';
/** TMDB backdrops (and episode stills) are 16:9; w1280 is 1280×720. */
export const BACKDROP_SIZE = { width: 1280, height: 720 };
