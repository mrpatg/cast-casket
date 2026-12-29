# CLAUDE.md

Guidance for AI assistants (and humans) working in this repo.

## What this is

CastCasket: search a movie or TV show, open it, and see a summary (years,
episodes, how much of the cast has died) and the cast with alive/dead status,
age, a photo and Wikipedia/IMDb links. Works for whole shows, seasons and
single episodes. The website and a public JSON API (`/api/v1`, for the
Android app) share the same code. Optional accounts (Better Auth) let people
save favorites and share "picks": a named lineup of up to 20 cast members.

Same stack and deploy setup as `mrpatg/personal-saas`: Astro 7 SSR on
Cloudflare Workers (`@astrojs/cloudflare`), TypeScript strict, Tailwind 4, D1
with Drizzle, Playwright tests, Workers Builds deploying `master`.

## How it works

```
src/
  config/site.ts        # name, copy, colors, cache times, caps
  config/tokens.ts      # design tokens for the Android app, served at /styleguide.json (guide + Compose theme in docs/mobile/)
  config/changelog.ts   # public changelog (/changelog, /api/v1/changelog): combines config/changelog/{PR number}.ts, one file per merged PR
  lib/tmdb.ts           # TMDB client (TMDB_API_KEY, v3 key or v4 token), response types, image URLs
  lib/wikidata.ts       # batched SPARQL lookup by TMDB person id (P4985): dates + precision, enwiki, IMDb, Commons photo
  lib/people.ts         # person records: edge copy per page (unwanted pages) or D1 cache → Wikidata (pages wait 4 s) → expired record → TMDB /person fallback; lifeOf() decides alive/dead/unknown
  lib/titles.ts         # search(), moviePage(), tvPage(), seasonPage(), episodePage(): THE API CONTRACT (TitlePage, CastMember, CastStats)
  lib/demand.ts         # inDemand(): what gets saved in D1 (3 real views in a week, followed, picked, in a collection); bar in site.saving
  lib/cache.ts          # D1 key/value cache with expiry (table `cache`), swept a slice per cron run; edgeCached() (Cache API) for TMDB; never throws
  lib/lists.ts          # saved titles + deaths (tables title, death, death_credit, person_index): saveTitle(), list queries (filtered, paged)
  lib/sitemap.ts        # /sitemap.xml index → /sitemaps/{pages,titles-N,people-N}.xml from D1; pageEntries() lists static pages; sitemapSummary()
  lib/attribution.ts    # where visitors come from: cc_src cookie (source|landing, 30 days), visit_day counts (middleware), signup_source (auth hook)
  lib/growth.ts         # owner growth report (/api/v1/admin/growth): arrivals by source/channel, signups, activation, shares, sitemap, reports, news moments
  lib/reports.ts        # "Report a mistake" (table mistake_report): POST /api/v1/reports, owner review at /api/v1/admin/reports
  lib/filters.ts        # ?genre=&kind=&deadMin=&deadMax=&yearMin=&yearMax=&page=&limit= for lists, search and person credits
  config/genres.ts      # one genre list for movies and shows (slug → TMDB movie and TV ids), /api/v1/genres
  lib/refresh.ts        # scheduled job: adds popular titles (TMDB trending/top rated), re-checks stale ones
  lib/jobs.ts           # background job queue (tables job, job_item): seeder (TMDB daily export), TMDB changes, genre backfill; runJobs() each cron run
  lib/new-deaths.ts     # the "deaths" job: people TMDB changed each day, asked about again; new deaths recorded at once
  lib/jobs-overview.ts  # what /api/v1/admin/jobs and /admin/jobs show: jobs, types, limits, recent cron runs
  lib/admin-api.ts      # withAdmin(): owner endpoints the /admin pages call (bearer or signed-in owner, JSON for changes)
  lib/ai-text.ts        # Markdown versions of title/person pages for AI agents (UA, Accept: text/markdown, or URL + .md); /llms.txt
  lib/seo.ts            # <title>, answer sentence (meta description), schema.org JSON-LD
  lib/auth.ts           # Better Auth (email/password, Google when GOOGLE_CLIENT_ID/SECRET are set, bearer tokens for the app), currentUser(), looksSignedIn()
  lib/favorites.ts      # favorites (movie, tv, person); names/images always fetched from TMDB
  lib/picks.ts          # pick lists: create/rename/reorder/delete, add/remove people (max 20), getPickList(), follow others' lists (table pick_follow)
  lib/collections.ts    # special collections (tables collection, collection_item): owner-curated, drafts, schedule, featured on home, archive; /collections, /api/v1/admin/collections
  lib/posts.ts          # blog posts (tables post, post_mention): Markdown + {{movie:603}} embeds, drafts, schedule, archive; /blog, /admin/posts, /api/v1/posts, /api/v1/admin/posts
  lib/years.ts          # year in review: /deaths, /deaths/{year}, /api/v1/deaths (who died, by month, age, best-known title), from table `death`
  lib/best-known.ts     # death.fame and death.known_for: how well known someone is and their best-known title, from TMDB credits ("best-known" job)
  lib/tally.ts          # per-user alive/dead tally (header score, account page), cached; dropped on follow/pick changes (tally-key.ts)
  lib/profile.ts        # opt-in public profiles (/u/{handle}, table profile): settings, headline death stats over follows and picks
  lib/person.ts         # person search API and person pages (/person/{id}, "Is X still alive?")
  lib/email.ts          # Resend sender (RESEND_API_KEY; skips without it), branded template, message texts
  lib/alerts.ts         # opt-in death alert emails (cron): followed people, pending alerts, unsubscribe tokens
  lib/through-years.ts  # "The cast through the years" (movie and show pages, API, text pages): ages at release, survivors by year; no lookups
  lib/embed.ts          # embeds for other sites: /embed/v1.js loader + /api/v1/embed?items= batch (main), /embed/{kind}/{id} iframe fallback, /badge/…svg, /widgets pages; refresh tiers (site.embed)
  lib/og.ts             # share images: SVG cards rasterized by resvg (wasm), served at /og/{kind}/{id}.png
  lib/community.ts      # followers ("follow" = favorite), picks, daily interest log (table interest_day), personCommunity()/titleCommunity()
  lib/watch.ts          # where to watch (TMDB watch providers = JustWatch data): one cached call per title, country from CF-IPCountry (pages) or ?region= (API), default US
  lib/accent.ts         # page accent color from a poster/photo (resvg shrink → dominant hue), cached; .accented in global.css
  lib/usage.ts          # owner usage + cost report (/api/v1/admin/usage): own counters, Cloudflare GraphQL, site.costs prices
  lib/paths.ts          # requests and TMDB/Wikidata lookups by kind of page (sampled), for the usage report's traffic.paths
  lib/projection.ts     # month-end projection from recent days and storage GB-months, for the usage report
  lib/user-metrics.ts   # owner user metrics (/api/v1/admin/users): aggregates only, no personal data
  lib/content-checks.ts # weekly content checks (table content_check), /admin/content, /api/v1/admin/content; checklist in docs/content-checks.md
  lib/status.ts         # /status and /api/v1/status: services, last cron run (recorded by worker.ts), counts
  scripts/account.ts    # star and "+ Pick" buttons on every page; talks only to /api/v1/me/*
  scripts/browse.ts     # filter bars, two-ended slider and "Show more" without a page load (fetches the page's own HTML)
  scripts/header.ts     # header account menu: name, photo and score from /api/v1/me/stats (sessionStorage, 2 min)
  worker.ts             # Worker entry: Astro fetch + cron `scheduled` (wrangler.jsonc "main" and "triggers")
  lib/api.ts            # JSON responses, CORS, error mapping
  lib/openapi.ts        # OpenAPI 3.1 spec (hand-written): /openapi.json, owner-only /openapi-admin.json, rendered at /api (lib/openapi-view.ts)
  lib/postman.ts        # Postman v2.1 collection made from the public spec on each request: /postman.json (download on /api)
  lib/admin-token.ts    # tokenRole(): ADMIN_TOKEN (full) or ADMIN_READ_TOKEN (GETs only); valid tokens skip the per-IP limit
  lib/site-report.ts    # /api/v1/admin/report: the open "site report" shape (docs/site-report.md) for a central dashboard
  lib/admin.ts          # isAdmin(): ADMIN_TOKEN bearer, or signed in with a confirmed ADMIN_EMAILS address (owner docs only)
  lib/rate-limit.ts     # per-IP limit via the LOOKUP_LIMITER binding
  middleware.ts         # canonical host redirect, rate limit, security headers
  pages/api/v1/…        # JSON endpoints (docs/api.md)
  pages/movie, pages/tv # web pages; /movie/603 redirects to /movie/603-the-matrix
  pages/lists           # /lists and /lists/{recent-losses,recent-deaths,most-gone,last-one-standing,still-here}; sitemap.xml.ts
  components/           # TitleView, StatsPanel, CastList, CastCard, SearchBox (live suggestions), …
```

