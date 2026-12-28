import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-10',
  title: 'Your account menu and alive/dead tally',
  changes: [
    'Your account page opens on what you follow; pick lists and settings have their own tabs.',
    'Signed in, the top of every page shows your name with a menu for your account, profile and signing out.',
    'Next to it, your tally: how many of the people you follow, the casts of your movies and shows, and your picks are still alive (green) or have died (violet).',
  ],
} satisfies ChangelogFile;
