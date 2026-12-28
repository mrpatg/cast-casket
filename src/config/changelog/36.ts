import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-16',
  title: 'Safer updates for the Android app',
  changes: [
    'Every change to the site is now checked against what the Android app needs, so an update can no longer break the app by accident.',
  ],
} satisfies ChangelogFile;
