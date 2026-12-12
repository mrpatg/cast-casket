# CastCasket mobile style guide

How the Android app should look, taken from the website so the two feel like
one product. Three sources, all kept in step with the site:

- **Tokens as JSON:** `https://castcasket.com/styleguide.json` (from
  `src/config/tokens.ts`). Fetch or paste it; `version` changes only if the
  shape does.
- **Compose theme:** [`CastCasketTheme.kt`](CastCasketTheme.kt): colors,
  Material 3 color schemes, type, shapes, spacing, status colors and the
  per-title accent. Drop it in `ui/theme/` and change the package.
- **This guide:** what the tokens mean and how web patterns map to Android.

## Personality

Quiet, respectful, a little warm. A brick-red brand on a warm off-white (or a
near-black plum at night), one typeface, crisp rounded corners, soft shadows.
Death is shown with a mourning violet and a †, never with red or alarm. Life
is a calm green. Unknown is plain grey and never guessed.

## Color

| Token | Light | Dark | Use |
|---|---|---|---|
| `primary` | `#8a3b2e` | `#e48c74` | Brand, buttons, links, selected state, logo tile |
| `onPrimary` | `#ffffff` | `#1c1416` | Text and icons on primary |
| `primarySoft` | `#eadbd5` | `#291e1f` | Selected chip, pressed fill, tags |
| `canvas` | `#f6f2ee` | `#141114` | Screen background |
| `surface` | `#ffffff` | `#1f1a1e` | Cards, sheets, app bar, inputs |
| `ink` | `#1e1a1d` | `#efe9e6` | Main text |
| `muted` | `#686364` | `#938e8e` | Secondary text, captions, icons |
| `line` | `#d9d5d2` | `#292629` | Borders, dividers, card outlines |
| `success` | `#13804f` | `#5ccf8f` | Confirmations |
| `warning` | `#b45309` | `#f5a524` | Warnings |
| `danger` | `#c0362c` | `#ff7b6e` | Errors, destructive actions (never for death) |

### Cast status

| Status | Light | Dark | Soft fill (badge) light / dark | Shown as |
|---|---|---|---|---|
| Alive | `#12804e` | `#5ccf8f` | `#e5efe8` / `#282d2a` | Green ring on photo, green left edge, "ALIVE" badge |
| Dead | `#6e4a86` | `#c3a3dc` | `#ede8f0` / `#302831` | Violet ring and edge, † before the name, photo 85% greyscale, "DEAD" badge |
| Unknown | `muted` | `muted` | `#ebeaea` / `#2d282b` | `line` ring and edge, "UNKNOWN" badge in muted |

Status bar: segments alive, dead, unknown in that order, 2px gaps, fully
round, 12 to 16dp tall, on a `track` background (`#e6e5e5` / `#302b2f`); the
unknown segment is `unknownBar` (`#cdcbcc` / `#433d40`). Always pair color
with a word or † so status never depends on color alone.

All text colors pass WCAG AA on their backgrounds (primary on canvas 6.9:1
light, 7.4:1 dark; alive on surface 5.0:1 light; muted on canvas 5.3:1).

### Per-title accent

Movie, show and person screens re-color `primary` from the poster or photo:
take the most common saturated hue (ignore pixels with saturation under 25%
or lightness outside 12 to 90%), clamp saturation to 35 to 75%, and use
lightness 34% in light mode (white text on it) or 72% in dark mode
(`#161218` text on it). Mostly grey images keep the brand primary. Status
colors never change with the accent. `accentScheme()` in the Kotlin file does
this; androidx `Palette` gives the hue.

## Typography

Open Sans everywhere (Google Fonts provider or bundled TTF), weights 400, 600
and 700. Headings are bold with -0.02em tracking. Sizes are sp.

