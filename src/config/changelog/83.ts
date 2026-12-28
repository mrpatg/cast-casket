import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-23',
  title: 'List pages work again',
  changes: [
    'The list pages stopped loading when counting every title kept the database too busy. The counts are now worked out once and reused.',
    'The site keeps a rough count of which kinds of pages are requested, to find out what makes it slow.',
  ],
} satisfies ChangelogFile;
