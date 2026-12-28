/**
 * How well known each person on record as dead is, and the title they're best
 * known for (death.fame and death.known_for), for the year in review pages
 * (src/lib/years.ts). Saved titles don't say how popular they are, so this
 * asks TMDB for each person's credits once; the "best-known" job
 * (src/lib/jobs.ts) works through them a month of deaths at a time.
 *
 * A credit scores by how many people voted for the title on TMDB (square
 * root, so an older classic isn't buried by a recent blockbuster), less for
 * smaller parts: movies by billing, shows by number of episodes (a guest spot
 * in a hit counts for little, years on a show for nearly all of it). The best
 * credit is what they're known for; the best five added up are their fame.
 * Only the result is kept: after changing how credits score, raise
 * SCORING_VERSION so everyone is looked up again.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { latestPlausibleDeath } from './people';
import { tmdb, UpstreamError } from './tmdb';

/** What's kept in death.known_for. */
export interface KnownFor {
  kind: 'movie' | 'tv';
  id: number;
  title: string;
  year: number | null;
  role: string | null;
}

interface Credit {
  id: number;
  media_type: string;
  title?: string;
  name?: string;
  character?: string;
  release_date?: string;
  first_air_date?: string;
  vote_count?: number;
  /** Billing, from 0 (movies only). */
  order?: number;
  episode_count?: number;
}

/** Raise when score() or bestKnown() changes: the next hourly run starts the lookups over, newest first (queueBestKnown() in jobs.ts). */
export const SCORING_VERSION = 2;

/** Playing themselves (talk shows, documentaries, award nights) isn't what an actor is known for. */
const AS_SELF = /^(self|himself|herself|themselves)\b|archive footage/i;

const score = (c: Credit): number => {
  const votes = c.vote_count ?? 0;
  if (c.media_type === 'tv') {
    const episodes = c.episode_count ?? 1;
    return Math.sqrt(votes) * (episodes / (episodes + 20));
  }
  return Math.sqrt(votes) / (1 + ((c.order ?? 10) / 6) ** 1.5);
};

/** Works out fame and best-known title from TMDB credits. */
export function bestKnown(credits: Credit[]): { fame: number; knownFor: KnownFor | null } {
  const best = new Map<string, { c: Credit; s: number }>();
  for (const c of credits) {
    if ((c.media_type !== 'movie' && c.media_type !== 'tv') || AS_SELF.test(c.character ?? '') || !(c.title ?? c.name)) continue;
    const key = `${c.media_type}:${c.id}`;
    const s = score(c);
    if (s > (best.get(key)?.s ?? -1)) best.set(key, { c, s });
  }
  const ranked = [...best.values()].sort((a, b) => b.s - a.s);
  const top = ranked[0]?.c;
  if (!top) return { fame: 0, knownFor: null };
  const date = top.release_date || top.first_air_date;
  return {
    // Tenths, so people with little-known credits still sort; at least 1, as 0 means no acting credits.
    fame: Math.max(1, Math.round(ranked.slice(0, 5).reduce((n, x) => n + x.s, 0) * 10)),
    knownFor: { kind: top.media_type as 'movie' | 'tv', id: top.id, title: (top.title ?? top.name)!, year: date ? Number(date.slice(0, 4)) : null, role: top.character || null },
  };
}

/** Months ("2026-07") with deaths nobody has looked up yet, newest first. Reads only the index of missing ones. */
export async function monthsToLookUp(limit = 5000): Promise<string[]> {
  const { results } = await env.DB.prepare(
    'SELECT DISTINCT substr(died, 1, 7) AS m FROM death WHERE fame IS NULL AND died >= ? AND died <= ? ORDER BY m DESC LIMIT ?',
  )
    .bind(`${site.years.first}-01-01`, latestPlausibleDeath(), limit)
    .all<{ m: string }>();
  return results.map((r) => r.m);
}

/**
 * Looks up everyone still missing who died that month and returns how many
 * there were. People TMDB no longer has count as looked up. If any lookup
 * fails, the rest are still saved, then it throws: the next job tries those again.
 */
export async function lookUpMonth(month: string): Promise<number> {
  const { results } = await env.DB.prepare('SELECT person_id AS id FROM death WHERE fame IS NULL AND died >= ? AND died <= ? LIMIT 300')
    .bind(`${month}-01`, `${month}-31`)
    .all<{ id: number }>();
  const save = env.DB.prepare('UPDATE death SET fame = ?, known_for = ? WHERE person_id = ?');
  let failure: unknown = null;
  for (let i = 0; i < results.length; i += site.years.lookups) {
    const part = results.slice(i, i + site.years.lookups);
    const found = await Promise.allSettled(
      // Not kept in the edge cache (ttl 0): nothing else asks for these soon, and they're big.
      part.map(({ id }) => tmdb<{ combined_credits?: { cast?: Credit[] } }>(`/person/${id}`, { append_to_response: 'combined_credits' }, 0)),
    );
    const writes = found.flatMap((r, j) => {
      if (r.status === 'rejected' && !(r.reason instanceof UpstreamError && r.reason.status === 404)) {
        failure = r.reason;
        return [];
      }
      const { fame, knownFor } = bestKnown(r.status === 'fulfilled' ? (r.value.combined_credits?.cast ?? []) : []);
      return [save.bind(fame, knownFor && JSON.stringify(knownFor), part[j].id)];
    });
    if (writes.length) await env.DB.batch(writes);
    // TMDB is down or refusing: don't ask for the rest of the month too.
    if (!writes.length) break;
  }
  if (failure) throw failure;
  return results.length;
}
