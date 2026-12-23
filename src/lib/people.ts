/**
 * Alive or dead: works out each cast member's status, dates, links and photo.
 *
 * 1. D1 cache ("person:<tmdb id>"). Pages nobody asks for much (src/lib/demand.ts)
 *    keep what they look up in the edge cache instead, one entry per page, and
 *    use records that expired in the last week.
 * 2. Wikidata, one batched query for everyone not cached (src/lib/wikidata.ts).
 * 3. TMDB person details for the top-billed people Wikidata doesn't know,
 *    up to site.maxPersonFallbacks per title, so a title costs a bounded
 *    number of requests. The rest stay "unknown" until a later visit.
 *
 * Someone counts as alive only with a known birth date, no death date and an
 * age of at most MAX_PLAUSIBLE_AGE; anything less certain is "unknown".
 */
import { waitUntil } from 'cloudflare:workers';
import { site } from '../config/site';
import { edgeGet, edgePut, getManyAged, setMany } from './cache';
import { tmdb, type TmdbPerson } from './tmdb';
import { wikidataPeople, type Precision, type WikidataPerson } from './wikidata';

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

export interface LookupOptions {
  /** Keep what's looked up in the edge cache under this key (e.g. "movie:603") instead of D1. */
  edgeKey?: string;
  /** Use records that expired up to `site.cache.personReuse` ago without asking again. */
  reuse?: boolean;
  /** Give up on Wikidata after this many ms; its answer is still kept when it comes. Default: wait for it. */
  waitMs?: number;
}

const fromWikidata = (w: WikidataPerson): PersonRecord => ({
  born: w.born,
  bornPrecision: w.bornPrecision,
  died: w.died,
  diedPrecision: w.diedPrecision,
  wikidata: w.qid || null,
  wikipedia: w.wikipedia,
  imdb: w.imdb,
  commonsImage: w.image,
  source: 'wikidata',
});

/** The promise's result, or an error after `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Records for these TMDB person ids (in billing order). `warnings` collects
 * anything the visitor should know, e.g. Wikidata being down. What's looked up
 * is saved in D1, or with `edgeKey` only in the edge cache, as one entry for
 * the whole page: a new row per person would cost two billed rows each, and a
 * cache call per person would run into the subrequest limit. People who
 * already have a row in D1 are renewed there either way (one billed row), so
 * every page they're in can share it.
 *
 * Expired records are used for the dead (a death doesn't change), with
 * `reuse`, and for anyone Wikidata doesn't answer about.
 */
export async function personRecords(ids: number[], warnings: string[], { edgeKey, reuse = false, waitMs }: LookupOptions = {}): Promise<Map<number, PersonRecord>> {
  const unique = [...new Set(ids)];
  const records = new Map<number, PersonRecord>();
  const t = Math.floor(Date.now() / 1000);
  const edgePeople = async (): Promise<EdgePeople> => {
    const kept = edgeKey ? await edgeGet<EdgePeople>(`people:${edgeKey}`) : null;
    return kept && kept.until > t ? kept : { until: t + site.cache.personAlive, records: {} };
  };
  if (edgeKey) {
    const page = await edgePeople();
    for (const id of unique) if (page.records[id]) records.set(id, page.records[id]);
  }
  const unread = unique.filter((id) => !records.has(id));
  const saved = await getManyAged<PersonRecord>(unread.map((id) => `person:${id}`), site.cache.personKeep);
  const expired = new Map<number, PersonRecord>();
  for (const id of unread) {
    const hit = saved.get(`person:${id}`);
    if (!hit) continue;
    if (hit.expiresAt > t || hit.value.died || (reuse && hit.expiresAt > t - site.cache.personReuse)) records.set(id, hit.value);
    else expired.set(id, hit.value);
  }
  const missing = unique.filter((id) => !records.has(id));
  if (!missing.length) return records;

  const keep = async (found: Map<number, PersonRecord>): Promise<void> => {
    if (!found.size) return;
    const rows = [...found].filter(([id]) => !edgeKey || expired.has(id));
    await setMany(rows.map(([id, r]) => ({ key: `person:${id}`, value: r, ttl: ttlFor(r) })));
    if (!edgeKey) return;
    // Read again: another visit, or this one before Wikidata's late answer, may have added people.
    const page = await edgePeople();
    await edgePut(`people:${edgeKey}`, { until: page.until, records: { ...page.records, ...Object.fromEntries(found) } } satisfies EdgePeople, page.until - t);
  };

  const found = new Map<number, PersonRecord>();
  let notInWikidata = missing;
  let late = false;
  const asked = wikidataPeople(missing).then((known) => new Map([...known].map(([id, w]) => [id, fromWikidata(w)] as const)));
  try {
    const known = await (waitMs ? within(asked, waitMs) : asked);
    for (const [id, r] of known) {
      records.set(id, r);
      found.set(id, r);
    }
    notInWikidata = missing.filter((id) => !known.has(id));
  } catch (err) {
    console.error('Wikidata lookup failed', err);
    late = true;
    for (const [id, r] of expired) records.set(id, r);
    notInWikidata = missing.filter((id) => !expired.has(id));
    if (notInWikidata.length) warnings.push("Wikidata couldn't be reached, so some alive/dead details may be missing. Try again in a minute.");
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

  await keep(found);
  // Too slow for this visit, but keep the answer for the next one (after an outright failure this does nothing).
  if (late) later(asked.then(keep));
  return records;
}

/** Finishes after the response; a failure is already logged where it matters. */
function later(task: Promise<unknown>): void {
  const safe = task.catch(() => {});
  try {
    waitUntil(safe);
  } catch {
    // No request context (e.g. a script): it still runs.
  }
}
