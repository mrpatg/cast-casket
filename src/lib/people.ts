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
 * age of at most MAX_PLAUSIBLE_AGE; anything less certain is "unknown". Death
 * dates in the future are ignored, and dates are never shown as more exact than
 * the record is (lifeOf()).
 */
import { waitUntil } from 'cloudflare:workers';
import { site } from '../config/site';
import { edgeGet, edgePut, getManyAged, setMany } from './cache';
import { tmdb, UpstreamError, type TmdbPerson } from './tmdb';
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
/** The oldest anyone is known to have lived; an older age at death means a wrong date. */
const MAX_AGE_AT_DEATH = 122;

/** The latest death date to believe (YYYY-MM-DD): tomorrow in UTC, as it's already tomorrow in some places. */
export const latestPlausibleDeath = (today = new Date()) => new Date(today.getTime() + 86400 * 1000).toISOString().slice(0, 10);

/** Is a death on record? A date in the future (TMDB has a few, up to 2069) is a mistake, not a death. */
const hasDied = (r: PersonRecord, today = new Date()) => r.died !== null && r.died <= latestPlausibleDeath(today);

/** TMDB has no precision: a date only known to the year is entered as January 1. */
const precisionOf = (r: PersonRecord, date: string, p: Precision | null): Precision | null =>
  r.source === 'tmdb' && p === 'day' && date.endsWith('-01-01') ? 'year' : p;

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
  const dead = hasDied(r, today);
  // No precision: Wikidata only knows the decade or century ("20th century" comes as 2000-01-01), so there's no date to show.
  const bornPrecision = r.born ? precisionOf(r, r.born, r.bornPrecision) : null;
  const diedPrecision = dead ? precisionOf(r, r.died!, r.diedPrecision) : null;
  const born = bornPrecision ? r.born : null;
  const died = diedPrecision ? r.died : null;
  const precisions = { bornPrecision, diedPrecision };
  const approximate = (bornPrecision !== null && bornPrecision !== 'day') || (diedPrecision !== null && diedPrecision !== 'day');
  if (dead) {
    const age = born && died ? yearsBetween(born, new Date(`${died}T00:00:00Z`)) : null;
    // Under 1 or over the record is a wrong date, not an age.
    return { status: 'dead', born, died, age: age !== null && age >= 1 && age <= MAX_AGE_AT_DEATH ? age : null, approximate, ...precisions };
  }
  if (born) {
    const age = yearsBetween(born, today);
    if (age >= 0 && age <= MAX_PLAUSIBLE_AGE) return { status: 'alive', born, died: null, age, approximate, ...precisions };
    return { status: 'unknown', born, died: null, age: null, approximate, ...precisions };
  }
  return { status: 'unknown', born: null, died: null, age: null, approximate, ...precisions };
}

const ttlFor = (r: PersonRecord) => (hasDied(r) ? site.cache.personDead : site.cache.personAlive);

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
  /** Ask about everyone again and keep nothing in the cache; throws when Wikidata doesn't answer. */
  fresh?: boolean;
  /** Give up on Wikidata after this many ms; its answer is still kept when it comes. Default: wait for it. */
  waitMs?: number;
}

export const fromWikidata = (w: WikidataPerson): PersonRecord => ({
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
export async function personRecords(ids: number[], warnings: string[], { edgeKey, reuse = false, fresh = false, waitMs }: LookupOptions = {}): Promise<Map<number, PersonRecord>> {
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
  const saved = fresh ? new Map<string, { value: PersonRecord; expiresAt: number }>() : await getManyAged<PersonRecord>(unread.map((id) => `person:${id}`), site.cache.personKeep);
  const expired = new Map<number, PersonRecord>();
  for (const id of unread) {
    const hit = saved.get(`person:${id}`);
    if (!hit) continue;
    if (hit.expiresAt > t || hasDied(hit.value) || (reuse && hit.expiresAt > t - site.cache.personReuse)) records.set(id, hit.value);
    else expired.set(id, hit.value);
  }
  const missing = unique.filter((id) => !records.has(id));
  if (!missing.length) return records;

  const keep = async (found: Map<number, PersonRecord>): Promise<void> => {
    if (!found.size || fresh) return;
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
    if (fresh) throw err;
    late = true;
    for (const [id, r] of expired) records.set(id, r);
    notInWikidata = missing.filter((id) => !expired.has(id));
    if (notInWikidata.length) warnings.push("Wikidata couldn't be reached, so some alive/dead details may be missing. Try again in a minute.");
  }

  // TMDB fallback for the top-billed people Wikidata doesn't know (ids are in billing order).
  const fallback = notInWikidata.slice(0, site.maxPersonFallbacks);
  const results = await Promise.allSettled(fallback.map((id) => tmdb<TmdbPerson>(`/person/${id}`, { append_to_response: 'external_ids' })));
  let unanswered = 0;
  results.forEach((res, i) => {
    const id = fallback[i];
    if (res.status !== 'fulfilled') {
      if (!(res.reason instanceof UpstreamError && res.reason.status === 404)) unanswered++;
      return;
    }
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
  if (unanswered && !late) warnings.push("TMDB couldn't be reached, so some alive/dead details may be missing. Try again in a minute.");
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
