import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-10',
  title: 'Public profiles',
  changes: [
    'Opt-in profile pages at /u/{name}: your follows and picks, and how much of their casts have died.',
    'Private by default, with a share image when you make it public.',
  ],
} satisfies ChangelogFile;