- **Alive/dead rules** (`lifeOf` in `src/lib/people.ts`): dead = death date on
  record; alive = birth date, no death date, age ≤ `MAX_PLAUSIBLE_AGE` (105);
  otherwise unknown. Percentages leave unknowns out. Keep `/about` in step.
  Death dates in the future are ignored (TMDB has some up to 2069), a date
  without a precision (Wikidata knows only the decade or century) counts as dead
  with no date, TMDB dates on January 1 are year-only, and an age at death
  under 1 or over 122 is left out.
- **Request budget.** A title costs one TMDB call, one Wikidata query per 200
  people, and at most `site.maxPersonFallbacks` TMDB person calls; whole
  series are capped at `site.maxSeriesCast`. Workers limit subrequests, so
  don't add per-person calls without a cap.
- **TMDB refusals.** `tmdb()` tries a 429 twice more after a short wait (they come in bursts of a
  second or two); then the visitor gets the error.
- **Caching.** Raw TMDB responses live in the edge cache (`edgeCached()`,
  Cache API, per data center), never D1: they run to hundreds of KB and once
  filled the database toward D1's 10 GB cap. Person records of wanted pages
  (next rule) and other small values live in D1 with TTLs from `site.cache`
  (dead people 30 days, living 1 day). Page colors live in the edge cache. Each cron run deletes the expired rows in one slice of the `cache`
  table (`site.cache.purgeWindow` rowids, cursor in `cache:purge-cursor`);
  never one DELETE over the whole table. Never cache failures.
  Shared D1 reads that scan big tables (lists via `list()`, the home page
  sections, status counts) sit in the edge cache for
  `site.cache.reads` (`readCacheSeconds()`; tests set `READ_CACHE_SECONDS=0`), sitemap files
  for a day (`site.cache.sitemap`: 40,000 rows each, and crawlers re-read them all day),
  and answers that read a whole table (each list's total and genre counts, where
  sitemap files start, rows per table) in D1 through `cachedHeavy()`: one request
  works one out at a time, across the site, everyone else gets the old answer, and a
  failed one waits `site.cache.heavyRetry`. Anything this heavy must go through it, and
  never be retried per request (it kept the lists down on Dec 23 2026). The home page asks
  for `itemsOnly`. Uncached, they overloaded D1 on Dec 21 2026 ("D1 DB is
  overloaded", /health 503): never run a full-table query per page view.
- **Saved on demand** (`lib/demand.ts`). Crawlers open every page about once, so
  a visit alone saves nothing: a movie, show or person is saved only when
  `inDemand()`: `site.saving.minViews` views (bots left out) in `days` days, or
  it's followed, picked or in a collection. The view being served isn't counted
  yet, so the visit after the third one saves. Otherwise the page's people go in the edge cache as
  one entry (`people:movie:603`, dropped after a day). Following a title saves
  it at once, and scheduled jobs save what they look up. A title already saved
  is still updated when its tally changed, whoever opens it. Never add a D1
  write per page view beyond the counters (renewing a person's existing
  record is the one exception). Text pages, embeds and share images
  pass `extras = false` (no accent or community lookups).
- **Slow or missing Wikidata** (`lib/people.ts`). Pages wait
  `site.wikidataWaitMs` for Wikidata, then use what's on record; the late
  answer is kept for the next visit. Jobs and alerts wait for the full answer.
  Expired person records stay in D1 for `site.cache.personKeep`: a dead
  person's is always reused, anyone's when Wikidata doesn't answer, and
  unwanted movie and show pages reuse them for `personReuse` without asking.
  Person pages always ask. Looked-up people who already have a row are renewed
  in place (one billed row); new rows are still only for wanted pages.
- **Saved titles and lists.** `moviePage()`/`tvPage()` save wanted pages with
  `waitUntil(saveTitle())` (daily per title, or after an hour when its tally
  changed; people and deaths already on record are rewritten only when they
  differ, because written rows are the main D1 cost). The cron job
  (`*/10 * * * *`) adds one popular unsaved title and re-checks one stale
  one per run (`site.refresh`), staying inside the subrequest limit. Lists,
  the home page sections and the sitemap read only D1, never TMDB. Every
  list is also at `/api/v1/lists/{name}`.
  "Most gone", "Last one standing" and "Still here" have partial indexes in their exact order (`src/db/schema.ts`);
  their conditions are written out in the query, not bound, or SQLite ignores the index.
- **Year in review** (`lib/years.ts`, `/deaths/{year}`, from `site.years.first`). One permanent
  page per year; never change its address, other sites link to it. A year's rows (an index range
  of `death`) sit in the edge cache; the per-year counts and the titles that lost the most cast go
  through `cachedHeavy()`. People are ranked by `death.fame` (TMDB votes × size of part,
  `lib/best-known.ts`), looked up once per person by the `best-known` job: an item is a month of
  deaths, newest first, queued hourly while anyone is missing (partial index `death_fame_missing`).
  After changing how credits score, raise `SCORING_VERSION`: the next hourly run looks everyone up again.
  A year is `ready` (indexable, in the sitemap, shows its best known) with `minPeople` and
  `readyShare` of them looked up. The home page pins the year in December and January.
