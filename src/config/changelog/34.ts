import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-15',
  title: 'Lists are back',
  changes: [
    'The lists, the home page sections and genre filters were empty since Dec 12: database updates had stopped reaching the live site. They apply again, and a failing lookup can no longer empty a list.',
    'The status page now says when the database is missing an update, so this can\'t go unnoticed again.',
  ],
} satisfies ChangelogFile;
