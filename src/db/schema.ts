import { sql } from 'drizzle-orm';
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
    /** TMDB genre ids as "|18|35|" ("|" when it has none); null until known (src/config/genres.ts). */
    genreIds: text('genre_ids'),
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
    /** The only cast member still alive, when everyone else on record has died (at least 3 known). */
    lastSurvivorId: integer('last_survivor_id'),
    lastSurvivorName: text('last_survivor_name'),
    /** Unix seconds of the last lookup. */
    checkedAt: integer('checked_at').notNull(),
    firstSeenAt: integer('first_seen_at').notNull(),
  },
  (t) => [
    index('title_latest_death').on(t.latestDeathDate),
    index('title_checked').on(t.checkedAt),
    index('title_percent').on(t.percentDead),
    // The order of three lists (src/lib/lists.ts), over just the titles on them: without these they read the whole table.
    index('title_most_gone').on(sql`${t.percentDead} desc`, sql`${t.dead} desc`, t.key).where(sql`${t.alive} + ${t.dead} >= 8`),
    index('title_last_standing').on(sql`${t.dead} desc`, t.startYear, t.key).where(sql`${t.lastSurvivorId} is not null`),
    index('title_still_here').on(t.startYear, sql`${t.alive} desc`, t.key).where(sql`${t.dead} = 0 and ${t.alive} >= 5`),
  ],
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
    /** How well known their acting is, from TMDB votes (src/lib/best-known.ts); 0 = no acting credits; null until looked up. */
    fame: integer('fame'),
    /** JSON {kind, id, title, year, role}: the title they're best known for. */
    knownFor: text('known_for'),
  },
  (t) => [
    index('death_died').on(t.died),
    // Only the people still to be looked up, so finding them never reads the whole table.
    index('death_fame_missing').on(t.died).where(sql`${t.fame} is null`),
  ],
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

/*
 * Accounts (Better Auth, src/lib/auth.ts). Property names must match Better
 * Auth's field names; column names are snake_case.
 */
const timestamps = {
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
};

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  /** Display name, shown on shared picks. */
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  ...timestamps,
});

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    ...timestamps,
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    /** Password hash for email/password sign-in (providerId "credential"). */
    password: text('password'),
    ...timestamps,
  },
  (t) => [index('account_user_id_idx').on(t.userId)],
);

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ...timestamps,
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

/** A user's favorite movies, shows and people (src/lib/favorites.ts). */
export const favorite = sqliteTable(
  'favorite',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** "movie", "tv" or "person". */
    kind: text('kind').notNull(),
    tmdbId: integer('tmdb_id').notNull(),
    /** Name and image as TMDB had them when added. */
    name: text('name').notNull(),
    image: text('image'),
    path: text('path'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.tmdbId] }), index('favorite_thing_idx').on(t.kind, t.tmdbId)],
);

/**
 * Picks: a named, shareable lineup of up to 20 cast members, like a fantasy
 * draft (src/lib/picks.ts). Anyone with the link can view it.
 */
export const pickList = sqliteTable(
  'pick_list',
  {
    /** Short random id used in the share link (/picks/<id>). */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    note: text('note'),
    ...timestamps,
  },
  (t) => [index('pick_list_user_idx').on(t.userId)],
);

export const pickItem = sqliteTable(
  'pick_item',
  {
    listId: text('list_id')
      .notNull()
      .references(() => pickList.id, { onDelete: 'cascade' }),
    personId: integer('person_id').notNull(),
    name: text('name').notNull(),
    /** TMDB profile path (e.g. "/abc.jpg"), or null. */
    profilePath: text('profile_path'),
    /** Optional: the role or title they were picked for, e.g. "Sam Malone in Cheers". */
    note: text('note'),
    position: integer('position').notNull(),
    addedAt: integer('added_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.listId, t.personId] }), index('pick_item_person_idx').on(t.personId)],
);

/**
 * Someone following another user's pick list (the Follow button on
 * /picks/<id>). Lists can be followed but never picked into another list.
 */
export const pickFollow = sqliteTable(
  'pick_follow',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    listId: text('list_id')
      .notNull()
      .references(() => pickList.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listId] }), index('pick_follow_list_idx').on(t.listId)],
);

/**
 * Death alert emails (src/lib/alerts.ts): opt-in per user. The token makes
 * the unsubscribe link in every alert work without signing in.
 */
