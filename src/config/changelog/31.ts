import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-12',
  title: 'Tidy cards, however long the title',
  changes: [
    'Movie, show and person cards keep a fixed size: very long titles, names and descriptions are cut short with "…" instead of stretching the card.',
    'Works the same on phones and in dark mode, everywhere cards appear in a grid.',
  ],
} satisfies ChangelogFile;
