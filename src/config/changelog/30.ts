import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-12',
  title: 'Genre filters that find results',
  changes: [
    'The genre menu on lists and search only offers genres that are actually in the results, with how many of each.',
    'Filtering a search by genre now keeps looking through more results until it finds enough matches, instead of showing nothing.',
  ],
} satisfies ChangelogFile;
