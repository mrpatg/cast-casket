import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-16',
  title: 'Site back on the latest version',
  changes: [
    'Since Dec 15 the site had been running an older version (from Dec 10). It now runs the latest one again, with special collections, genre filters and the other recent changes.',
    'A safety check now stops that kind of rollback from happening by accident.',
  ],
} satisfies ChangelogFile;