export const alertPref = sqliteTable('alert_pref', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  deathAlerts: integer('death_alerts', { mode: 'boolean' }).notNull().default(false),
  unsubscribeToken: text('unsubscribe_token').notNull().unique(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Which deaths each user has already been emailed about, so nobody hears twice. */
export const alertSent = sqliteTable(
  'alert_sent',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    personId: integer('person_id').notNull(),
    sentAt: integer('sent_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.personId] })],
);

/**
 * Our own count of paid-or-limited outside calls per UTC day (src/lib/usage.ts):
 * tmdb, wikidata, email, og (share images drawn). Cloudflare's own usage
 * (requests, CPU, D1) comes from its analytics API instead.
 */
export const usageCounter = sqliteTable(
  'usage_counter',
  {
    /** YYYY-MM-DD (UTC). */
    day: text('day').notNull(),
    key: text('key').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.key] })],
);

/**
 * Interest over time for people, movies and shows (src/lib/community.ts):
 * one row per thing per UTC day, written only on days something happened.
 * views counts page and API views (not bots); followers and picks are the
 * totals as of that day, written when someone follows, unfollows or picks.
 */
export const interestDay = sqliteTable(
  'interest_day',
  {
    /** "person", "movie" or "tv". */
    kind: text('kind').notNull(),
    tmdbId: integer('tmdb_id').notNull(),
    /** YYYY-MM-DD (UTC). */
    day: text('day').notNull(),
    views: integer('views').notNull().default(0),
    /** Null until the first follow/unfollow on or before this day. */
    followers: integer('followers'),
    picks: integer('picks'),
  },
  (t) => [primaryKey({ columns: [t.kind, t.tmdbId, t.day] })],
);

/**
 * Public profiles (src/lib/profile.ts): opt-in. When `public` is on,
 * /u/{handle} shows the user's name, photo, favorites, picks and how much of
 * it has died. Private (the default) answers 404 to everyone but the owner.
 */
export const profile = sqliteTable('profile', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  /** Lowercase letters, digits and hyphens; unique. */
  handle: text('handle').notNull().unique(),
  public: integer('public', { mode: 'boolean' }).notNull().default(false),
  bio: text('bio'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * Background jobs (src/lib/jobs.ts): finite tasks the owner queues from the
 * admin API, such as the popularity seeder. The cron job works through them
 * a small batch at a time; progress, errors and rate are read from here.
 */
export const job = sqliteTable(
  'job',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Job type, e.g. "seed" or "changes" (JOB_TYPES in src/lib/jobs.ts). */
    type: text('type').notNull(),
    /** JSON parameters given when queued. */
    params: text('params').notNull().default('{}'),
    /** queued, running, paused, done, cancelled or failed. */
    status: text('status').notNull(),
    /** Where a running job is: "load" (building its item list) or "process". */
    phase: text('phase').notNull().default('load'),
    /** Higher runs first; jobs share each cron run's item budget. */
    priority: integer('priority').notNull().default(0),
    /** Most items handled per cron run. */
    batchSize: integer('batch_size').notNull(),
    total: integer('total').notNull().default(0),
    done: integer('done').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    /** Cron runs that did work on this job. */
    runs: integer('runs').notNull().default(0),
    /** JSON state between runs (e.g. which page of a feed is next). */
    cursor: text('cursor'),
    lastError: text('last_error'),
    /** "token" (ADMIN_TOKEN), "session" (signed-in owner) or "cron". */
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    startedAt: integer('started_at'),
    lastRunAt: integer('last_run_at'),
    finishedAt: integer('finished_at'),
    /** A run holds the job until then, so two cron runs never work on it at once. */
    leaseUntil: integer('lease_until'),
  },
  (t) => [index('job_status_idx').on(t.status)],
);

/** The items a job works through, in order (title keys like "movie:603"). */
export const jobItem = sqliteTable(
  'job_item',
  {
    jobId: integer('job_id')
      .notNull()
      .references(() => job.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    ref: text('ref').notNull(),
    /** pending, done, skipped or failed. */
    status: text('status').notNull().default('pending'),
    error: text('error'),
    updatedAt: integer('updated_at'),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.seq] }), index('job_item_pending_idx').on(t.jobId, t.status, t.seq)],
);

/**
 * Where visitors come from (src/lib/attribution.ts): one row per UTC day,
 * source and landing page kind, counting arrivals (a first page view
 * without the `cc_src` cookie, or one carrying ?ref= or ?utm_source=).
 * Bots are left out. No per-visitor rows.
 */
