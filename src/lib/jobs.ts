/**
 * Background job queue (tables job, job_item). The owner queues finite jobs
 * from the admin API (/api/v1/admin/jobs) or the /admin/jobs page; the cron
 * job (src/worker.ts) works through them a small batch per run, so nothing
 * runs unseen and nothing can burn through TMDB or Cloudflare in one go.
 *
 * A job has two phases:
 * 1. load: build its item list (e.g. read TMDB's daily export and keep the
 *    most popular titles). May take several runs; `cursor` holds the place.
 * 2. process: handle up to `batchSize` pending items per run (each run also
 *    has a total item cap and a time budget, site.jobs).
 *
 * Progress (total, done, skipped, failed), the last error, runs and rate are
 * all on the job row. Jobs can be paused, resumed, cancelled, have failed
 * items retried, or their batch size changed while they run. A lease stops
 * two overlapping cron runs from working on the same job.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { lookUpMonth, monthsToLookUp, SCORING_VERSION } from './best-known';
import { changedPeople, dayAfter, findNewDeaths } from './new-deaths';
import { savedKeys, saveTitle, setGenres } from './lists';
import { buildMovie, buildTv } from './titles';
import { tmdb, UpstreamError, type TmdbMovie, type TmdbTv } from './tmdb';
import { count } from './usage';

export type JobStatus = 'queued' | 'running' | 'paused' | 'done' | 'cancelled' | 'failed';
export const ACTIVE: JobStatus[] = ['queued', 'running'];

interface JobRow {
  id: number;
  type: string;
  params: string;
  status: JobStatus;
  phase: 'load' | 'process';
  priority: number;
  batch_size: number;
  total: number;
  done: number;
  skipped: number;
  failed: number;
  runs: number;
  cursor: string | null;
  last_error: string | null;
  created_by: string;
  created_at: number;
  started_at: number | null;
  last_run_at: number | null;
  finished_at: number | null;
  lease_until: number | null;
}

/** Thrown for bad input from the admin: answered with 400. */
export class JobInputError extends Error {}

type Params = Record<string, unknown>;
type Outcome = 'done' | 'skipped';

interface LoadResult {
  /** Items to add, in order. */
  items: string[];
  /** True when the list is complete and processing can start. */
  finished: boolean;
  cursor?: unknown;
}

interface JobType {
  label: string;
  description: string;
  priority: number;
  defaultBatchSize: number;
  params: Record<string, string>;
  parse(raw: Params): Params;
  load(params: Params, cursor: Record<string, unknown>): Promise<LoadResult>;
  process(ref: string, params: Params): Promise<Outcome>;
}

const now = () => Math.floor(Date.now() / 1000);
const exportBase = () => String((env as { TMDB_EXPORT_URL?: string }).TMDB_EXPORT_URL || 'https://files.tmdb.org/p/exports').replace(/\/$/, '');

/* ---------- Shared item handler: look a title up and save it ---------- */

const parseRef = (ref: string) => {
  const m = /^(movie|tv):(\d+)$/.exec(ref);
  if (!m) throw new Error(`Bad item ${ref}`);
  return { kind: m[1] as 'movie' | 'tv', id: Number(m[2]) };
};

async function lookUpAndSave(ref: string): Promise<Outcome> {
  const { kind, id } = parseRef(ref);
  try {
    const page = kind === 'movie' ? await buildMovie(id) : await buildTv(id);
    await saveTitle(page, { force: true });
    return 'done';
  } catch (err) {
    // Gone from TMDB since the export: nothing to save, not a failure.
    if (err instanceof UpstreamError && err.status === 404) return 'skipped';
    throw err;
  }
}

/** Item refs are written into SQL as they are, so they must look like "movie:603" or "deaths:2026-07". */
const checkRef = (ref: string) => {
  if (!/^((movie|tv):\d+|deaths:\d{4}-\d{2})$/.test(ref)) throw new Error(`Bad item ${ref}`);
};

/* ---------- Seeder: most popular titles from TMDB's daily export ---------- */

