/**
 * Sends visitors on another of the site's custom domains (e.g. an old
 * "portal." subdomain or "www.") to the main one, keeping the path, so
 * search engines and people see one address. Set PRIMARY_HOST in
 * wrangler.jsonc; leave it empty to turn this off.
 *
 * Only GET and HEAD are redirected: forms and webhooks posted to an old
 * domain keep working. localhost and *.workers.dev (previews) are never
 * redirected because they aren't listed in SITE_HOSTS.
 */
export function canonicalRedirect(url: URL, method: string, primaryHost: string, customHosts: string[]): string | null {
  const primary = primaryHost.trim().toLowerCase();
  if (!primary || (method !== 'GET' && method !== 'HEAD')) return null;
  const host = url.hostname.toLowerCase();
  if (host === primary || !customHosts.map((h) => h.trim().toLowerCase()).includes(host)) return null;
  return `https://${primary}${url.pathname}${url.search}`;
}