| Style | Size / line | Weight | Material 3 slot | Use |
|---|---|---|---|---|
| Display | 48 / 52 | 700 | `displayLarge` | Home hero |
| Headline 1 | 36 / 40 | 700 | `displayMedium` | Percent dead |
| Headline 2 | 30 / 36 | 700 | `displaySmall` | Screen title |
| Headline 3 | 24 / 32 | 700 | `headlineMedium` | Verdict, sections |
| Title | 20 / 28 | 700 | `headlineSmall` | Card titles |
| Title small | 18 / 28 | 700 | `titleLarge` | Wordmark, app bar |
| Name | 16 / 22 | 600 | `titleMedium` | Cast member name |
| Body | 16 / 24 | 400 | `bodyLarge` | Paragraphs |
| Body small | 14 / 20 | 400 | `bodyMedium` | Most UI text |
| Caption | 12 / 16 | 400 | `bodySmall` | Meta lines |
| Button | 14 / 20 | 600 | `labelLarge` | Buttons |
| Overline | 12 / 16, +0.05em, UPPERCASE | 600 | `labelMedium` | "THE VERDICT", "† GONE" |
| Badge | 11 / 14, +0.025em, UPPERCASE | 600 | `labelSmall` | Status badge |

## Shape, spacing and elevation

- **Radii:** cards and sheets 16dp, inputs, inner panels and cast cards 12dp,
  buttons 10dp, chips and cast photos 8dp, badges 5dp. Fully round only for
  dots, avatars, legend chips and the status bar. No pill buttons.
- **Spacing:** 4dp grid (2, 4, 6, 8, 12, 16, 20, 24, 32, 48, 64). Screen
  gutter 16dp, card padding 20dp, cast card padding 12dp, gaps 8 to 12dp.
- **Card text:** cards in grids and lists keep a fixed size, so text is cut
  with "…": titles and names at most 2 lines, roles and notes 1 line,
  descriptions (overviews) 3 lines. Long words break instead of overflowing.
  Lines and character caps are `cardText` in `/styleguide.json`
  (`maxLines` + `TextOverflow.Ellipsis`, see `CardText` in the theme file).
- **Touch targets:** at least 48dp (Android's minimum; the site uses 44px).
- **Elevation:** cards sit on `canvas` with a 1dp soft shadow plus a 1dp
  `line` outline; menus and sheets lift to 6dp. In dark mode lean on the
  surface color, not shadows. No surface tint.

## Logo and app icon

The mark is a casket outline with a cross, in `onPrimary`, on a `primary`
tile with 7/32 rounded corners. The wordmark is "Cast" in `ink` and "Casket"
in `primary`, Open Sans bold, 8dp right of a 28dp mark.

- SVG: `https://castcasket.com/favicon.svg`
- PNG 120×120: `https://castcasket.com/castcasket-logo-120.png`
- Geometry (32×32 grid): casket `M12 5h8l4 7-3 15H11L8 12z`, cross
  `M16 10v9M13 13h6`, stroke 2, round joins and caps.

`res/drawable/ic_castcasket.xml` (the mark, for in-app use):

```xml
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="28dp" android:height="28dp"
    android:viewportWidth="32" android:viewportHeight="32">
  <path android:fillColor="@color/primary"
      android:pathData="M7,0h18a7,7 0 0,1 7,7v18a7,7 0 0,1 -7,7h-18a7,7 0 0,1 -7,-7v-18a7,7 0 0,1 7,-7z"/>
  <path android:strokeColor="@color/on_primary" android:strokeWidth="2"
      android:strokeLineJoin="round" android:pathData="M12,5h8l4,7 -3,15H11L8,12z"/>
  <path android:strokeColor="@color/on_primary" android:strokeWidth="2"
      android:strokeLineCap="round" android:pathData="M16,10v9M13,13h6"/>
</vector>
```

Adaptive launcher icon: background is solid `#8a3b2e`; the foreground and
the themed (monochrome) icon are the casket alone, centred in the 66dp safe
zone. `res/drawable/ic_launcher_foreground.xml`:

```xml
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
  <group android:scaleX="2.2" android:scaleY="2.2"
      android:translateX="18.8" android:translateY="18.8">
    <path android:strokeColor="#FFFFFF" android:strokeWidth="2"
        android:strokeLineJoin="round" android:pathData="M12,5h8l4,7 -3,15H11L8,12z"/>
    <path android:strokeColor="#FFFFFF" android:strokeWidth="2"
        android:strokeLineCap="round" android:pathData="M16,10v9M13,13h6"/>
  </group>
</vector>
```

```xml
<!-- res/mipmap-anydpi-v26/ic_launcher.xml -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/primary_light"/>
  <foreground android:drawable="@drawable/ic_launcher_foreground"/>
  <monochrome android:drawable="@drawable/ic_launcher_foreground"/>
</adaptive-icon>
```

Splash screen (Android 12 API): `windowSplashScreenBackground` = canvas
(`#f6f2ee` / `#141114`), icon = the foreground above on a `primary` circle
(`windowSplashScreenIconBackgroundColor`).

## Components

Each is how the site draws it, then the Compose equivalent.

**Primary button.** Primary fill, `onPrimary` text, 10dp corners, 16×8dp
padding, 14sp semibold. Compose: `Button` with `CastShapes.medium`. Secondary:
`OutlinedButton` with a `line` border, ink text, `primarySoft` when pressed.

**Card.** Surface, 16dp corners, 20dp padding, 1dp `line` outline plus soft
shadow. Compose: `ElevatedCard(elevation = 1.dp)` or `OutlinedCard`.

**Cast card** (the core list row). Surface, 12dp corners, 12dp padding, a 4dp
left edge in the status color. 64×96dp photo with 8dp corners and a 2dp status
ring (dead: 85% greyscale, slight sepia; no photo: initials on ink 10%). Name
16sp semibold (dead: violet "† " before it), status badge top right, "as
Character" in muted 14sp, then the life line ("Age 72 · born 3 May 1953" or
"Died 3 May 2020 at 81 · 1939–2020"), then a 12sp row with episode count,
Wikipedia / IMDb / TMDB links in primary, and Follow (star) and + Pick.

