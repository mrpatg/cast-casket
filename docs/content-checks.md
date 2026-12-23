# Content checks

How CastCasket makes sure what it says is still true. Two parts: checks the site runs by
itself every week, and a read-through by hand about once a month.

## Every week, by the site

The cron job runs these every `site.contentChecks.everyDays` days (`src/lib/content-checks.ts`).
Results are kept for good in the `content_check` table and shown to the owner at
`/admin/content`, `/api/v1/admin/content` and in the site report (`content.accuracy`,
`content.problems`). A new problem sends the owner (`ADMIN_EMAILS`) one email.

| Check | Looks at | A problem when |
| --- | --- | --- |
| `accuracy` | 60 random saved people, compared with Wikidata | under 95% match |
| `dates` | Saved deaths and titles | a death is in the future, or a death in the past year has an age under 1 or over 122 |
| `examples` | The home page "Try" examples | one opens a different title, or none |
| `contact` | The address on `/privacy` and `/terms` | its domain has no mail records |
| `links` | Outside pages the site links to (`site.contentChecks.links`) | one is broken |
| `updates` | The daily TMDB changes job | none started for two days (the last one may still be working through a backlog) |
| `review` | The read-through below | the last one is over 45 days old |

"Not checked" (`skipped`) means it couldn't be checked, not that it passed. The site tries it again every hour until it can. The accuracy rate is a
small sample, so expect it to move a few points from week to week. It compares with Wikidata, the
site's own source, so it finds records that went stale, not mistakes in Wikidata itself.
Having mail records doesn't prove the inbox is read: the read-through covers that.

## Every month, by hand

Read the live site and the code behind each claim. Keep live requests light, and use the API
for title and person data: those pages show automated visitors a Cloudflare check.

1. **`/admin/content`**: look at the open problems and any "not checked" that keeps coming back.
2. **`/about`**: how alive or dead is decided (`lifeOf()` in `src/lib/people.ts`), the age limit, how
   far records lag, the sources, the story.
3. **`/privacy` and `/terms`**: what is stored, cookies, who else sees visitor data (TMDB, Wikimedia,
   Cloudflare, Resend, Google), deleting an account, the contact address.
4. **`/llms.txt` and `/robots.txt`**: which AI crawlers are allowed. Must match Cloudflare's blocks.
5. **`/widgets`**: where embeds work, and that the example code does.
6. **`/api` and `docs/api.md`**: limits, cache times and examples.
7. **Prices and limits** in `site.costs`: compare with Cloudflare's, Resend's and the domain's current pages.
8. **Recent deaths**: compare five from the home page with news reports.
9. **Lists and collections**: headings and descriptions still match what the lists do; no collection is out of season.

Then:

- Open a GitHub issue for each thing that's wrong (label mistakes `bug`), and fix them in a PR linked to it.
- Add an entry at the top of `src/config/content-reviews.ts`: the date, the PR, the issues and a line on
  what was wrong and what was fine. Do this even when nothing was wrong.
