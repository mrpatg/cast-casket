import type { APIRoute } from 'astro';

/** Preview hosts (*.workers.dev) stay out of search engines; the API and search pages aren't crawled. */
export const GET: APIRoute = ({ url }) => {
  const body = url.hostname.endsWith('.workers.dev') ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /api/\nDisallow: /search\n';
  return new Response(body, { headers: { 'content-type': 'text/plain' } });
};
