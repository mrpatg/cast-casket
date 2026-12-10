/**
 * Cache key for a user's tally (src/lib/tally.ts). Its own module so
 * favorites and picks can drop the tally on every change without importing
 * the profile code that builds it.
 */
import { forget } from './cache';

export const tallyKey = (userId: string) => `tally:${userId}`;

/** Drops the cached tally so the next look (header, account page) counts again. */
export function forgetTally(...userIds: string[]): Promise<void> {
  return forget(userIds.map(tallyKey));
}
