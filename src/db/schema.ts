import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
