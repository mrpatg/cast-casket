/**
 * Where visitors and accounts come from, for the owner's growth report
 * (/api/v1/admin/growth) and the central dashboard.
 *
 * On a visitor's first page view (no `cc_src` cookie), or any page view with
 * ?ref= or ?utm_source=, the middleware counts one arrival in `visit_day`
 * (day × source × landing page kind) and, the first time, sets `cc_src` to
 * "source|landing" for 30 days. Sign-up copies that cookie into
 * `signup_source`, so the report can say which channels bring accounts.
 *
 * No personal data: the cookie holds only the source and the page kind, and
 * the tables hold counts. Bots and link previews are skipped. Never throws.
 */
import { env, waitUntil } from 'cloudflare:workers';

export const SOURCE_COOKIE = 'cc_src';
const COOKIE_DAYS = 30;
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|discord|telegram|headless|lighthouse|curl|wget|python|httpclient/i;

export type Channel = 'search' | 'ai' | 'social' | 'community' | 'share' | 'campaign' | 'referral' | 'direct' | 'unknown';

/** Known referrers: host pattern → source name and channel. */
const KNOWN: { test: RegExp; source: string; channel: Channel }[] = [
  { test: /(^|\.)google\.[a-z.]+$/, source: 'google', channel: 'search' },
  { test: /(^|\.)bing\.com$/, source: 'bing', channel: 'search' },
  { test: /(^|\.)duckduckgo\.com$/, source: 'duckduckgo', channel: 'search' },
  { test: /(^|\.)yahoo\.[a-z.]+$/, source: 'yahoo', channel: 'search' },
  { test: /(^|\.)ecosia\.org$/, source: 'ecosia', channel: 'search' },
  { test: /(^|\.)search\.brave\.com$/, source: 'brave', channel: 'search' },
  { test: /(^|\.)yandex\.[a-z.]+$/, source: 'yandex', channel: 'search' },
  { test: /(^|\.)(chatgpt\.com|openai\.com)$/, source: 'chatgpt', channel: 'ai' },
  { test: /(^|\.)perplexity\.ai$/, source: 'perplexity', channel: 'ai' },
  { test: /(^|\.)(claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/, source: 'ai-assistant', channel: 'ai' },
  { test: /(^|\.)(reddit\.com|redd\.it)$/, source: 'reddit', channel: 'community' },
  { test: /(^|\.)news\.ycombinator\.com$/, source: 'hackernews', channel: 'community' },
  { test: /(^|\.)producthunt\.com$/, source: 'producthunt', channel: 'community' },
  { test: /(^|\.)letterboxd\.com$/, source: 'letterboxd', channel: 'community' },
  { test: /(^|\.)(facebook\.com|fb\.com|messenger\.com)$/, source: 'facebook', channel: 'social' },
  { test: /(^|\.)instagram\.com$/, source: 'instagram', channel: 'social' },
  { test: /(^|\.)(t\.co|x\.com|twitter\.com)$/, source: 'x', channel: 'social' },
  { test: /(^|\.)bsky\.app$/, source: 'bluesky', channel: 'social' },
  { test: /(^|\.)threads\.(net|com)$/, source: 'threads', channel: 'social' },
  { test: /(^|\.)tiktok\.com$/, source: 'tiktok', channel: 'social' },
  { test: /(^|\.)(youtube\.com|youtu\.be)$/, source: 'youtube', channel: 'social' },
  { test: /(^|\.)(linkedin\.com|lnkd\.in)$/, source: 'linkedin', channel: 'social' },
  { test: /(^|\.)(mastodon\.social|mstdn\.social)$/, source: 'mastodon', channel: 'social' },
];

const BY_SOURCE = new Map(KNOWN.map((k) => [k.source, k.channel]));

/** Source names allowed in ?ref= and ?utm_source=: lowercase letters, digits and hyphens, up to 32. */
export function cleanSource(raw: string | null | undefined): string | null {
  const s = String(raw ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s || null;
}

/** Which channel a source belongs to (for grouping in the report). */
export function channelOf(source: string): Channel {
  if (source === 'share') return 'share';
  // Clicks on badges and widgets embedded on other sites (src/lib/embed.ts).
  if (source === 'embed') return 'referral';
  if (source === 'direct') return 'direct';
  if (source === 'unknown') return 'unknown';
  const known = BY_SOURCE.get(source);
  if (known) return known;
  if (source.startsWith('campaign-')) return 'campaign';
  return source.includes('.') ? 'referral' : 'campaign';
}

/** The kind of page someone landed on. */
export function landingOf(pathname: string): string {
  const first = pathname.split('/')[1] ?? '';
  if (first === '') return 'home';
  if (first === 'person' || first === 'movie' || first === 'tv' || first === 'search') return first;
  if (first === 'lists' || first === 'deaths') return 'list';
  if (first === 'picks') return 'picks';
  if (first === 'u') return 'profile';
  return 'other';
}

/**
 * The source of this arrival: ?ref= or ?utm_source= first (named sources
 * keep their name, anything else becomes "campaign-<name>"), then the
 * referrer's host (known sites by name, others by host), else "direct".
 * Null when the referrer is this site (moving between pages isn't an arrival).
 */
export function sourceOf(url: URL, referer: string | null): string | null {
  const tagged = cleanSource(url.searchParams.get('ref') ?? url.searchParams.get('utm_source'));
  if (tagged) return tagged === 'share' || tagged === 'embed' || BY_SOURCE.has(tagged) ? tagged : `campaign-${tagged}`.slice(0, 41);
  if (!referer) return 'direct';
  let host: string;
  try {
    host = new URL(referer).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 'direct';
  }
  if (!host) return 'direct';
  const self = new Set([url.hostname.replace(/^www\./, ''), ...String(env.SITE_HOSTS ?? '').split(',').map((h) => h.trim().replace(/^www\./, ''))].filter(Boolean));
  if (self.has(host)) return null;
  const known = KNOWN.find((k) => k.test.test(host));
  return known ? known.source : host.slice(0, 64);
}

/** Reads `cc_src` from a Cookie header: { source, landing } or null. */
export function readSourceCookie(cookieHeader: string | null | undefined): { source: string; landing: string } | null {
  const m = new RegExp(`(?:^|;\\s*)${SOURCE_COOKIE}=([^;]*)`).exec(cookieHeader ?? '');
  if (!m) return null;
  let raw: string;
  try {
    raw = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  const [source, landing] = raw.split('|');
  const s = source?.replace(/[^a-z0-9.-]/g, '').slice(0, 64);
  const l = landing?.replace(/[^a-z]/g, '').slice(0, 16);
  return s ? { source: s, landing: l || 'other' } : null;
}

function later(task: Promise<unknown>) {
  const safe = task.catch((err) => console.error('attribution write failed', err));
  try {
    waitUntil(safe);
  } catch {
    void safe;
  }
}

/**
 * Called by the middleware for every successful HTML page view. Counts an
 * arrival when there's no source cookie yet, or when the link is tagged
 * (?ref=, ?utm_source=), and sets the cookie the first time.
 */
export function trackArrival(request: Request, url: URL, response: Response): void {
  try {
    if (request.method !== 'GET' || response.status !== 200) return;
    if (!(response.headers.get('content-type') ?? '').includes('text/html')) return;
    if (BOT.test(request.headers.get('user-agent') ?? '')) return;
    const existing = readSourceCookie(request.headers.get('cookie'));
    const tagged = url.searchParams.has('ref') || url.searchParams.has('utm_source');
    if (existing && !tagged) return;
    const source = sourceOf(url, request.headers.get('referer'));
    if (!source) return;
    const landing = landingOf(url.pathname);
    later(
      env.DB.prepare('INSERT INTO visit_day (day, source, landing, visits) VALUES (?, ?, ?, 1) ON CONFLICT(day, source, landing) DO UPDATE SET visits = visits + 1')
        .bind(new Date().toISOString().slice(0, 10), source, landing)
        .run(),
    );
    if (!existing) {
      const secure = url.protocol === 'https:' ? '; Secure' : '';
      response.headers.append('set-cookie', `${SOURCE_COOKIE}=${encodeURIComponent(`${source}|${landing}`)}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; SameSite=Lax; HttpOnly${secure}`);
    }
  } catch (err) {
    // Read-only headers or a database problem: the page is served as it is.
    console.error('arrival tracking failed', err);
  }
}

/** Saves a new account's source (from the request that created it). Never throws. */
export async function recordSignupSource(userId: string, headers: Headers | null | undefined): Promise<void> {
  try {
    const src = readSourceCookie(headers?.get('cookie')) ?? { source: 'unknown', landing: 'other' };
    await env.DB.prepare('INSERT OR IGNORE INTO signup_source (user_id, source, landing, created_at) VALUES (?, ?, ?, ?)').bind(userId, src.source, src.landing, Date.now()).run();
  } catch (err) {
    console.error('signup source failed', err);
  }
}
