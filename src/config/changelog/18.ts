import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-10',
  title: 'Lighter database cleanup',
  changes: ['Old cached lookups are now cleared once a day overnight instead of during visits, which keeps the site well inside its database limits.'],
} satisfies ChangelogFile;
