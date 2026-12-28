/**
 * The public changelog (/changelog and /api/v1/changelog).
 *
 * One entry per merged pull request, newest first. Keep it short: a title and
 * one to three plain bullets a visitor would understand. The PR has the detail.
 * Add the entry in the same PR as the change, using the PR's number (open the
 * PR first, then add the entry) and the day it merges (UTC).
 */
export interface ChangelogEntry {
  /** Day merged, YYYY-MM-DD (UTC). */
  date: string;
  /** Pull request number on GitHub, or null for changes from before PRs. */
  pr: number | null;
  title: string;
  changes: string[];
}

export const changelog: ChangelogEntry[] = [
  {
    date: '2026-12-28',
    pr: 97,
    title: 'A blog about the casts',
    changes: [
      'New blog: stories about the casts we have lost and the last ones standing, with movie, show and actor cards right in the post.',
      'Movie, show, person and list pages now link to posts written about them, and the newest posts are on the home page.',
      'Follow along by RSS at /blog/rss.xml.',
    ],
  },
  {
    date: '2026-12-26',
    pr: 92,
    title: 'Clearer record of list problems',
    changes: ['When a list page fails to load, the site now keeps the exact reason, so it can be fixed sooner.'],
  },
  {
    date: '2026-12-25',
    pr: 91,
    title: 'Links to the code and the Android app',
    changes: ['The bottom of every page now has a button to the code on GitHub and a badge for the Android app, which is in beta.'],
  },
  {
    date: '2026-12-25',
    pr: 89,
    title: 'Lighter sitemap',
    changes: ['Search engines reading the sitemap all day no longer keep the database busy. New titles can take a day longer to appear in it.'],
  },
  {
    date: '2026-12-24',
    pr: 88,
    title: 'Android app check covers dates and notices',
    changes: ['The automatic check that protects the Android app now also covers how exact birth and death dates are, and the notices about missing cast details.'],
  },
  {
    date: '2026-12-24',
    pr: 87,
    title: 'Embed data for developers',
    changes: ['The widgets page and API docs now show the address for embed data that scripts and apps can use. The single-item address is now for browsers only.'],
  },
  {
    date: '2026-12-24',
    pr: 86,
    title: 'Steadier list pages',
    changes: ['The list pages and the sitemap load with far less work, and opening several lists at once no longer slows the site down.'],
  },
  {
    date: '2026-12-23',
    pr: 85,
    title: 'The weekly check tries again',
    changes: ['When part of the weekly accuracy check gets no answer from Wikidata, it now tries again every hour instead of waiting a week.'],
  },
  {
    date: '2026-12-23',
    pr: 83,
    title: 'List pages work again',
    changes: [
      'The list pages stopped loading when counting every title kept the database too busy. The counts are now worked out once and reused.',
      'The site keeps a rough count of which kinds of pages are requested, to find out what makes it slow.',
    ],
  },
  {
    date: '2026-12-23',
    pr: 80,
    title: 'A weekly check that the site is still right',
    changes: [
      'Every week the site compares a sample of saved people with Wikidata and looks for impossible dates, broken links and wrong examples.',
      'Results are kept, so accuracy can be followed over time.',
    ],
  },
  {
    date: '2026-12-23',
    pr: 78,
    title: 'No more impossible death dates',
    changes: [
      'Mistaken death dates in the future (one was in 2069) are ignored, so they no longer top the recent lists.',
      'When only the year of a death is known, or not even that, pages now say so instead of showing an exact day.',
      'The about, privacy, terms and embeds pages are up to date again.',
    ],
  },
  {
    date: '2026-12-22',
    pr: 74,
    title: 'Faster pages when Wikidata is slow',
    changes: [
      'Movie and show pages wait at most a few seconds for Wikidata, then show what is already on record.',
      'Cast details we already have are reused more, so fewer pages have missing alive/dead details.',
    ],
  },
  {
    date: '2026-12-22',
    pr: 70,
    title: 'Only save what people actually look at',
    changes: [
      'A movie, show or person is saved after a few real visits in a week, or as soon as someone follows or picks it.',
      'Everything else is looked up when you open it, so every page still works the same.',
    ],
  },
  {
    date: '2026-12-22',
    pr: 63,
    title: 'Less database work per page, and a more accurate usage report',
    changes: [
      'Opening a page writes much less to the database: only what changed is saved.',
      'Views of person pages are counted once instead of twice.',
      'The owner usage report shows the current database size and projects costs from recent days.',
    ],
  },
  {
    date: '2026-12-21',
    pr: 62,
    title: 'Fixed the site slowing down and showing the database as down',
    changes: [
      'The home page, lists, status page and sitemap no longer re-count the whole database on every visit.',
      'Pages load faster and the database stays reachable under heavy traffic.',
    ],
  },
  {
    date: '2026-12-21',
    pr: 61,
    title: 'An easier-to-read embeds page',
    changes: [
      'The embeds page is split into clear sections, with the update schedule in a table.',
      'Developer examples and addresses are in code blocks you can copy with one click.',
    ],
  },
  {
    date: '2026-12-20',
    pr: 52,
    title: 'A brand kit on GitHub',
    changes: [
      'The project page on GitHub now explains what CastCasket is, with the logo and a screenshot.',
      'A brand kit with the logo, colors, type and ready-to-use descriptions for anyone writing about the site.',
    ],
  },
  {
    date: '2026-12-20',
    pr: 44,
    title: 'Fresh examples on the home page',
    changes: [
      'The "Try" examples under the search now change every hour, mixing classics with newer movies and shows.',
      'Clicking one opens that movie or show directly instead of a search.',
    ],
  },
  {
    date: '2026-12-20',
    pr: 43,
    title: 'No more surprise trips to the sign-in page',
    changes: [
      'Opening a movie or show with an old, expired sign-in no longer sends you to the sign-in page. You stay on the page, signed out, and only Follow or + Pick asks you to sign in.',
    ],
  },
  {
    date: '2026-12-19',
    pr: 42,
    title: 'Embed a movie, show or actor on your site',
    changes: [
      'Press Embed on any movie, show or person page for a live widget to put on your site or blog: a link plus one small script, and several widgets load in one request.',
      'Sites that strip scripts can use an iframe instead, and image badges work in READMEs and forums.',
      'They keep themselves up to date: hourly right after a death, weekly once the whole cast has passed.',
    ],
  },
  {
    date: '2026-12-18',
    pr: 41,
    title: 'Lighter pages for AI assistants',
    changes: [
      'AI crawlers and assistants now get a short text version of movie, show and person pages, a few KB instead of the full page with photos.',
      'Anyone can read it too: add .md to a movie, show or person link. /llms.txt explains how.',
    ],
  },
  {
    date: '2026-12-18',
    pr: 40,
    title: 'A lighter database',
    changes: [
      'Movie and show details from TMDB are now kept in a fast cache near you instead of the database, which keeps the site quick as it grows.',
      'Old cached lookups are cleaned out a little at a time, all day long.',
    ],
  },
  {
    date: '2026-12-18',
    pr: 39,
    title: 'API in Postman with one download',
    changes: [
      'The API page now has a ready-made Postman collection and the OpenAPI spec as downloads, so developers can try every endpoint in Postman, Insomnia or Bruno right away.',
      'Both always match the live API.',
    ],
  },
  {
    date: '2026-12-18',
    pr: 38,
    title: 'Table of contents on the API page',
    changes: [
      'The API page now lists every endpoint in a sidebar (a folding Contents box on phones), so you can jump straight to one.',
    ],
  },
  {
    date: '2026-12-16',
    pr: 37,
    title: 'Android app check covers new features',
    changes: [
      'The automatic check that protects the Android app now also covers collections, filters and paging.',
    ],
  },
  {
    date: '2026-12-16',
    pr: 36,
    title: 'Safer updates for the Android app',
    changes: [
      'Every change to the site is now checked against what the Android app needs, so an update can no longer break the app by accident.',
    ],
  },
  {
    date: '2026-12-16',
    pr: 35,
    title: 'Site back on the latest version',
    changes: [
      'Since Dec 15 the site had been running an older version (from Dec 10). It now runs the latest one again, with special collections, genre filters and the other recent changes.',
      'A safety check now stops that kind of rollback from happening by accident.',
    ],
  },
  {
    date: '2026-12-15',
    pr: 34,
    title: 'Lists are back',
    changes: [
      'The lists, the home page sections and genre filters were empty since Dec 12: database updates had stopped reaching the live site. They apply again, and a failing lookup can no longer empty a list.',
      'The status page now says when the database is missing an update, so this can\'t go unnoticed again.',
    ],
  },
  {
    date: '2026-12-14',
    pr: 33,
    title: 'Easier to find, easier to fix',
    changes: [
      'Every actor\'s "Is X still alive?" page is now listed for search engines, not just movies and shows.',
      'Person pages have a "Report a mistake" link, and visitors who aren\'t signed in can follow someone (and get an email if anything changes) in one step.',
      'Behind the scenes: the owner can see which sites and shared links bring visitors and sign-ups.',
    ],
  },
  {
    date: '2026-12-14',
    pr: 32,
    title: 'Special collections',
    changes: [
      'Hand-picked collections of movies, shows and people, like a holiday list, with who from each is still with us. Browse them at /collections.',
      'Featured collections show at the top of the home page while they run, then move to the archive.',
      'Behind the scenes: collections can be drafted, scheduled, featured and archived from the owner tools.',
    ],
  },
  {
    date: '2026-12-12',
    pr: 31,
    title: 'Tidy cards, however long the title',
    changes: [
      'Movie, show and person cards keep a fixed size: very long titles, names and descriptions are cut short with "…" instead of stretching the card.',
      'Works the same on phones and in dark mode, everywhere cards appear in a grid.',
    ],
  },
  {
    date: '2026-12-12',
    pr: 30,
    title: 'Genre filters that find results',
    changes: [
      'The genre menu on lists and search only offers genres that are actually in the results, with how many of each.',
      'Filtering a search by genre now keeps looking through more results until it finds enough matches, instead of showing nothing.',
    ],
  },
  {
    date: '2026-12-12',
    pr: 29,
    title: 'Ready for a central dashboard',
    changes: [
      'A read-only owner key, so a dashboard can read reports without being able to change anything.',
      'A single site report with health, costs, limits, key numbers and background jobs, in an open format other sites can use too.',
    ],
  },
  {
    date: '2026-12-12',
    pr: 28,
    title: 'Fuller owner API docs',
    changes: ['The owner-only API description now lists every error, limit and sign-in option, for building a dashboard on top of it.'],
  },
  {
    date: '2026-12-12',
    pr: 27,
    title: 'Background jobs you can watch',
    changes: [
      'More movies and shows are filled in ahead of time, most popular first, so more searches and lists have their cast ready.',
      'Titles and people that change on TMDB are re-checked daily, so new deaths show up sooner.',
      'Behind the scenes: an owner page shows every background job and step with its progress, and can pause or cancel them.',
    ],
  },
  {
    date: '2026-12-12',
    pr: 26,
    title: 'Genres, filters and more results',
    changes: [
      'Every list and search can be filtered by genre, movies or TV, years, and a two-ended slider for how much of the cast is gone. Lists no longer stop at a fixed number: a Show more button loads the rest.',
      'Person pages have genre chips to filter all their movies and shows, with sorting by best known, newest or oldest.',
      'Search results show genres and, for titles looked up before, how much of the cast is gone. All of it is in the API for apps.',
    ],
  },
  {
    date: '2026-12-12',
    pr: 25,
    title: 'Recent deaths link to the person',
    changes: [
      'In the recent deaths list, tapping a name or photo now opens that person\'s page on CastCasket.',
      'On movie and show pages, the most recent death and the last one standing link to their person pages too.',
    ],
  },
  {
    date: '2026-12-11',
    pr: 24,
    title: 'Style guide for the app',
    changes: [
      "The site's colors, fonts and logo are now published at /styleguide.json, so the upcoming Android app looks the same as the website.",
    ],
  },
  {
    date: '2026-12-11',
    pr: 23,
    title: 'API docs',
    changes: [
      'A new API page lists every endpoint with its parameters, responses and examples.',
      'The same documentation is available as a standard OpenAPI file at /openapi.json, for building apps on top of CastCasket.',
    ],
  },
  {
    date: '2026-12-11',
    pr: 22,
    title: 'Easier to see who has died',
    changes: [
      'Under the verdict, a "Gone" row now lists every cast member who has died, even ones billed further down.',
      'Cast photos are marked Alive, Dead or Unknown in the same green and violet as the chart, and tapping a part of the chart shows just those people.',
      'On phones the verdict now comes before the description and where to watch.',
    ],
  },
  {
    date: '2026-12-10',
    pr: 21,
    title: 'Where to watch',
    changes: [
      'Movie and show pages now show where you can stream, rent or buy them in your country, just under the title.',
      'Where-to-watch data comes from JustWatch.',
    ],
  },
  {
    date: '2026-12-10',
    pr: 20,
    title: 'Your account menu and alive/dead tally',
    changes: [
      'Your account page opens on what you follow; pick lists and settings have their own tabs.',
      'Signed in, the top of every page shows your name with a menu for your account, profile and signing out.',
      'Next to it, your tally: how many of the people you follow, the casts of your movies and shows, and your picks are still alive (green) or have died (violet).',
    ],
  },
  {
    date: '2026-12-10',
    pr: 19,
    title: 'Easier pick lists, following them, and a tidier footer',
    changes: [
      'Your account page puts your pick lists first, makes clear you are naming a new list, and no longer shows an old copy when you go Back.',
      "Follow other people's pick lists from their page; the ones you follow are listed on your account page.",
      'The light/dark switch moved to the footer, and the footer links are now grouped by topic.',
    ],
  },
  {
    date: '2026-12-10',
    pr: 18,
    title: 'Lighter database cleanup',
    changes: ['Old cached lookups are now cleared once a day overnight instead of during visits, which keeps the site well inside its database limits.'],
  },
  {
    date: '2026-12-10',
    pr: 16,
    title: 'Changelog',
    changes: ['This page: every change to the site, newest first, with a link to the pull request behind it.', 'Also at /api/v1/changelog.'],
  },
  {
    date: '2026-12-10',
    pr: 15,
    title: 'Public profiles',
    changes: [
      'Opt-in profile pages at /u/{name}: your follows and picks, and how much of their casts have died.',
      'Private by default, with a share image when you make it public.',
    ],
  },
  {
    date: '2026-12-09',
    pr: 14,
    title: 'User numbers for the owner',
    changes: ['A private report of sign-ups, sign-in methods, follows and picks, in totals only (no names or emails).'],
  },
  {
    date: '2026-12-09',
    pr: 13,
    title: 'Follow and pick from the main search',
    changes: ['Search now finds people too, with Follow and Pick right in the results.', 'The separate "add people" search on picks pages is gone.'],
  },
  {
    date: '2026-12-09',
    pr: 12,
    title: 'Privacy policy and terms',
    changes: ['New /privacy and /terms pages, linked in the footer.'],
  },
  {
    date: '2026-12-09',
    pr: 11,
    title: 'Sign in with Google',
    changes: ['"Continue with Google" on the sign-in and sign-up pages.'],
  },
  {
    date: '2026-12-09',
    pr: 10,
    title: 'Shorter recent-death rows',
    changes: ['Each person shows their latest title and "and N more" instead of a long list of roles.'],
  },
  {
    date: '2026-12-09',
    pr: 9,
    title: 'Better link previews',
    changes: ['Shared movie and show links show the header image, with full Open Graph and Twitter tags on every page.'],
  },
  {
    date: '2026-12-08',
    pr: 8,
    title: 'Footer wording',
    changes: ['The footer now asks "wait, are they still alive?"'],
  },
  {
    date: '2026-12-08',
    pr: 7,
    title: 'Traffic in the usage report',
    changes: ['The private usage report adds daily traffic, bandwidth and visitors.'],
  },
  {
    date: '2026-12-08',
    pr: 6,
    title: 'Storage and plan limits in the usage report',
    changes: ['The private usage report shows database size and how close the site is to each plan limit.'],
  },
  {
    date: '2026-12-08',
    pr: 5,
    title: 'Pages worth sharing',
    changes: [
      'Person pages get more photos, a Known for grid and a 90-day interest chart.',
      'Movie and show pages take their colors from the poster and show the main cast up top.',
      '"Favorite" is now "Follow".',
    ],
  },
  {
    date: '2026-12-08',
    pr: 4,
    title: 'Accounts, follows and picks',
    changes: [
      'Optional accounts: follow movies, shows and people, and share picks (a lineup of up to 20 cast members).',
      'Person pages, opt-in death alert emails, share images, the status page and a "last one standing" list.',
    ],
  },
  {
    date: '2026-12-08',
    pr: 3,
    title: 'Lists and search-friendly pages',
    changes: [
      'List pages: recent losses, recent deaths, most gone and still here.',
      'Clearer page titles and summaries, a sitemap, and a background job that keeps popular titles fresh.',
    ],
  },
  {
    date: '2026-12-07',
    pr: 2,
    title: 'Deploy fix',
    changes: ['Fixed the Cloudflare config so the new site could build and connect to its database.'],
  },
  {
    date: '2026-12-07',
    pr: 1,
    title: 'The new CastCasket',
    changes: [
      'Rebuilt from scratch: search a movie or show and see who in the cast is still alive, by show, season or episode.',
      'A public JSON API at /api/v1.',
    ],
  },
  {
    date: '2019-09-02',
    pr: null,
    title: 'The original site',
    changes: ['The first CastCasket, a small jQuery page for movies (TV shows came later that year).'],
  },
];
