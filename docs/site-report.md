# Site Report spec, version 1

A tiny open format that lets one dashboard watch many sites. Each site exposes **one read-only JSON endpoint**. A dashboard stores each site's URL and token, polls them from its server every few minutes, and shows health, costs, plan limits, headline metrics and background jobs side by side.

- Machine-readable spec: [`site-report.openapi.json`](site-report.openapi.json) (in this repo: `docs/site-report.openapi.json`) (OpenAPI 3.1, passes Redocly lint, CC0).
- Reference implementation: CastCasket, `GET https://castcasket.com/api/v1/admin/report` (source: `src/lib/site-report.ts` in mrpatg/cast-casket). Its live output validates against the spec.

Status: draft 1.0, 2026-12-12. It's small on purpose. Add fields as `x-yourthing` keys until they earn a place in the spec.

## Why it's shaped this way

- **One call per site.** A dashboard cron can poll 50 sites inside a single Worker run.
- **Read-only token.** The dashboard never holds a key that can change anything. Optional job controls point at the site's own write endpoint and need its separate write token.
- **Server to server.** No CORS, no cookies. The dashboard's companion app talks only to the dashboard.
- **Partial is fine.** A site fills in what it tracks and returns `null` or `[]` for the rest. If one part fails, the report still answers `200`, with that section null and a line in `warnings`.
- **Costs add up across sites.** Plan allowances (Cloudflare's free requests, Resend's free emails) are usually per account, not per site. Each cost line carries its raw `usage`, the `included` allowance and an opaque `account` id, so the dashboard can add usage across sites on the same account and price the total once.

## The endpoint

```
GET <any URL the site picks>          suggested: /.well-known/site-report
Authorization: Bearer <read token>
→ 200 application/json, cache-control: private, no-store
```

| Status | Meaning |
| --- | --- |
| 200 | The report (possibly partial, see `warnings`) |
| 401 or 404 | Wrong or missing token. A site may answer 404 to hide that the endpoint exists |
| 429 | Rate limited. Sites shouldn't limit a valid token at normal polling rates |
| 500 | Couldn't build any report. Errors are `{"error": "message"}` |

## The report

Required: `spec`, `specVersion`, `generatedAt`, `site`, `status`, `checks`, `metrics`, `links`, `warnings`. Everything else is optional.

| Field | What it is |
| --- | --- |
| `spec`, `specVersion` | Always `"site-report"` and `1` |
| `generatedAt` | When it was built (parts may come from a short cache) |
| `site` | `id` (stable slug: the dashboard keys history on it), `name`, `url`, plus optional `description`, `version` (build/commit), `environment`, `repository` (lets the dashboard pull PRs and commits), `platform` |
| `status` | `ok`, `degraded` or `down`. Down if a `critical` check fails; degraded if any check isn't `ok` |
| `checks[]` | `{ id, label, status: ok/warn/fail, critical?, detail?, observedAt? }`. E.g. database, scheduler ("last ran 4 min ago"), upstream API key |
| `costs` | `{ currency, period: { month, start, end, current }, estimated, projected, lines[], fixed[] }`. `lines[]` is `{ provider, service, account?, usage{}, included{}?, estimated, projected?, note? }`. `fixed[]` is `{ name, monthly, account?, note? }` |
| `limits[]` | `{ id, label, used, limit, unit, period: day/month/none, kind: hard/included, share, status: ok/warn/over }`, worst first. `hard` means things stop; `included` means you pay more past it |
| `limitStatus` | Worst of `limits` (`ok` when empty): color the site's tile with it |
| `metrics[]` | `{ id, label, value, unit?, window?: total/day/7d/30d/month, group?, previous? }`. Headline numbers in display order. The dashboard stores each poll's values by `id` to draw history, so keep ids stable |
| `series[]` | `{ id, label, unit?, points: [{ date, value }] }`, daily, oldest first. For charts the site already has history for |
| `jobs` | `{ summary: { active, paused, failed, finished24h }, items[], control }` or `null` with no job system. Items are `{ id, type, label, status, progress: { total, done, failed, percent }, etaSeconds?, lastError?, createdAt?, updatedAt?, actions[]? }` |
| `jobs.control` | Optional. How to act on a job: `{ url: ".../jobs/{id}", method: "PATCH" or "POST", body?: {"action": "{action}"}, token: "write" }`. The dashboard sends the JSON body with the site's **write** token; `actions[]` on each item says what's allowed now |
| `links[]` | `{ rel, label, url }`: `home`, `status`, `admin`, `docs`, `api`, `repository`, `logs`, `billing`… |
| `warnings[]` | Plain sentences: a part that couldn't be read, a limit near its cap |

