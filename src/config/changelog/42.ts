import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-19',
  title: 'Embed a movie, show or actor on your site',
  changes: [
    'Press Embed on any movie, show or person page for a live widget to put on your site or blog: a link plus one small script, and several widgets load in one request.',
    'Sites that strip scripts can use an iframe instead, and image badges work in READMEs and forums.',
    'They keep themselves up to date: hourly right after a death, weekly once the whole cast has passed.',
  ],
} satisfies ChangelogFile;