- **Background jobs** (`lib/jobs.ts`, `/admin/jobs`, `/api/v1/admin/jobs`).
  Finite work (the popularity seeder, the TMDB changes job, the genre
  backfill) goes through the
  queue, never a bare loop in the cron: the owner can see progress, rate,
  errors and every cron step, and pause, resume, cancel or retry. Each run
  shares `site.jobs.maxItemsPerRun` items between active jobs, inside
  `site.jobs.timeBudgetMs`. A new job type is an entry in `JOB_TYPES` with
  `parse`, `load` (build the item list, maybe over several runs) and
  `process` (one item). The cron's own steps (refresh, alerts, cleanup) are
  timed and recorded in `status:cron-history`; job details stay off the
  public status. The jobs, collections and posts endpoints are the owner APIs that also take a
  signed-in owner session (`withAdmin`), so their pages can drive them.
- **New deaths** (`lib/new-deaths.ts`, "deaths" job). Queued hourly when a finished day hasn't been
  read, starting at the last day read (up to `site.jobs.deathsLookBack` days back), so no day is
  skipped. It never waits for the "changes" job, whose titles can take days. Days are read one at a
  time: TMDB stops at 500 pages.
- **Genres, filters and pages.** Saved titles keep TMDB genre ids
  (`title.genre_ids`, "|18|35|"; null until known, filled by the `genres`
  job, which queues itself hourly while any are missing). Every list and search take the same filters
  (`lib/filters.ts`) and lists are paged with a total count. Both answer with
  `genres` (genres among the results, other filters applied) and pickers offer
  only those. Filtered search reads TMDB pages until `site.search.minResults`
  match (at most `maxPages`, continue with `nextPage`); the cast range there
  matches only saved tallies. Genre count columns need their own SQL aliases
  (D1 names columns by their text, so same-shaped expressions collide). Person pages filter their whole filmography with genre chips
  (`/api/v1/person/{id}/credits`, no extra TMDB call). Web pages use
  `BrowseFilters`/`MoreLink` (plain GET forms and links; `scripts/browse.ts`
  swaps results in place). Filtered or paged views are `noindex`.
