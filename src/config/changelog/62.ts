import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-21',
  title: 'Fixed the site slowing down and showing the database as down',
  changes: [
    'The home page, lists, status page and sitemap no longer re-count the whole database on every visit.',
    'Pages load faster and the database stays reachable under heavy traffic.',
  ],
} satisfies ChangelogFile;
