import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-22',
  title: 'Faster pages when Wikidata is slow',
  changes: [
    'Movie and show pages wait at most a few seconds for Wikidata, then show what is already on record.',
    'Cast details we already have are reused more, so fewer pages have missing alive/dead details.',
  ],
} satisfies ChangelogFile;
