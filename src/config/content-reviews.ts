/**
 * Read-throughs of the site's copy by hand, newest first: the parts code
 * can't judge. What to read and how: docs/content-checks.md. Shown at
 * /admin/content; the weekly content checks flag the next one as overdue
 * after site.contentChecks.reviewDays.
 */
export interface ContentReview {
  /** YYYY-MM-DD (UTC). */
  date: string;
  /** Pull request with the fixes, or null when nothing needed fixing. */
  pr: number | null;
  /** GitHub issues opened for what was wrong. */
  issues: number[];
  summary: string;
}

export const contentReviews: ContentReview[] = [
  {
    date: '2026-12-23',
    pr: 78,
    issues: [75, 76, 77],
    summary:
      'First full check. Wrong: impossible death dates, copy about AI crawlers, embeds and privacy, the About story, and a contact address that cannot receive email. Fine: the home page examples, Cloudflare and Resend prices, and five recent deaths compared with the news.',
  },
];
