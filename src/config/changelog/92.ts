import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-26',
  title: 'Clearer record of list problems',
  changes: ['When a list page fails to load, the site now keeps the exact reason, so it can be fixed sooner.'],
} satisfies ChangelogFile;
