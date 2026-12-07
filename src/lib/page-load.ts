/**
 * Runs a lookup for a page. On failure returns an error to show and the HTTP
 * status to answer with, instead of throwing.
 */
import { UpstreamError } from './tmdb';

export type Loaded<T> = { ok: true; data: T } | { ok: false; status: number; title: string; message: string };

export async function load<T>(fn: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) {
      return { ok: false, status: 404, title: 'Nothing here', message: "We couldn't find that title. It may have been removed from TMDB." };
    }
    console.error('Page lookup failed', err);
    const message = err instanceof UpstreamError ? err.message : 'Something went wrong looking that up. Please try again.';
    return { ok: false, status: err instanceof UpstreamError ? err.status : 500, title: 'Lookup failed', message };
  }
}