export const visitDay = sqliteTable(
  'visit_day',
  {
    /** YYYY-MM-DD (UTC). */
    day: text('day').notNull(),
    /** "google", "reddit", "share", "direct", a referring host, … */
    source: text('source').notNull(),
    /** Landing page kind: person, movie, tv, list, picks, profile, home, search, other. */
    landing: text('landing').notNull(),
    visits: integer('visits').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.source, t.landing] })],
);

/** Where each account came from: the visitor's first-touch source at sign-up. */
export const signupSource = sqliteTable(
  'signup_source',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** As in visit_day; "unknown" when the browser had no source cookie (e.g. the app). */
    source: text('source').notNull(),
    landing: text('landing').notNull(),
    /** Unix ms. */
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('signup_source_created_idx').on(t.createdAt)],
);

/**
 * "Report a mistake" (src/lib/reports.ts): a visitor says a status, date or
 * photo is wrong. Repeats of the same open problem add to `count`. The
 * owner reviews them through /api/v1/admin/reports.
 */
export const mistakeReport = sqliteTable(
  'mistake_report',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** "person", "movie" or "tv". */
    kind: text('kind').notNull(),
    tmdbId: integer('tmdb_id').notNull(),
    /** From our own cache when known; never from the client. */
    name: text('name'),
    /** status, dates, photo, links or other (REPORT_PROBLEMS). */
    problem: text('problem').notNull(),
    /** Latest note, up to 500 characters. */
    note: text('note'),
    count: integer('count').notNull().default(1),
    /** open, fixed or dismissed. */
    status: text('status').notNull().default('open'),
    /** Unix ms. */
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('mistake_report_status_idx').on(t.status, t.updatedAt), index('mistake_report_thing_idx').on(t.kind, t.tmdbId, t.problem, t.status)],
);

/**
 * People the sitemap picks from (src/lib/sitemap.ts): the credited cast of
 * saved titles whose status is known (filled by saveTitle(), capped per
 * title by site.sitemap.peoplePerTitle). Names come from TMDB via the title.
 */
export const personIndex = sqliteTable(
  'person_index',
  {
    personId: integer('person_id').primaryKey(),
    name: text('name').notNull(),
    /** alive or dead. */
    status: text('status').notNull(),
    /** Unix seconds, when a saved title last listed them. */
    checkedAt: integer('checked_at').notNull(),
    /** 1 once a saved title listing them had a known death: then the sitemap lists them (the dead always are). Never goes back to 0. */
    withDead: integer('with_dead').notNull().default(0),
  },
  (t) => [index('person_index_checked_idx').on(t.checkedAt)],
);

/**
 * Content checks (src/lib/content-checks.ts): one row per check per day it
 * ran, kept for good so accuracy and problems can be graphed.
 */
