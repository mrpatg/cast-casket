import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-11',
  title: 'Easier to see who has died',
  changes: [
    'Under the verdict, a "Gone" row now lists every cast member who has died, even ones billed further down.',
    'Cast photos are marked Alive, Dead or Unknown in the same green and violet as the chart, and tapping a part of the chart shows just those people.',
    'On phones the verdict now comes before the description and where to watch.',
  ],
} satisfies ChangelogFile;