**Status badge.** 11sp semibold uppercase, 6×2dp padding, 5dp corners, status
soft fill with status text: ALIVE, DEAD, UNKNOWN.

**Verdict panel.** A card whose 1dp outline is the tone color at 30% (alive
or dead; ink line when mixed). Overline "THE VERDICT", the verdict in 24sp
bold in the tone color, the percent dead in 36sp on the right with "of the
cast has died" under it, the status bar, then legend chips (round, 1dp line
outline, a 10dp dot, "**12** alive"). Tapping a segment or chip filters the
cast list. Below a divider, "† GONE" in violet and a horizontal row of 176dp
pills (40dp round greyscale photo with a violet ring, name, "Died 2019 ·
Character").

**Cast filter.** Web tabs All / Alive / Dead / Unknown map to a
`SingleChoiceSegmentedButtonRow` or `FilterChip` row with counts.

**Search.** The site has one search for movies, shows and people, with live
suggestions and Follow / Pick in each result. Android: Material 3
`SearchBar` / `DockedSearchBar` on the home screen; results show poster or
photo (8dp corners), title, year, kind, and the star and + Pick actions.

**Follow and Pick.** "Follow" is a favorite (star, filled in primary when on).
"+ Pick" adds a person to a pick list (up to 20). Use `IconToggleButton` for
the star and a small outlined button or bottom sheet for picks.

**Where to watch.** A strip under the title header: provider logos (8dp
corners) for streaming, then rent or buy, linking out, with the "JustWatch"
credit (required by TMDB). Hide it when the country has nothing.

**Header score.** The signed-in tally, alive count in green and dead count
in violet. On Android it fits the profile tab or the top app bar's account
avatar.

## Web to Android

| Website | Android |
|---|---|
| Header with logo, search, account menu | `TopAppBar` with the wordmark; `SearchBar` on home; avatar opens account |
| Footer links (About, API, Privacy, Terms) | Settings screen; TMDB attribution must stay visible (About or Settings) |
| Theme switch in footer (System / Light / Dark) | Same three options in Settings; default follows the device |
| Account tabs (Following, Pick lists, Settings) | Bottom navigation: Home, Following, Picks, Account |
| Hover states | Ripple and pressed `primarySoft`; no hover-only information |
| `max-w-6xl` (1152px) centered page | Full width on phones; cap at ~840dp and center on tablets |
| Lists (/lists/recent-deaths and so on) | Home sections as horizontal carousels, "See all" to a full list |
| Share images (/og/...png) | Share sheet with the page URL; the link preview uses the same card |
| Light/dark via `prefers-color-scheme` | `isSystemInDarkTheme()` |

## Voice

Plain and kind. "Who's still with us?" not "Death tracker". Say "died", not
euphemisms or jokes; "No birth or death record found" when unknown. Sentence
case for buttons and titles; uppercase only for overlines and badges.
