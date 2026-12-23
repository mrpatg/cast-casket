/**
 * Wikidata: birth and death dates, Wikipedia article, IMDb id and a Commons
 * photo for many people at once, matched on their TMDB person id (P4985).
 * One SPARQL query per batch of up to 200 people. No key needed; Wikidata
 * asks for a descriptive User-Agent.
 */
import { env } from 'cloudflare:workers';
import { countLookup } from './paths';

export type Precision = 'day' | 'month' | 'year';

export interface WikidataPerson {
  qid: string;
  born: string | null;
  bornPrecision: Precision | null;
  died: string | null;
  diedPrecision: Precision | null;
  wikipedia: string | null;
  imdb: string | null;
  image: string | null;
}

const endpoint = () => String((env as { WIKIDATA_SPARQL_URL?: string }).WIKIDATA_SPARQL_URL || 'https://query.wikidata.org/sparql');
const USER_AGENT = 'CastCasket/2.0 (https://castcasket.com)';
const BATCH = 200;

/** Wikidata timePrecision: 9 year, 10 month, 11 day. */
function precision(p: string | undefined): Precision | null {
  if (!p) return null;
  const n = Number(p);
  return n >= 11 ? 'day' : n === 10 ? 'month' : n === 9 ? 'year' : null;
}

/** "1940-04-25T00:00:00Z" → "1940-04-25" (negative/odd values are dropped). */
function day(value: string | undefined): string | null {
  const m = value?.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function query(tmdbIds: number[]): string {
  return `SELECT ?tmdb ?item ?dob ?dobp ?dod ?dodp ?image ?imdb ?article WHERE {
  VALUES ?tmdb { ${tmdbIds.map((id) => `"${id}"`).join(' ')} }
  ?item wdt:P4985 ?tmdb .
  OPTIONAL { ?item p:P569 ?bs . ?bs a wikibase:BestRank ; psv:P569 [ wikibase:timeValue ?dob ; wikibase:timePrecision ?dobp ] . }
  OPTIONAL { ?item p:P570 ?ds . ?ds a wikibase:BestRank ; psv:P570 [ wikibase:timeValue ?dod ; wikibase:timePrecision ?dodp ] . }
  OPTIONAL { ?item wdt:P18 ?image . }
  OPTIONAL { ?item wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb, "nm")) }
  OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
}`;
}

interface Binding {
  [name: string]: { value: string } | undefined;
}

/**
 * Looks people up by TMDB id. Returns what was found; people Wikidata
 * doesn't know are simply absent. Throws if Wikidata can't be reached.
 */
export async function wikidataPeople(tmdbIds: number[]): Promise<Map<number, WikidataPerson>> {
  const found = new Map<number, WikidataPerson>();
  for (let i = 0; i < tmdbIds.length; i += BATCH) {
    const part = tmdbIds.slice(i, i + BATCH);
    countLookup('wikidata');
    const res = await fetch(endpoint(), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/sparql-results+json',
        'user-agent': USER_AGENT,
      },
      body: new URLSearchParams({ query: query(part) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
    const data = (await res.json()) as { results: { bindings: Binding[] } };
    for (const b of data.results.bindings) {
      const id = Number(b.tmdb?.value);
      if (!id) continue;
      const prev = found.get(id);
      // Several rows per person are possible (two photos, two IMDb ids): keep the first of each.
      found.set(id, {
        qid: prev?.qid ?? (b.item?.value.split('/').pop() || ''),
        born: prev?.born ?? day(b.dob?.value),
        bornPrecision: prev?.bornPrecision ?? (b.dob ? precision(b.dobp?.value) : null),
        died: prev?.died ?? day(b.dod?.value),
        diedPrecision: prev?.diedPrecision ?? (b.dod ? precision(b.dodp?.value) : null),
        wikipedia: prev?.wikipedia ?? b.article?.value ?? null,
        imdb: prev?.imdb ?? b.imdb?.value ?? null,
        image: prev?.image ?? (b.image ? commonsThumb(b.image.value) : null),
      });
    }
  }
  return found;
}

/** Commons "Special:FilePath" URL, sized as a thumbnail. */
function commonsThumb(url: string): string {
  return `${url.replace(/^http:/, 'https:')}?width=300`;
}

/** Wikipedia article for a title or person by Wikidata id, without a lookup (Wikidata redirects). */
export function wikipediaVia(qid: string | null | undefined): string | null {
  return qid && /^Q\d+$/.test(qid) ? `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/${qid}` : null;
}