/** Keeps the `size` entries with the highest popularity (a min-heap on typed arrays). */
class TopN {
  private pop: Float64Array;
  private id: Int32Array;
  n = 0;
  constructor(private size: number) {
    this.pop = new Float64Array(size);
    this.id = new Int32Array(size);
  }
  add(id: number, pop: number) {
    if (this.n < this.size) {
      let i = this.n++;
      this.pop[i] = pop;
      this.id[i] = id;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.pop[p] <= this.pop[i]) break;
        this.swap(i, p);
        i = p;
      }
    } else if (pop > this.pop[0]) {
      this.pop[0] = pop;
      this.id[0] = id;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.n && this.pop[l] < this.pop[m]) m = l;
        if (r < this.n && this.pop[r] < this.pop[m]) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
  }
  private swap(a: number, b: number) {
    [this.pop[a], this.pop[b]] = [this.pop[b], this.pop[a]];
    [this.id[a], this.id[b]] = [this.id[b], this.id[a]];
  }
  /** Ids, most popular first. */
  sorted(): number[] {
    const idx = Array.from({ length: this.n }, (_, i) => i).sort((a, b) => this.pop[b] - this.pop[a]);
    return idx.map((i) => this.id[i]);
  }
}

/** MM_DD_YYYY for a day, as TMDB names its export files. */
const exportDate = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}_${String(d.getUTCDate()).padStart(2, '0')}_${d.getUTCFullYear()}`;

/** Streams the newest export file (today's is ready by 08:00 UTC) and returns the top `limit` ids. */
async function readExport(kind: 'movie' | 'tv', limit: number, minPopularity: number): Promise<{ ids: number[]; file: string; lines: number }> {
  const prefix = kind === 'movie' ? 'movie_ids' : 'tv_series_ids';
  const start = new Date();
  if (start.getUTCHours() < 9) start.setUTCDate(start.getUTCDate() - 1);
  for (let back = 0; back < 3; back++) {
    const day = new Date(start);
    day.setUTCDate(day.getUTCDate() - back);
    const file = `${prefix}_${exportDate(day)}.json.gz`;
    count('tmdb');
    const res = await fetch(`${exportBase()}/${file}`, { signal: AbortSignal.timeout(120_000) });
    if (res.status === 404 || res.status === 403) continue;
    if (!res.ok || !res.body) throw new Error(`TMDB export ${file} answered ${res.status}`);
    const top = new TopN(limit);
    let lines = 0;
    let rest = '';
    const handle = (line: string) => {
      if (!line) return;
      lines++;
      try {
        const r = JSON.parse(line) as { id?: number; popularity?: number; adult?: boolean; video?: boolean };
        if (!r.id || r.adult || r.video) return;
        const pop = Number(r.popularity ?? 0);
        if (pop >= minPopularity) top.add(r.id, pop);
      } catch {
        /* skip a broken line */
      }
    };
    const reader = res.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const parts = (rest + value).split('\n');
      rest = parts.pop() ?? '';
      for (const line of parts) handle(line);
    }
    handle(rest);
    return { ids: top.sorted(), file, lines };
  }
  throw new Error(`No TMDB ${prefix} export for the last 3 days`);
}

const intParam = (raw: unknown, name: string, min: number, max: number, fallback: number): number => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new JobInputError(`${name} must be a whole number from ${min} to ${max}.`);
  return n;
};

const seed: JobType = {
  label: 'Popularity seeder',
  description:
    "Reads TMDB's daily export of every movie or show, keeps the `limit` most popular, then looks each one up and saves it (cast, deaths, people) like a visit would. Titles already saved are skipped.",
  priority: 0,
  defaultBatchSize: 10,
  params: {
    kind: '"movie" or "tv" (required).',
    limit: 'How many of the most popular to seed, 1–200000 (default 10000).',
    minPopularity: 'Leave out titles below this TMDB popularity (default 0).',
  },
  parse(raw) {
    if (raw.kind !== 'movie' && raw.kind !== 'tv') throw new JobInputError('kind must be "movie" or "tv".');
    const minPopularity = raw.minPopularity === undefined ? 0 : Number(raw.minPopularity);
    if (!Number.isFinite(minPopularity) || minPopularity < 0) throw new JobInputError('minPopularity must be a number, 0 or more.');
    return { kind: raw.kind, limit: intParam(raw.limit, 'limit', 1, 200_000, 10_000), minPopularity };
  },
  async load(params) {
    const kind = params.kind as 'movie' | 'tv';
    const { ids, file, lines } = await readExport(kind, params.limit as number, params.minPopularity as number);
    console.log(`jobs: seed read ${file}: ${lines} lines, kept ${ids.length}`);
    return { items: ids.map((id) => `${kind}:${id}`), finished: true, cursor: { file, lines } };
  },
  process: lookUpAndSave,
};

/* ---------- Changes: re-check saved titles TMDB says changed ---------- */

interface ChangesPage {
  results: { id: number; adult?: boolean | null }[];
  page: number;
  total_pages: number;
}

const STAGES = ['movie', 'tv'] as const;
/** Change-feed pages read per run (100 ids each). */
const CHANGE_PAGES_PER_RUN = 10;

const changes: JobType = {
  label: 'TMDB changes',
  description:
    "Reads TMDB's change feeds for the last `days` days. Saved movies and shows that changed are looked up again. A busy day takes several days to work through; new deaths have their own job.",
  priority: 10,
  defaultBatchSize: 10,
  params: { days: 'How many days back, 1–14 (default 1).' },
  parse(raw) {
    return { days: intParam(raw.days, 'days', 1, 14, 1) };
  },
  async load(params, cursor) {
    const end = new Date();
    const startDay = new Date(end.getTime() - (params.days as number) * 86400_000);
    const range = { start_date: startDay.toISOString().slice(0, 10), end_date: end.toISOString().slice(0, 10) };
    let stage = (cursor.stage as (typeof STAGES)[number]) ?? 'movie';
    let page = (cursor.page as number) ?? 1;
    const items: string[] = [];
    for (let read = 0; read < CHANGE_PAGES_PER_RUN; read++) {
      const data = await tmdb<ChangesPage>(`/${stage}/changes`, { ...range, page }, 60 * 30);
      const ids = data.results.filter((r) => !r.adult).map((r) => r.id);
      const keys = ids.map((id) => `${stage}:${id}`);
      for (let i = 0; i < keys.length; i += 90) items.push(...(await savedKeys(keys.slice(i, i + 90))));
      if (page < Math.min(data.total_pages, 500)) {
        page++;
        continue;
      }
      const next = STAGES.indexOf(stage) + 1;
      if (next >= STAGES.length) return { items, finished: true, cursor: { stage: 'done' } };
      stage = STAGES[next];
      page = 1;
    }
    return { items, finished: false, cursor: { stage, page } };
  },
  process: lookUpAndSave,
};

/* ---------- Genres: fill in genres for titles saved before they were kept ---------- */

const genres: JobType = {
  label: 'Genre backfill',
  description:
    'Fills in genres for saved titles from before genres were kept (biggest casts first): one TMDB call each, the same cached request as the title page. Queued by itself while any title is missing genres.',
  priority: 5,
  defaultBatchSize: 10,
  params: {},
  parse: () => ({}),
  async load() {
    const { results } = await env.DB.prepare('SELECT key FROM title WHERE genre_ids IS NULL ORDER BY cast_total DESC LIMIT 200000').all<{ key: string }>();
    return { items: results.map((r) => r.key), finished: true };
  },
  async process(ref) {
    const { kind, id } = parseRef(ref);
    try {
      const details =
        kind === 'movie'
          ? await tmdb<TmdbMovie>(`/movie/${id}`, { append_to_response: 'credits,external_ids' }, site.cache.title)
          : await tmdb<TmdbTv>(`/tv/${id}`, { append_to_response: 'aggregate_credits,external_ids' }, site.cache.title);
      await setGenres(kind, id, (details.genres ?? []).map((g) => g.id));
      return 'done';
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404) return 'skipped';
      throw err;
    }
  },
};

/* ---------- Best known for: what the year in review pages rank people by ---------- */

const bestKnown: JobType = {
  label: 'Best-known titles',
  description:
    "Looks up how well known each person who died is, and the title they're best known for (one TMDB call each), for the year in review pages. An item is one month of deaths, newest first, so a run makes a few hundred calls. Queued by itself while anyone is missing.",
  priority: 8,
  defaultBatchSize: 2,
  params: {},
  parse: () => ({ scoring: SCORING_VERSION }),
  async load() {
    return { items: (await monthsToLookUp()).map((m) => `deaths:${m}`), finished: true };
  },
  async process(ref) {
    return (await lookUpMonth(ref.slice('deaths:'.length))) ? 'done' : 'skipped';
  },
};

/* ---------- New deaths: the people TMDB changed, day by day ---------- */

const today = () => new Date().toISOString().slice(0, 10);

function dayParam(value: unknown, name: string, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  const earliest = dayAfter(today(), -site.jobs.deathsLookBack);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || value < earliest || value >= today()) {
    throw new JobInputError(`${name} must be a day from ${earliest} to yesterday (YYYY-MM-DD).`);
  }
  return value;
}

const deaths: JobType = {
  label: 'New deaths',
  description:
    "Reads the people TMDB changed each day and asks again about everyone on record as alive. New deaths are recorded at once; then those people's best-known saved titles are looked up again (the items here). Queued by itself every day from the last day read, so a missed day is caught up.",
  priority: 12,
  defaultBatchSize: 5,
  params: { from: 'First day to read, YYYY-MM-DD, up to 14 days back (default: yesterday).', to: 'Last day to read (default: yesterday).' },
  parse(raw) {
    const yesterday = dayAfter(today(), -1);
    const to = dayParam(raw.to, 'to', yesterday);
    const from = dayParam(raw.from, 'from', to);
    if (from > to) throw new JobInputError("from can't be after to.");
    return { from, to };
  },
  async load(params, cursor) {
    let day = (cursor.day as string) ?? (params.from as string);
    let page = (cursor.page as number) ?? 1;
    let checked = (cursor.checked as number) ?? 0;
    let died = (cursor.died as number) ?? 0;
    const items: string[] = [];
    const started = Date.now();
    for (let read = 0; read < site.jobs.changePages && Date.now() - started < site.jobs.changeBudgetMs; read++) {
      try {
        const { ids, pages } = await changedPeople(day, page);
        const found = await findNewDeaths(ids);
        checked += found.checked;
        died += found.died;
        items.push(...found.titles);
        if (page < pages) page++;
        else {
          day = dayAfter(day);
          page = 1;
        }
      } catch (err) {
        // Keep the pages read so far; the next run tries this one again.
        if (!read) throw err;
        console.error('jobs: reading changed people stopped early', day, page, err);
        break;
      }
      if (day > (params.to as string)) return { items, finished: true, cursor: { day, checked, died } };
    }
    return { items, finished: false, cursor: { day, page, checked, died } };
  },
  process: lookUpAndSave,
};

export const JOB_TYPES: Record<string, JobType> = { seed, changes, deaths, genres, 'best-known': bestKnown };

/* ---------- Queue operations ---------- */

export interface JobView {
  id: number;
  type: string;
  label: string;
  params: Params;
  status: JobStatus;
  phase: 'load' | 'process';
  priority: number;
  batchSize: number;
  progress: { total: number; done: number; skipped: number; failed: number; remaining: number; percent: number | null };
  runs: number;
  /** Items handled per hour since it started (null before the first item). */
  ratePerHour: number | null;
  /** Seconds left at that rate, counting only cron time. */
  etaSeconds: number | null;
  lastError: string | null;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  lastRunAt: string | null;
  finishedAt: string | null;
}

export interface JobDetail extends JobView {
  cursor: unknown;
  /** The 20 most recent failed items. */
  recentFailures: { ref: string; error: string | null; at: string | null }[];
}

const iso = (t: number | null) => (t ? new Date(t * 1000).toISOString() : null);

function view(r: JobRow): JobView {
  const handled = r.done + r.skipped + r.failed;
  const remaining = r.phase === 'process' ? Math.max(0, r.total - handled) : 0;
  const spanHours = r.started_at && r.last_run_at ? (r.last_run_at - r.started_at) / 3600 : 0;
  const ratePerHour = handled > 0 && spanHours > 0 ? Math.round((handled / spanHours) * 10) / 10 : null;
  let params: Params = {};
  try {
    params = JSON.parse(r.params) as Params;
  } catch {
    /* keep {} */
  }
  return {
    id: r.id,
    type: r.type,
    label: JOB_TYPES[r.type]?.label ?? r.type,
    params,
    status: r.status,
    phase: r.phase,
    priority: r.priority,
    batchSize: r.batch_size,
    progress: {
      total: r.total,
      done: r.done,
      skipped: r.skipped,
      failed: r.failed,
      remaining,
      percent: r.phase === 'process' && r.total > 0 ? Math.round((handled / r.total) * 1000) / 10 : r.status === 'done' ? 100 : null,
    },
    runs: r.runs,
    ratePerHour,
    etaSeconds: ratePerHour && remaining && ACTIVE.includes(r.status) ? Math.round((remaining / ratePerHour) * 3600) : null,
    lastError: r.last_error,
    createdBy: r.created_by,
    createdAt: iso(r.created_at)!,
    startedAt: iso(r.started_at),
    lastRunAt: iso(r.last_run_at),
    finishedAt: iso(r.finished_at),
  };
}

const getRow = (id: number) => env.DB.prepare('SELECT * FROM job WHERE id = ?').bind(id).first<JobRow>();

export async function listJobs(limit = 50): Promise<JobView[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM job ORDER BY CASE WHEN status IN ('queued','running','paused') THEN 0 ELSE 1 END, id DESC LIMIT ?",
  )
    .bind(limit)
    .all<JobRow>();
  return results.map(view);
}

export async function getJob(id: number): Promise<JobDetail | null> {
  const row = await getRow(id);
  if (!row) return null;
  const { results } = await env.DB.prepare("SELECT ref, error, updated_at FROM job_item WHERE job_id = ? AND status = 'failed' ORDER BY updated_at DESC LIMIT 20")
    .bind(id)
    .all<{ ref: string; error: string | null; updated_at: number | null }>();
  let cursor: unknown = null;
  try {
    cursor = row.cursor ? JSON.parse(row.cursor) : null;
  } catch {
    /* keep null */
  }
  return { ...view(row), cursor, recentFailures: results.map((f) => ({ ref: f.ref, error: f.error, at: iso(f.updated_at) })) };
}

const batchLimit = () => site.jobs.maxItemsPerRun;

export async function enqueueJob(input: { type?: unknown; params?: unknown; batchSize?: unknown; priority?: unknown }, createdBy: string): Promise<JobDetail> {
  const type = typeof input.type === 'string' ? JOB_TYPES[input.type] : undefined;
  if (!type) throw new JobInputError(`type must be one of: ${Object.keys(JOB_TYPES).join(', ')}.`);
  const params = type.parse(input.params && typeof input.params === 'object' ? (input.params as Params) : {});
  const batchSize = intParam(input.batchSize, 'batchSize', 1, batchLimit(), type.defaultBatchSize);
  const priority = intParam(input.priority, 'priority', -100, 100, type.priority);
  const row = await env.DB.prepare(
    "INSERT INTO job (type, params, status, phase, priority, batch_size, created_by, created_at) VALUES (?, ?, 'queued', 'load', ?, ?, ?, ?) RETURNING id",
  )
    .bind(input.type, JSON.stringify(params), priority, batchSize, createdBy, now())
    .first<{ id: number }>();
  return (await getJob(row!.id))!;
}

export type JobAction = 'pause' | 'resume' | 'cancel' | 'retry';

/** Changes a job: an action and/or a new batch size or priority. Returns null when there's no such job. */
export async function updateJob(id: number, input: { action?: unknown; batchSize?: unknown; priority?: unknown }): Promise<JobDetail | null> {
  const row = await getRow(id);
  if (!row) return null;
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (input.batchSize !== undefined) {
    sets.push('batch_size = ?');
    binds.push(intParam(input.batchSize, 'batchSize', 1, batchLimit(), row.batch_size));
  }
  if (input.priority !== undefined) {
    sets.push('priority = ?');
    binds.push(intParam(input.priority, 'priority', -100, 100, row.priority));
  }
  const stmts: D1PreparedStatement[] = [];
  if (input.action !== undefined) {
    const action = input.action as JobAction;
    const finished = row.status === 'done' || row.status === 'cancelled' || row.status === 'failed';
    if (action === 'pause') {
      if (!ACTIVE.includes(row.status)) throw new JobInputError(`A ${row.status} job can't be paused.`);
      sets.push("status = 'paused'");
    } else if (action === 'resume') {
      if (row.status !== 'paused' && row.status !== 'failed') throw new JobInputError(`A ${row.status} job can't be resumed.`);
      sets.push("status = 'running'", 'finished_at = NULL', 'last_error = NULL');
    } else if (action === 'cancel') {
      if (finished) throw new JobInputError(`The job is already ${row.status}.`);
      sets.push("status = 'cancelled'", 'finished_at = ?');
      binds.push(now());
    } else if (action === 'retry') {
      if (row.status === 'cancelled') throw new JobInputError("A cancelled job can't be retried; queue a new one.");
      if (!row.failed) throw new JobInputError('No failed items to retry.');
      stmts.push(env.DB.prepare("UPDATE job_item SET status = 'pending', error = NULL WHERE job_id = ? AND status = 'failed'").bind(id));
      sets.push('failed = 0', "status = CASE WHEN status IN ('done','failed') THEN 'running' ELSE status END", 'finished_at = NULL');
    } else {
      throw new JobInputError('action must be pause, resume, cancel or retry.');
    }
  }
  if (!sets.length) throw new JobInputError('Send an action, batchSize or priority.');
  await env.DB.batch([...stmts, env.DB.prepare(`UPDATE job SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, id)]);
  return getJob(id);
}

/* ---------- The runner (cron) ---------- */

export interface JobRunSummary {
  id: number;
  type: string;
  phase: 'load' | 'process';
  /** Items added (load) or handled (process) this run. */
  items: number;
  done: number;
  skipped: number;
  failed: number;
  status: JobStatus;
  error?: string;
}

/** Loads fail this many times in a row before the job is marked failed. */
const MAX_LOAD_FAILURES = 3;
/** Items written per INSERT while loading. */
const INSERT_ROWS = 400;

const short = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 300);

async function appendItems(jobId: number, startSeq: number, items: string[]) {
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < items.length; i += INSERT_ROWS) {
    const part = items.slice(i, i + INSERT_ROWS);
    // Refs are built from integers ("movie:603"), so they're safe to inline; check anyway.
    for (const ref of part) checkRef(ref);
    const values = part.map((ref, j) => `(${jobId}, ${startSeq + i + j}, '${ref}')`).join(',');
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO job_item (job_id, seq, ref) VALUES ${values}`));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

async function runOne(row: JobRow, budget: number, deadline: number): Promise<JobRunSummary> {
  const type = JOB_TYPES[row.type];
  const params = JSON.parse(row.params) as Params;
  const cursor = (row.cursor ? JSON.parse(row.cursor) : {}) as Record<string, unknown>;
  const t = now();
  const summary: JobRunSummary = { id: row.id, type: row.type, phase: row.phase, items: 0, done: 0, skipped: 0, failed: 0, status: 'running' };

  if (!type) {
    await env.DB.prepare("UPDATE job SET status = 'failed', last_error = ?, finished_at = ?, lease_until = NULL WHERE id = ?").bind(`Unknown job type ${row.type}`, t, row.id).run();
    return { ...summary, status: 'failed', error: `Unknown job type ${row.type}` };
  }

  if (row.phase === 'load') {
    try {
      const res = await type.load(params, cursor);
      const unique = [...new Set(res.items)];
      await appendItems(row.id, row.total, unique);
      const empty = res.finished && row.total + unique.length === 0;
      await env.DB.prepare(
        `UPDATE job SET total = total + ?, cursor = ?, phase = ?, runs = runs + 1, last_run_at = ?, lease_until = NULL,
           status = CASE WHEN status = 'running' AND ? THEN 'done' ELSE status END,
           finished_at = CASE WHEN status = 'running' AND ? THEN ? ELSE finished_at END
         WHERE id = ?`,
      )
        .bind(unique.length, JSON.stringify(res.cursor ?? {}), res.finished ? 'process' : 'load', t, empty ? 1 : 0, empty ? 1 : 0, t, row.id)
        .run();
      return { ...summary, items: unique.length, status: empty ? 'done' : 'running' };
    } catch (err) {
      const failures = Number(cursor.loadFailures ?? 0) + 1;
      const failed = failures >= MAX_LOAD_FAILURES;
      console.error('jobs: load failed', row.id, row.type, err);
      await env.DB.prepare(
        `UPDATE job SET cursor = ?, last_error = ?, runs = runs + 1, last_run_at = ?, lease_until = NULL,
           status = CASE WHEN status = 'running' AND ? THEN 'failed' ELSE status END, finished_at = CASE WHEN ? THEN ? ELSE finished_at END
         WHERE id = ?`,
      )
        .bind(JSON.stringify({ ...cursor, loadFailures: failures }), short(err), t, failed ? 1 : 0, failed ? 1 : 0, t, row.id)
        .run();
      return { ...summary, status: failed ? 'failed' : 'running', error: short(err) };
    }
  }

  const take = Math.min(row.batch_size, budget);
  const { results: pending } = await env.DB.prepare("SELECT seq, ref FROM job_item WHERE job_id = ? AND status = 'pending' ORDER BY seq LIMIT ?")
    .bind(row.id, take)
    .all<{ seq: number; ref: string }>();
  const saved = await savedKeys(pending.map((p) => p.ref));
  const skipSaved = row.type === 'seed';
  const updates: D1PreparedStatement[] = [];
  let lastError: string | null = null;
  for (const item of pending) {
    if (Date.now() > deadline) break;
    let status: 'done' | 'skipped' | 'failed';
    let error: string | null = null;
    if (skipSaved && saved.has(item.ref)) status = 'skipped';
    else {
      try {
        status = await type.process(item.ref, params);
      } catch (err) {
        status = 'failed';
        error = lastError = short(err);
        console.error('jobs: item failed', row.id, item.ref, err);
      }
    }
    summary[status]++;
    summary.items++;
    updates.push(env.DB.prepare('UPDATE job_item SET status = ?, error = ?, updated_at = ? WHERE job_id = ? AND seq = ?').bind(status, error, now(), row.id, item.seq));
  }
  const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM (SELECT 1 FROM job_item WHERE job_id = ? AND status = 'pending' LIMIT ?)")
    .bind(row.id, summary.items + 1)
    .first<{ n: number }>();
  const finished = (left?.n ?? 0) - summary.items <= 0;
  const end = now();
  updates.push(
    env.DB.prepare(
      `UPDATE job SET done = done + ?, skipped = skipped + ?, failed = failed + ?, runs = runs + 1, last_run_at = ?, lease_until = NULL,
         last_error = COALESCE(?, last_error),
         status = CASE WHEN status = 'running' AND ? THEN 'done' ELSE status END,
         finished_at = CASE WHEN status = 'running' AND ? THEN ? ELSE finished_at END
       WHERE id = ?`,
    ).bind(summary.done, summary.skipped, summary.failed, end, lastError, finished ? 1 : 0, finished ? 1 : 0, end, row.id),
  );
  await env.DB.batch(updates);
  return { ...summary, status: finished ? 'done' : 'running', ...(lastError && { error: lastError }) };
}

/**
 * One cron run's share of job work: active jobs by priority (then oldest
 * first) split site.jobs.maxItemsPerRun between them, each taking at most its
 * batch size, until the time budget is spent. Never throws.
 */
export async function runJobs(opts: { maxItems?: number; timeBudgetMs?: number } = {}): Promise<JobRunSummary[]> {
  const out: JobRunSummary[] = [];
  let budget = opts.maxItems ?? site.jobs.maxItemsPerRun;
  const deadline = Date.now() + (opts.timeBudgetMs ?? site.jobs.timeBudgetMs);
  try {
    const { results } = await env.DB.prepare("SELECT * FROM job WHERE status IN ('queued','running') ORDER BY priority DESC, id ASC LIMIT 10").all<JobRow>();
    for (const row of results) {
      if (budget <= 0 || Date.now() > deadline) break;
      const t = now();
      const lease = await env.DB.prepare(
        `UPDATE job SET status = 'running', started_at = COALESCE(started_at, ?), lease_until = ?
         WHERE id = ? AND status IN ('queued','running') AND (lease_until IS NULL OR lease_until < ?)`,
      )
        .bind(t, t + Math.ceil((opts.timeBudgetMs ?? site.jobs.timeBudgetMs) / 1000) + 300, row.id, t)
        .run();
      if (!lease.meta.changes) continue;
      try {
        const summary = await runOne({ ...row, status: 'running', started_at: row.started_at ?? t }, budget, deadline);
        // A load step is heavy (a whole export file), so it uses the job's full share.
        budget -= summary.phase === 'load' ? row.batch_size : Math.max(1, summary.items);
        out.push(summary);
      } catch (err) {
        console.error('jobs: run failed', row.id, err);
        await env.DB.prepare('UPDATE job SET lease_until = NULL, last_error = ? WHERE id = ?').bind(short(err), row.id).run();
        out.push({ id: row.id, type: row.type, phase: row.phase, items: 0, done: 0, skipped: 0, failed: 0, status: 'running', error: short(err) });
      }
    }
  } catch (err) {
    console.error('jobs: runner failed', err);
  }
  return out;
}

/**
 * Queues the new-deaths job (hourly cron run) when there's a finished day it hasn't read, unless one is still
 * reading (its titles may still be going). It starts at the last day read, once more, because Wikidata can hear
 * of a death a day after TMDB. Hourly, so a missed midnight run doesn't lose a day. Never throws.
 */
export async function queueNewDeaths(): Promise<number | null> {
  try {
    const { results } = await env.DB.prepare(
      `SELECT MAX(CASE WHEN phase = 'process' THEN json_extract(params, '$.to') END) AS readTo,
         MAX(phase = 'load' AND status IN ('queued','running','paused')) AS reading
       FROM job WHERE type = 'deaths'`,
    ).all<{ readTo: string | null; reading: number | null }>();
    const { readTo, reading } = results[0];
    const yesterday = dayAfter(today(), -1);
    if (reading || (readTo && readTo >= yesterday)) return null;
    const earliest = dayAfter(today(), -site.jobs.deathsLookBack);
    const from = readTo && readTo > earliest ? readTo : earliest;
    return (await enqueueJob({ type: 'deaths', params: { from, to: yesterday } }, 'cron')).id;
  } catch (err) {
    console.error('jobs: queueing the new-deaths job failed', err);
    return null;
  }
}

/** Queues the daily changes job (the 00:00 UTC cron run) unless one is already queued or running. */
export async function queueDailyChanges(): Promise<number | null> {
  try {
    const open = await env.DB.prepare("SELECT id FROM job WHERE type = 'changes' AND status IN ('queued','running','paused') LIMIT 1").first();
    if (open) return null;
    return (await enqueueJob({ type: 'changes', params: { days: 1 } }, 'cron')).id;
  } catch (err) {
    console.error('jobs: queueing daily changes failed', err);
    return null;
  }
}

/**
 * Queues the genre backfill (hourly cron run) when a saved title has no
 * genres and no genre job is open. Never throws.
 */
export async function queueGenreBackfill(): Promise<number | null> {
  try {
    const open = await env.DB.prepare("SELECT id FROM job WHERE type = 'genres' AND status IN ('queued','running','paused') LIMIT 1").first();
    if (open) return null;
    const missing = await env.DB.prepare('SELECT 1 FROM title WHERE genre_ids IS NULL LIMIT 1').first();
    if (!missing) return null;
    return (await enqueueJob({ type: 'genres' }, 'cron')).id;
  } catch (err) {
    console.error('jobs: queueing the genre backfill failed', err);
    return null;
  }
}

/**
 * Queues the best-known lookups (hourly cron run) when someone who died hasn't been looked up and no such job is open.
 * When the last job scored credits the old way (SCORING_VERSION), it's cancelled and everyone is looked up again. A
 * paused job is left alone. Never throws.
 */
export async function queueBestKnown(): Promise<number | null> {
  try {
    const last = await env.DB.prepare("SELECT id, params, status FROM job WHERE type = 'best-known' ORDER BY id DESC LIMIT 1").first<{ id: number; params: string; status: JobStatus }>();
    if (last && last.status !== 'paused' && (JSON.parse(last.params) as Params).scoring !== SCORING_VERSION) {
      // If any of this fails, the next hour tries again: the last job still has the old version.
      await env.DB.batch([
        env.DB.prepare("UPDATE job SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('queued','running')").bind(now(), last.id),
        env.DB.prepare('UPDATE death SET fame = NULL, known_for = NULL WHERE fame IS NOT NULL'),
      ]);
      return (await enqueueJob({ type: 'best-known' }, 'cron')).id;
    }
    const open = await env.DB.prepare("SELECT id FROM job WHERE type = 'best-known' AND status IN ('queued','running','paused') LIMIT 1").first();
    if (open || !(await monthsToLookUp(1)).length) return null;
    return (await enqueueJob({ type: 'best-known' }, 'cron')).id;
  } catch (err) {
    console.error('jobs: queueing the best-known lookups failed', err);
    return null;
  }
}

/** Drops the item lists of jobs that finished over 30 days ago (the job rows stay). Never throws. */
export async function pruneJobItems(): Promise<number> {
  try {
    const res = await env.DB.prepare(
      "DELETE FROM job_item WHERE job_id IN (SELECT id FROM job WHERE status IN ('done','cancelled','failed') AND finished_at < ?)",
    )
      .bind(now() - 30 * 86400)
      .run();
    return res.meta.changes ?? 0;
  } catch (err) {
    console.error('jobs: pruning items failed', err);
    return 0;
  }
}

/** The job types and their parameters, for the admin API and page. */
export const jobTypes = () =>
  Object.entries(JOB_TYPES).map(([type, t]) => ({ type, label: t.label, description: t.description, priority: t.priority, defaultBatchSize: t.defaultBatchSize, params: t.params }));
