/**
 * Month-end estimates for the usage report (src/lib/usage.ts). Usage can jump
 * tenfold within a month (crawlers in Dec 2026), so the days left are
 * estimated from the last few full days, not the month's average.
 */
export interface MonthPeriod {
  /** YYYY-MM. */
  month: string;
  /** Last day counted (today for the current month), YYYY-MM-DD. */
  end: string;
  daysInMonth: number;
}

const DAY_MS = 86_400_000;

/** Days of the month gone by, with today's part as a fraction. */
const elapsedDays = (p: MonthPeriod, now: Date) => Math.min(p.daysInMonth, Math.max(0, (now.getTime() - Date.parse(`${p.month}-01T00:00:00Z`)) / DAY_MS));

/**
 * `used` so far plus the pace of the last `recent` full days for the time
 * left. A day missing from `daily` counts as zero. On the 1st there's no full
 * day yet, so it's today's pace (over at least an hour, to keep it sane).
 */
export function projectTotal(used: number, daily: { date: string; value: number }[], p: MonthPeriod, now: Date, recent: number): number {
  const elapsed = elapsedDays(p, now);
  const full = Math.min(recent, Math.floor(elapsed));
  let perDay: number;
  if (full > 0) {
    const values = new Map(daily.map((d) => [d.date, d.value]));
    const today = Math.floor(elapsed) + 1;
    let sum = 0;
    for (let d = today - full; d < today; d++) sum += values.get(`${p.month}-${String(d).padStart(2, '0')}`) ?? 0;
    perDay = sum / full;
  } else perDay = used / Math.max(elapsed, 1 / 24);
  return used + perDay * (p.daysInMonth - elapsed);
}

/**
 * Storage in GB-months: each day's largest size, averaged over the whole
 * month. `soFar` covers the days up to `p.end`; `projected` adds the days
 * left at the size now.
 */
export function storageGbMonth(daily: Map<string, number>, p: MonthPeriod, bytesNow: number): { soFar: number; projected: number } {
  const sum = [...daily.values()].reduce((a, b) => a + b, 0);
  const left = p.daysInMonth - Number(p.end.slice(8, 10));
  const gbMonth = (byteDays: number) => byteDays / 1e9 / p.daysInMonth;
  return { soFar: gbMonth(sum), projected: gbMonth(sum + left * bytesNow) };
}
