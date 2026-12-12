/**
 * The scheduled refresh (src/worker.ts): looks up a few popular titles that
 * aren't saved yet, re-checks the stalest saved ones and fills in genres
 * for titles saved before genres were kept.
 */
import { site } from '../config/site';
import { savedKeys, saveTitle, setGenres, stalestTitles, titlesMissingGenres } from './lists';
import { buildMovie, buildTv } from './titles';
import { tmdb, type TmdbMovie, type TmdbSearch, type TmdbTv } from './tmdb';

/** Popular titles to discover, rotating through top-rated pages over the day. */
async function candidates(): Promise<{ kind: 'movie' | 'tv'; id: number }[]> {
  const page = (Math.floor(Date.now() / (3600 * 1000)) % 25) + 1;
  const sources: [string, 'movie' | 'tv' | null][] = [
    ['/trending/all/day', null],
    ['/tv/top_rated', 'tv'],
    ['/movie/top_rated', 'movie'],
    ['/tv/popular', 'tv'],
  ];
  const out: { kind: 'movie' | 'tv'; id: number }[] = [];
  for (const [path, kind] of sources) {
    try {
      const data = await tmdb<TmdbSearch>(path, path.startsWith('/trending') ? {} : { page }, 60 * 60 * 6);
      for (const r of data.results) {
        const k = kind ?? (r.media_type === 'movie' || r.media_type === 'tv' ? r.media_type : null);
        if (k) out.push({ kind: k, id: r.id });
      }
    } catch (err) {
      console.error('refresh: candidate list failed', path, err);
    }
  }
  return out;
}

export async function refresh(newCount: number, staleCount: number): Promise<{ added: string[]; refreshed: string[] }> {
  const added: string[] = [];
  const refreshed: string[] = [];
  const run = async (kind: string, id: number, into: string[]) => {
    try {
      const page = kind === 'movie' ? await buildMovie(id) : await buildTv(id);
      await saveTitle(page, { force: true });
      into.push(`${kind}:${id}`);
    } catch (err) {
      console.error('refresh: lookup failed', kind, id, err);
    }
  };

  if (newCount > 0) {
    const list = await candidates();
    const seen = await savedKeys(list.map((c) => `${c.kind}:${c.id}`));
    const fresh = list.filter((c, i) => !seen.has(`${c.kind}:${c.id}`) && list.findIndex((o) => o.kind === c.kind && o.id === c.id) === i);
    for (const c of fresh.slice(0, newCount)) await run(c.kind, c.id, added);
  }
  if (staleCount > 0) {
    for (const t of await stalestTitles(site.refresh.staleAfter, staleCount)) await run(t.kind, t.tmdbId, refreshed);
  }
  try {
    for (const t of await titlesMissingGenres(site.refresh.genresPerRun)) {
      // Same TMDB request (and so the same cached response) as the title pages.
      const details =
        t.kind === 'movie'
          ? await tmdb<TmdbMovie>(`/movie/${t.tmdbId}`, { append_to_response: 'credits,external_ids' }, site.cache.title)
          : await tmdb<TmdbTv>(`/tv/${t.tmdbId}`, { append_to_response: 'aggregate_credits,external_ids' }, site.cache.title);
      await setGenres(t.kind, t.tmdbId, (details.genres ?? []).map((g) => g.id));
    }
  } catch (err) {
    console.error('refresh: genre backfill failed', err);
  }
  console.log(`refresh: added ${added.join(', ') || 'none'}; refreshed ${refreshed.join(', ') || 'none'}`);
  return { added, refreshed };
}
