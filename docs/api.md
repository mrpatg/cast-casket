# CastCasket API (v1)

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
| `GET /search?q={query}&page={n}` | `SearchPage`: movies and TV shows (people are left out) |
| `GET /movie/{id}` | `TitlePage` with `kind: "movie"` |
| `GET /tv/{id}` | `TitlePage` with `kind: "tv"`: whole-series cast (top 150 by episodes), `seasons` |
| `GET /tv/{id}/season/{n}` | `TitlePage` with `kind: "season"`: that season's cast, `episodes`. Season 0 is Specials |
| `GET /tv/{id}/season/{n}/episode/{e}` | `TitlePage` with `kind: "episode"`: cast plus guest stars (`guest: true`) |
| `GET /lists/{name}?limit={n}` | `{ name, heading, short, description, items }`. `name` is `recent-losses`, `most-gone` or `still-here` (items are `ListTitle`), or `recent-deaths` (items are `ListDeath`). See `src/lib/lists.ts` |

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

## Status rules

- `dead`: a death date is on record (Wikidata, else TMDB).
- `alive`: a birth date, no death date, and age 105 or under.
- `unknown`: anything else. `percentDead` leaves unknowns out.
- `age` is today's age, or age at death. `ageApproximate` is true when a date
  is only known to the month or year (`bornPrecision` / `diedPrecision`);
  a year-only date is sent as `YYYY-01-01`.
- `warnings` explains gaps, e.g. Wikidata being down or lesser-billed cast
  not yet checked (they fill in on later requests).

Credit TMDB in any app that shows this data: "This product uses the TMDB API
but is not endorsed or certified by TMDB."
