import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-18',
  title: 'Lighter pages for AI assistants',
  changes: [
    'AI crawlers and assistants now get a short text version of movie, show and person pages, a few KB instead of the full page with photos.',
    'Anyone can read it too: add .md to a movie, show or person link. /llms.txt explains how.',
  ],
} satisfies ChangelogFile;