export const contentCheck = sqliteTable(
  'content_check',
  {
    /** YYYY-MM-DD (UTC). A second run the same day replaces the first. */
    day: text('day').notNull(),
    /** accuracy, dates, examples, contact, links, updates or review. */
    checkId: text('check_id').notNull(),
    /** ok, problem or skipped (it couldn't be checked, e.g. Wikidata was down). */
    status: text('status').notNull(),
    /** How many things were looked at, and how many were wrong. */
    checked: integer('checked').notNull(),
    found: integer('found').notNull(),
    detail: text('detail').notNull(),
    /** JSON: what was wrong, [{text, url?}], at most 10. */
    items: text('items').notNull().default('[]'),
    /** Unix seconds. */
    ranAt: integer('ran_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.checkId] })],
);

/**
 * Special collections (src/lib/collections.ts): owner-curated lineups of
 * people, movies and shows, e.g. "Holiday classics" or "Cheers: who's still
 * here". Made and changed through /api/v1/admin/collections (or
 * /admin/collections). The state is worked out from the fields, never stored:
 * draft until published; scheduled until `starts_at`; live until `ends_at`;
 * then ended; archived once archived by hand. Live ones can be featured on
 * the home page. Live, ended and archived ones are public at
 * /collections/{slug}.
 */
export const collection = sqliteTable(
  'collection',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Lowercase letters, digits and hyphens; unique; the page is /collections/{slug}. */
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    /** A line or two under the name (also the meta description). */
    description: text('description'),
    /** False while a draft. */
    published: integer('published', { mode: 'boolean' }).notNull().default(false),
    /** Unix seconds; null means "as soon as it's published". */
    startsAt: integer('starts_at'),
    /** Unix seconds; null means "until archived". */
    endsAt: integer('ends_at'),
    /** Shown on the home page while live. */
    featured: integer('featured', { mode: 'boolean' }).notNull().default(false),
    /** Higher shows first among featured collections. */
    featureRank: integer('feature_rank').notNull().default(0),
    archivedAt: integer('archived_at'),
    /** "token" (ADMIN_TOKEN) or "session" (signed-in owner). */
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    publishedAt: integer('published_at'),
  },
  (t) => [index('collection_live_idx').on(t.published, t.archivedAt)],
);

/** What's in a collection, in order. Names and images are looked up on TMDB when added. */
export const collectionItem = sqliteTable(
  'collection_item',
  {
    collectionId: integer('collection_id')
      .notNull()
      .references(() => collection.id, { onDelete: 'cascade' }),
    /** "person", "movie" or "tv". */
    kind: text('kind').notNull(),
    tmdbId: integer('tmdb_id').notNull(),
    name: text('name').notNull(),
    /** TMDB image path (profile or poster), or null. */
    imagePath: text('image_path'),
    /** Movies and shows: first year. */
    year: integer('year'),
    /** e.g. "Sam Malone in Cheers" or "Watch it on Christmas Eve". */
    note: text('note'),
    position: integer('position').notNull(),
    addedAt: integer('added_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.kind, t.tmdbId] })],
);

/**
 * Blog posts (src/lib/posts.ts): the owner's commentary about movies, shows,
 * people, lists and collections, at /blog/{slug}. Written in Markdown with
 * embed shortcodes ({{movie:603}}) through /api/v1/admin/posts (or
 * /admin/posts). The state is worked out from the fields, never stored:
 * draft until published; scheduled until `publish_at`; then live; archived
 * once archived by hand (still readable at its link, but off the blog, the
 * home page, the feed and the sitemap).
 */
export const post = sqliteTable(
  'post',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Lowercase letters, digits and hyphens; unique; the page is /blog/{slug}. */
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    /** One or two sentences: under the title, on cards, the meta description. */
    summary: text('summary'),
    /** The post as written (Markdown with embed shortcodes). */
    body: text('body').notNull(),
    /** Rendered at save time; embeds are <cc-embed ref="movie:603"> tags filled in when the page is drawn. */
    html: text('html').notNull(),
    /** Words in the body, for the reading time. */
    words: integer('words').notNull().default(0),
    /** The mention whose backdrop (or photo) is the cover, e.g. "movie:603"; null: the first one that has one. */
    coverRef: text('cover_ref'),
    /** TMDB image path of the cover, worked out on save. */
    coverPath: text('cover_path'),
    /** Byline; null: the site name. */
    author: text('author'),
    /** Owner-only note (e.g. why this topic, sources). Never shown publicly. */
    note: text('note'),
    published: integer('published', { mode: 'boolean' }).notNull().default(false),
    /** Unix seconds; null means "as soon as it's published". */
    publishAt: integer('publish_at'),
    archivedAt: integer('archived_at'),
    /** "token" (ADMIN_TOKEN) or "session" (signed-in owner). */
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** First published. */
    publishedAt: integer('published_at'),
  },
  (t) => [index('post_live_idx').on(t.published, t.archivedAt, t.publishAt)],
);

/**
 * What a post mentions (embeds and links), in order of first appearance.
 * Names and images come from TMDB (people, movies, shows) or the site's own
 * lists and collections when the post is saved. Feeds "Written about this"
 * on those pages and /api/v1/posts?about=.
 */
export const postMention = sqliteTable(
  'post_mention',
  {
    postId: integer('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    /** "movie", "tv", "person", "list" or "collection". */
    kind: text('kind').notNull(),
    /** TMDB id for movie/tv/person, the slug for list/collection. */
    ref: text('ref').notNull(),
    name: text('name').notNull(),
    /** TMDB poster or profile path, or null. */
    imagePath: text('image_path'),
    /** TMDB backdrop path (movies and shows), or null. */
    backdropPath: text('backdrop_path'),
    year: integer('year'),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.kind, t.ref] }), index('post_mention_ref_idx').on(t.kind, t.ref)],
);
