import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-12',
  title: 'Genres, filters and more results',
  changes: [
    'Every list and search can be filtered by genre, movies or TV, years, and a two-ended slider for how much of the cast is gone. Lists no longer stop at a fixed number: a Show more button loads the rest.',
    'Person pages have genre chips to filter all their movies and shows, with sorting by best known, newest or oldest.',
    'Search results show genres and, for titles looked up before, how much of the cast is gone. All of it is in the API for apps.',
  ],
} satisfies ChangelogFile;
