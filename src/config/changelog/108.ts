import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-29',
  title: 'Search engines get our best pages',
  changes: [
    'The sitemap now lists movies and shows where someone in the cast has died, and the people in them.',
    'Pages where we have no birth or death records for anyone are left out of search engines. They still work here.',
  ],
} satisfies ChangelogFile;
