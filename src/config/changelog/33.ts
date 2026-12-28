import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-14',
  title: 'Easier to find, easier to fix',
  changes: [
    'Every actor\'s "Is X still alive?" page is now listed for search engines, not just movies and shows.',
    'Person pages have a "Report a mistake" link, and visitors who aren\'t signed in can follow someone (and get an email if anything changes) in one step.',
    'Behind the scenes: the owner can see which sites and shared links bring visitors and sign-ups.',
  ],
} satisfies ChangelogFile;
