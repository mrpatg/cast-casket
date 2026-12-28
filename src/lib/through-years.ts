/**
 * "The cast through the years" on movie and show pages: how old everyone was
 * when it came out, how many were still alive 10, 25 and 50 years on, when
 * half were gone and who died first. Worked out from the dates the page
 * already has, so it costs no lookups.
 *
 * Only people on record as alive, or dead with a date, who were born by the
 * release and hadn't died before it are counted. Survivors are counted at the
 * end of a finished year, so a death known only to the year is never guessed.
 */
import { site } from '../config/site';
import { onDate } from './format';
import type { CastMember, TitlePage } from './titles';

export interface AgeThen {
  id: number;
  name: string;
  character: string;
  /** Age on the release date (shows: the premiere). */
  ageThen: number;
  /** The birth date is known only to the month or year, so the age can be a year off. */
  approximate: boolean;
}

export interface ThroughYears {
  /** Year it came out (shows: premiered). */
  year: number;
  /** Cast members counted: born by the release, not dead before it, and alive or with a date of death. */
  counted: number;
  /** Average age at the release and the ages it's drawn from; null with too few exact birth dates. */
  averageAge: number | null;
  youngest: AgeThen | null;
  oldest: AgeThen | null;
  /** How many of those counted were still alive at the end of the year 10, 25, 50 and 75 years on. */
  milestones: { years: number; year: number; alive: number }[];
  /** The first year by whose end at least half of those counted had died. */
  halfGoneYear: number | null;
  /** The first of those counted to die, when the dates are exact enough to tell. */
  firstDeath: { id: number; name: string; died: string; diedPrecision: 'day' | 'month' | 'year' | null; age: number | null } | null;
  /** The top-billed cast's ages then, in billing order (up to site.throughYears.people). */
  people: AgeThen[];
}

const MILESTONES = [10, 25, 50, 75];
const yearIn = (date: string) => Number(date.slice(0, 4));

/** Full years from one ISO date to another. */
const ageOn = (born: string, on: string) => yearIn(on) - yearIn(born) - (on.slice(5) < born.slice(5) ? 1 : 0);

/** Died before the release. A date known only to the month or year counts only when that whole month or year is earlier. */
const diedBefore = (c: CastMember, released: string) => {
  if (!c.died) return false;
  const length = c.diedPrecision === 'day' ? 10 : c.diedPrecision === 'month' ? 7 : 4;
  return c.died.slice(0, length) < released.slice(0, length);
};

/** The people the numbers are about (see the top of this file). */
export function countedCast(cast: CastMember[], released: string): CastMember[] {
  return cast.filter((c) => (c.status === 'alive' || (c.status === 'dead' && c.died)) && !(c.born && c.born > released) && !diedBefore(c, released));
}

/** Null for seasons and episodes, recent releases, and casts with too few dates on record. */
export function throughYears(page: Pick<TitlePage, 'kind' | 'released' | 'cast'>, now = new Date()): ThroughYears | null {
  const { released } = page;
  if ((page.kind !== 'movie' && page.kind !== 'tv') || !released || !/^\d{4}-\d\d-\d\d$/.test(released)) return null;
  const { minCounted, minYears, people: maxPeople } = site.throughYears;
  const year = yearIn(released);
  const lastFullYear = now.getUTCFullYear() - 1;
  const counted = countedCast(page.cast, released);
  if (counted.length < minCounted || ageOn(released, now.toISOString().slice(0, 10)) < minYears) return null;

  const aged = counted
    .filter((c) => c.born)
    .map((c) => ({ id: c.id, name: c.name, character: c.character, ageThen: ageOn(c.born!, released), approximate: c.bornPrecision !== 'day' }));
  const exact = aged.filter((a) => !a.approximate).sort((a, b) => a.ageThen - b.ageThen);
  const enough = exact.length >= minCounted;

  const aliveAtEndOf = (y: number) => counted.filter((c) => !c.died || yearIn(c.died) > y).length;
  let halfGoneYear: number | null = null;
  for (let y = year; y <= lastFullYear && halfGoneYear === null; y++) if (aliveAtEndOf(y) * 2 <= counted.length) halfGoneYear = y;

  // The earliest date only names the first to die if nobody else's could be earlier.
  const deaths = counted.filter((c) => c.died).sort((a, b) => (a.died! < b.died! ? -1 : 1));
  const [first, second] = deaths;
  const sure = first && (!second || yearIn(second.died!) > yearIn(first.died!) || (first.diedPrecision === 'day' && deaths.every((d) => d === first || yearIn(d.died!) > yearIn(first.died!) || (d.diedPrecision === 'day' && d.died! > first.died!))));

  return {
    year,
    counted: counted.length,
    averageAge: enough ? Math.round(exact.reduce((n, a) => n + a.ageThen, 0) / exact.length) : null,
    youngest: enough ? exact[0] : null,
    oldest: enough ? exact[exact.length - 1] : null,
    milestones: MILESTONES.map((n) => ({ years: n, year: year + n, alive: aliveAtEndOf(year + n) })).filter((m) => m.year <= lastFullYear),
    halfGoneYear,
    firstDeath: sure ? { id: first.id, name: first.name, died: first.died!, diedPrecision: first.diedPrecision, age: first.age } : null,
    people: aged.slice(0, maxPeople),
  };
}

const listed = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
const ageWords = (n: number) => (n < 1 ? 'under a year old' : `${n}`);

/** The facts as sentences, for the page and its text version. */
export function throughYearsText(t: ThroughYears, page: Pick<TitlePage, 'kind' | 'title'>): string[] {
  const out: string[] = [];
  const cameOut = page.kind === 'tv' ? 'premiered' : 'came out';
  if (t.averageAge !== null && t.youngest && t.oldest) {
    out.push(
      `When ${page.title} ${cameOut} in ${t.year}, the average age of the cast was ${t.averageAge}. The youngest was ${t.youngest.name}, ${ageWords(t.youngest.ageThen)}, and the oldest was ${t.oldest.name}, ${ageWords(t.oldest.ageThen)}.`,
    );
  }
  if (t.milestones.length) {
    const all = t.milestones.every((m) => m.alive === t.counted);
    const marks = t.milestones.map((m, i) => `${m.alive === 0 ? 'none' : m.alive === t.counted ? 'all' : m.alive}${i === 0 ? ' were still alive' : ''} at the end of ${m.year}`);
    out.push(
      all
        ? `All ${t.counted} cast members with dates on record were still alive at the end of ${t.milestones[t.milestones.length - 1].year}, ${t.milestones[t.milestones.length - 1].years} years on.`
        : `Of the ${t.counted} cast members with dates on record, ${listed(marks)}.`,
    );
  }
  if (t.firstDeath) out.push(`The first of the cast to die after it ${cameOut} was ${t.firstDeath.name}, ${onDate(t.firstDeath.died, t.firstDeath.diedPrecision)}${t.firstDeath.age !== null ? ` at ${t.firstDeath.age}` : ''}.`);
  if (t.halfGoneYear !== null) out.push(`By the end of ${t.halfGoneYear}, at least half of the cast members with dates on record had died.`);
  return out;
}