- **SEO.** Title pages use `seoTitle()`, `answer()` (also shown on the page
  with the checked date) and `jsonLd()`. Only day-precision dates go in
  JSON-LD. New public pages go in `pageEntries()` (`lib/sitemap.ts`); the
  sitemap lists only titles with a known death and the people in them, in files of
  `site.sitemap.perFile`. `person_index` holds the cast of saved titles with a known
  status (`site.sitemap.peoplePerTitle` each, written by `saveTitle()`); its `with_dead`
  marks people seen in a title with a death. It started at 0 for everyone on Dec 29 2026, so
  living people join as their titles are saved again. Pages with no life records are `noindex`
  (`noLifeRecords()`), but never when a lookup failed (`warnings`).
- **AI crawlers** (`lib/ai-text.ts`, middleware). Known AI agents (`AI_AGENT`;
  not Googlebot or Bingbot), clients preferring `Accept: text/markdown`, and
  anyone at a movie/show/season/episode/person URL plus `.md` get a few KB of
  Markdown (answer, facts, top 30 cast with status, links) instead of the page.
  Same lookups as the page, minus where to watch and the filmography browser.
  Negotiated answers are `private` with `Vary`; `.md` URLs are `public` with a
  canonical `Link` header. `/llms.txt` explains it; robots.txt keeps AI agents
  off `/og/` and `/_astro/`, and shuts out the ones blocked in Cloudflare
  (`BLOCKED_CRAWLERS`; keep the two in step).
