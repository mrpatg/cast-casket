import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-29',
  title: 'Fewer brief outages',
  changes: ['Looking for death alerts to send no longer slows down the rest of the site. It had made some pages fail for a few seconds at a time since December 27.'],
} satisfies ChangelogFile;
