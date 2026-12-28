import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-23',
  title: 'The weekly check tries again',
  changes: ['When part of the weekly accuracy check gets no answer from Wikidata, it now tries again every hour instead of waiting a week.'],
} satisfies ChangelogFile;