- **Growth tracking** (`lib/attribution.ts`, `lib/growth.ts`). The middleware
  counts an arrival (one `visit_day` upsert) on a visitor's first HTML page
  view (no `cc_src` cookie) or a tagged one (`?ref=`, `?utm_source=`); bots
  and `/api/` are skipped. Sign-up copies the cookie into `signup_source`
  (Better Auth `databaseHooks`). The Share button adds `?ref=share`.
  Aggregates only: no per-visitor rows, nothing personal in the cookie.
  Activation = `site.growth.activationFollows` follows within
  `activationHours` of signing up. Everything shows in `/api/v1/admin/growth`
  and as `growth.*` metrics in the site report; keep those ids stable.
- **Person pages** show a follow prompt to signed-out visitors when the
  person is alive (`FollowPrompt`: sign up, come back with `?follow=1`, the
  main `FavButton` is followed) and "Report a mistake" (`ReportMistake`,
  `POST /api/v1/reports`, on the `EMAIL_LIMITER`).
- **Email.** `sendEmail()` never throws and skips without `RESEND_API_KEY`.
  Sign-up sends the welcome email, which is also the email confirmation;
  death alerts need a confirmed address. Password reset links go to
  `/reset-password?token=…`. Requests that send email have their own
  limiter (`EMAIL_LIMITER`, 5/min per IP; `EMAIL_PATHS` in `rate-limit.ts`).
- **Death alerts** (`lib/alerts.ts`) run after the refresh in each cron run,
  capped by `site.alerts` (people checked, emails sent). Only deaths within
  `recentDays` and not from before the user opted in; `alert_sent` makes
  sure nobody hears twice. Every alert has a one-click unsubscribe link.
  The query (`lib/alerts-query.ts`) goes from recent deaths to followers:
  `death_credit` is indexed by person only, so never look up a title's cast
  there (`WHERE title_key = …` reads all 1.6 million rows).
- **Last one standing.** `lastSurvivor` on a title: exactly one alive and at
  least two dead (whole cast, else top-billed 10). Saved on `title` for the
  `last-one-standing` list.
- **The cast through the years** (`lib/through-years.ts`, `CastYears.astro`,
  `scripts/years.ts`). Facts and chart are server HTML (search engines must see
  them); the script only adds "Play the years". Counts use whole finished years,
  so year-only deaths are never guessed, and leave out people born after the
  release or dead before it. Shown only with enough dates (`site.throughYears`):
  don't lower it to fill thin pages.
- **Share images.** Hand-laid-out SVG + resvg, no satori (newer satori
  compiles wasm at runtime, which Workers forbid). Fonts are TTF in
  `src/assets/og` imported as `.bin`; wasm is imported with `?module`.
