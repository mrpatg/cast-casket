import type { APIRoute } from 'astro';
import { site } from '../config/site';

/** Blocked in Cloudflare (AI Crawl Control, Dec 2026) for their load on the site. Unblocked there? Move them to AI_CRAWLERS. */
const BLOCKED_CRAWLERS = ['GPTBot', 'PerplexityBot', 'Amazonbot'];

/** Other AI crawlers are welcome to the text but don't need share images or scripts (they get Markdown pages; /llms.txt). */
const AI_CRAWLERS = ['OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'Perplexity-User', 'CCBot', 'Bytespider', 'meta-externalagent', 'cohere-ai', 'DuckAssistBot', 'MistralAI-User'];

/** Preview hosts (*.workers.dev) stay out of search engines; the API, search and the embed page of each title aren't crawled. */
export const GET: APIRoute = ({ url }) => {
  const body = url.hostname.endsWith('.workers.dev')
    ? 'User-agent: *\nDisallow: /\n'
    : `User-agent: *\nDisallow: /api/\nDisallow: /widgets/\nDisallow: /search\n\n` +
      `# AI agents: movie, show and person pages come as a few KB of Markdown (add .md to any of them). See ${site.url}/llms.txt\n` +
      `${AI_CRAWLERS.map((a) => `User-agent: ${a}`).join('\n')}\nDisallow: /api/\nDisallow: /widgets/\nDisallow: /search\nDisallow: /og/\nDisallow: /_astro/\n\n` +
      `${BLOCKED_CRAWLERS.map((a) => `User-agent: ${a}`).join('\n')}\nDisallow: /\n\n` +
      `Sitemap: ${site.url}/sitemap.xml\n`;
  return new Response(body, { headers: { 'content-type': 'text/plain' } });
};
