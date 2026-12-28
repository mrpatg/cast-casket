import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-22',
  title: 'Only save what people actually look at',
  changes: [
    'A movie, show or person is saved after a few real visits in a week, or as soon as someone follows or picks it.',
    'Everything else is looked up when you open it, so every page still works the same.',
  ],
} satisfies ChangelogFile;
