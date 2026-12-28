/**
 * The public changelog (/changelog and /api/v1/changelog).
 *
 * One file per merged pull request in src/config/changelog/, named after the
 * PR's number (`98.ts`), so open PRs never conflict over it. They're combined
 * and sorted here: never list entries in this file.
 *
 * Keep an entry short: a title and one to three plain bullets a visitor would
 * understand. The PR has the detail. Add it in the same PR as the change (open
 * the PR first to get its number), with the day it merges (UTC).
 */
export interface ChangelogFile {
  /** Day merged, YYYY-MM-DD (UTC). */
  date: string;
  title: string;
  changes: string[];
}

export interface ChangelogEntry extends ChangelogFile {
  /** Pull request number on GitHub (the file's name), or null for `original.ts`, from before PRs. */
  pr: number | null;
}

const files = import.meta.glob<ChangelogFile>('./changelog/*.ts', { import: 'default', eager: true });

/** Every change, newest first: by day merged, then by PR number. */
export const changelog: ChangelogEntry[] = Object.entries(files)
  .map(([path, { date, title, changes }]) => {
    const name = path.split('/').pop()!.replace(/\.ts$/, '');
    return { date, pr: name === 'original' ? null : Number(name), title, changes };
  })
  .sort((a, b) => b.date.localeCompare(a.date) || (b.pr ?? 0) - (a.pr ?? 0));
