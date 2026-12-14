/**
 * The owner's growth report (GET /api/v1/admin/growth): where visitors come
 * from, how many sign up and activate (follow enough to get alerts), what
 * sharing brings in, the sitemap, open mistake reports and recent deaths
 * worth posting about ("news moments"). Feeds the central dashboard through
 * the site report too (lib/site-report.ts).
 *
 * Aggregates only, read from D1: visit_day and signup_source
 * (lib/attribution.ts), user and favorite, person_index (lib/sitemap.ts),
 * mistake_report (lib/reports.ts), death and interest_day. No TMDB calls,
 * no user ids, names or emails.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { channelOf, type Channel } from './attribution';
import { personPath } from './person';
import { reportSummary } from './reports';
import { sitemapSummary, type SitemapSummary } from './sitemap';

const DAY = 86_400_000;

export interface Rate {
  signups: number;
  activated: number;
  /** activated ÷ signups as a percentage (one decimal), null with no signups. */
  rate: number | null;
}

export interface SourceRow {
  source: string;
  channel: Channel;
  visits7d: number;
  visits30d: number;
  signups30d: number;
  activated30d: number;
}

export interface GrowthReport {
  site: string;
  version: 1;
  generatedAt: string;
  /** Arrivals: first page views (or tagged links) by source. */
  visits: {
    last1d: number;
    last7d: number;
    /** The 7 days before that, for comparison. */
    previous7d: number;
    last30d: number;
    /** One entry per UTC day for the last 30 days, oldest first. */
    daily: { date: string; visits: number; signups: number }[];
    byChannel: { channel: Channel; visits7d: number; visits30d: number; signups30d: number; activated30d: number }[];
    /** Top sources by visits in 30 days (up to 30). */
    bySource: SourceRow[];
    byLanding: { landing: string; visits30d: number; signups30d: number }[];
  };
  /** Last 30 days: visits → signups → activated. Rates are percentages, null when the step before is 0. */
  funnel: { visits: number; signups: number; activated: number; signupRate: number | null; activationRate: number | null };
  /**
   * Accounts that followed at least `follows` people or titles within `hours`
   * of signing up. Cohorts are accounts at least `hours` old: last7d = created
   * 1 to 8 days ago, last30d = 1 to 31 days ago.
   */
  activation: { follows: number; hours: number; last7d: Rate; last30d: Rate };
  /** Links shared with the Share button (?ref=share). */
  shares: { visits7d: number; visits30d: number; signups30d: number };
  sitemap: SitemapSummary;
  reports: { open: number; openReports: number; last7d: number; total: number; oldestOpen: string | null };
  /** People who died in the last `days` days, most followed and viewed first: moments worth a post. */
  newsMoments: { days: number; items: { personId: number; name: string; path: string; died: string; followers: number; views7d: number; titles: number }[] };
}

