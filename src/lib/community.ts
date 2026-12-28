/**
 * Followers and interest over time for people, movies and shows.
 *
 * "Following" is a favorite (src/lib/favorites.ts). Each thing gets at most
 * one row per UTC day in `interest_day`, and only on days something
 * happened: page/API views (bots left out), and the follower and pick totals
 * whenever someone follows, unfollows or picks. That keeps it light: a
 * quiet person costs nothing, a busy one 365 small rows a year.
 *
 * Everything here never throws: on a database problem the counts are zero.
 */
import { env, waitUntil } from 'cloudflare:workers';

export type ThingKind = 'person' | 'movie' | 'tv';

export interface InterestPoint {
  /** YYYY-MM-DD. */
  day: string;
  views: number;
  /** Totals as of that day (carried forward from the last change). */
  followers: number;
  picks: number;
}

export interface Community {
  /** People following this (favorites). */
  followers: number;
  /** People only: how many pick lists include them. */
  picks: number;
  /** People only: follows of the movies and shows they're credited in (from their top credits). */
  titleFollowers: number;
  /** Views in the last 30 days. */
  views30d: number;
  /** People only: daily history for the chart, oldest first (last 365 days that have data). */
  history: InterestPoint[];
}

/** Nothing counted: what pages that don't show it get. */
export const NO_COMMUNITY: Community = { followers: 0, picks: 0, titleFollowers: 0, views30d: 0, history: [] };

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400 * 1000).toISOString().slice(0, 10);
/** User agents that say they're bots or tools. */
export const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|discord|telegram|headless|lighthouse|curl|wget|python|httpclient/i;

function later(task: Promise<unknown>) {
  const safe = task.catch((err) => console.error('community write failed', err));
  try {
    waitUntil(safe);
  } catch {
    void safe;
  }
}

/** Counts a view, after the response. Skips bots and link previews. Collections (src/lib/collections.ts) count by their row id. */
export function recordView(kind: ThingKind | 'collection' | 'post', id: number, request: Request): void {
  if (request.method !== 'GET' || BOT.test(request.headers.get('user-agent') ?? '')) return;
  later(
    env.DB.prepare('INSERT INTO interest_day (kind, tmdb_id, day, views) VALUES (?, ?, ?, 1) ON CONFLICT(kind, tmdb_id, day) DO UPDATE SET views = views + 1')
      .bind(kind, id, today())
      .run(),
  );
}

async function totals(kind: ThingKind, id: number): Promise<{ followers: number; picks: number }> {
  const row = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM favorite WHERE kind = ?1 AND tmdb_id = ?2) AS followers,
            (CASE WHEN ?1 = 'person' THEN (SELECT COUNT(DISTINCT list_id) FROM pick_item WHERE person_id = ?2) ELSE 0 END) AS picks`,
  )
    .bind(kind, id)
    .first<{ followers: number; picks: number }>();
  return { followers: row?.followers ?? 0, picks: row?.picks ?? 0 };
}

/** Writes today's follower and pick totals; call after a follow, unfollow or pick change. */
export function snapshot(kind: ThingKind, ids: number[]): void {
  if (!ids.length) return;
  later(
    (async () => {
      const stmt = env.DB.prepare(
        'INSERT INTO interest_day (kind, tmdb_id, day, followers, picks) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, tmdb_id, day) DO UPDATE SET followers = excluded.followers, picks = excluded.picks',
      );
      const rows = await Promise.all([...new Set(ids)].slice(0, 25).map(async (id) => ({ id, ...(await totals(kind, id)) })));
      await env.DB.batch(rows.map((r) => stmt.bind(kind, r.id, today(), r.followers, r.picks)));
    })(),
  );
}

/** Followers and recent views for a movie or show. */
export async function titleCommunity(kind: 'movie' | 'tv', id: number): Promise<Community> {
  try {
    const [t, v] = await Promise.all([
      totals(kind, id),
      env.DB.prepare('SELECT COALESCE(SUM(views), 0) AS n FROM interest_day WHERE kind = ? AND tmdb_id = ? AND day >= ?').bind(kind, id, daysAgo(29)).first<{ n: number }>(),
    ]);
    return { followers: t.followers, picks: 0, titleFollowers: 0, views30d: v?.n ?? 0, history: [] };
  } catch (err) {
    console.error('title community failed', err);
    return { followers: 0, picks: 0, titleFollowers: 0, views30d: 0, history: [] };
  }
}

/** Followers, picks, follows of their titles, views and a year of history for a person. */
export async function personCommunity(id: number, credits: { kind: 'movie' | 'tv'; id: number }[]): Promise<Community> {
  try {
    const keys = [...new Set(credits.map((c) => `${c.kind}:${c.id}`))].slice(0, 90);
    const [t, titleRow, rows] = await Promise.all([
      totals('person', id),
      keys.length
        ? env.DB.prepare(`SELECT COUNT(*) AS n FROM favorite WHERE kind IN ('movie', 'tv') AND (kind || ':' || tmdb_id) IN (${keys.map(() => '?').join(',')})`)
            .bind(...keys)
            .first<{ n: number }>()
        : Promise.resolve({ n: 0 }),
      env.DB.prepare("SELECT day, views, followers, picks FROM interest_day WHERE kind = 'person' AND tmdb_id = ? AND day >= ? ORDER BY day")
        .bind(id, daysAgo(364))
        .all<{ day: string; views: number; followers: number | null; picks: number | null }>(),
    ]);
    // Totals are only written on days they change: carry them forward, and before the first
    // recorded change use that first recorded total (follows from before tracking began).
    const firstFollowers = rows.results.find((r) => r.followers !== null)?.followers ?? t.followers;
    const firstPicks = rows.results.find((r) => r.picks !== null)?.picks ?? t.picks;
    let followers = firstFollowers;
    let picks = firstPicks;
    const history = rows.results.map((r) => {
      followers = r.followers ?? followers;
      picks = r.picks ?? picks;
      return { day: r.day, views: r.views, followers, picks };
    });
    const since = daysAgo(29);
    return {
      followers: t.followers,
      picks: t.picks,
      titleFollowers: titleRow?.n ?? 0,
      views30d: history.filter((h) => h.day >= since).reduce((s, h) => s + h.views, 0),
      history,
    };
  } catch (err) {
    console.error('person community failed', err);
    return { followers: 0, picks: 0, titleFollowers: 0, views30d: 0, history: [] };
  }
}
