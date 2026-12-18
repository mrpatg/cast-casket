/**
 * "Report a mistake": a visitor says a person's status, dates, photo or
 * links are wrong (POST /api/v1/reports, the form on person pages). The
 * owner reviews them through /api/v1/admin/reports and marks them fixed or
 * dismissed; "recheck" drops the cached record so the next view looks it up
 * again. A repeat of the same open problem adds to its count instead of a
 * new row. No personal data is kept: no account, IP or email.
 */
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { personPath } from './person';
import { forgetEdge } from './cache';
import { tmdbKey } from './tmdb';

export const REPORT_KINDS = ['person', 'movie', 'tv'] as const;
export const REPORT_PROBLEMS = ['status', 'dates', 'photo', 'links', 'other'] as const;
export const REPORT_STATUSES = ['open', 'fixed', 'dismissed'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export type ReportProblem = (typeof REPORT_PROBLEMS)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** Labels for the form and the admin list. */
export const PROBLEM_LABELS: Record<ReportProblem, string> = {
  status: 'Alive or dead is wrong',
  dates: 'Birth or death date is wrong',
  photo: 'Wrong photo',
  links: 'Wrong Wikipedia or IMDb link',
  other: 'Something else',
};

export class ReportInputError extends Error {}

export interface MistakeReport {
  id: number;
  kind: ReportKind;
  tmdbId: number;
  name: string | null;
  /** Page on the site, when known. */
  path: string | null;
  problem: ReportProblem;
  problemLabel: string;
  note: string | null;
  /** How many times it was reported while open. */
  count: number;
  status: ReportStatus;
  createdAt: string;
  updatedAt: string;
}

type Row = { id: number; kind: string; tmdb_id: number; name: string | null; problem: string; note: string | null; count: number; status: string; created_at: number; updated_at: number };

const pathOf = (kind: string, id: number, name: string | null) => (kind === 'person' && name ? personPath(id, name) : kind === 'person' ? `/person/${id}` : `/${kind}/${id}`);

const toReport = (r: Row): MistakeReport => ({
  id: r.id,
  kind: r.kind as ReportKind,
  tmdbId: r.tmdb_id,
  name: r.name,
  path: pathOf(r.kind, r.tmdb_id, r.name),
  problem: r.problem as ReportProblem,
  problemLabel: PROBLEM_LABELS[r.problem as ReportProblem] ?? r.problem,
  note: r.note,
  count: r.count,
  status: r.status as ReportStatus,
  createdAt: new Date(r.created_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
});

/** The name we already have for it (people index, deaths or saved titles): never from the client, no TMDB call. */
async function knownName(kind: ReportKind, id: number): Promise<string | null> {
  if (kind === 'person') {
    const r = await env.DB.prepare('SELECT COALESCE((SELECT name FROM person_index WHERE person_id = ?1), (SELECT name FROM death WHERE person_id = ?1)) AS name').bind(id).first<{ name: string | null }>();
    return r?.name ?? null;
  }
  const r = await env.DB.prepare('SELECT name FROM title WHERE key = ?').bind(`${kind}:${id}`).first<{ name: string }>();
  return r?.name ?? null;
}

/** Validates a report from the public endpoint. Throws ReportInputError with a message for the visitor. */
export function parseReport(body: Record<string, unknown>): { kind: ReportKind; id: number; problem: ReportProblem; note: string | null } {
  const kind = body.kind as ReportKind;
  if (!REPORT_KINDS.includes(kind)) throw new ReportInputError(`kind must be one of: ${REPORT_KINDS.join(', ')}.`);
  const id = Number(body.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ReportInputError('id must be a TMDB id (a positive whole number).');
  const problem = body.problem as ReportProblem;
  if (!REPORT_PROBLEMS.includes(problem)) throw new ReportInputError(`problem must be one of: ${REPORT_PROBLEMS.join(', ')}.`);
  const raw = typeof body.note === 'string' ? body.note.replace(/\s+/g, ' ').trim() : '';
  return { kind, id, problem, note: raw ? raw.slice(0, site.growth.reportNoteChars) : null };
}

/** Saves a report, or adds to the open one for the same thing and problem. */
export async function addReport(input: ReturnType<typeof parseReport>): Promise<{ id: number; count: number }> {
  const now = Date.now();
  const open = await env.DB.prepare(`SELECT id, count FROM mistake_report WHERE kind = ? AND tmdb_id = ? AND problem = ? AND status = 'open'`)
    .bind(input.kind, input.id, input.problem)
    .first<{ id: number; count: number }>();
  if (open) {
    await env.DB.prepare('UPDATE mistake_report SET count = count + 1, note = COALESCE(?, note), updated_at = ? WHERE id = ?').bind(input.note, now, open.id).run();
    return { id: open.id, count: open.count + 1 };
  }
  const name = await knownName(input.kind, input.id);
  const r = await env.DB.prepare(`INSERT INTO mistake_report (kind, tmdb_id, name, problem, note, count, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 'open', ?, ?) RETURNING id`)
    .bind(input.kind, input.id, name, input.problem, input.note, now, now)
    .first<{ id: number }>();
  return { id: r!.id, count: 1 };
}

export interface ReportList {
  items: MistakeReport[];
  total: number;
  counts: Record<ReportStatus, number>;
}

/** Reports, newest activity first; `status` filters (default open). */
export async function listReports(status: ReportStatus | 'all' = 'open', limit = 50, offset = 0): Promise<ReportList> {
  const where = status === 'all' ? '' : 'WHERE status = ?1';
  const args = status === 'all' ? [] : [status];
  const [rows, total, counts] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM mistake_report ${where} ORDER BY updated_at DESC, id DESC LIMIT ${Math.min(Math.max(limit, 1), 200)} OFFSET ${Math.max(offset, 0)}`).bind(...args),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM mistake_report ${where}`).bind(...args),
    env.DB.prepare('SELECT status, COUNT(*) AS n FROM mistake_report GROUP BY status'),
  ]);
  const c = Object.fromEntries((counts.results as { status: string; n: number }[]).map((r) => [r.status, r.n]));
  return {
    items: (rows.results as Row[]).map(toReport),
    total: (total.results[0] as { n: number } | undefined)?.n ?? 0,
    counts: { open: c.open ?? 0, fixed: c.fixed ?? 0, dismissed: c.dismissed ?? 0 },
  };
}

