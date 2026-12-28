import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-07',
  title: 'The new CastCasket',
  changes: [
    'Rebuilt from scratch: search a movie or show and see who in the cast is still alive, by show, season or episode.',
    'A public JSON API at /api/v1.',
  ],
} satisfies ChangelogFile;
