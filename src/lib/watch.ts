/**
 * Where to watch a movie or show, from TMDB's watch providers (data by
 * JustWatch, which must be credited wherever it's shown). One TMDB call per
 * title holds every country; it's cached like other title data, and the
 * country is picked afterwards. Never throws: no data just hides the strip.
 */
import { site } from '../config/site';
import { image, tmdb, UpstreamError, type TmdbWatchProvider, type TmdbWatchProviders } from './tmdb';

export interface WatchProvider {
  id: number;
  name: string;
  /** Square logo (TMDB w92). */
  logo: string | null;
}

export interface WatchInfo {
  /** Two-letter country code these providers are for, e.g. "US". */
  region: string;
  /** TMDB's "where to watch" page for this title and country. */
  link: string;
  /** Included with a subscription, free, or free with ads. */
  stream: WatchProvider[];
  rent: WatchProvider[];
  buy: WatchProvider[];
  /** Credit to show with the providers (required by TMDB/JustWatch). */
  attribution: 'JustWatch';
}

export const DEFAULT_REGION = 'US';

/** A usable two-letter country code, or the default (US). */
export function regionFrom(value: string | null | undefined): string {
  const v = String(value ?? '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(v) && v !== 'XX' && v !== 'T1' ? v : DEFAULT_REGION;
}

/** The visitor's country from Cloudflare (the CF-IPCountry header, else request.cf.country); US when unknown. */
export function regionOf(request: Request): string {
  const cf = (request as Request & { cf?: { country?: string } }).cf;
  return regionFrom(request.headers.get('cf-ipcountry') || cf?.country);
}

const list = (providers: (TmdbWatchProvider[] | undefined)[], skip = new Set<number>()): WatchProvider[] => {
  const seen = new Set(skip);
  return providers
    .flatMap((p) => p ?? [])
    .sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
    .filter((p) => (seen.has(p.provider_id) ? false : (seen.add(p.provider_id), true)))
    .slice(0, site.watch.maxPerGroup)
    .map((p) => ({ id: p.provider_id, name: p.provider_name, logo: image(p.logo_path, 'w92') }));
};

/** Providers for a movie or show in a country; null when there are none there or TMDB fails. */
export async function watchProviders(kind: 'movie' | 'tv', id: number, region: string): Promise<WatchInfo | null> {
  try {
    const data = await tmdb<TmdbWatchProviders>(`/${kind}/${id}/watch/providers`, {}, site.cache.title);
    const r = data.results?.[region];
    if (!r) return null;
    const stream = list([r.flatrate, r.free, r.ads]);
    const rent = list([r.rent]);
    // A service that both rents and sells shows once, under rent.
    const buy = list([r.buy], new Set(rent.map((p) => p.id)));
    if (!stream.length && !rent.length && !buy.length) return null;
    return { region, link: r.link || `https://www.themoviedb.org/${kind}/${id}/watch?locale=${region}`, stream, rent, buy, attribution: 'JustWatch' };
  } catch (err) {
    if (!(err instanceof UpstreamError && err.status === 404)) console.error('Watch providers lookup failed', kind, id, err);
    return null;
  }
}
