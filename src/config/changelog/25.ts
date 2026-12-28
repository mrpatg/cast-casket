import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-12',
  title: 'Recent deaths link to the person',
  changes: [
    'In the recent deaths list, tapping a name or photo now opens that person\'s page on CastCasket.',
    'On movie and show pages, the most recent death and the last one standing link to their person pages too.',
  ],
} satisfies ChangelogFile;
