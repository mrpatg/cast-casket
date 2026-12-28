import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-23',
  title: 'No more impossible death dates',
  changes: [
    'Mistaken death dates in the future (one was in 2069) are ignored, so they no longer top the recent lists.',
    'When only the year of a death is known, or not even that, pages now say so instead of showing an exact day.',
    'The about, privacy, terms and embeds pages are up to date again.',
  ],
} satisfies ChangelogFile;
