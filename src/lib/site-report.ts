/**
 * The site report (/api/v1/admin/report): CastCasket's answer in the open
 * "site report" shape (docs/site-report.md, spec version 1), so a central
 * dashboard can poll every site the same way with a read-only token.
 *
 * Built from what the other owner endpoints already have: status (checks),
 * the usage report (costs, limits, traffic; cached 10 minutes), user metrics
 * and the job queue. Each part is read on its own; one failing leaves its
 * section null or empty with a warning instead of failing the report.
 * Reads D1 and the cached usage report only: no TMDB calls.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { shortCommit } from './build-info';
import { siteStatus, type SiteStatus } from './status';
import { usageReport, type UsageReport } from './usage';
import { userReport, type UserReport } from './user-metrics';
import { listJobs, type JobAction, type JobView } from './jobs';
import { growthReport, type GrowthReport } from './growth';
import { collectionCounts } from './collections';
import { postCounts } from './posts';
import { getOne } from './cache';
import { contentReport, type ContentReport } from './content-checks';
import { LIST_ERROR_KEY, type ListError } from './lists';

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface SiteReport {
  spec: 'site-report';
  specVersion: 1;
  generatedAt: string;
  site: { id: string; name: string; url: string; description: string; version: string; environment: string; repository: string; platform: string };
  status: 'ok' | 'degraded' | 'down';
  checks: { id: string; label: string; status: CheckStatus; critical: boolean; detail: string; observedAt?: string }[];
  costs: {
    currency: string;
    period: { month: string; start: string; end: string; current: boolean };
    estimated: number;
    projected: number | null;
    lines: { provider: string; service: string; account?: string; usage: Record<string, number>; included: Record<string, number> | null; estimated: number; projected: number | null; note?: string }[];
    fixed: { name: string; monthly: number; account?: string; note?: string }[];
  } | null;
  limits: (Omit<UsageReport['limits'][number], 'key'> & { id: string })[];
  limitStatus: 'ok' | 'warn' | 'over';
  metrics: { id: string; label: string; value: number | null; unit: string; window: 'total' | 'day' | '7d' | '30d' | 'month'; group: string; previous?: number | null }[];
  series: { id: string; label: string; unit: string; points: { date: string; value: number | null }[] }[];
  jobs: {
    summary: { active: number; paused: number; failed: number; finished24h: number };
    items: {
      id: string;
      type: string;
      label: string;
      status: JobView['status'];
      progress: { total: number | null; done: number; failed: number; percent: number | null };
      etaSeconds: number | null;
      lastError: string | null;
      createdAt: string;
      updatedAt: string | null;
      actions: JobAction[];
    }[];
    control: { url: string; method: 'PATCH'; body: Record<string, string>; token: 'write' };
  } | null;
  links: { rel: string; label: string; url: string }[];
  warnings: string[];
}

const ID = 'castcasket';
const REPOSITORY = 'https://github.com/mrpatg/cast-casket';
/** Jobs listed in the report (active and paused first). */
const JOB_ITEMS = 20;

/** Opaque, stable id for a provider account (first 12 hex of SHA-256), so a dashboard can group sites without seeing the id. */
async function accountKey(raw: string | undefined): Promise<string | undefined> {
  if (!raw) return undefined;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`site-report:${raw}`));
  return [...new Uint8Array(digest)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const statusChecks = (s: SiteStatus): SiteReport['checks'] => {
  const ids: Record<string, { id: string; critical: boolean }> = {
    Database: { id: 'database', critical: true },
    'Movie and TV data (TMDB)': { id: 'tmdb', critical: true },
    'Database migrations': { id: 'migrations', critical: true },
    'Background refresh': { id: 'scheduler', critical: false },
    Accounts: { id: 'accounts', critical: false },
    Email: { id: 'email', critical: false },
  };
  return s.services.map((svc) => {
    const known = ids[svc.name] ?? { id: svc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), critical: false };
    return {
      id: known.id,
      label: svc.name,
      status: svc.ok ? 'ok' : known.critical ? 'fail' : 'warn',
      critical: known.critical,
      detail: svc.detail,
      ...(known.id === 'scheduler' && s.lastCronRun ? { observedAt: s.lastCronRun.at } : {}),
    };
  });
};

