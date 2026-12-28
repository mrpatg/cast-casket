import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-12',
  title: 'Background jobs you can watch',
  changes: [
    'More movies and shows are filled in ahead of time, most popular first, so more searches and lists have their cast ready.',
    'Titles and people that change on TMDB are re-checked daily, so new deaths show up sooner.',
    'Behind the scenes: an owner page shows every background job and step with its progress, and can pause or cancel them.',
  ],
} satisfies ChangelogFile;
