/**
 * Whether a movie, show or person is wanted enough to keep in the database.
 * Crawlers open every page about once, and written rows are the main D1 cost,
 * so a page opened now and then is looked up each time (TMDB and alive/dead
 * lookups sit in the edge cache for a day) and only these are saved:
 * - at least `site.saving.minViews` views within `site.saving.days` days
 *   (interest_day: known bots aren't counted). The view being served isn't in
 *   the count yet, so saving happens on the next visit after reaching it;
 * - anything someone follows, a person on a pick list, anything in a collection.
 * The scheduled jobs save what they look up without asking here.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import type { ThingKind } from './community';

/** `site.saving.minViews`, or the SAVE_MIN_VIEWS var (most tests set 0: save everything). */
function minViews(): number {
  const v = (env as { SAVE_MIN_VIEWS?: string }).SAVE_MIN_VIEWS;
  const n = v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : site.saving.minViews;
}

/** One indexed read, no writes. Never throws: on a database problem nothing counts as wanted. */
export async function inDemand(kind: ThingKind, id: number): Promise<boolean> {
  const min = minViews();
  if (min === 0) return true;
  const since = new Date(Date.now() - (site.saving.days - 1) * 86_400_000).toISOString().slice(0, 10);
  try {
    const row = await env.DB.prepare(
      `SELECT EXISTS (SELECT 1 FROM favorite WHERE kind = ?1 AND tmdb_id = ?2)
           OR EXISTS (SELECT 1 FROM collection_item WHERE kind = ?1 AND tmdb_id = ?2)
           OR (?1 = 'person' AND EXISTS (SELECT 1 FROM pick_item WHERE person_id = ?2))
           OR (SELECT COALESCE(SUM(views), 0) FROM interest_day WHERE kind = ?1 AND tmdb_id = ?2 AND day >= ?3) >= ?4 AS wanted`,
    )
      .bind(kind, id, since, min)
      .first<{ wanted: number }>();
    return row?.wanted === 1;
  } catch (err) {
    console.error('demand check failed', kind, id, err);
    return false;
  }
}
