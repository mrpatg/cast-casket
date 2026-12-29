# CastCasket API (v1)

**The contract is [`/openapi.json`](https://castcasket.com/openapi.json)** (OpenAPI 3.1, from
`src/lib/openapi.ts`), readable at [castcasket.com/api](https://castcasket.com/api). Point any OpenAPI
tool at it, e.g. to generate a Kotlin client. The owner endpoints are in `/openapi-admin.json`
(404 except for the owner: the `ADMIN_TOKEN` bearer, or signed in with a confirmed address in the
`ADMIN_EMAILS` secret), and show in an Admin section of `/api` only for the owner. This file is the
longer, human write-up; keep both in step.

For Postman, [`/postman.json`](https://castcasket.com/postman.json) is the same API as a Postman v2.1
collection (made from the spec on every request, `src/lib/postman.ts`): one folder per tag,
`{{baseUrl}}` and `{{token}}` variables, and sign-up/sign-in save the token for the signed-in
requests. Insomnia, Bruno and Hoppscotch import `/openapi.json` directly. `/api` offers both as downloads.

Public, read-only JSON for the website and the Android app. Base URL:
`https://castcasket.com/api/v1`. Every response allows any origin (CORS `*`)
and is cacheable for 5 minutes. Errors are `{"error": "message"}` with a
status: 400 bad request, 404 not found, 429 too many lookups (120 a minute per
IP), 502 TMDB unreachable, 503 the TMDB key is missing or rejected.

IDs are TMDB ids. The shapes are defined in `src/lib/titles.ts`
(`SearchPage`, `TitlePage`, `CastMember`, `CastStats`). Fields may be added in
v1 but never renamed or removed; a breaking change gets `/api/v2`.

| Endpoint | Returns |
| --- | --- |
| `GET /search?q={query}&page={n}` | `SearchPage`: movies and TV shows in `results` (each with `genres` and the saved `tally` when it has been looked up before), and people on the same TMDB results page in `people` (`{ id, name, photo, knownFor, path }`, as in `/people/search`). Takes the [filters](#filters-and-pages) |
| `GET /movie/{id}` | `TitlePage` with `kind: "movie"` |
| `GET /tv/{id}` | `TitlePage` with `kind: "tv"`: whole-series cast (top 150 by episodes), `seasons` |
| `GET /tv/{id}/season/{n}` | `TitlePage` with `kind: "season"`: that season's cast, `episodes`. Season 0 is Specials |
| `GET /tv/{id}/season/{n}/episode/{e}` | `TitlePage` with `kind: "episode"`: cast plus guest stars (`guest: true`) |
| `GET /lists/{name}?page={n}&limit={n}` | `{ name, heading, short, description, filters, page, limit, total, totalPages, hasMore, items }`, paged and filtered ([below](#filters-and-pages)). `name` is `recent-losses`, `most-gone`, `last-one-standing` or `still-here` (items are `ListTitle`, with `genres` and `lastSurvivor` when only one is left), or `recent-deaths` (items are `ListDeath`: `path` (their person page), `titles` (up to 4, biggest cast first), `latest` (most recent saved title, with `kind` and `year`) and `credits` (`{ movies, shows }` counts)). See `src/lib/lists.ts` |
| `GET /deaths` | `{ items }`: every year in review, newest first: `{ year, path, complete, ready, total, top }` (`top`: up to 3 best-known names) |
| `GET /deaths/{year}?month={1-12}&age={group}&sort={known\|date}&page={n}&limit={n}` | The year in review: `total`, `medianAge`, `months` (all 12, each with `count` and `top`), `ages`, `best` (the 12 best-known people), `titles` (casts that lost the most) and `people` (everyone, paged; the filters apply only here). People are `{ id, name, path, died, diedPrecision, age, photo, knownFor }`. `ready: false` means the best-known titles are still being looked up. Age groups: `under-50`, `50-64`, `65-79`, `80-89`, `90-plus`. Years start at 1950. See `src/lib/years.ts` |
| `GET /collections?view={live\|archive}&page={n}&limit={n}` | `{ view, items, page, limit, total, totalPages, hasMore }`: special collections (hand-picked by the site owner). `live` (default) is what's live now, featured first; `archive` is ended or archived ones, most recent first. Items are `CollectionSummary`: `{ slug, name, description, path, url, state, featured, startsAt, endsAt, counts: { people, movies, shows, total }, images, updatedAt }` |
| `GET /collections/{slug}` | `Collection`: the summary plus `people` (same shape as pick list people: status, ages, photo, links, `note`, `position`), `titles` (`{ kind, id, name, path, year, poster, note, position, tally }`, `tally` being the saved `ListTitle` or null), `stats` (people), `titleStats` (across the titles' casts), `headline`. Drafts and scheduled ones are 404. See `src/lib/collections.ts` |
| `GET /posts?about={ref}&page={n}&limit={n}` | `{ items, about, page, limit, total, totalPages, hasMore }`: live blog posts, newest first. `about` (`movie:603`, `tv:1100`, `person:31`, `list:most-gone`, `collection:holiday-classics`) keeps the posts that mention it. Items are `PostSummary`: `{ slug, title, summary, path, url, author, date, updatedAt, readingMinutes, cover: { ref, small, large, wide } \| null, mentions: [{ kind, ref, name, path, image, year }] }` |
| `GET /posts/{slug}` | `Post`: the summary plus `state` (`live` or `archived`) and `html` (embedded cards as plain links in `<p class="cc-embed">` with `data-embed`, every link absolute). Drafts and scheduled posts are 404. See `src/lib/posts.ts` |
| `GET /embed?items=movie:603,person:6384` | Up to 20 embeds in one call (what `/embed/v1.js` uses): `{ items: [{ key, embed, html, pending }] }`. `embed` is the `Embed` below (null for unknown ids), `html` the card markup. At most 5 uncached items are worked out per call; the rest come back `pending: true` to ask again |
| `GET /embed/{kind}/{id}` | `Embed`: what a [badge or embedded card](#embeds) shows (`name`, `subtitle`, `headline`, `short`, `tone`, `stats` for titles or `person` for people, `note`, `checkedAt`), its `refresh` (`tier`, `seconds`, `nextCheck`) and the code to paste (`embed`: `widget`, `badge`, `card`, `iframe`, `html`, `markdown`). `kind` is `movie`, `tv` or `person`. Edge-cached for its tier. **Browsers only:** Cloudflare asks for a check here, so scripts and apps should use `GET /embed?items={kind}:{id}`, whose `embed` is the same object. See `src/lib/embed.ts` |
| `GET /genres` | `{ items: [{ slug, name, movie, tv }] }`: every genre filter, with the TMDB movie and TV genre ids it covers |
| `POST /reports` | "Report a mistake": `{ kind: "person"\|"movie"\|"tv", id, problem: "status"\|"dates"\|"photo"\|"links"\|"other", note? }` (note up to 500 characters). No account; 5 a minute per IP. `201 { ok, id, count }`; the same open problem reported again adds to `count`. Keeps no IP, email or account |
| `GET /changelog` | `{ build: { version, built }, items }`: the running build (short commit, build time) and every change to the site, newest first. Items are `{ date, pr, title, changes, url }` (`pr` and `url` are null for changes from before pull requests). Same data as `/changelog`, from `src/config/changelog.ts` |

## Example

`GET /api/v1/movie/238` (trimmed):

```json
{
  "kind": "movie",
  "id": 238,
  "title": "The Godfather",
  "path": "/movie/238-the-godfather",
  "released": "1972-03-14",
  "summary": "Released in 1972 · 175 min · 58 cast members",
  "links": { "tmdb": "…", "imdb": "https://www.imdb.com/title/tt0068646/", "wikipedia": "…", "wikidata": "…" },
  "stats": { "total": 58, "alive": 9, "dead": 45, "unknown": 4, "percentDead": 83, "verdict": "Mostly gone", "tone": "dead" },
  "mainCastStats": { "total": 10, "…": "…" },
  "latestDeath": { "id": 3085, "name": "…", "died": "2025-…", "age": 89 },
  "lastSurvivor": null,
  "throughYears": { "year": 1972, "counted": 59, "averageAge": 39, "milestones": [{ "years": 10, "year": 1982, "alive": 55 }], "…": "…" },
  "cast": [
    {
      "id": 3084,
      "name": "Marlon Brando",
      "character": "Don Vito Corleone",
      "episodeCount": null,
      "order": 0,
      "guest": false,
      "status": "dead",
      "born": "1924-04-03",
      "died": "2004-07-01",
      "age": 80,
      "ageApproximate": false,
      "bornPrecision": "day",
      "diedPrecision": "day",
      "photo": { "small": "https://image.tmdb.org/t/p/w185/…", "large": "https://image.tmdb.org/t/p/h632/…", "source": "tmdb" },
      "links": { "tmdb": "…", "imdb": "https://www.imdb.com/name/nm0000008/", "wikipedia": "https://en.wikipedia.org/wiki/Marlon_Brando", "wikidata": "…" }
    }
  ],
  "castTotal": 58,
  "seasons": [],
  "episodes": [],
  "warnings": [],
  "checkedAt": "2026-12-07T22:30:00.000Z"
}
```

(Numbers above are illustrative, not live data.)

## Embeds

Live widgets and badges for other sites (`src/lib/embed.ts`, `/widgets`, and an **Embed**
button on every movie, show and person page that opens `/widgets/{kind}/{id}` with the code):

| Address | What |
| --- | --- |
| `/embed/v1.js` + `<div class="castcasket" data-kind="movie" data-id="603"><a href="…">…</a></div>` | **The main embed.** The script finds every such element, asks `/api/v1/embed?items=…` for all of them in one request (20 per call) and draws each card in a Shadow DOM (no CSS leaks either way), sized to fit. `data-theme="light\|dark"` overrides the device. The link inside stays as the fallback and a plain backlink. `CastCasket.load()` picks up elements added later. Cached a day; breaking changes get `/embed/v2.js` |
| `/embed/{movie\|tv\|person}/{id}?theme=auto\|light\|dark` | The same card as an `<iframe>` page (420×180), for sites that strip scripts but allow iframes (some blogs and forums). No scripts or cookies; any site may frame it |
| `/badge/{kind}/{id}.svg?style=flat\|card&theme=light\|dark` | SVG badge: `flat` like a shields.io badge ("Midnight Ferry \| 40% gone"), `card` 400×112 with the status bar (dark only for `card`) |
| `/api/v1/embed?items={kind}:{id},…` | The same data as JSON, up to 20 at once. Items not worked out yet come back `pending`: ask again shortly |
| `/api/v1/embed/{kind}/{id}` | One item as JSON, for a look in the browser only (Cloudflare asks for a check, which scripts can't pass). For a title few people open, it can be up to a week old (see `checkedAt`); the embeds and badges above keep their own refresh times |

**Refresh tiers.** How long each is kept depends on how likely it is to change (`site.embed`):
`news` 1 hour (a death in the last 30 days), `watch` 6 hours (a living person 80+, or a cast
from 40+ years ago with someone alive), `active` 1 day (anyone else alive, or nothing known),
`settled` 7 days (everyone on record has died). The answer goes in the edge cache for that long
(per data center), one copy shared by the widget, iframe, badges and JSON, so a busy page costs one lookup per tier however often it's seen,
and one nobody views costs nothing. Browsers keep it at most an hour. Titles read the saved tally
and are looked up again only when it's older than the tier (and then saved if the tally changed
or the title is in demand, `src/lib/demand.ts`). The
per-IP limit counts only cache misses. Clicks come back tagged `?ref=embed` (growth report:
source `embed`, channel `referral`); loads inside other sites aren't counted as arrivals.

## Status rules

- `dead`: a death is on record (Wikidata, else TMDB). `died` is `null` when only the decade or
  century is known. A death date in the future is a mistake at the source and is ignored.
- `alive`: a birth date, no death date, and age 105 or under.
- `unknown`: anything else. `percentDead` leaves unknowns out.
- `age` is today's age, or age at death. `ageApproximate` is true when a date
  is only known to the month or year (`bornPrecision` / `diedPrecision`);
  a year-only date is sent as `YYYY-01-01` (TMDB dates on January 1 count as year-only).
- `warnings` explains gaps, e.g. Wikidata being down or lesser-billed cast
  not yet checked (they fill in on later requests).

Credit TMDB in any app that shows this data: "This product uses the TMDB API
but is not endorsed or certified by TMDB."

## Filters and pages

Lists, search and person credits read the same query parameters (`src/lib/filters.ts`):

| Parameter | Meaning |
| --- | --- |
| `genre` | A genre slug from `/genres`, e.g. `drama`, `science-fiction`. One list covers movies and shows: TMDB's combined TV genres count as both ("Sci-Fi & Fantasy" is `science-fiction` and `fantasy`) |
| `kind` | `movie` or `tv` |
| `deadMin`, `deadMax` | Share of the cast (with a known status) that has died, 0–100, inclusive. The alive share is the rest. `0`–`100` is the same as no filter; otherwise titles with no records are left out |
| `yearMin`, `yearMax` | First year (for shows, the year it started) |
| `page`, `limit` | Page from 1; items per page (max 100; lists default 30, credits 24) |

A bad value answers 400 with a message. Paged responses carry `page`, `limit`, `total`
(matches across all pages), `totalPages` and `hasMore`, and echo the cleaned-up `filters`
(null means not filtered).

- **Lists**: every filter applies, except `recent-deaths`, which takes only `genre` and `kind`
  (people who were in a saved title of that genre or kind).
- **Search**: TMDB's search can't filter, so a filtered search reads TMDB results pages (20
  each) from `page` on until 10 movies and shows match or it has read 5 pages (cached, so
  repeats are cheap). Carry on with `?page={nextPage}` (null at the end); `scannedPages` says
  how many it read and `hidden` how many the filters left out. `deadMin`/`deadMax` only match
  titles with a saved `tally` (looked up before). People come from the first page read and
  are never filtered.
- **Person credits** take `genre`, `kind`, `yearMin`, `yearMax` and `sort`.

**Genre pickers.** Lists and search answer with `genres`: `[{ slug, name, count }]`, the genres
among the results matching the other filters (the genre filter aside), most first, with the
picked genre always listed (even at 0). Offer only these, so picking a genre never comes back
empty. Person credits have the same `genres`, over their whole filmography.

Items carry `genres` as slugs; map them to names with `/genres`. `TitlePage` has TMDB's
genre names in `genres` and the ids in `genreIds`.

## People

| Endpoint | Returns |
| --- | --- |
| `GET /people/search?q={query}` | `{ query, results: [{ id, name, photo, knownFor, path }] }` |
| `GET /person/{id}` | `PersonPage`: status, dates, photo, `photos` (up to 4), links, `knownFor` (top 24 credits, each with `date` and `genres`), `creditCount`, `genres` (`[{ slug, name, count }]`, most credits first, for genre chips), `recentCredits` (last year and upcoming), `community`, `accent`. See `src/lib/person.ts` |
| `GET /person/{id}/credits?genre=&kind=&yearMin=&yearMax=&sort=&page=&limit=` | `PersonCredits`: their whole filmography, filtered and paged (`items` are `PersonCredit`), with `genres` counted over everything. `sort` is `popular` (default), `newest` or `oldest`. Same TMDB data as `/person/{id}` |
| `GET /status` | `{ status: "ok" \| "degraded" \| "down", version, services: [{ name, ok, detail }], lastCronRun, counts }` (same as `/status`). `lastCronRun.purged` is the number of expired cache rows that run deleted (each run sweeps one slice of the cache table) |

**Followers, interest and colors.** Movie, show, season, episode and person responses include:

- `community`: `{ followers, picks, titleFollowers, views30d, history }`. `followers` is how many people follow it (favorites). For people, `picks` is how many pick lists include them, `titleFollowers` counts follows of the movies and shows in their top credits, and `history` is one entry per day with activity in the last year, oldest first: `{ day, views, followers, picks }` (follower and pick totals carried forward). Views count website and API views, not bots. Seasons and episodes report their show.
- `accent`: `{ light, dark, hue }` CSS colors taken from the poster or main photo (one readable on light backgrounds, one on dark), or `null` for gray images.

**Where to watch.** Movie, show, season and episode responses include `watch` for the country in `?region=` (two letters, e.g. `?region=GB`; default `US`): `{ region, link, stream, rent, buy, attribution }`. `stream` is subscription, free and free-with-ads services; each provider is `{ id, name, logo }` (TMDB logo URL or `null`), in TMDB's order, up to 8 per group; a service that both rents and sells is listed only under `rent`. `link` is TMDB's "where to watch" page for that country. `watch` is `null` when nothing is listed there. Seasons and episodes use the show's list. The data is by JustWatch: show `attribution` ("JustWatch") wherever you show the providers.

**Header image.** `TitlePage.backdrop` is the header image at 780px wide (for episodes, the episode still), and `backdropLarge` the same image at 1280px (the web page's link preview image). Both are `null` when TMDB has none.

**Share links.** Every page has a readable, stable URL: `/movie/{id}-{slug}`, `/tv/{id}-{slug}`, `/tv/{id}-{slug}/season/{n}`, `/person/{id}-{slug}`, `/picks/{id}`. Only the id matters; any other slug redirects to the right one.

**The cast through the years.** `TitlePage.throughYears` (movies and shows at least 5 years old, with dates for at least 5 of the cast; `null` otherwise, and always for seasons and episodes) has `year`, `counted` (cast members born by the release, not dead before it, and alive or with a date of death), `averageAge`, `youngest` and `oldest` at the release, `milestones` (`[{ years, year, alive }]`: still alive at the end of the year 10, 25, 50 and 75 years on, finished years only), `halfGoneYear`, `firstDeath` and `people` (top-billed 8: `{ id, name, character, ageThen, approximate }`). See `src/lib/through-years.ts`.

**Last one standing.** `TitlePage.lastSurvivor` is `{ id, name, character, age, scope }` when exactly one cast member is alive and at least two have died: `scope` is `"cast"` for the whole cast on record, `"main"` for the top-billed 10. Otherwise `null`.

**Share images.** `https://castcasket.com/og/{movie|tv|person}/{id}.png` and `/og/picks/{id}.png` are 1200×630 PNG cards (verdict, alive/dead bar, photo), cached for a day. Pages use them for `og:image`; the app can use them for its share sheet.

## Accounts (for the app)

Accounts use [Better Auth](https://www.better-auth.com/) at `/api/auth/*`, with email and password, or Google.

1. **Sign up:** `POST /api/auth/sign-up/email` with `{ "name", "email", "password" }`. **Sign in:** `POST /api/auth/sign-in/email` with `{ "email", "password" }`.
2. Read the **`set-auth-token`** response header, then send `Authorization: Bearer <token>` on every request. Sessions last 60 days.
3. **Sign out:** `POST /api/auth/sign-out`. **Current session:** `GET /api/auth/get-session`.
4. **Confirm email:** sign-up sends a welcome email with a confirmation link (it opens the site and lands on `/account`). `GET /me` shows `user.emailVerified`. Send it again with `POST /api/auth/send-verification-email` `{ "email", "callbackURL": "/account?verified=1" }`.
5. **Forgot password:** `POST /api/auth/request-password-reset` with `{ "email", "redirectTo": "/reset-password" }`. The answer is the same whether or not the account exists; the email links to `https://castcasket.com/reset-password?token=…` (works once, for 2 hours). The app can also set it directly: `POST /api/auth/reset-password` with `{ "token", "newPassword" }`. A reset signs out every session.
6. **Google (website):** `POST /api/auth/sign-in/social` with `{ "provider": "google", "callbackURL": "/account", "errorCallbackURL": "/signin" }` answers `{ "url" }`; send the browser there. Google returns to `/api/auth/callback/google`, which signs the person in (same user as an email account with the same address) and redirects to `callbackURL`. Only offered when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set.
7. **Google (app):** the same endpoint with `{ "provider": "google", "idToken": { "token" } }`, no browser. The token comes from the phone's Google account picker and must be made out to the website's **Web** client ID (`GOOGLE_CLIENT_ID`; `serverClientId` in the picker). Answers `{ "redirect": false, "token", "user" }` plus the `set-auth-token` header. A bad token is `401` `INVALID_TOKEN`. Google only joins an existing account with the same address when that account's email is confirmed; otherwise `401` `OAUTH_LINK_ERROR`. The Google Cloud project also needs an Android OAuth client per app package name and signing key.

Requests that send email are limited to 5 a minute per IP (`429`). Without `RESEND_API_KEY` on the server no email is sent: `GET /me/alerts` then has `emailEnabled: false`.

Everything under `/me` needs a session (`401` without one). Changes must send `content-type: application/json` (`415` otherwise). A list that isn't yours answers `404`.

| Endpoint | Does |
| --- | --- |
| `GET /me` | `{ user, favorites: [{kind, id}], picks: [PickListSummary], followedPicks: [FollowedPickList] }` |
| `GET /me/favorites` | `{ items: [Favorite] }`, people with current `status`, `born`, `died`, `age` |
| `POST /me/favorites` | `{ "kind": "movie" \| "tv" \| "person", "id": tmdbId }` adds one (names come from TMDB) and returns `{ item: Favorite }` |
| `DELETE /me/favorites/{kind}/{id}` | removes one |
| `GET /me/picks` | `{ items: [PickListSummary] }` |
| `POST /me/picks` | `{ "name", "note"? }` creates a list and returns the `PickList` |
| `PATCH /me/picks/{id}` | `{ "name"?, "note"?, "order"?: [personId, …] }` returns the `PickList` |
| `DELETE /me/picks/{id}` | deletes the list |
| `POST /me/picks/{id}/people` | `{ "personId", "note"? }` adds a person (max 20; adding twice does nothing) and returns the `PickList` |
| `DELETE /me/picks/{id}/people/{personId}` | removes a person and returns the `PickList` |
| `GET /picks/{id}` | public: anyone with the link. `mine` is true for the owner, `following` when you follow it |
| `GET /me/followed-picks` | `{ items: [FollowedPickList] }`: other people's lists you follow, newest follow first |
| `POST /me/followed-picks` | `{ "id" }` follows someone's pick list and returns the `PickList` (`400` for your own list, `404` for none; following twice does nothing; up to 200) |
| `DELETE /me/followed-picks/{id}` | stops following; `{ removed }` |
| `GET /me/profile` | `{ public, handle, bio, path, shareUrl }`; private by default (a handle is made from your name on first use) |
| `PUT /me/profile` | any of `{ "public": true \| false, "handle", "bio" }`. Handles are 3–30 lowercase letters, numbers and single hyphens (`400` otherwise, `409` when taken); bio up to 160 characters |
| `GET /users/{handle}` | public: a `PublicProfile`. `404` when private, except to its owner (`mine: true`, `public: false`) |
| `GET /me/stats` | `{ user: { name, image }, profile: { public, path }, tally: MyTally }`: the header score. `MyTally` is `{ alive, dead, percentDead, label, tone, people: { count, alive, dead, unknown }, titles: { count, checked, alive, dead, unknown }, picks: { lists, alive, dead }, byTitle: { "movie:603": { alive, dead, unknown, percentDead } }, checkedAt }`, counted over the people you follow, the casts of the movies and shows you follow (`checked` of `count` counted so far) and your picks. Cached; any follow or pick change counts again |
| `GET /me/alerts` | `{ deathAlerts, emailVerified, emailEnabled }` |
| `PUT /me/alerts` | `{ "deathAlerts": true \| false }` turns death alert emails on or off (`409` until the email is confirmed) |
| `POST /alerts/unsubscribe?token=…` | no sign-in: turns alerts off with the token from an alert email (also the one-click `List-Unsubscribe` target) |

**Death alerts.** When on, the background job (every 10 minutes) emails you when someone you follow dies: favorite people, everyone in your picks, and the cast of favorite movies and shows. Only deaths in the last 60 days, never one from before you turned alerts on, and never the same person twice.

A `PublicProfile` (`src/lib/profile.ts`) has `handle`, `name`, `avatar` (Google photo or null), `bio`, `public`, `mine`, `path` (`/u/{handle}`), `shareUrl`, `joinedAt`, `headline` (for example "Most of Pat's favorite actors are dead") and its `headlineTone`, `score` (`{ percentDead, alive, dead, label, tone }` over everyone in their follows and picks, each title's cast counted), `facts` (`[{ text, tone }]`), `people` (`{ stats, items: [Favorite] }`), `titles` (`{ stats, items: [{ kind, id, name, path, poster, year, stats | null, lastSurvivor }] }`; `stats` is null until that cast has been checked) and `picks` (`[{ id, name, path, count, stats }]`, the 12 most recently changed). Its share image is `/og/profile/{handle}.png` (public profiles only, cached an hour).

A `PickList` (`src/lib/picks.ts`) has `id`, `name`, `note`, `owner.name`, `mine`, `path`, `shareUrl`, `people` (each with `status`, `born`, `died`, `age`, `photo`, `links`, `note`, `position`), `stats` (same as a title's), `headline` (for example "14 of 20 still alive"), `followers` (how many people follow the list) and `following` (whether you do). Lists can be followed but never added to another pick list. A `PickListSummary` is `{ id, name, count, path, updatedAt }`; a `FollowedPickList` adds `owner.name`.

## Owner endpoints: calling them

The owner endpoints (`/api/v1/admin/*` and `/openapi-admin.json`) answer `404` to anyone else, as if they
didn't exist. Two bearer tokens:

- `ADMIN_TOKEN`: everything, reads and changes.
- `ADMIN_READ_TOKEN` (optional): every owner `GET`, nothing else. Changes answer `403`. Give this one to a dashboard.

The jobs, collections and posts endpoints and `/openapi-admin.json` also take a signed-in owner session (a confirmed address in
`ADMIN_EMAILS`). Answers are `private, no-store`. A request with a valid token skips the per-IP limit;
without one, GETs under `/api/v1/` share the limit of 120 a minute (`429`). There is no CORS preflight
(`OPTIONS` is a `404`): call these from a server. Errors are `{"error": "message"}`: `400` bad input or
invalid JSON, `403` a change with the read-only token, `404` not the owner or no such job, `415` a change
without `content-type: application/json`, `429`, `500`.

## Owner: site report

`GET /api/v1/admin/report` with either token (meant for `ADMIN_READ_TOKEN`). One call for a central
dashboard: checks, costs, limits, metrics, daily series, background jobs and links, in the open
"site report" shape (spec version 1, [docs/site-report.md](site-report.md), OpenAPI in
`docs/site-report.openapi.json`). Each part is read on its own; one that fails is `null` or empty with a
line in `warnings`. Costs, limits and series come from the usage report (cached 10 minutes); the rest is
live from D1. Code: `src/lib/site-report.ts`.

## Owner: usage and cost

`GET /api/v1/admin/usage?month=YYYY-MM` (default: this month so far; a value that isn't `YYYY-MM` is ignored, so check `period.month`) with `Authorization: Bearer <ADMIN_TOKEN or ADMIN_READ_TOKEN>`. Anyone else gets `404`. Not cached by browsers; the server keeps a report for 10 minutes (a past month for 30 days).

The shape (`UsageReport` in `src/lib/usage.ts`, `version: 1`) is meant to be the same on every site, so one dashboard can collect them:

```json
{
  "site": "CastCasket", "url": "https://castcasket.com", "version": 1, "currency": "USD",
  "period": { "month": "2026-12", "start": "2026-12-01", "end": "2026-12-07", "days": 7, "daysInMonth": 31, "current": true },
  "lines": [
    { "provider": "cloudflare", "service": "workers", "usage": { "requests": 0, "errors": 0, "subrequests": 0, "cpuMs": 0 }, "included": { "requests": 10000000, "cpuMs": 30000000 }, "estimatedUsd": 0, "projectedUsd": 0 },
    { "provider": "cloudflare", "service": "d1", "usage": { "rowsRead": 0, "rowsWritten": 0, "readQueries": 0, "writeQueries": 0, "storageBytes": 0 }, "…": "…" },
    { "provider": "tmdb", "service": "api", "usage": { "calls": 0 }, "estimatedUsd": 0, "…": "…" },
    { "provider": "wikidata", "service": "sparql", "usage": { "queries": 0 }, "…": "…" },
    { "provider": "resend", "service": "email", "usage": { "emails": 0 }, "included": { "emails": 3000 }, "…": "…" },
    { "provider": "cloudflare", "service": "cdn", "usage": { "requests": 0, "cachedRequests": 0, "bytes": 0, "cachedBytes": 0 }, "estimatedUsd": 0, "…": "…" },
    { "provider": "castcasket", "service": "share-images", "usage": { "drawn": 0 }, "…": "…" }
  ],
  "fixed": [{ "name": "Cloudflare Workers Paid", "monthlyUsd": 5 }, { "name": "castcasket.com domain", "monthlyUsd": 0.87 }],
  "totals": { "usageUsd": 0, "fixedUsd": 5.87, "estimatedUsd": 5.87, "projectedUsd": 5.87 },
  "storage": { "databaseBytes": 48201728, "tables": [{ "name": "cache", "rows": 18234 }, { "name": "title", "rows": 912 }, "…"] },
  "limits": [
    { "key": "cloudflare.d1.database-size", "label": "D1 database size", "used": 48201728, "limit": 10000000000, "unit": "bytes", "period": "none", "kind": "hard", "share": 0.0048, "status": "ok" },
    { "key": "resend.emails-day", "label": "Emails today", "used": 12, "limit": 100, "unit": "emails", "period": "day", "kind": "hard", "share": 0.12, "status": "ok" },
    "…"
  ],
  "limitStatus": "ok",
  "traffic": {
    "daily": [{ "date": "2026-12-01", "requests": 5210, "errors": 2, "cpuMs": 41000, "d1RowsRead": 90000, "d1RowsWritten": 3100, "edgeRequests": 7400, "bytes": 210000000, "cachedBytes": 150000000, "pageViews": 1900, "uniqueVisitors": 640 }, "…"],
    "edge": { "requests": 51800, "cachedRequests": 30100, "cacheRatio": 0.5811, "bytes": 1470000000, "cachedBytes": 1050000000, "pageViews": 13300, "uniqueVisitors": 4480, "threats": 3, "statusCodes": { "200": 50100, "404": 1200, "…": 0 }, "countries": [{ "country": "US", "requests": 31000, "bytes": 900000000 }, "…"] },
    "site": { "pageViews": { "movie": 4100, "tv": 2300, "person": 3800 }, "users": 42, "newUsers": 6, "newFollows": 31, "newPickLists": 4 },
    "paths": [{ "date": "2026-12-23", "path": "api-movie", "browsers": 5200, "bots": 340, "tmdb": 9100, "wikidata": 2100 }, "…"]
  },
  "warnings": []
}
```

- `estimatedUsd` is the cost beyond what the plan includes **if this site were alone on the Cloudflare account**. Allowances and the $5 base are per account, so a dashboard adding several sites should add their `usage` and price the total.
- `projectedUsd` is what the whole month will cost: usage so far, plus the average of the last `site.costs.projectionDays` (3) full days for the days left, priced over the allowances (`null` for past months).
- Cloudflare numbers come from its GraphQL Analytics API (they lag a few minutes; 31 days of D1 history). TMDB, Wikidata, email and share-image counts are CastCasket's own, per UTC day.
- `storage`: the database size now (from D1 itself; Cloudflare's latest figure when D1 doesn't say) and rows per table. The storage charge uses the average of each day's size over the month, not this figure.
- `limits`: each plan limit with `used`, `limit`, `share` (used ÷ limit) and `status` (`warn` from `site.costs.warnAt`, 80%; `over` at 100%), worst first. `kind: "hard"` means things stop working past it (database size, free-plan daily caps, Resend's free plan); `"included"` means past it you pay more. Which limits appear depends on `site.costs.workersPlan` (paid: monthly allowances; free: daily caps). `limitStatus` is the worst one, for coloring a site on a dashboard.
- `traffic`: `daily` has one entry per day of the period (Workers requests, errors, CPU, D1 rows; plus the zone's edge requests, bandwidth, page views and unique visitors when `CF_ZONE_ID` is set). `edge` totals the zone's traffic for the period: bandwidth (`bytes`), cache hit ratio, page views, unique visitors (summed per day), blocked threats, requests by HTTP status and the top 10 countries; `null` without `CF_ZONE_ID`. Bandwidth is free on Cloudflare, so the `cdn` line is always $0. `site` is CastCasket's own activity from D1: human page views by kind (bots left out), total and new accounts, new follows and new pick lists. `paths` shows what gets past Cloudflare, by kind of page (`movie`, `api-movie`, `embed-json`, `lists`, `jobs` for scheduled work…): requests from browsers and from self-declared bots, and the TMDB and Wikidata calls they caused, per day for the last 7 days, estimated from one request in `site.pathSample` (10).
- `warnings` lists anything that couldn't be read, such as missing Cloudflare credentials, plus every limit that isn't `ok`.
- Prices and fixed costs live in `site.costs` (`src/config/site.ts`).

## Owner: user metrics

`GET /api/v1/admin/users` with `Authorization: Bearer <ADMIN_TOKEN or ADMIN_READ_TOKEN>` (anyone else gets `404`, never cached). Aggregates only: no user ids, names, emails or IP addresses. Read live from D1. Shape: `UserReport` in `src/lib/user-metrics.ts`.

```json
{
  "site": "CastCasket", "version": 1, "generatedAt": "2026-12-09T22:00:00.000Z",
  "users": { "total": 120, "verified": 95, "unverified": 25 },
  "signups": { "last1d": 3, "last7d": 14, "last30d": 41, "daily": [{ "date": "2026-11-10", "signups": 1 }, "…30 days, today last"] },
  "signInMethods": { "email": 90, "google": 35, "both": 5, "other": {} },
  "active": { "last1d": 18, "last7d": 52, "last30d": 88, "signedIn": 97 },
  "follows": {
    "total": 640, "byKind": { "movie": 210, "tv": 150, "person": 280 },
    "usersWithAny": 80, "averagePerUser": 5.33, "averagePerFollower": 8,
    "distribution": { "none": 40, "1": 12, "2-5": 30, "6-20": 33, "21+": 5 },
    "last7d": 60, "last30d": 190
  },
  "topFollowed": {
    "titles": [{ "kind": "tv", "id": 1668, "name": "Friends", "path": "/tv/1668-friends", "followers": 14 }, "…10"],
    "people": [{ "kind": "person", "id": 4, "name": "…", "path": "/person/4-…", "followers": 9 }, "…10"]
  },
  "picks": { "lists": 33, "people": 410, "usersWithAny": 25 },
  "alerts": { "optedIn": 30, "optedInVerified": 27, "emailsSentLast30d": 6, "alertsSent": 11 },
  "profiles": { "public": null }
}
```

- `signups` windows are rolling (last 24 hours, 7 days, 30 days); `daily` is per UTC day.
- `signInMethods`: `email` has a password, `google` a linked Google account; someone with both counts in each and in `both`.
- `active`: distinct users whose session was created or refreshed in the window. Sessions refresh at most once a day, so it's accurate to about a day. `signedIn` is users with an unexpired session.
- `follows.distribution` buckets every user by how many things they follow.
- `alerts.emailsSentLast30d` counts alert emails; `alertsSent` counts (user, person) alerts ever sent.
- `profiles.public` is `null` until public profiles exist (table `profile`, column `public`), then the count.

## Owner: growth

`GET /api/v1/admin/growth` with either token (`404` otherwise, never cached). Where visitors come from,
how many sign up and activate, what sharing brings in, the sitemap, mistake reports and recent deaths
worth posting about. Aggregates only, live from D1. Shape: `GrowthReport` in `src/lib/growth.ts`.

- **Arrivals** (`visits`): a visitor's first page view (no `cc_src` cookie yet) or any page view with
  `?ref=` or `?utm_source=`, by UTC day, source and landing page kind (`visit_day`). Bots and JSON calls
  are left out. `source` is a known site (`google`, `bing`, `duckduckgo`, `chatgpt`, `reddit`,
  `hackernews`, `facebook`, `x`, `bluesky`, …), `share` (the Share button adds `?ref=share`), `direct`,
  `campaign-<name>` for other tags, or the referring host. `channel` groups them: search, ai, social,
  community, share, campaign, referral, direct, unknown. `daily` has visits and signups per day.
- **Signups** keep the source from the cookie (`signup_source`); app sign-ups and accounts from before
  tracking are `unknown`. `funnel` is the last 30 days: visits → signups → activated, with rates in percent.
- **Activation**: an account is activated when it follows 3+ people or titles within 24 hours of signing
  up (`site.growth`). `activation.last7d`/`last30d` are cohorts at least a day old (created 1–8 and
  1–31 days ago); the per-source `activated30d` counts every signup of the last 30 days.
- `sitemap`: URL counts per section (`pages`, `titles` with a known death, `people` in them), the files the index lists, alive/dead
  people, newest `lastmod`, titles first saved this week.
- `reports`: open mistake reports (and how many submissions are behind them), the last 7 days, the oldest open one.
- `newsMoments`: people who died in the last 14 days, most followed then most viewed (with how many
  saved titles they were in): the moments worth a post.

The site report adds `growth.*` metrics (arrivals 7d with `previous`, signup and activation rates,
share arrivals, sitemap URLs, open reports), a `growth.visits` series and a `sitemap` check.

## Owner: mistake reports

`GET /api/v1/admin/reports?status=open|fixed|dismissed|all&limit=50&offset=0` (default open, newest
activity first) answers `{ items, total, counts: { open, fixed, dismissed } }`; `GET /api/v1/admin/reports/{id}`
one `MistakeReport` (`{ id, kind, tmdbId, name, path, problem, problemLabel, note, count, status, createdAt, updatedAt }`;
`name` is from our own records, never the client). `PATCH /api/v1/admin/reports/{id}` with
`{ "status": "fixed"|"dismissed"|"open", "recheck": true }` (either or both) needs `ADMIN_TOKEN` or a
signed-in owner; `recheck` drops the cached Wikidata/TMDB record so the next view looks it up again. Reads
take either token or a signed-in owner. Code: `src/lib/reports.ts`.

## Owner: content checks

`GET /api/v1/admin/content` (either token or a signed-in owner; `404` otherwise): the last weekly run of the
content checks (`checks`, each `ok`, `problem` or `skipped`), the `accuracy` rate, one `history` entry per run
for graphs, and the read-throughs done by hand (`reviews`). `POST` with `{}` runs them now (`ADMIN_TOKEN` or a
signed-in owner). Also at `/admin/content`. What is checked: [docs/content-checks.md](content-checks.md).
Code: `src/lib/content-checks.ts`.

## Owner: background jobs

Finite background work the owner queues and watches: the popularity seeder, the TMDB changes job and the genre backfill. Also at `/admin/jobs` (signed-in owner). These endpoints take `Authorization: Bearer <ADMIN_TOKEN>` **or** a signed-in owner session (`ADMIN_EMAILS`, confirmed address); `ADMIN_READ_TOKEN` works for the GETs only (changes answer `403`). Changes must send JSON. Anyone else gets `404`. Never cached. Code: `src/lib/jobs.ts`.

- `GET /api/v1/admin/jobs`: `jobs` (active first, then the 50 most recent), `types` (each job type, its default batch size and params), `limits` (`maxItemsPerRun`, `timeBudgetMs`, `cronEveryMinutes`, `dailyChanges`) and `runs`: the last six hours of cron runs, each with its steps timed (`refresh`, `alerts`, `jobs`, `cache-purge`, `queue-deaths` and `queue-genres` in the first run of each hour, and on the 00:00 UTC run `queue-changes`, `prune-job-items`), a failed step's error, and what each job did.
- `POST /api/v1/admin/jobs` queues one:
  - `{"type": "seed", "params": {"kind": "movie", "limit": 10000, "minPopularity": 0}}`: reads TMDB's daily export (`files.tmdb.org/p/exports/movie_ids_MM_DD_YYYY.json.gz`, or `tv_series_ids_…`), keeps the `limit` most popular (no adult or video entries), then looks each one up and saves it like a visit. Saved titles are skipped, and so are titles gone from TMDB.
  - `{"type": "changes", "params": {"days": 1}}`: reads TMDB's movie and TV change feeds. Saved titles that changed are looked up again. Queued by itself every day at 00:00 UTC (`site.jobs.dailyChanges`) unless the last one is still going.
  - `{"type": "deaths", "params": {"from": "2026-12-27", "to": "2026-12-28"}}`: reads the people TMDB changed on those days (up to 14 back, default yesterday), asks again about those on record as alive and records new deaths; items are the titles to look up again. Queued by itself once a day, from the last day read.
  - `{"type": "genres"}`: fills in genres for saved titles from before genres were kept (biggest casts first, one cached TMDB call each). Queued by itself in the first run of each hour while any saved title has no genres.
  - Optional `batchSize` (items per cron run, at most `site.jobs.maxItemsPerRun`) and `priority` (higher first; changes default 10, seed 0).
- `GET /api/v1/admin/jobs/{id}`: one job, plus its `cursor` and its 20 most recent failures.
- `PATCH /api/v1/admin/jobs/{id}`: `{"action": "pause" | "resume" | "cancel" | "retry"}` (retry puts failed items back in the queue) and/or `{"batchSize": n, "priority": n}`. Impossible changes, like resuming a finished job, get `400`.

```json
{
  "id": 1, "type": "seed", "label": "Popularity seeder", "params": { "kind": "movie", "limit": 10000, "minPopularity": 0 },
  "status": "running", "phase": "process", "priority": 0, "batchSize": 10,
  "progress": { "total": 10000, "done": 812, "skipped": 160, "failed": 3, "remaining": 9025, "percent": 9.8 },
  "runs": 98, "ratePerHour": 60, "etaSeconds": 541500, "lastError": "TMDB answered 502. Please try again.",
  "createdBy": "token", "createdAt": "2026-12-12T14:00:00.000Z", "startedAt": "2026-12-12T14:10:00.000Z",
  "lastRunAt": "2026-12-13T06:20:00.000Z", "finishedAt": null
}
```

How it runs: every cron run (10 minutes) takes active jobs by priority, then oldest, and shares `site.jobs.maxItemsPerRun` (20) items between them, each taking at most its batch size, and stops starting new items after `site.jobs.timeBudgetMs`. A job first builds its list (`phase: "load"`, which uses that job's whole share of the run), then works through it (`"process"`). A lease keeps overlapping runs off the same job. Item lists of jobs that finished over 30 days ago are dropped; the job rows stay.

## Owner: special collections

Hand-picked lineups of people, movies and shows ("Holiday classics", "Cheers: who's still here") that the
owner makes, schedules, features on the home page and archives. Public at `/collections` and
`/collections/{slug}` (and in the sitemap) once published. Also at `/admin/collections` (signed-in owner).
Same auth as the jobs endpoints: `ADMIN_TOKEN` or a signed-in owner for changes, `ADMIN_READ_TOKEN` for
GETs. Code: `src/lib/collections.ts`.

The state is worked out from the dates on every read, so nothing has to run for a collection to go live or
come down (public pages and answers are cached 5 minutes, so a change shows within that):

| State | When | Public? |
| --- | --- | --- |
| `draft` | not published | no (the owner sees a preview at its page) |
| `scheduled` | published, `startsAt` ahead | no |
| `live` | published, started, not ended | yes; on the home page when `featured` (up to 3, by `featureRank`) |
| `ended` | published, `endsAt` passed | yes, in the archive |
| `archived` | archived by hand | yes, in the archive (if it was published) |

- `GET /api/v1/admin/collections`: `summary` (count per state, `featuredLive`, `public`, `total`), `upcoming`
  (scheduled starts and ends, soonest first), `limits` and `collections` (each `CollectionSummary` plus `id`,
  `published`, `public`, `featureRank`, `archivedAt`, `createdAt`, `publishedAt`, `createdBy`, `nextChange`,
  `views` (`last7d`, `last30d`) and `problems`, such as an empty collection).
- `POST /api/v1/admin/collections`: creates one, a draft unless `"publish": true`:
  ```json
  { "name": "Holiday classics", "description": "Who from the holiday favorites is still with us.",
    "startsAt": "2026-12-01", "endsAt": "2027-01-02T00:00:00Z", "featured": true, "featureRank": 10,
    "publish": true, "items": ["movie:771", "tv:1100 Every Christmas special", {"kind": "person", "id": 31, "note": "Sam Malone"}],
    "fromPickList": "abc123" }
  ```
  `slug` is optional (from the name). `fromPickList` copies a pick list's people and notes first. Items are
  `{kind, id, note}` or strings (`person:31`, `movie:603 A note`, or a TMDB or CastCasket link), or one string
  with one per line. Names and images come from TMDB. At most 60 items, and at most 25 new ones per call.
- `GET /api/v1/admin/collections/{id}`: one, with its `items`.
- `PATCH /api/v1/admin/collections/{id}`: any of `name`, `slug`, `description`, `startsAt`, `endsAt`
  (null clears), `featured`, `featureRank`, `items` (replaces them all, in order), and
  `{"action": "publish" | "unpublish" | "archive" | "unarchive"}`.
- `DELETE /api/v1/admin/collections/{id}`: gone for good (archive it to keep the page up).
- `POST /api/v1/admin/collections/{id}/items`: adds one (`{kind, id, note, position}` or `{ref, position}`).
  `PUT` replaces them all (`{"items": [...]}`). `DELETE /api/v1/admin/collections/{id}/items/{ref}` removes
  one (`person:31`).

The site report adds `collections.live`, `collections.featured`, `collections.scheduled`,
`collections.drafts` and `collections.public` metrics.

## Owner: blog posts

Commentary about movies, shows, people, lists and collections. The facts stay on those pages; a post tells
the story and links back. Public at `/blog`, `/blog/{slug}` and `/blog/rss.xml` once live, in the sitemap,
the newest on the home page ("From the blog"), and as "Written about this" on every movie, show, person,
list and collection page a live post mentions. Written at `/admin/posts` (signed-in owner: editor with
live preview, Insert bar and Markdown import) or through these endpoints. Same auth as collections:
`ADMIN_TOKEN` or a signed-in owner for changes, `ADMIN_READ_TOKEN` for GETs. Code: `src/lib/posts.ts`.

| State | When | Public? |
| --- | --- | --- |
| `draft` | not published | no (the owner sees a preview at its page) |
| `scheduled` | published, `publishAt` ahead | no |
| `live` | published and due | yes |
| `archived` | archived by hand | readable at its link (noindex), but off the blog, home page, feed, sitemap and "Written about this" |

The state is worked out on every read, so a scheduled post goes live by itself (public pages and answers are
cached 5 minutes).

**Writing.** `body` is Markdown. A line that is only a shortcode embeds a card (people with alive/dead status,
movies and shows with their cast tally):

```
{{movie:603}}
{{tv:1100}}
{{person:31 Sam Malone, the bartender}}   (text after the ref is a caption)
{{list:last-one-standing}}
{{collection:holiday-classics}}
```

Links count as mentions too: `[The Matrix](movie:603)`, `[the list](list:most-gone)`, or a link to a site
page (`/person/31-…`). Raw HTML is shown as text; headings start at `##` on the page. A body may start
with front matter, which fills the fields that aren't sent on their own (other keys, such as `status`, are
ignored):

```
---
title: "Clint Eastwood and the Dollars trilogy: who is still with us"
slug: dollars-trilogy-who-is-still-alive
summary: "..."
publish: 2026-12-31
---
```

Names and images come from TMDB when saved (at most 40 mentions, 25 new people, movies and shows per call);
an unknown ref saves nothing and says which. The cover is the first backdrop (or photo) among the mentions,
or the one named in `cover`.

- `GET /api/v1/admin/posts`: `summary` (count per state, `total`), `upcoming` (scheduled, soonest first),
  `limits` and `posts` (each `PostSummary` plus `id`, `state`, `published`, `public`, `publishAt`,
  `publishedAt`, `archivedAt`, `createdAt`, `createdBy`, `note`, `words`, `views` and `problems`).
- `POST /api/v1/admin/posts`: creates one, a draft unless `"publish": true`:
  ```json
  { "title": "The movie stars we lost in 2026", "summary": "Who died this year.",
    "body": "It was a hard year.\n\n{{person:31}}", "publishAt": "2026-12-31T14:00:00Z",
    "note": "Drafted from the recent deaths list" }
  ```
  `slug` is optional (from the title). Or send only `body` with front matter.
- `POST /api/v1/admin/posts/preview`: `{ body, cover?, id? }` → `{ title, summary, html, mentions, cover,
  words, readingMinutes }`, without saving.
- `GET /api/v1/admin/posts/{id}`: one, with its `body` (Markdown), `html` and `coverChoices`.
- `PATCH /api/v1/admin/posts/{id}`: any of `title`, `slug`, `summary`, `body`, `cover`, `author`, `note`,
  `publishAt` (null clears), and `{"action": "publish" | "unpublish" | "archive" | "unarchive"}`. Publish
  with a `publishAt` ahead schedules it; one already past (or none) means now.
- `DELETE /api/v1/admin/posts/{id}`: gone for good (archive it to keep the link working).

A draft for approval: `POST` without `publish`. To approve it for a day: `PATCH` with
`{"action": "publish", "publishAt": "2026-12-31T14:00:00Z"}`.

The site report adds `posts.live`, `posts.scheduled` and `posts.drafts` metrics. `GET /api/v1/me/stats`
answers `admin: true` for the owner, who gets an Admin link (to `/admin`) in the header menu.
