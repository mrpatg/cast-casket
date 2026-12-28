/**
 * Which kinds of pages requests go to, and which of them cause TMDB and
 * Wikidata lookups, for the owner's usage report (traffic.paths). Cloudflare's
 * free analytics don't show paths, and requests it blocks or challenges never
 * get here, so this is what gets through.
 *
 * Counted through count() (src/lib/usage.ts) as "path:<kind>:<what>" per UTC
 * day, one request or lookup in `site.pathSample` standing for all of them, so
 * it costs few written rows. Kinds are a fixed list: a made-up URL can't add
 * one. Nothing about the visitor is kept beyond bot or browser.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { BOT } from './community';
import { count } from './usage';

const PAGES = ['movie', 'tv', 'person', 'search', 'lists', 'deaths', 'collections', 'blog', 'picks', 'u', 'widgets', 'embed', 'badge', 'og', 'account', 'admin'];
const API = ['movie', 'tv', 'person', 'people', 'search', 'lists', 'deaths', 'collections', 'posts', 'genres', 'picks', 'users', 'me', 'admin', 'status', 'changelog'];

/** The kind of page a path is, e.g. "movie", "api-movie", "embed-json", "sitemap", "other". */
export function pathKind(pathname: string): string {
  if (pathname === '/') return 'home';
  const [first, second, third, fourth] = pathname.slice(1).split('/');
  if (first === 'api') {
    if (second === 'auth') return 'api-auth';
    if (second !== 'v1') return 'other';
    if (third === 'embed') return fourth ? 'embed-json' : 'embed-batch';
    return API.includes(third) ? `api-${third}` : 'other';
  }
  if (first === 'embed' && second === 'v1.js') return 'embed-script';
  if (first === 'sitemap.xml' || first === 'sitemaps') return 'sitemap';
  return PAGES.includes(first) ? first : 'other';
}

/** The kind of page being served, for the lookups it makes. */
const serving = new AsyncLocalStorage<string>();

function sampled(kind: string, what: 'browser' | 'bot' | 'tmdb' | 'wikidata'): void {
  const every = Number((env as { PATH_SAMPLE?: string }).PATH_SAMPLE) || site.pathSample;
  if (Math.random() * every < 1) count(`path:${kind}:${what}`, every);
}

/** Counts a request and runs it, so its lookups are counted under the same kind. */
export function countingPath<T>(request: Request, pathname: string, run: () => T): T {
  const kind = pathKind(pathname);
  sampled(kind, BOT.test(request.headers.get('user-agent') ?? '') ? 'bot' : 'browser');
  return serving.run(kind, run);
}

/** Counts a call to TMDB or Wikidata: the total, and under the page that made it ("jobs" for scheduled work). */
export function countLookup(what: 'tmdb' | 'wikidata'): void {
  count(what);
  sampled(serving.getStore() ?? 'jobs', what);
}