Readers must ignore fields they don't know. A breaking change bumps `specVersion`.

### The `account` id

To group sites sharing a provider account without exposing the account id, send the first 12 hex characters of `SHA-256("site-report:" + accountId)`. Every site on the same account then sends the same value. CastCasket does this for its Cloudflare lines and the Workers Paid fixed fee.

## Implementing it on your site

1. Make a read-only token: a secret (e.g. `REPORT_TOKEN`) that only unlocks GETs. Compare it in constant time.
2. Add the route. Build each section independently (try/catch per section) and keep it cheap: cache anything that calls a billing API for 5–10 minutes.
3. Pick stable `site.id`, check ids and metric ids. Don't rename them later: the dashboard's history follows the ids.
4. Validate your output against `components.schemas.SiteReport` in the spec (any JSON Schema 2020-12 validator works).
5. Register the URL and token in the dashboard.

A minimal valid report:

```json
{
  "spec": "site-report",
  "specVersion": 1,
  "generatedAt": "2026-12-12T17:00:00Z",
  "site": { "id": "my-blog", "name": "My Blog", "url": "https://blog.example.com" },
  "status": "ok",
  "checks": [{ "id": "database", "label": "Database", "status": "ok", "critical": true }],
  "metrics": [{ "id": "posts.total", "label": "Posts", "value": 42 }],
  "links": [{ "rel": "home", "label": "My Blog", "url": "https://blog.example.com" }],
  "warnings": []
}
```

## Building the dashboard (Cloudflare Worker + D1)

- **Tables:** `site` (id, url, read token, write token optional, last status), `poll` (site id, time, status, limitStatus, costs.estimated, raw JSON for a few days), `metric_point` (site id, metric id, day, value: one row per metric per day, last poll wins).
- **Cron** (every 5–10 minutes): `fetch` each site's report with its token, in parallel with a timeout. Store the poll, upsert today's metric points, and flag a site as unreachable after a few failures.
- **Costs across sites:** group `costs.lines` by `(provider, service, account)`, add up `usage`, take `included` once per account, price the total, and count each `fixed` item once per `account`.
- **PRs and commits:** for each `site.repository` on GitHub, call `GET /search/issues?q=is:pr+is:open+repo:owner/name` (one query can OR several repos), using a GitHub token stored in the dashboard.
- **Auth for the dashboard itself:** Cloudflare Access (free for small teams), or your own sign-in.
- **Companion app:** reads the dashboard's own API (one token, already combined), never the sites directly.

## CastCasket as the example

`GET /api/v1/admin/report` with `Authorization: Bearer <ADMIN_READ_TOKEN>`:

- checks `database` and `tmdb` (critical), `scheduler` (the 10-minute cron), `accounts`, `email`, `lists` (warns with the error when a list query failed in the last day), plus `jobs` when a job has failed
- costs, limits and per-day series from its usage report (Cloudflare GraphQL, own counters; cached 10 minutes)
- metrics: accounts, new and active accounts (7 days), follows, pick lists, alert sign-ups, saved titles, deaths on record, content accuracy and problems, special collections (live, on the home page, scheduled, drafts, public), page views, visitors, requests, errors, database size
- jobs: the 20 most relevant, with `control` pointing at `PATCH /api/v1/admin/jobs/{id}` (needs `ADMIN_TOKEN`)
- links to the home page, status page, jobs page, collections page, API docs and GitHub