- **Embeds** (`lib/embed.ts`, `/widgets`, Embed button on movie, show and person
  pages). The main embed is a `div.castcasket` plus `/embed/v1.js` (versioned:
  breaking changes get v2), which batches every widget on a page into one
  `/api/v1/embed?items=` call and draws cards in a Shadow DOM; the batch works out
  at most `site.embed.batchLookups` uncached items (rest `pending`). Fallbacks: the
  iframe card (`/embed/{kind}/{id}`, no scripts, framable anywhere: the middleware
  skips `x-frame-options` there and doesn't count those loads as arrivals) and SVG
  badges (`/badge/…svg`, `flat` or `card`). The Embed data (`cachedEmbed()`) sits in the
  edge cache for its refresh tier, one copy for every format (`site.embed.tiers`: news 1 h, watch 6 h, active
  1 day, settled 7 days), so views cost nothing past one build per tier per data
  center. Titles read the saved tally and are looked up again only when it's
  older than the tier. The single JSON endpoint, which crawlers use and embeds don't, reuses a saved
  tally up to `site.embed.jsonReuse` old for titles not in demand (`savedEmbed()`), without putting it
  in the shared edge copy. Cloudflare challenges `/widgets/{kind}/{id}` (robots.txt lists it) and
  that JSON endpoint (`/api/v1/embed/…`, bots were most of its traffic), so scripts can't use it: the docs point to
  `/api/v1/embed?items=`. Never challenge that one, `/embed/`, `/badge/` or the rest of `/api/`, which can't answer one. The per-IP limit applies only on a cache miss. Clicks come
  back `?ref=embed` (source `embed`, channel `referral`).
- **Link previews.** `Layout.astro` writes Open Graph and Twitter tags into
  the server HTML on every page (crawlers don't run scripts). Title pages use
  their header backdrop (`backdropLarge`, 1280×720), falling back to the share
  card, then the poster; people and picks use their cards; everything else
  the site card (`/og/site/default.png`). Constants in `lib/og-meta.ts`.
- **Where to watch.** A thin strip under the title header (`WatchStrip`):
  streaming logos, then rent or buy, linking to TMDB's watch page, with the
  JustWatch credit (required). Hidden when the country has nothing. Pages use
  the visitor's country; the API takes `?region=` (default US) so shared
  caches stay right. Only the page functions given a region look it up.
- **Pages and sharing.** Movie, show and person pages are themed from their
  poster/photo: the wrapper gets `.accented` plus `accentStyle()`, which
  re-points `--site-primary`, so primary utilities follow (still tokens, so
  dark mode works). "Follow" in the UI is a favorite. `interest_day` holds
  one row per thing per day with activity: views (middleware `VIEWED`, bots
  skipped) and follower/pick totals written by `snapshot()` on change.
  Keep it that light: no per-view rows, no history beyond what's charted.
- **Pick lists** can be followed by other signed-in users (`pick_follow`,
  `/api/v1/me/followed-picks`, Follow button on `/picks/{id}`), but a list is
  never pickable itself. The account page lists your own lists first, then the
  ones you follow; it's `no-store` and reloads when restored by Back, so it never
  shows an old copy. Its sections load independently (one failure never hides the rest).
- **Special collections** (`lib/collections.ts`, `/collections`, `/admin/collections`,
  `/api/v1/collections`, `/api/v1/admin/collections`). Owner-curated lineups of people, movies
  and shows (a holiday list, "Cheers: who's still here"), made only through the owner API (the
  admin page calls it too). The state (draft, scheduled, live, ended, archived) is worked out
  from `published`, `starts_at`, `ends_at` and `archived_at` on every read: no cron step.
  Featured live ones are pinned to the home page (`site.collections.homeMax`); live, ended and
  archived ones are public and in the sitemap. People get status like pick lists
  (`peopleWithStatus()`), titles show saved tallies (D1 only). Items are looked up on TMDB
  when added (at most `site.collections.lookupsPerChange` per change). Views are counted in
  `interest_day` with kind `collection` and the row id.
- **Blog** (`lib/posts.ts`, `/blog`, `/blog/{slug}`, `/blog/rss.xml`, `/admin/posts`,
  `/api/v1/posts`, `/api/v1/admin/posts`). Commentary about the permanent pages: facts stay on movie,
  show, person, list and collection pages; posts embed and link them. Markdown with shortcode lines
  (`{{movie:603}}`, `{{person:31 caption}}`, `{{list:most-gone}}`, `{{collection:slug}}`) and ref links
  (`[x](movie:603)`); raw HTML is escaped. Rendered once on save (embeds become `<cc-embed>` tags),
  mentions stored in `post_mention` (looked up on TMDB on save, at most `site.posts.lookupsPerChange`),
  so a view reads D1 only (people status via one batched `peopleWithStatus()`). States (draft,
  scheduled, live, archived) are worked out on read like collections. "Written about this"
  (`AboutPosts`, `postsAbout()`) sits on title, person, list and collection pages: edge cached
  (`readCacheSeconds()`), one indexed check first; never add more per-view work there. The home page
  shows `latestPosts()`. Live posts are in `pageEntries()`. Views count in `interest_day` (kind `post`).
  `/admin` is the owner hub (posts, collections, jobs, content, reports); `/api/v1/me/stats` returns
  `admin` so the header menu shows it.
- **Account page and header.** `/account` has three tabs (`?tab=`): Following
  (default: people, then movies and shows with their cast counts), Pick lists
  (yours, then ones you follow) and Settings (alerts, public profile). Sign out
  lives only in the header menu (`AccountMenu.astro`). The header score is the
  user's tally (`lib/tally.ts`, same numbers as the public profile): alive in
  `alive` green, dead in `dead` violet, across followed people, casts of
  followed titles and picks. It's cached per user (`site.tally`) and
  `forgetTally()` runs on every favorite/pick write, so a page view is one D1
  cache read; keep it that way (no per-view TMDB calls).
- **Public profiles** (`lib/profile.ts`, `/u/{handle}`, `/api/v1/users/{handle}`,
  `/api/v1/me/profile`). Private by default; a private profile is 404 to
  everyone but its owner (who sees a preview). Shows name, Google photo, bio,
  follows, picks and the headline stats; never the email. `noindex` and not
  in the sitemap. Title stats read saved tallies (D1) and look up at most
  `site.profile.titleLookups` unsaved titles per view. Share card
  `/og/profile/{handle}.png` is cached an hour.
- **Site report** (`lib/site-report.ts`, `/api/v1/admin/report`). One call
  for a central dashboard in the open "site report" shape (`docs/site-report.md`,
  `docs/site-report.openapi.json`, spec version 1): checks, costs, limits,
  metrics, series, jobs, links. Read with `ADMIN_READ_TOKEN`; reads D1 and the
  cached usage report only. Keep metric and check ids stable (the dashboard's
  history follows them) and the output valid against the spec.
- **Content checks** (`lib/content-checks.ts`, `docs/content-checks.md`, `/admin/content`).
  Every `site.contentChecks.everyDays` the cron job checks that what the site says is
  still true (sampled people vs Wikidata, impossible dates, home examples, contact
  address, outside links, the daily changes job) and keeps one row per check, forever.
  Primary key or index reads only, never a table scan. A new problem emails
  `ADMIN_EMAILS` once. "skipped" means it couldn't be checked, never a pass; it's retried hourly. Results are owner only. A new
  outside link in a page goes in `site.contentChecks.links` (a test checks). Reading the
  copy is by hand, monthly: follow the doc and add an entry to `src/config/content-reviews.ts`.
- **Usage and cost.** Every outside call that costs or is limited goes
  through `count()` in `lib/usage.ts` (tmdb, wikidata, email, og), which adds
  up in memory and writes every few seconds. TMDB and Wikidata go through
  `countLookup()` (`lib/paths.ts`), which also counts them under the kind of
  page being served; the middleware counts requests the same way, one in
  `site.pathSample`. A new top-level route needs its name in `PAGES` or `API`
  there, or it counts as "other". Projections use recent full days
  (`lib/projection.ts`). The
  report is owner only (`ADMIN_TOKEN` bearer, 404 otherwise) and keeps the
  same `version: 1` shape on every site for a central dashboard: costs,
  `storage` (size and rows per table), `traffic` (per day, edge bandwidth/visitors/cache, site activity) and `limits` (each plan limit with a
  status). Keep `site.costs` (prices and `limits`) in step with Cloudflare's
  and Resend's pages.
- **One search.** The header/home search (`SearchBox`, `/search`) finds movies, shows and people, with Follow and Pick right in the results. Account and picks pages don't have their own search; they point to it (`[data-focus-search]`).
- **Accounts are API first.** Every account feature is a `/api/v1/me/*`
  endpoint (docs/api.md); web pages call the same endpoints from the
  browser. `withUser()` in `lib/api.ts` checks the session (cookie or
  bearer) and requires JSON for changes (CSRF guard). Pages never look up
  the session just to draw the header: `looksSignedIn()` checks the cookie.
  Never trust names or photos from the client: look them up on TMDB.
- **API stability.** The Android app depends on `src/lib/titles.ts` shapes.
  Add fields freely; renaming or removing one needs `/api/v2`. Update
  `src/lib/openapi.ts` and `docs/api.md` with any change: `tests/openapi.spec.ts`
  fails on an undocumented route or a response field the spec doesn't list.
  The "Mobile app contract" check (`.github/workflows/mobile-contract.yml`)
  writes the PR's spec with `scripts/dump-openapi.mjs` and fails when it
  drops or retypes anything the app uses (`scripts/mobile-contract/`, a copy
  of mrpatg/castcasket-mobile's contract and checker; don't edit it here).
  If an app change goes with it, update the app and sync the copy first.
- **API docs.** `/api` renders `/openapi.json` (no Swagger UI, no
  dependency). Owner endpoints live only in `/openapi-admin.json` and the
  page's Admin section, shown to `isAdmin()`; the endpoints themselves still
  take only the `ADMIN_TOKEN` bearer.
- **Colors.** Use theme tokens: `primary`, `canvas`, `surface`, `ink`, `muted`,
  `line`, plus `alive` (green) and `dead` (mourning violet) for cast status.
  No raw Tailwind colors (they break dark mode). Light/dark follows the
  device unless picked with `ThemeSwitch` in the footer (cookie, `/theme`).
- **Mobile style guide.** `src/config/tokens.ts` (served at `/styleguide.json`),
  `docs/mobile/style-guide.md` and `docs/mobile/CastCasketTheme.kt` describe the
  look for the Android app. When colors in `site.ts` or `global.css`, radii or
  type change, update all three (a test checks tokens against `global.css`).
- **Brand kit** (`brand/`). Logo files (mark and wordmark, light and dark, SVG
  with outlined text plus PNG), palette image, social preview, a screenshot and
  `brand/README.md` (what CastCasket is, voice, name, colors, type). The README
  header uses them. If the mark, colors or tagline change, update `brand/` too:
  regenerate the files from `Logo.astro`'s paths, `site.colors` and Open Sans
  Bold (`src/assets/og/open-sans-700.bin`).
- **Attribution.** TMDB's terms require the footer notice; keep it.
- **Privacy and terms.** `/privacy` and `/terms` are linked from the footer and
  from Google's OAuth consent screen. Keep `/privacy` in step when accounts,
  sign-in, email or cookies change. `public/castcasket-logo-120.png` is the
  Google consent screen logo (120×120, from the favicon mark).
- **Secrets.** `TMDB_API_KEY`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` ("Continue with Google" shows only with both; redirect URI `https://castcasket.com/api/auth/callback/google`), and for the usage report `ADMIN_TOKEN` (plus the optional read-only `ADMIN_READ_TOKEN` for a dashboard), `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_ZONE_ID`, and `ADMIN_EMAILS` (comma-separated owner addresses for the owner API docs): `.dev.vars` locally,
  `npx wrangler secret put <NAME>` in production. Without
  `BETTER_AUTH_SECRET` the site works and accounts are off. Never commit it.
  Without `RESEND_API_KEY` emails are skipped. `TMDB_BASE_URL`,
  `TMDB_IMAGE_URL`, `TMDB_EXPORT_URL`, `WIKIDATA_SPARQL_URL`, `RESEND_BASE_URL`, `CF_GRAPHQL_URL`, `DNS_JSON_URL` and `LINK_CHECK_URL` exist only so tests can point at fakes.
- **Tests** (`tests/*.spec.ts`; the fake also takes Resend emails, read back at `/__emails`): `npm test` builds, starts the site on
  an empty D1 and a fake TMDB/Wikidata (`scripts/mock-upstream.mjs`, data in
  `tests/fixtures/data.mjs`, all made-up people), and checks pages, API,
  caching, lists, sitemap, JSON-LD, the cron job
  (`GET /cdn-cgi/handler/scheduled`) and 375px dark mode. That site saves every
  title at once (`SAVE_MIN_VIEWS=0`); `tests/demand.spec.ts` and
  `tests/slow-wikidata.spec.ts` use a second one
  (port 8790, own state) with the live rule. Add a test for every feature. In a sandbox
  with its own Chrome, set `PW_CHROMIUM_PATH`.
- **Changelog.** Every PR adds its own file, `src/config/changelog/{PR number}.ts`
  (open the PR, then add it; copy a recent one): the merge day (UTC), a short
  title and one to three plain bullets a visitor would understand. The site
  sorts them by day, then PR number. Never put entries in
  `src/config/changelog.ts`: every open PR would conflict there. Owner-only and behind-the-scenes changes count too; the
  PR holds the detail.
- Every schema change gets a migration (`npm run db:generate`).
- Run `npm run check` before committing.

## Deploy

- Workers Builds on `master`: build `npm run build`, deploy `npm run deploy:ci`
  (applies D1 migrations, then deploys). `scripts/deploy-guard.mjs` refuses
  other branches, and local deploys from anything but a clean, up-to-date
  `master`.
- `/health` returns `version` (the commit), D1 status, whether every bundled
  migration is applied (`migrated`, `pending`; `lib/migrations.ts` reads
  `d1_migrations`) and whether `TMDB_API_KEY` is set. The deploy command must be
  `npm run deploy:ci`: a plain `wrangler deploy` skips migrations, and the site
  then runs new code on an old schema (/health 503, "Database migrations" on /status).
- `deploy:ci` doesn't build (Workers Builds runs `npm run build` first), and
  wrangler deploys whatever is in `dist/`, so the guard refuses it outside
  Workers Builds: run locally it put a stale Dec 10 build back live on Dec 15.
  Locally use `npm run deploy` (builds first) or `npm run db:migrate:remote`.
- Custom domains: `SITE_HOSTS` and `PRIMARY_HOST` in `wrangler.jsonc`.

## Ideas

- [x] Google sign-in on the website
- [x] Google sign-in for the Android app (Android OAuth client, `idToken` sign-in)
- [ ] Android app on top of `/api/v1`
