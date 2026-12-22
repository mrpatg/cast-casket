/**
 * Alive or dead: works out each cast member's status, dates, links and photo.
 *
 * 1. D1 cache ("person:<tmdb id>"). Pages nobody asks for much (src/lib/demand.ts)
 *    keep what they look up in the edge cache instead, one entry per page.
 * 2. Wikidata, one batched query for everyone not cached (src/lib/wikidata.ts).
 * 3. TMDB person details for the top-billed people Wikidata doesn't know,
 *    up to site.maxPersonFallbacks per title, so a title costs a bounded
 *    number of requests. The rest stay "unknown" until a later visit.
 *
 * Someone counts as alive only with a known birth date, no death date and an
 * age of at most MAX_PLAUSIBLE_AGE; anything less certain is "unknown".
 */
import { site } from '../config/site';
import { edgeGet, edgePut, getMany, setMany } from './cache';
import { tmdb, type TmdbPerson } from './tmdb';
import { wikidataPeople, type Precision } from './wikidata';

export type LifeStatus = 'alive' | 'dead' | 'unknown';

/** What we know about a person; cached per TMDB id. */
export interface PersonRecord {
  born: string | null;
  bornPrecision: Precision | null;
  died: string | null;
  diedPrecision: Precision | null;
  wikidata: string | null;
  wikipedia: string | null;
  imdb: string | null;
  /** Wikimedia Commons photo, used when TMDB has none. */
  commonsImage: string | null;
  source: 'wikidata' | 'tmdb' | 'none';
}

export interface Life {
  status: LifeStatus;
  born: string | null;
  died: string | null;
  /** Age today, or age at death. Null when the dates aren't known. */
  age: number | null;
  /** True when a date is only known to the year or month, so the age may be off by one. */
  approximate: boolean;
  bornPrecision: Precision | null;
  diedPrecision: Precision | null;
}

export const MAX_PLAUSIBLE_AGE = 105;

const emptyRecord = (source: PersonRecord['source']): PersonRecord => ({
  born: null,
  bornPrecision: null,
  died: null,
  diedPrecision: null,
  wikidata: null,
  wikipedia: null,
  imdb: null,
  commonsImage: null,
  source,
});

function yearsBetween(from: string, to: Date): number {
  const [y, m, d] = from.split('-').map(Number);
  let age = to.getUTCFullYear() - y;
  if (to.getUTCMonth() + 1 < m || (to.getUTCMonth() + 1 === m && to.getUTCDate() < d)) age -= 1;
  return age;
}

export function lifeOf(r: PersonRecord | undefined, today = new Date()): Life {
  if (!r) return { status: 'unknown', born: null, died: null, age: null, approximate: false, bornPrecision: null, diedPrecision: null };
  const precisions = { bornPrecision: r.born ? r.bornPrecision : null, diedPrecision: r.died ? r.diedPrecision : null };
  const approximate = (r.bornPrecision !== null && r.bornPrecision !== 'day') || (r.diedPrecision !== null && r.diedPrecision !== 'day');
  if (r.died) {
    const age = r.born ? yearsBetween(r.born, new Date(`${r.died}T00:00:00Z`)) : null;
    return { status: 'dead', born: r.born, died: r.died, age: age !== null && age >= 0 ? age : null, approximate, ...precisions };
  }
  if (r.born) {
    const age = yearsBetween(r.born, today);
    if (age >= 0 && age <= MAX_PLAUSIBLE_AGE) return { status: 'alive', born: r.born, died: null, age, approximate, ...precisions };
    return { status: 'unknown', born: r.born, died: null, age: null, approximate, ...precisions };
  }
  return { status: 'unknown', born: null, died: null, age: null, approximate, ...precisions };
}

const ttlFor = (r: PersonRecord) => (r.died ? site.cache.personDead : site.cache.personAlive);

/** A page's people in the edge cache, all dropped at `until` (Unix seconds), a day after the first was looked up. */
interface EdgePeople {
  until: number;
  records: Record<number, PersonRecord>;
}

/**
 * Records for these TMDB person ids (in billing order). `warnings` collects
 * anything the visitor should know, e.g. Wikidata being down. What's looked up
 * is saved in D1, or with `edgeKey` (e.g. "movie:603") only in the edge cache,
 * as one entry for the whole page: a write per person would cost a billed row
 * each, and a cache call per person would run into the subrequest limit.
 */
export async function personRecords(ids: number[], warnings: string[], edgeKey?: string): Promise<Map<number, PersonRecord>> {
  const unique = [...new Set(ids)];
  const records = new Map<number, PersonRecord>();
  const t = Math.floor(Date.now() / 1000);
  let page: EdgePeople = { until: t + site.cache.personAlive, records: {} };
  if (edgeKey) {
    const kept = await edgeGet<EdgePeople>(`people:${edgeKey}`);
    if (kept && kept.until > t) page = kept;
    for (const id of unique) if (page.records[id]) records.set(id, page.records[id]);
  }
  const unread = unique.filter((id) => !records.has(id));
  const hits = await getMany<PersonRecord>(unread.map((id) => `person:${id}`));
  for (const id of unread) {
    const hit = hits.get(`person:${id}`);
    if (hit) records.set(id, hit);
  }
  const missing = unique.filter((id) => !records.has(id));
  if (!missing.length) return records;

  const found = new Map<number, PersonRecord>();
  let notInWikidata = missing;
  try {
    const known = await wikidataPeople(missing);
    for (const [id, w] of known) {
      const r: PersonRecord = {
        born: w.born,
        bornPrecision: w.bornPrecision,
        died: w.died,
        diedPrecision: w.diedPrecision,
        wikidata: w.qid || null,
        wikipedia: w.wikipedia,
        imdb: w.imdb,
        commonsImage: w.image,
        source: 'wikidata',
      };
      records.set(id, r);
      found.set(id, r);
    }
    notInWikidata = missing.filter((id) => !known.has(id));
  } catch (err) {
    console.error('Wikidata lookup failed', err);
    warnings.push("Wikidata couldn't be reached, so some alive/dead details may be missing. Try again in a minute.");
  }

  // TMDB fallback for the top-billed people Wikidata doesn't know (ids are in billing order).
  const fallback = notInWikidata.slice(0, site.maxPersonFallbacks);
  const results = await Promise.allSettled(fallback.map((id) => tmdb<TmdbPerson>(`/person/${id}`, { append_to_response: 'external_ids' })));
  results.forEach((res, i) => {
    const id = fallback[i];
    if (res.status !== 'fulfilled') return;
    const p = res.value;
    const r: PersonRecord = {
      ...emptyRecord(p.birthday || p.deathday ? 'tmdb' : 'none'),
      born: p.birthday || null,
      bornPrecision: p.birthday ? 'day' : null,
      died: p.deathday || null,
      diedPrecision: p.deathday ? 'day' : null,
      wikidata: p.external_ids?.wikidata_id || null,
      imdb: p.imdb_id || p.external_ids?.imdb_id || null,
    };
    records.set(id, r);
    found.set(id, r);
  });
  if (notInWikidata.length > fallback.length) {
    warnings.push(`${notInWikidata.length - fallback.length} lesser-billed cast members haven't been checked yet. Reload in a moment to check more.`);
  }

  if (edgeKey) {
    if (found.size) await edgePut(`people:${edgeKey}`, { until: page.until, records: { ...page.records, ...Object.fromEntries(found) } } satisfies EdgePeople, page.until - t);
  } else await setMany([...found].map(([id, r]) => ({ key: `person:${id}`, value: r, ttl: ttlFor(r) })));
  return records;
}
