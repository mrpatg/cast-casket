<p align="center">
  <a href="https://castcasket.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="brand/logo/castcasket-wordmark-dark.svg">
      <img src="brand/logo/castcasket-wordmark-light.svg" alt="CastCasket" height="64">
    </picture>
  </a>
</p>

<p align="center"><strong>Who from the cast is still alive?</strong><br>
Look up any movie or show and see which of its cast are alive and who has passed.<br>
<a href="https://castcasket.com">castcasket.com</a> · <a href="https://castcasket.com/api">API</a> · <a href="https://castcasket.com/widgets">Embeds</a> · <a href="https://castcasket.com/changelog">Changelog</a> · <a href="brand/">Brand kit</a></p>

<p align="center"><a href="https://github.com/mrpatg/castcasket-mobile"><img src="brand/badges/android-app-beta.svg" height="28" alt="Android app: beta"></a></p>

![A CastCasket movie page in dark mode: the verdict, the share of the cast that has died, and the main cast](brand/screenshots/movie-page-dark.jpg)

## What it is

CastCasket answers the question everyone asks halfway through a rerun: *wait,
are they still alive?* Search a movie or TV show and see its cast: who is
alive, who has died, their ages, a photo, and links to Wikipedia and IMDb.
Down to the season and the episode (guest stars included).

- **A verdict at a glance:** "About half and half", the share of the cast that
  has died, the most recent death, and every cast member with their status.
- **Careful with the facts:** Wikidata first, TMDB second. Alive means a birth
  date, no death date and age 105 or under; everyone else is "unknown" and
  left out of the numbers.
- **Lists that fill themselves:** recent deaths, mostly-gone casts, and "last
  one standing".
- **Free accounts:** follow people and titles, get an email when someone you
  follow dies, and share "picks" (a lineup of up to 20 cast members).
- **Open:** a JSON API at `/api/v1` serves the same data to the
  [Android app](https://github.com/mrpatg/castcasket-mobile) (in beta):
  OpenAPI 3.1 at `/openapi.json`, readable at `/api` (see also
  [docs/api.md](docs/api.md)). Embeddable cards for other sites at `/widgets`.

Logo, colors, type, voice and ready-to-use copy are in the
[brand kit](brand/README.md).

**Stack:** Astro (SSR) · Cloudflare Workers · D1 + Drizzle ORM · TypeScript · Tailwind CSS
**Data:** [TMDB](https://www.themoviedb.org/) (titles, cast, photos) and [Wikidata](https://www.wikidata.org/) (birth/death dates, Wikipedia and IMDb links)

## Prerequisites

- Node.js 22.23.4 or newer (pinned in `.node-version`)
- A free TMDB API key: themoviedb.org → Settings → API. The v3 "API Key" or the v4 "API Read Access Token" both work.
- A Cloudflare account (only to deploy)

## Local setup

```bash
npm install
cp .dev.vars.example .dev.vars     # then paste your TMDB key into TMDB_API_KEY
npm run db:migrate:local           # creates the local D1 cache table
npm run dev                        # http://localhost:4321
```

`http://localhost:4321/health` should return `{"status":"ok","db":"ok","migrated":true,"tmdb":"configured",…}`.

## First deploy (one time)

```bash
npx wrangler login
npx wrangler d1 create castcasket-db           # prints a database_id
```

Paste the `database_id` into `wrangler.jsonc` (replacing the zeros), commit it, then:

```bash
npm run db:migrate:remote
npx wrangler secret put TMDB_API_KEY           # paste the key when asked (never commit it)
npx wrangler secret put BETTER_AUTH_SECRET     # for accounts: paste the output of `openssl rand -base64 32`
npx wrangler secret put RESEND_API_KEY         # for email (optional): a Resend API key
```

**Owner API docs (optional):** `npx wrangler secret put ADMIN_EMAILS` with your
sign-in address (comma-separated for more). Signed in with that address
(confirmed), `/api` shows the Admin endpoints and `/openapi-admin.json` answers.

**Usage and cost report (optional):** `GET /api/v1/admin/usage` (see
`docs/api.md`). Set three secrets: `ADMIN_TOKEN` (any long random string,
e.g. `openssl rand -base64 32`; your dashboard sends it as a bearer token),
`CF_ACCOUNT_ID` (Cloudflare dashboard → Workers & Pages, right sidebar) and
`CF_API_TOKEN` (My Profile → API Tokens → Create Token → Custom, permission
**Account → Account Analytics → Read**, for your account only). For
bandwidth, visitors, cache and status codes also add **Zone → Analytics →
Read** (zone castcasket.com) to that token and set `CF_ZONE_ID` (the
domain's Overview page, right sidebar). Without the Cloudflare pair the
report still shows TMDB, Wikidata, email counts, storage and site activity.

**Email (Resend):** in Resend, add the domain `castcasket.com` (Domains → Add)
and add the DNS records it shows in Cloudflare DNS; once it says Verified,
create an API key with sending access and set it as above. Emails come from
`site.email.from` in `src/config/site.ts` (`hello@castcasket.com`). Without
the key, the site works and emails are skipped.

Connect the repo in the Cloudflare dashboard (Workers & Pages → the Worker →
Settings → Build): production branch `master`, build command `npm run build`,
deploy command `npm run deploy:ci`. Every push to `master` then deploys.

**Domain:** with castcasket.com on Cloudflare DNS, go to the Worker →
Settings → Domains & Routes → Add → Custom domain, and add `castcasket.com`
and `www.castcasket.com`. Cloudflare creates the DNS records and certificate.
`www` redirects to the bare domain (`PRIMARY_HOST` in `wrangler.jsonc`).

## Day-to-day

| Task | Command |
| --- | --- |
| Dev server | `npm run dev` |
| Type check | `npm run check` |
| Tests (build, fake TMDB/Wikidata, real browser) | `npm test` |
| Change the database | edit `src/db/schema.ts`, then `npm run db:generate` |
| Deploy by hand (from an up-to-date `master` only) | `npm run deploy` |

See [CLAUDE.md](CLAUDE.md) for how it fits together.