function jobActions(j: JobView): JobAction[] {
  const out: JobAction[] = [];
  const finished = j.status === 'done' || j.status === 'cancelled' || j.status === 'failed';
  if (j.status === 'queued' || j.status === 'running') out.push('pause');
  if (j.status === 'paused' || j.status === 'failed') out.push('resume');
  if (!finished) out.push('cancel');
  if (j.status !== 'cancelled' && j.progress.failed > 0) out.push('retry');
  return out;
}

async function jobsSection(): Promise<NonNullable<SiteReport['jobs']>> {
  const day = Math.floor(Date.now() / 1000) - 86400;
  const [jobs, counts] = await Promise.all([
    listJobs(JOB_ITEMS),
    env.DB.prepare(
      `SELECT
         SUM(status IN ('queued','running')) AS active,
         SUM(status = 'paused') AS paused,
         SUM(status = 'failed') AS failed,
         SUM(status = 'done' AND finished_at >= ?) AS finished24h
       FROM job`,
    )
      .bind(day)
      .first<{ active: number | null; paused: number | null; failed: number | null; finished24h: number | null }>(),
  ]);
  const rank = (j: JobView) => (j.status === 'running' || j.status === 'queued' ? 0 : j.status === 'paused' ? 1 : 2);
  return {
    summary: { active: counts?.active ?? 0, paused: counts?.paused ?? 0, failed: counts?.failed ?? 0, finished24h: counts?.finished24h ?? 0 },
    items: [...jobs]
      .sort((a, b) => rank(a) - rank(b))
      .map((j) => ({
        id: String(j.id),
        type: j.type,
        label: j.label,
        status: j.status,
        progress: { total: j.phase === 'load' ? null : j.progress.total, done: j.progress.done + j.progress.skipped, failed: j.progress.failed, percent: j.progress.percent },
        etaSeconds: j.etaSeconds,
        lastError: j.lastError,
        createdAt: j.createdAt,
        updatedAt: j.lastRunAt,
        actions: jobActions(j),
      })),
    control: { url: `${site.url}/api/v1/admin/jobs/{id}`, method: 'PATCH', body: { action: '{action}' }, token: 'write' },
  };
}

type CollectionCounts = Awaited<ReturnType<typeof collectionCounts>>;
type PostCounts = Awaited<ReturnType<typeof postCounts>>;

function metricsOf(users: UserReport | null, usage: UsageReport | null, status: SiteStatus | null, collections: CollectionCounts | null, growth: GrowthReport | null, content: ContentReport | null, posts: PostCounts | null = null): SiteReport['metrics'] {
  const m: SiteReport['metrics'] = [];
  const add = (id: string, label: string, value: number | null | undefined, group: string, window: SiteReport['metrics'][number]['window'] = 'total', unit = 'count') =>
    m.push({ id, label, value: value ?? null, unit, window, group });
  add('users.total', 'Accounts', users?.users.total, 'Users');
  add('users.signups.7d', 'New accounts, last 7 days', users?.signups.last7d, 'Users', '7d');
  add('users.active.7d', 'Active accounts, last 7 days', users?.active.last7d, 'Users', '7d');
  add('users.follows', 'Follows', users?.follows.total, 'Users');
  add('users.pick-lists', 'Pick lists', users?.picks.lists, 'Users');
  add('users.alerts', 'Death alert sign-ups', users?.alerts.optedIn, 'Users');
  add('content.titles', 'Saved titles', status?.counts?.titles, 'Content');
  add('content.deaths', 'Deaths on record', status?.counts?.deaths, 'Content');
  add('collections.live', 'Live collections', collections?.live, 'Collections');
  add('collections.featured', 'Collections on the home page', collections?.featuredLive, 'Collections');
  add('collections.scheduled', 'Scheduled collections', collections?.scheduled, 'Collections');
  add('collections.drafts', 'Draft collections', collections?.draft, 'Collections');
  add('collections.public', 'Public collections (live and archive)', collections?.public, 'Collections');
  add('posts.live', 'Live blog posts', posts?.live, 'Blog');
  add('posts.scheduled', 'Scheduled blog posts', posts?.scheduled, 'Blog');
  add('posts.drafts', 'Draft blog posts (waiting for you)', posts?.draft, 'Blog');
  const views = usage?.traffic.site?.pageViews;
  add('traffic.page-views.month', 'Page views this month', views ? Object.values(views).reduce((a, b) => a + b, 0) : null, 'Traffic', 'month');
  add('traffic.visitors.month', 'Visitors this month (daily uniques, summed)', usage?.traffic.edge?.uniqueVisitors, 'Traffic', 'month');
  add('traffic.requests.month', 'Worker requests this month', usage ? usage.traffic.daily.reduce((a, d) => a + d.requests, 0) : null, 'Traffic', 'month');
  add('traffic.errors.month', 'Worker errors this month', usage ? usage.traffic.daily.reduce((a, d) => a + d.errors, 0) : null, 'Traffic', 'month');
  add('storage.database', 'Database size', usage?.storage?.databaseBytes, 'Storage', 'total', 'bytes');
  // Growth (lib/growth.ts): arrivals, conversion, activation, sharing, sitemap, mistake reports.
  m.push({ id: 'growth.visits.7d', label: 'Arrivals, last 7 days', value: growth?.visits.last7d ?? null, unit: 'count', window: '7d', group: 'Growth', previous: growth?.visits.previous7d ?? null });
  add('growth.signup-rate.30d', 'Arrivals who signed up, last 30 days', growth?.funnel.signupRate, 'Growth', '30d', 'percent');
  add('growth.activation-rate.30d', `New accounts following ${growth?.activation.follows ?? 3}+ within a day`, growth?.activation.last30d.rate, 'Growth', '30d', 'percent');
  add('growth.share-visits.30d', 'Arrivals from shared links, last 30 days', growth?.shares.visits30d, 'Growth', '30d');
  add('growth.sitemap.urls', 'URLs in the sitemap', growth?.sitemap.urls.total, 'Growth');
  add('growth.reports.open', 'Open mistake reports', growth?.reports.open, 'Growth');
  // Content checks (lib/content-checks.ts), as of the last weekly run.
  add('content.accuracy', 'Sampled people whose alive/dead status matches Wikidata', content?.accuracy, 'Content', 'total', 'percent');
  add('content.problems', 'Content checks with a problem', content?.lastRunAt ? content.problems : null, 'Content');
  return m;
}

