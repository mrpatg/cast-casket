import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-20',
  title: 'No more surprise trips to the sign-in page',
  changes: [
    'Opening a movie or show with an old, expired sign-in no longer sends you to the sign-in page. You stay on the page, signed out, and only Follow or + Pick asks you to sign in.',
  ],
} satisfies ChangelogFile;
