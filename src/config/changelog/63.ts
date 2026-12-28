import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-22',
  title: 'Less database work per page, and a more accurate usage report',
  changes: [
    'Opening a page writes much less to the database: only what changed is saved.',
    'Views of person pages are counted once instead of twice.',
    'The owner usage report shows the current database size and projects costs from recent days.',
  ],
} satisfies ChangelogFile;
