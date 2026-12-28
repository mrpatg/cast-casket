import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-28',
  title: 'A blog about the casts',
  changes: [
    'New blog: stories about the casts we have lost and the last ones standing, with movie, show and actor cards right in the post.',
    'Movie, show, person and list pages now link to posts written about them, and the newest posts are on the home page.',
    'Follow along by RSS at /blog/rss.xml.',
  ],
} satisfies ChangelogFile;
