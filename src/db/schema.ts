import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Lookup cache (src/lib/cache.ts): TMDB responses and each person's
 * alive/dead record, so repeat visits don't call TMDB or Wikidata again.
 * Everything here can be deleted at any time; it refills on demand.
 */
export const cache = sqliteTable('cache', {
  key: text('key').primaryKey(),
  /** JSON. */
  value: text('value').notNull(),
  /** Unix seconds after which the entry is stale. */
  expiresAt: integer('expires_at').notNull(),
});

/**
 * Every movie and show looked up, with its cast tally, so the list pages
 * (src/lib/lists.ts) and the sitemap can be built without calling TMDB.
 * Updated on each lookup and by the scheduled job (src/worker.ts).
 */
export const title = sqliteTable(
  'title',
  {
    /** "movie:603" or "tv:1668". */
    key: text('key').primaryKey(),
    kind: text('kind').notNull(),
    tmdbId: integer('tmdb_id').notNull(),
    name: text('name').notNull(),
    path: text('path').notNull(),
    startYear: integer('start_year'),
    endYear: integer('end_year'),
    poster: text('poster'),
    castTotal: integer('cast_total').notNull(),
    alive: integer('alive').notNull(),
    dead: integer('dead').notNull(),
    unknown: integer('unknown').notNull(),
    /** Null when nobody's status is known. */
    percentDead: integer('percent_dead'),
    latestDeathId: integer('latest_death_id'),
    latestDeathName: text('latest_death_name'),
    /** ISO date (YYYY-MM-DD). */
    latestDeathDate: text('latest_death_date'),
    /** Unix seconds of the last lookup. */
    checkedAt: integer('checked_at').notNull(),
    firstSeenAt: integer('first_seen_at').notNull(),
  },
  (t) => [index('title_latest_death').on(t.latestDeathDate), index('title_checked').on(t.checkedAt), index('title_percent').on(t.percentDead)],
);

/** Cast members on record as dead, for "Recent cast deaths". */
export const death = sqliteTable(
  'death',
  {
    personId: integer('person_id').primaryKey(),
    name: text('name').notNull(),
    /** ISO date (YYYY-MM-DD); year-only dates are YYYY-01-01 with precision "year". */
    died: text('died').notNull(),
    diedPrecision: text('died_precision'),
    age: integer('age'),
    photo: text('photo'),
    wikipedia: text('wikipedia'),
    /** Unix seconds when CastCasket first saw them as dead. */
    firstSeenAt: integer('first_seen_at').notNull(),
  },
  (t) => [index('death_died').on(t.died)],
);

/** Which saved titles each dead person appeared in. */
export const deathCredit = sqliteTable(
  'death_credit',
  {
    personId: integer('person_id').notNull(),
    titleKey: text('title_key').notNull(),
    character: text('character'),
  },
  (t) => [primaryKey({ columns: [t.personId, t.titleKey] })],
);