export async function getReport(id: number): Promise<MistakeReport | null> {
  const r = await env.DB.prepare('SELECT * FROM mistake_report WHERE id = ?').bind(id).first<Row>();
  return r ? toReport(r) : null;
}

/**
 * Owner change: { status?: open|fixed|dismissed, recheck?: true }. Recheck
 * drops our cached record of the person (or the title's TMDB response), so
 * the next view looks it up fresh.
 */
export async function updateReport(id: number, body: Record<string, unknown>): Promise<MistakeReport | null> {
  const report = await getReport(id);
  if (!report) return null;
  const status = body.status as ReportStatus | undefined;
  if (status !== undefined && !REPORT_STATUSES.includes(status)) throw new ReportInputError(`status must be one of: ${REPORT_STATUSES.join(', ')}.`);
  if (body.recheck !== undefined && typeof body.recheck !== 'boolean') throw new ReportInputError('recheck must be true or false.');
  if (status === undefined && !body.recheck) throw new ReportInputError('Send status, recheck or both.');
  if (body.recheck) await forget(report.kind, report.tmdbId);
  if (status) await env.DB.prepare('UPDATE mistake_report SET status = ?, updated_at = ? WHERE id = ?').bind(status, Date.now(), id).run();
  return getReport(id);
}

/**
 * Drops cached lookups for a person (record + TMDB responses) or a title (TMDB
 * responses). The person record lives in D1 and is gone everywhere; TMDB
 * responses are edge-cached, so this drops the ones the pages use in this data
 * center, and other data centers re-read them within a day.
 */
async function forget(kind: ReportKind, id: number): Promise<void> {
  const keys =
    kind === 'person'
      ? [tmdbKey(`/person/${id}`, { append_to_response: 'external_ids' }), tmdbKey(`/person/${id}`, { append_to_response: 'external_ids,combined_credits,images' })]
      : [
          tmdbKey(`/${kind}/${id}`, { append_to_response: kind === 'movie' ? 'credits,external_ids' : 'aggregate_credits,external_ids' }),
          tmdbKey(`/${kind}/${id}/watch/providers`),
        ];
  await forgetEdge(keys);
  if (kind === 'person') await env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(`person:${id}`).run();
}

/** Summary for the growth and site reports. */
export async function reportSummary(): Promise<{ open: number; openReports: number; last7d: number; total: number; oldestOpen: string | null }> {
  const week = Date.now() - 7 * 86_400_000;
  const r = await env.DB.prepare(
    `SELECT COALESCE(SUM(status = 'open'), 0) AS open, COALESCE(SUM(CASE WHEN status = 'open' THEN count END), 0) AS reports,
      COALESCE(SUM(created_at >= ?1), 0) AS d7, COUNT(*) AS total, MIN(CASE WHEN status = 'open' THEN created_at END) AS oldest FROM mistake_report`,
  )
    .bind(week)
    .first<{ open: number; reports: number; d7: number; total: number; oldest: number | null }>();
  return { open: r?.open ?? 0, openReports: r?.reports ?? 0, last7d: r?.d7 ?? 0, total: r?.total ?? 0, oldestOpen: r?.oldest ? new Date(r.oldest).toISOString() : null };
}
