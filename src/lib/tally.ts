/**
 * A signed-in user's tally: how many of the people they follow, the casts of
 * the movies and shows they follow, and their picks are alive or dead. It's
 * the score in the header menu and the strip at the top of the account page,
 * with the same numbers as the public profile (tallyFor in lib/profile.ts).
 *
 * Kept cheap: cached in D1 per user for `site.tally.ttl`, and dropped on
 * every follow or pick change (forgetTally in lib/tally-key.ts), so a page
 * view is one cache read. Titles nobody has saved yet are looked up only up
 * to `site.profile.titleLookups` per count (and saved for next time).
 */
import { site } from '../config/site';
import { getOne, setMany } from './cache';
import { tallyFor } from './profile';
import { tallyKey } from './tally-key';
import type { CastStats } from './titles';

export interface TallyCounts {
  alive: number;
  dead: number;
  unknown: number;
}

export interface MyTally {
  /** Everyone counted below (people, title casts, picks). */
  alive: number;
  dead: number;
  /** Share of those whose status is known that has died, 0–100; null with nothing counted. */
  percentDead: number | null;
  /** A fun one-liner for the score, e.g. "Classic taste". */
  label: string;
  tone: CastStats['tone'];
  /** People you follow. */
  people: TallyCounts & { count: number };
  /** Casts of the movies and shows you follow; `checked` of `count` have been counted so far. */
  titles: TallyCounts & { count: number; checked: number };
  /** Everyone in your pick lists. */
  picks: { lists: number; alive: number; dead: number };
  /** Per followed title ("movie:603"): its cast counts, when checked. */
  byTitle: Record<string, TallyCounts & { percentDead: number | null }>;
  /** When this was counted (ISO time). */
  checkedAt: string;
}

async function count(userId: string): Promise<MyTally> {
  const t = await tallyFor(userId);
  const byTitle: MyTally['byTitle'] = {};
  for (const x of t.titles) if (x.stats) byTitle[`${x.kind}:${x.id}`] = { alive: x.stats.alive, dead: x.stats.dead, unknown: x.stats.unknown, percentDead: x.stats.percentDead };
  return {
    alive: t.score.alive,
    dead: t.score.dead,
    percentDead: t.score.percentDead,
    label: t.score.label,
    tone: t.score.tone,
    people: { count: t.people.length, alive: t.peopleStats.alive, dead: t.peopleStats.dead, unknown: t.peopleStats.unknown },
    titles: { count: t.titles.length, checked: Object.keys(byTitle).length, alive: t.titleStats.alive, dead: t.titleStats.dead, unknown: t.titleStats.unknown },
    picks: { lists: t.picks.length, alive: t.picks.reduce((n, p) => n + p.stats.alive, 0), dead: t.picks.reduce((n, p) => n + p.stats.dead, 0) },
    byTitle,
    checkedAt: new Date().toISOString(),
  };
}

/** The user's tally, from the cache when it's there. */
export async function myTally(userId: string): Promise<MyTally> {
  const key = tallyKey(userId);
  const hit = await getOne<MyTally>(key);
  if (hit) return hit;
  const tally = await count(userId);
  // Some titles not counted yet (they're saved as they're looked up): count again soon.
  const ttl = tally.titles.checked < tally.titles.count ? site.tally.partialTtl : site.tally.ttl;
  await setMany([{ key, value: tally, ttl }]);
  return tally;
}
