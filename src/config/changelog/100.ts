import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-28',
  title: 'Tidier changelog files',
  changes: ["Behind the scenes: each entry on this page now has its own file, so changes can be finished side by side without getting in each other's way."],
} satisfies ChangelogFile;
