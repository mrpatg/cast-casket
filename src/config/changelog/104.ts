import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-29',
  title: 'New deaths show up sooner',
  changes: [
    'Every day, the site now asks again about everyone whose details changed, and records new deaths right away.',
    'If a day is missed, the next check catches up. The first one goes back two weeks.',
  ],
} satisfies ChangelogFile;