type Row = Record<string, number | string | null>;
const n = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export async function growthReport(now = Date.now()): Promise<GrowthReport> {
  const { activationFollows: follows, activationHours: hours, newsMomentDays } = site.growth;
  const h = hours * 3_600_000;
  const today = iso(now);
  const d1 = iso(now);
  const d7 = iso(now - 6 * DAY);
  const p7 = iso(now - 13 * DAY);
  const d30 = iso(now - 29 * DAY);
  const since30 = now - 30 * DAY;
  const q = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args);
  // Activated = follows within `hours` of signing up; signups of the last 30 days with their source.
  const activatedExpr = `(SELECT COUNT(*) FROM favorite f WHERE f.user_id = u.id AND f.created_at <= u.created_at + ${h}) >= ${follows}`;

  const [totals, daily, sources, landings, signups, cohort, moments] = await env.DB.batch<Row>([
    q(
      `SELECT COALESCE(SUM(CASE WHEN day >= ?1 THEN visits END), 0) AS d1, COALESCE(SUM(CASE WHEN day >= ?2 THEN visits END), 0) AS d7,
        COALESCE(SUM(CASE WHEN day >= ?3 AND day < ?2 THEN visits END), 0) AS p7, COALESCE(SUM(visits), 0) AS d30
       FROM visit_day WHERE day >= ?4`,
      d1,
      d7,
      p7,
      d30,
    ),
    q(`SELECT day, SUM(visits) AS visits FROM visit_day WHERE day >= ?1 GROUP BY day`, d30),
    q(
      `SELECT source, COALESCE(SUM(CASE WHEN day >= ?1 THEN visits END), 0) AS v7, SUM(visits) AS v30 FROM visit_day WHERE day >= ?2 GROUP BY source`,
      d7,
      d30,
    ),
    q(`SELECT landing, SUM(visits) AS v30 FROM visit_day WHERE day >= ?1 GROUP BY landing ORDER BY v30 DESC`, d30),
    q(
      `SELECT COALESCE(s.source, 'unknown') AS source, COALESCE(s.landing, 'other') AS landing, strftime('%Y-%m-%d', u.created_at / 1000, 'unixepoch') AS day,
        COUNT(*) AS signups, COALESCE(SUM(${activatedExpr}), 0) AS activated
       FROM user u LEFT JOIN signup_source s ON s.user_id = u.id WHERE u.created_at >= ?1 GROUP BY 1, 2, 3`,
      since30,
    ),
    q(
      `SELECT COALESCE(SUM(u.created_at >= ?1), 0) AS s7, COALESCE(SUM(u.created_at >= ?1 AND ${activatedExpr}), 0) AS a7,
        COUNT(*) AS s30, COALESCE(SUM(${activatedExpr}), 0) AS a30
       FROM user u WHERE u.created_at >= ?2 AND u.created_at < ?3`,
      now - h - 7 * DAY,
      now - h - 30 * DAY,
      now - h,
    ),
    q(
      `SELECT d.person_id AS id, d.name, d.died,
        (SELECT COUNT(*) FROM favorite f WHERE f.kind = 'person' AND f.tmdb_id = d.person_id) AS followers,
        (SELECT COALESCE(SUM(views), 0) FROM interest_day i WHERE i.kind = 'person' AND i.tmdb_id = d.person_id AND i.day >= ?2) AS views,
        (SELECT COUNT(*) FROM death_credit c WHERE c.person_id = d.person_id) AS titles
       FROM death d WHERE d.died >= ?1 AND d.died <= ?3 ORDER BY followers DESC, views DESC, titles DESC, d.died DESC LIMIT 10`,
      iso(now - newsMomentDays * DAY),
      d7,
      today,
    ),
  ]);

  const t = totals.results[0] ?? {};
  const signupRows = signups.results;

  // Signups and activations by source, landing and day.
  const bySourceSignups = new Map<string, { s: number; a: number }>();
  const byLandingSignups = new Map<string, number>();
  const byDaySignups = new Map<string, number>();
  let signups30 = 0;
  let activated30 = 0;
  for (const r of signupRows) {
    const s = n(r.signups);
    const a = n(r.activated);
    signups30 += s;
    activated30 += a;
    const src = String(r.source);
    const cur = bySourceSignups.get(src) ?? { s: 0, a: 0 };
    bySourceSignups.set(src, { s: cur.s + s, a: cur.a + a });
    byLandingSignups.set(String(r.landing), (byLandingSignups.get(String(r.landing)) ?? 0) + s);
    byDaySignups.set(String(r.day), (byDaySignups.get(String(r.day)) ?? 0) + s);
  }

  const visitsByDay = new Map(daily.results.map((r) => [String(r.day), n(r.visits)]));
  const series = Array.from({ length: 30 }, (_, i) => {
    const date = iso(now - (29 - i) * DAY);
    return { date, visits: visitsByDay.get(date) ?? 0, signups: byDaySignups.get(date) ?? 0 };
  });

  const sourceRows = new Map<string, SourceRow>();
  const row = (source: string) => {
    let r = sourceRows.get(source);
    if (!r) sourceRows.set(source, (r = { source, channel: channelOf(source), visits7d: 0, visits30d: 0, signups30d: 0, activated30d: 0 }));
    return r;
  };
  for (const r of sources.results) {
    const x = row(String(r.source));
    x.visits7d = n(r.v7);
    x.visits30d = n(r.v30);
  }
  for (const [source, v] of bySourceSignups) {
    const x = row(source);
    x.signups30d = v.s;
    x.activated30d = v.a;
  }
  const allSources = [...sourceRows.values()].sort((a, b) => b.visits30d - a.visits30d || b.signups30d - a.signups30d || a.source.localeCompare(b.source));

  const channels = new Map<Channel, GrowthReport['visits']['byChannel'][number]>();
  for (const s of allSources) {
    const c = channels.get(s.channel) ?? { channel: s.channel, visits7d: 0, visits30d: 0, signups30d: 0, activated30d: 0 };
    c.visits7d += s.visits7d;
    c.visits30d += s.visits30d;
    c.signups30d += s.signups30d;
    c.activated30d += s.activated30d;
    channels.set(s.channel, c);
  }

  const landingRows = landings.results.map((r) => ({ landing: String(r.landing), visits30d: n(r.v30), signups30d: byLandingSignups.get(String(r.landing)) ?? 0 }));
  for (const [landing, s] of byLandingSignups) if (!landingRows.some((l) => l.landing === landing)) landingRows.push({ landing, visits30d: 0, signups30d: s });

  const c = cohort.results[0] ?? {};
  const share = sourceRows.get('share');
  const visits30 = n(t.d30);

  const [sitemap, reports] = await Promise.all([sitemapSummary(), reportSummary()]);

  return {
    site: site.name,
    version: 1,
    generatedAt: new Date(now).toISOString(),
    visits: {
      last1d: n(t.d1),
      last7d: n(t.d7),
      previous7d: n(t.p7),
      last30d: visits30,
      daily: series,
      byChannel: [...channels.values()].sort((a, b) => b.visits30d - a.visits30d || b.signups30d - a.signups30d),
      bySource: allSources.slice(0, 30),
      byLanding: landingRows,
    },
    funnel: { visits: visits30, signups: signups30, activated: activated30, signupRate: pct(signups30, visits30), activationRate: pct(activated30, signups30) },
    activation: {
      follows,
      hours,
      last7d: { signups: n(c.s7), activated: n(c.a7), rate: pct(n(c.a7), n(c.s7)) },
      last30d: { signups: n(c.s30), activated: n(c.a30), rate: pct(n(c.a30), n(c.s30)) },
    },
    shares: { visits7d: share?.visits7d ?? 0, visits30d: share?.visits30d ?? 0, signups30d: share?.signups30d ?? 0 },
    sitemap,
    reports,
    newsMoments: {
      days: newsMomentDays,
      items: moments.results.map((r) => ({
        personId: n(r.id),
        name: String(r.name),
        path: personPath(n(r.id), String(r.name)),
        died: String(r.died),
        followers: n(r.followers),
        views7d: n(r.views),
        titles: n(r.titles),
      })),
    },
  };
}
