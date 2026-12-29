/**
 * Site configuration: name, copy and colors live here, not in pages.
 */

export interface Palette {
  /** Main brand color: buttons, links, logo. Keep it readable on `canvas`. */
  primary: string;
  /** Text shown on top of the primary color. */
  primaryForeground: string;
  /** Page background. */
  canvas: string;
  /** Cards and panels. */
  surface: string;
  /** Main text color. */
  ink: string;
}

export const site = {
  name: 'CastCasket',
  /** Short monogram used as the favicon. */
  monogram: 'CC',
  tagline: "Who's still with us? Look up any movie or show and see which of its cast are alive and who has passed.",
  /** Home page heading and search box copy. */
  home: {
    heading: 'Who from the cast is still alive?',
    subheading: 'Search a movie or TV show to see its cast, who has died, and how the cast has aged.',
    placeholder: 'Search movies and TV shows',
  },
  colors: {
    light: { primary: '#8a3b2e', primaryForeground: '#ffffff', canvas: '#f6f2ee', surface: '#ffffff', ink: '#1e1a1d' },
    dark: { primary: '#e48c74', primaryForeground: '#1c1416', canvas: '#141114', surface: '#1f1a1e', ink: '#efe9e6' },
  } satisfies { light: Palette; dark: Palette },
  /** How long lookups are cached in D1, in seconds (src/lib/cache.ts). */
  cache: {
    search: 60 * 60 * 6,
    title: 60 * 60 * 24,
    /** A living person is re-checked daily; a death date rarely changes. */
    personAlive: 60 * 60 * 24,
    personDead: 60 * 60 * 24 * 30,
    /**
     * Expired person records stay this long, for when Wikidata is slow or down
     * (and for good if the person is dead). Movie and show pages few people
     * open (src/lib/demand.ts) use them without asking for `personReuse`.
     */
    personKeep: 60 * 60 * 24 * 30,
    personReuse: 60 * 60 * 24 * 7,
    /**
     * Rowids of the cache table the cron's cleanup sweeps per run (every 10
     * minutes, src/lib/cache.ts purgeExpired()): it reads at most this many
     * rows and deletes the expired ones among them.
     */
    purgeWindow: 25_000,
    /**
     * Shared D1 reads (lists, home page sections, status counts) are kept this long in the edge cache, per data center
     * (src/lib/cache.ts readCacheSeconds()).
     */
    reads: 60 * 5,
    /** Each list's total and genre counts, kept in D1 (shared by every data center, page and genre of a list): counting reads every matching title. */
    listCounts: 60 * 60 * 6,
    /** Sitemap files (edge cache, per data center); where each starts and how many URLs there are, and the growth report's sitemap numbers (D1). */
    sitemap: 60 * 60 * 24,
    /** Rows per table and the month's page views in the usage report: counting them reads every row. */
    tableRows: 60 * 60 * 24,
    /** Answers that read a whole table (src/lib/cache.ts cachedHeavy()) are worked out by one request at a time; one that fails is tried again this much later. */
    heavyRetry: 60 * 10,
    /** How long an old answer of that kind stays usable after it expires. */
    heavyKeep: 60 * 60 * 24 * 30,
  },
  /**
   * What gets saved in D1 (src/lib/demand.ts): a movie, show or person with at
   * least `minViews` views (bots left out) in the last `days` days, today
   * included, or one that's followed, picked or in a collection. Raise
   * `minViews` as traffic grows.
   */
  saving: { minViews: 3, days: 7 },
  /** One request or lookup in this many is counted by kind of page (src/lib/paths.ts), standing for all of them. */
  pathSample: 10,
  /**
   * Filtered search (src/lib/titles.ts): TMDB can't filter search results by
   * genre, so a filtered search reads more pages (cached 6 hours) until this
   * many match, or it has read `maxPages`.
   */
  search: { minResults: 10, maxPages: 5 },
  /** "Where to watch" strip (src/lib/watch.ts): most logos per group (stream, rent, buy). */
  watch: { maxPerGroup: 8 },
  /**
   * Card text (src/lib/format.ts clip()): most characters a card in a grid shows
   * before "…", so a runaway title or description can't stretch the layout. CSS
   * line clamps do the visible cut; these are the fallback. `lines` is how many
   * lines each one shows (also in /styleguide.json for the app).
   */
  cardText: {
    title: { chars: 100, lines: 2 },
    name: { chars: 80, lines: 2 },
    role: { chars: 80, lines: 1 },
    overview: { chars: 240, lines: 3 },
    note: { chars: 120, lines: 1 },
  },
  /**
   * "The cast through the years" on movie and show pages (src/lib/through-years.ts):
   * shown only `minYears` after the release and with dates for `minCounted` of the
   * cast. `people`: top-billed cast in the then-and-now list; `faces`: photos in the timeline.
   */
  throughYears: { minCounted: 5, minYears: 5, people: 8, faces: 16 },
  /** Most cast members listed for a whole TV series (aggregate credits can run to thousands). */
  maxSeriesCast: 150,
  /** Cast members missing from Wikidata are looked up one by one on TMDB, up to this many per title. */
  maxPersonFallbacks: 15,
  /** How long a page waits for Wikidata (ms) before it's shown with what's on record; the answer is still kept for the next visit. */
  wikidataWaitMs: 4000,
  /**
   * Sitemaps (src/lib/sitemap.ts): /sitemap.xml is an index of files of at
   * most `perFile` URLs (the protocol allows 50,000). Each saved title adds
   * up to `peoplePerTitle` of its cast (status known) to the people the sitemap picks from.
   */
  sitemap: { perFile: 40_000, maxPerFile: 50_000, peoplePerTitle: 40 },
  /**
   * Growth report (/api/v1/admin/growth): an account is "activated" when it
   * follows at least `activationFollows` people or titles within
   * `activationHours` of signing up. "Report a mistake" notes are cut to
   * `reportNoteChars`.
   */
  growth: { activationFollows: 3, activationHours: 24, newsMomentDays: 14, reportNoteChars: 500 },
  /** Scheduled refresh (src/worker.ts, cron in wrangler.jsonc): titles per run. */
  refresh: {
    newPerRun: 1,
    stalePerRun: 1,
    /** Re-check a saved title after this many seconds. */
    staleAfter: 60 * 60 * 24 * 3,
  },
  /**
   * Background jobs (src/lib/jobs.ts, /admin/jobs): queued from the admin
   * API, worked through by the cron job (every 10 minutes). Each run handles
   * at most `maxItemsPerRun` items across all jobs (a title is about one TMDB
   * call, one Wikidata query and up to 15 TMDB person calls) and stops
   * starting new ones after `timeBudgetMs`. A job's own batch size (default
   * per type, changeable while it runs) can't pass `maxItemsPerRun`. At 20 a
   * run that's up to 2,880 titles a day; raise it only with an eye on
   * /api/v1/admin/usage.
   * `dailyChanges` queues the TMDB changes job in the 00:00 UTC run.
   * The new-deaths job reads at most `changePages` pages of changed people a
   * run (100 each, stopping after `changeBudgetMs`), looks back at most
   * `deathsLookBack` days, and re-checks `titlesPerDeath` titles per death.
   */
  jobs: {
    maxItemsPerRun: 20,
    timeBudgetMs: 90_000,
    dailyChanges: true,
    changePages: 6,
    changeBudgetMs: 40_000,
    deathsLookBack: 14,
    titlesPerDeath: 10,
  },
  /**
   * Year in review (/deaths/{year}, src/lib/years.ts): one page per year from
   * `first`. A page is offered to search engines and the sitemap once it has
   * `minPeople` and the best-known title has been looked up for `readyShare` of them.
   * `counts` and `pastTitles`: seconds the per-year counts, and a past year's
   * "lost the most cast" titles, are kept in D1 (the current year's: a day).
   * `lookups`: people looked up at once by the best-known job.
   */
  years: { first: 1950, minPeople: 20, readyShare: 0.9, counts: 60 * 60 * 6, pastTitles: 60 * 60 * 24 * 30, lookups: 6 },
  /**
   * Public profiles (/u/{handle}, src/lib/profile.ts). Favorite titles are
   * read from saved tallies; up to `titleLookups` unsaved ones are looked up
   * per view (they're saved, so the next view reads D1). At most `pickLists`
   * pick lists are shown.
   */
  profile: {
    titleLookups: 3,
    pickLists: 12,
  },
  /**
   * The signed-in score in the header and on the account page
   * (src/lib/tally.ts): cached per user, dropped on every follow or pick
   * change, otherwise recounted after `ttl` seconds so new deaths show up.
   */
  tally: {
    ttl: 60 * 60 * 6,
    /** While some followed titles haven't been counted yet. */
    partialTtl: 60 * 5,
  },
  /**
   * Blog posts (src/lib/posts.ts, /blog): a post mentions (embeds or links)
   * at most `maxMentions` things; one save looks up at most
   * `lookupsPerChange` new people, movies and shows on TMDB. The home page
   * shows the latest `homeMax`; title, person, list and collection pages show
   * up to `aboutMax` posts that mention them. Public pages and answers are
   * cached `cacheSeconds`, so a scheduled post shows within that long.
   */
  posts: {
    maxMentions: 40,
    lookupsPerChange: 25,
    maxBodyChars: 60000,
    homeMax: 3,
    aboutMax: 3,
    perPage: 12,
    feedMax: 30,
    cacheSeconds: 300,
  },
  /**
   * Special collections (src/lib/collections.ts, /collections): at most
   * `maxItems` people, movies and shows each; one change looks up at most
   * `lookupsPerChange` new items on TMDB (Workers limit subrequests). The
   * home page shows up to `homeMax` featured live collections. Public pages
   * and API answers are cached `cacheSeconds`, so a scheduled start or end
   * shows within that long.
   */
  collections: {
    maxItems: 60,
    lookupsPerChange: 25,
    homeMax: 3,
    cacheSeconds: 300,
  },
  /**
   * Embeds (src/lib/embed.ts): the live widget (/embed/{kind}/{id}), image
   * badges (/badge/{kind}/{id}.svg) and their JSON (/api/v1/embed/{kind}/{id}).
   * Each one is kept in the edge cache for its refresh tier's seconds, so a
   * badge on a busy page is drawn about once per tier per data center however
   * often it's viewed, and one nobody views costs nothing. On a miss the
   * saved tally is used unless it's older than the tier, then the title is
   * looked up again (and saved, so every other embed and list benefits).
   * - news: someone died in the last `newsDays` days (records still settling)
   * - watch: a living person aged `watchAge`+, or a title from `watchYears`+ years ago with living cast
   * - active: anyone else still alive, or nothing known yet
   * - settled: everyone on record has died
   * Browsers keep a copy at most `browserMaxAge` seconds. A batch call from the
   * loader script (/api/v1/embed?items=…) works out at most `batchLookups`
   * uncached items; the rest come back pending and the script asks again.
   */
  embed: {
    tiers: { news: 60 * 60, watch: 60 * 60 * 6, active: 60 * 60 * 24, settled: 60 * 60 * 24 * 7 },
    newsDays: 30,
    watchAge: 80,
    watchYears: 40,
    browserMaxAge: 60 * 60,
    batchLookups: 5,
    /** The single JSON endpoint answers from a saved tally up to this old (seconds) when few people open the title. */
    jsonReuse: 60 * 60 * 24 * 7,
  },
  /**
   * Content checks (src/lib/content-checks.ts, docs/content-checks.md,
   * /admin/content), run by the cron job every `everyDays` days. `sample`
   * saved people are compared with Wikidata (one query); under
   * `accuracyTarget` percent is a problem. The read-through by hand
   * (src/config/content-reviews.ts) is overdue after `reviewDays`. `links`
   * are the outside pages the site links to; add new ones here.
   */
  contentChecks: {
    everyDays: 7,
    sample: 60,
    accuracyTarget: 95,
    reviewDays: 45,
    links: [
      'https://www.themoviedb.org/',
      'https://www.wikidata.org/',
      'https://www.justwatch.com/',
      'https://resend.com/legal/privacy-policy',
      'https://patrickgodbey.com',
      'https://github.com/mrpatg/cast-casket',
      'https://github.com/mrpatg/castcasket-mobile',
    ],
  },
  /** Who made it: shown in the footer and on /about. */
  creator: {
    name: 'Patrick Godbey',
    url: 'https://patrickgodbey.com',
    github: 'https://github.com/mrpatg/cast-casket',
  },
  /** The Android app: the beta badge in the footer links to its repo. */
  mobileApp: {
    label: 'Android app',
    stage: 'Beta',
    url: 'https://github.com/mrpatg/castcasket-mobile',
  },
  /**
   * Outgoing email (Resend, src/lib/email.ts). The sender's domain must be
   * verified in Resend. Leave replyTo empty to send without one.
   */
  /**
   * Death alerts (src/lib/alerts.ts), run with the cron job. Each run
   * re-checks up to `checkPerRun` followed people (one Wikidata query) and
   * sends at most `emailsPerRun` emails. Only deaths within `recentDays` are
   * sent, and none from before someone turned alerts on.
   */
  alerts: {
    checkPerRun: 150,
    emailsPerRun: 10,
    recentDays: 60,
  },
  /**
   * What this site costs (src/lib/usage.ts, GET /api/v1/admin/usage).
   * Cloudflare list prices for the Workers Paid plan (checked Dec 2026,
   * developers.cloudflare.com/workers/platform/pricing). Allowances and the
   * $5 base are per Cloudflare account, shared by every Worker on it.
   * `fixed` is anything billed outside the APIs: edit amounts to match bills.
   */
  costs: {
    workersPlan: 'paid' as 'paid' | 'free',
    cloudflare: {
      baseMonthly: 5,
      requests: { included: 10_000_000, perMillion: 0.3 },
      cpuMs: { included: 30_000_000, perMillion: 0.02 },
      d1RowsRead: { included: 25_000_000_000, perMillion: 0.001 },
      d1RowsWritten: { included: 50_000_000, perMillion: 1 },
      d1StorageGb: { included: 5, perGbMonth: 0.75 },
    },
    /** Free tiers: TMDB and Wikidata cost nothing; Resend's free plan covers 3,000 emails a month. */
    resend: { plan: 'free', monthly: 0, includedEmails: 3000 },
    fixed: [{ name: 'castcasket.com domain', yearly: 10.44 }] as { name: string; yearly?: number; monthly?: number }[],
    /**
     * Hard limits per plan (developers.cloudflare.com/d1/platform/limits and
     * workers/platform/pricing, checked Dec 2026; resend.com/pricing). The
     * report flags anything at `warnAt` (share of a limit) or over.
     */
    warnAt: 0.8,
    /** The month-end projection uses the average of this many recent full days, so a jump or drop in traffic shows within days. */
    projectionDays: 3,
    limits: {
      paid: { d1DatabaseBytes: 10e9, d1AccountStorageBytes: 1e12 },
      free: { requestsPerDay: 100_000, d1RowsReadPerDay: 5_000_000, d1RowsWrittenPerDay: 100_000, d1DatabaseBytes: 500e6, d1AccountStorageBytes: 5e9 },
      resend: { perDay: 100, perMonth: 3000 },
    },
  },
  email: {
    from: 'CastCasket <hello@castcasket.com>',
    /** Where the privacy and terms pages tell people to write. */
    contact: 'hello@castcasket.com',
    replyTo: '',
  },
  /** Public site address, for the sitemap and structured data. */
  url: 'https://castcasket.com',
  /** Cloudflare Web Analytics token (cookie-free). Empty to leave it off. */
  analyticsToken: '',
};
