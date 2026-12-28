import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-07',
  title: 'Deploy fix',
  changes: ['Fixed the Cloudflare config so the new site could build and connect to its database.'],
} satisfies ChangelogFile;
