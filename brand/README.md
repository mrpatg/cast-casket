# CastCasket brand kit

Everything you need to write about, link to or design for CastCasket: what it
is, how it talks, the logo, the colors and the type. Use these files freely
when you write about the site.

<p>
  <img src="logo/castcasket-wordmark-light.svg" alt="CastCasket" height="48">
</p>

## What CastCasket is

**One line:** Who from the cast is still alive? Look up any movie or show and
see which of its cast are alive and who has passed.

**Short (about 50 words):** CastCasket answers the question everyone asks
halfway through a rerun: *wait, are they still alive?* Search any movie, TV
show, season or episode and see the whole cast at once, with who's alive,
who has died, their ages, photos and links to Wikipedia and IMDb. It's free
at [castcasket.com](https://castcasket.com).

**Longer:**

CastCasket started on the couch. Watching an old movie, you wonder whether
one of the actors is still alive, look them up, then the next one, and by
the end you've googled half the cast. CastCasket does it in one go.

- **Every title, down to the episode.** Movies, whole TV series, single
  seasons and single episodes, guest stars included.
- **A verdict at a glance.** Each title gets a plain verdict ("About half and
  half", "More gone than here"), the share of the cast that has died, the most
  recent death and a full cast list with status, age and photo.
- **Careful with the facts.** Dates come from Wikidata first and TMDB second.
  Someone counts as alive only with a birth date on record, no death date and
  an age of 105 or under; everyone else is "unknown" and left out of the
  numbers. Nothing is guessed.
- **Lists that keep themselves up to date.** Recent deaths, casts that are
  mostly gone, and "last one standing", where exactly one cast member is left.
- **Follow people and titles.** A free account lets you follow actors and
  shows, get an email when someone you follow dies, and build "picks": a
  shareable lineup of up to 20 cast members.
- **Open.** A public JSON API (`/api/v1`, documented at
  [castcasket.com/api](https://castcasket.com/api)) and embeddable cards for
  other sites ([castcasket.com/widgets](https://castcasket.com/widgets)).

**Who it's for:** anyone rewatching a classic, film and TV fans, trivia
lovers, and writers who need a quick, sourced answer to "is X still alive?".

## Voice

Quiet, respectful, a little warm. CastCasket deals with death every day, so it
never jokes about a person dying and never uses alarm. Plain words, short
sentences, real numbers. Say "has died" or "passed", not "kicked the bucket".
The site's footer sets the tone: *for everyone who's ever paused a rerun to
ask "wait, are they still alive?"*

## Name

Always **CastCasket**: one word, two capital Cs. Not "Cast Casket",
"Castcasket" or "CC" (the monogram is only for the favicon). The domain is
written in lower case: castcasket.com.

## Logo

The mark is a casket outline with a cross on a rounded brick-red tile. The
wordmark sets "Cast" in ink and "Casket" in the brand color, in Open Sans Bold.

| | Light backgrounds | Dark backgrounds |
|---|---|---|
| Wordmark | ![](logo/castcasket-wordmark-light.svg) | ![](logo/castcasket-wordmark-dark.svg) |
| Mark | <img src="logo/castcasket-mark-light.svg" width="64" alt=""> | <img src="logo/castcasket-mark-dark.svg" width="64" alt=""> |

Files in [`logo/`](logo):

| File | Use |
|---|---|
| `castcasket-wordmark-light.svg` / `.png` | Mark and name, for light backgrounds |
| `castcasket-wordmark-dark.svg` / `.png` | Mark and name, for dark backgrounds |
| `castcasket-mark-light.svg` / `-512.png` | Mark alone (app icon, avatar, favicon) |
| `castcasket-mark-dark.svg` / `-512.png` | Mark alone, dark version |

The SVGs have the lettering as outlines, so they look right without the font
installed. Leave clear space around the logo of at least half the mark's
height. Don't recolor, stretch, rotate, outline or add effects to it, and
don't put the light version on a dark photo.

The same mark is the site's favicon (`src/pages/favicon.svg.ts`), the header
logo (`src/components/Logo.astro`) and the 120×120 Google sign-in logo
(`public/castcasket-logo-120.png`). If the mark changes, change it there too
and regenerate these files.

## Colors

![CastCasket palette, light and dark](palette.png)

| Name | Light | Dark | Use |
|---|---|---|---|
| Primary (brick red) | `#8a3b2e` | `#e48c74` | Brand, logo tile, buttons, links |
| On primary | `#ffffff` | `#1c1416` | Text and icons on primary |
| Canvas | `#f6f2ee` | `#141114` | Page background |
| Surface | `#ffffff` | `#1f1a1e` | Cards and panels |
| Ink | `#1e1a1d` | `#efe9e6` | Main text |
| Muted | `#686364` | `#938e8e` | Secondary text |
| Alive (calm green) | `#12804e` | `#5ccf8f` | A living cast member |
| Dead (mourning violet) | `#6e4a86` | `#c3a3dc` | A cast member who has died |

Death is always the mourning violet with a †, never red. Red-ish tones
(danger) are only for errors. Status is never shown by color alone: it always
comes with a word or the †.

These values come from `src/config/site.ts` and `src/styles/global.css`. The
full token set, with more shades, is at
[castcasket.com/styleguide.json](https://castcasket.com/styleguide.json) and
in the [mobile style guide](../docs/mobile/style-guide.md).

## Type

**Open Sans** for everything (free, [Google Fonts](https://fonts.google.com/specimen/Open+Sans)).
Headings and the wordmark are Bold (700) with slightly tight letter spacing
(−0.02em); body text is Regular (400).

## Social preview and screenshots

| File | Size | Use |
|---|---|---|
| [`social-preview-light.png`](social-preview-light.png) | 1280×640 | GitHub social preview, posts, slides |
| [`social-preview-dark.png`](social-preview-dark.png) | 1280×640 | The same on dark |
| [`screenshots/movie-page-dark.jpg`](screenshots/movie-page-dark.jpg) | 1600×1000 | A movie page in dark mode |

![Social preview](social-preview-light.png)

The screenshot uses the made-up demo data from the test suite, so it's safe
to publish anywhere. To use the social preview on GitHub: repository
Settings → General → Social preview → Upload, and pick
`social-preview-light.png`.

## Credits to keep

Data comes from [TMDB](https://www.themoviedb.org/) and
[Wikidata](https://www.wikidata.org/). TMDB's terms require their notice
wherever CastCasket data is shown: "This product uses the TMDB API but is not
endorsed or certified by TMDB." "Where to watch" data is from JustWatch and
needs its credit too.

## Links

- Site: [castcasket.com](https://castcasket.com)
- API: [castcasket.com/api](https://castcasket.com/api)
- Embeds: [castcasket.com/widgets](https://castcasket.com/widgets)
- Changelog: [castcasket.com/changelog](https://castcasket.com/changelog)
- Made by [Patrick Godbey](https://patrickgodbey.com)
