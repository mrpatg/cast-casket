import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-12',
  title: 'Ready for a central dashboard',
  changes: [
    'A read-only owner key, so a dashboard can read reports without being able to change anything.',
    'A single site report with health, costs, limits, key numbers and background jobs, in an open format other sites can use too.',
  ],
} satisfies ChangelogFile;
