import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-23',
  title: 'A weekly check that the site is still right',
  changes: [
    'Every week the site compares a sample of saved people with Wikidata and looks for impossible dates, broken links and wrong examples.',
    'Results are kept, so accuracy can be followed over time.',
  ],
} satisfies ChangelogFile;
