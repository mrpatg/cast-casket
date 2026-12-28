import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-18',
  title: 'A lighter database',
  changes: [
    'Movie and show details from TMDB are now kept in a fast cache near you instead of the database, which keeps the site quick as it grows.',
    'Old cached lookups are cleaned out a little at a time, all day long.',
  ],
} satisfies ChangelogFile;