function seriesOf(users: UserReport | null, usage: UsageReport | null, growth: GrowthReport | null, content: ContentReport | null): SiteReport['series'] {
  const out: SiteReport['series'] = [];
  if (usage) {
    out.push({ id: 'traffic.requests', label: 'Worker requests', unit: 'count', points: usage.traffic.daily.map((d) => ({ date: d.date, value: d.requests })) });
    if (usage.traffic.edge) out.push({ id: 'traffic.page-views', label: 'Page views (edge)', unit: 'count', points: usage.traffic.daily.map((d) => ({ date: d.date, value: d.pageViews ?? null })) });
  }
  if (users) out.push({ id: 'users.signups', label: 'New accounts', unit: 'count', points: users.signups.daily.map((d) => ({ date: d.date, value: d.signups })) });
  if (growth) out.push({ id: 'growth.visits', label: 'Arrivals', unit: 'count', points: growth.visits.daily.map((d) => ({ date: d.date, value: d.visits })) });
  if (content?.history.length) {
    out.push({ id: 'content.accuracy', label: 'Alive/dead accuracy (sampled)', unit: 'percent', points: content.history.map((h) => ({ date: h.day, value: h.accuracy })) });
    out.push({ id: 'content.problems', label: 'Content checks with a problem', unit: 'count', points: content.history.map((h) => ({ date: h.day, value: h.problems })) });
  }
  return out;
}

async function settle<T>(what: string, load: () => Promise<T>, warnings: string[]): Promise<T | null> {
  try {
    return await load();
  } catch (err) {
    console.error(`site report: ${what} failed`, err);
    warnings.push(`Couldn't read ${what}.`);
    return null;
  }
}

