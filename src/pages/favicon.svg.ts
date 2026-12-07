import type { APIRoute } from 'astro';
import { site } from '../config/site';

/** Favicon: a small casket outline on the brand color. */
export const prerender = true;

export const GET: APIRoute = () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="7" fill="${site.colors.light.primary}"/>
  <path d="M12 5h8l4 7-3 15H11L8 12z" fill="none" stroke="${site.colors.light.primaryForeground}" stroke-width="2" stroke-linejoin="round"/>
  <path d="M16 10v9M13 13h6" stroke="${site.colors.light.primaryForeground}" stroke-width="2" stroke-linecap="round"/>
</svg>`;
  return new Response(svg, { headers: { 'content-type': 'image/svg+xml' } });
};
