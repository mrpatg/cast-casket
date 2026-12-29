/**
 * New deaths, caught daily: TMDB's feed of changed people is read a day at a
 * time by the "deaths" job (src/lib/jobs.ts). Everyone in it who is on record
 * here as alive (person_index) is asked about again, and whoever has died is
 * recorded in `death` at once. Their best-known saved titles are then looked
 * up again, so lists and tallies follow. Kept apart from the "changes" job,
 * whose long list of titles takes days to work through.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { savedKeys } from './lists';
import { lifeOf, personRecords } from './people';
import { tmdb, UpstreamError } from './tmdb';

interface ChangesPage {
  results: { id: number; adult: boolean | null }[];
  total_pages: number;
}

interface Details {
  profile_path: string | null;
  combined_credits?: { cast?: { id: number; media_type: string; vote_count?: number }[] };
}

const DAY_MS = 86400_000;
/** People asked about at once: personRecords() asks TMDB about at most site.maxPersonFallbacks of them that Wikidata doesn't know. */
const PEOPLE_PER_LOOKUP = 50;

export const dayAfter = (day: string, days = 1) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** One page of the people who changed that day (YYYY-MM-DD). */
export async function changedPeople(day: string, page: number): Promise<{ ids: number[]; pages: number }> {
  const data = await tmdb<ChangesPage>('/person/changes', { start_date: day, end_date: dayAfter(day), page }, 60 * 30);
  // TMDB serves at most 500 pages.
  return { ids: data.results.filter((r) => !r.adult).map((r) => r.id), pages: Math.min(data.total_pages, 500) };
}

/**
 * Asks again about those on record as alive and records every death, and drops
 * all these people's cached records. Returns how many were asked about, how many had died, and
 * the saved titles to look up again ("movie:603").
 */
export async function findNewDeaths(ids: number[]): Promise<{ checked: number; died: number; titles: string[] }> {
  const out = { checked: 0, died: 0, titles: [] as string[] };
  for (let i = 0; i < ids.length; i += PEOPLE_PER_LOOKUP) {
    const part = ids.slice(i, i + PEOPLE_PER_LOOKUP);
    const marks = part.map(() => '?').join(',');
    const { results: alive } = await env.DB.prepare(`SELECT person_id AS id, name FROM person_index WHERE status = 'alive' AND person_id IN (${marks})`)
      .bind(...part)
      .all<{ id: number; name: string }>();
    const records = await personRecords(
      alive.map((p) => p.id),
      [],
      { fresh: true },
    );
    // Only once Wikidata has answered: until then pages can still use what's on record.
    await env.DB.prepare(`DELETE FROM cache WHERE key IN (${marks})`)
      .bind(...part.map((id) => `person:${id}`))
      .run();
    out.checked += alive.length;
    for (const p of alive) {
      const r = records.get(p.id);
      const life = lifeOf(r);
      if (life.status !== 'dead') continue;
      const { photo, titles } = await photoAndTitles(p.id);
      const writes = [env.DB.prepare("UPDATE person_index SET status = 'dead' WHERE person_id = ?").bind(p.id)];
      if (life.died) {
        writes.push(
          env.DB.prepare(
            `INSERT INTO death (person_id, name, died, died_precision, age, photo, wikipedia, first_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(person_id) DO NOTHING`,
          ).bind(p.id, p.name, life.died, life.diedPrecision, life.age, photo, r?.wikipedia ?? null, Math.floor(Date.now() / 1000)),
        );
      }
      await env.DB.batch(writes);
      out.died++;
      out.titles.push(...titles);
    }
  }
  return out;
}

/** Their photo, and the saved titles most people know them from. */
async function photoAndTitles(id: number): Promise<{ photo: string | null; titles: string[] }> {
  try {
    const p = await tmdb<Details>(`/person/${id}`, { append_to_response: 'combined_credits' }, 0);
    const votes = new Map<string, number>();
    for (const c of p.combined_credits?.cast ?? []) if (c.media_type === 'movie' || c.media_type === 'tv') votes.set(`${c.media_type}:${c.id}`, c.vote_count ?? 0);
    const keys = [...votes].sort((a, b) => b[1] - a[1]).map(([key]) => key);
    const saved = await savedKeys(keys.slice(0, 90));
    return { photo: p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : null, titles: keys.filter((k) => saved.has(k)).slice(0, site.jobs.titlesPerDeath) };
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) return { photo: null, titles: [] };
    throw err;
  }
}