export async function siteReport(): Promise<SiteReport> {
  const warnings: string[] = [];
  const [status, usage, users, jobs, collections, growth, content, posts] = await Promise.all([
    settle('status', siteStatus, warnings),
    settle('usage and costs', () => usageReport(), warnings),
    settle('user metrics', userReport, warnings),
    settle('background jobs', jobsSection, warnings),
    settle('collections', collectionCounts, warnings),
    settle('growth', () => growthReport(), warnings),
    settle('content checks', contentReport, warnings),
    settle('blog posts', postCounts, warnings),
  ]);
  const account = await accountKey((env as unknown as { CF_ACCOUNT_ID?: string }).CF_ACCOUNT_ID);
  const onAccount = (provider: string) => (provider === 'cloudflare' && account ? { account } : {});

  const checks = status ? statusChecks(status) : [{ id: 'status', label: 'Status', status: 'fail' as const, critical: false, detail: "Couldn't be read" }];
  if (growth) {
    const sm = growth.sitemap;
    checks.push({
      id: 'sitemap',
      label: 'Sitemap',
      status: sm.urls.titles + sm.urls.people > 0 ? 'ok' : 'warn',
      critical: false,
      detail: `${sm.urls.total.toLocaleString('en-US')} URLs in ${sm.files.length} files (${sm.urls.titles.toLocaleString('en-US')} titles, ${sm.urls.people.toLocaleString('en-US')} people)`,
      ...(sm.lastUpdated ? { observedAt: `${sm.lastUpdated}T00:00:00.000Z` } : {}),
    });
  }
  const listError = await getOne<ListError>(LIST_ERROR_KEY);
  const listFailing = !!listError && Date.now() - Date.parse(listError.at) < 24 * 3600 * 1000;
  checks.push({
    id: 'lists',
    label: 'Lists',
    status: listFailing ? 'warn' : 'ok',
    critical: false,
    detail: listFailing ? `${listError.list} (${listError.step}): ${listError.message}` : 'No list query failures in the last day',
    ...(listError ? { observedAt: listError.at } : {}),
  });
  if (content?.lastRunAt) {
    const bad = content.checks.filter((c) => c.status === 'problem');
    checks.push({
      id: 'content',
      label: 'Content checks',
      status: bad.length ? 'warn' : 'ok',
      critical: false,
      detail: bad.length ? bad.map((c) => `${c.label}: ${c.detail}`).join(' ') : 'Nothing wrong at the last check',
      observedAt: content.lastRunAt,
    });
  }
  if (jobs && jobs.summary.failed > 0) checks.push({ id: 'jobs', label: 'Background jobs', status: 'warn', critical: false, detail: `${jobs.summary.failed} failed` });
  const overall: SiteReport['status'] = checks.some((c) => c.critical && c.status === 'fail') ? 'down' : checks.every((c) => c.status === 'ok') ? 'ok' : 'degraded';

  return {
    spec: 'site-report',
    specVersion: 1,
    generatedAt: new Date().toISOString(),
    site: { id: ID, name: site.name, url: site.url, description: site.tagline, version: shortCommit, environment: 'production', repository: REPOSITORY, platform: 'cloudflare-workers' },
    status: overall,
    checks,
    costs: usage
      ? {
          currency: usage.currency,
          period: { month: usage.period.month, start: usage.period.start, end: usage.period.end, current: usage.period.current },
          estimated: usage.totals.estimatedUsd,
          projected: usage.totals.projectedUsd,
          lines: usage.lines.map((l) => ({
            provider: l.provider,
            service: l.service,
            ...onAccount(l.provider),
            usage: l.usage,
            included: l.included,
            estimated: l.estimatedUsd,
            projected: l.projectedUsd,
            ...(l.note ? { note: l.note } : {}),
          })),
          fixed: usage.fixed.map((f) => ({ name: f.name, monthly: f.monthlyUsd, ...(/cloudflare/i.test(f.name) && account ? { account } : {}), ...(f.note ? { note: f.note } : {}) })),
        }
      : null,
    limits: (usage?.limits ?? []).map(({ key, ...rest }) => ({ id: key, ...rest })),
    limitStatus: usage?.limitStatus ?? 'ok',
    metrics: metricsOf(users, usage, status, collections, growth, content, posts),
    series: seriesOf(users, usage, growth, content),
    jobs,
    links: [
      { rel: 'home', label: site.name, url: site.url },
      { rel: 'status', label: 'Status page', url: `${site.url}/status` },
      { rel: 'admin', label: 'Background jobs', url: `${site.url}/admin/jobs` },
      { rel: 'admin', label: 'Admin', url: `${site.url}/admin` },
      { rel: 'admin', label: 'Blog posts', url: `${site.url}/admin/posts` },
      { rel: 'admin', label: 'Special collections', url: `${site.url}/admin/collections` },
      { rel: 'admin', label: 'Content checks', url: `${site.url}/admin/content` },
      { rel: 'sitemap', label: 'Sitemap', url: `${site.url}/sitemap.xml` },
      { rel: 'docs', label: 'API docs', url: `${site.url}/api` },
      { rel: 'repository', label: 'GitHub', url: REPOSITORY },
    ],
    warnings: [...warnings, ...(usage?.warnings ?? [])],
  };
}
