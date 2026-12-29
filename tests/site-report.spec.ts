/**
 * The dashboard side of the owner API: the read-only ADMIN_READ_TOKEN and the
 * site report (/api/v1/admin/report, open "site report" shape, docs/site-report.md).
 * Response shapes are checked against the spec in tests/openapi.spec.ts.
 */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { check } from './schema-check';

test.use({ extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.52' } });

const ADMIN = { authorization: 'Bearer test-admin-token' };
const READ = { authorization: 'Bearer test-read-token' };

test('read-only token: every owner GET works, changes answer 403', async ({ request }) => {
  for (const path of ['/api/v1/admin/report', '/api/v1/admin/usage', '/api/v1/admin/users', '/api/v1/admin/jobs', '/openapi-admin.json']) {
    const res = await request.get(path, { headers: READ });
    expect(res.status(), path).toBe(200);
    expect(res.headers()['cache-control'], path).toContain('no-store');
  }
  const job = await (await request.post('/api/v1/admin/jobs', { headers: ADMIN, data: { type: 'seed', params: { kind: 'movie', limit: 1 } } })).json();
  expect((await request.get(`/api/v1/admin/jobs/${job.id}`, { headers: READ })).status()).toBe(200);

  const post = await request.post('/api/v1/admin/jobs', { headers: READ, data: { type: 'genres' } });
  expect(post.status()).toBe(403);
  expect((await post.json()).error).toContain('read-only');
  expect((await request.patch(`/api/v1/admin/jobs/${job.id}`, { headers: READ, data: { action: 'cancel' } })).status()).toBe(403);
  // The job is untouched; the full token still can change it.
  expect((await (await request.get(`/api/v1/admin/jobs/${job.id}`, { headers: ADMIN })).json()).status).not.toBe('cancelled');
  expect((await request.patch(`/api/v1/admin/jobs/${job.id}`, { headers: ADMIN, data: { action: 'cancel' } })).status()).toBe(200);

  // Wrong or missing tokens still see nothing.
  for (const headers of [{}, { authorization: 'Bearer nope' }] as Record<string, string>[]) {
    expect((await request.get('/api/v1/admin/report', { headers })).status()).toBe(404);
    expect((await request.get('/api/v1/admin/usage', { headers })).status()).toBe(404);
  }
});

test('site report: one call with checks, costs, limits, metrics, series, jobs and links', async ({ request }) => {
  await request.post('/api/v1/admin/jobs', { headers: ADMIN, data: { type: 'seed', params: { kind: 'tv', limit: 1 } } });
  await request.get('/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=1797125400000');
  const res = await request.get('/api/v1/admin/report', { headers: READ });
  expect(res.status()).toBe(200);
  const r = await res.json();
  expect(r.spec).toBe('site-report');
  expect(r.specVersion).toBe(1);
  expect(r.site).toMatchObject({ id: 'castcasket', name: 'CastCasket', url: 'https://castcasket.com', repository: 'https://github.com/mrpatg/cast-casket' });
  expect(['ok', 'degraded', 'down']).toContain(r.status);
  expect(r.checks.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['database', 'tmdb', 'scheduler']));
  expect(r.checks.find((c: { id: string }) => c.id === 'database')).toMatchObject({ status: 'ok', critical: true });
  // Lists keep their own check: ok unless a list query failed in the last day (the error shows in detail).
  expect(r.checks.find((c: { id: string }) => c.id === 'lists')).toMatchObject({ status: 'ok', critical: false });

  // Costs and limits come from the usage report, in the spec's names.
  const usage = await (await request.get('/api/v1/admin/usage', { headers: ADMIN })).json();
  expect(r.costs.estimated).toBe(usage.totals.estimatedUsd);
  expect(r.costs.lines.length).toBe(usage.lines.length);
  expect(r.costs.lines.find((l: { service: string }) => l.service === 'workers').account).toMatch(/^[0-9a-f]{12}$/);
  expect(r.limits.map((l: { id: string }) => l.id)).toEqual(usage.limits.map((l: { key: string }) => l.key));
  expect(r.limitStatus).toBe(usage.limitStatus);

  const metric = (id: string) => r.metrics.find((m: { id: string }) => m.id === id);
  expect(metric('users.total').value).toBeGreaterThanOrEqual(0);
  expect(metric('content.titles').value).toBeGreaterThan(0);
  expect(metric('storage.database').unit).toBe('bytes');
  expect(r.series.find((s: { id: string }) => s.id === 'users.signups').points).toHaveLength(30);

  expect(r.jobs.summary.active).toBeGreaterThan(0);
  const active = r.jobs.items[0];
  expect(['queued', 'running']).toContain(active.status);
  expect(active.actions).toEqual(expect.arrayContaining(['pause', 'cancel']));
  expect(r.jobs.control).toEqual({ url: 'https://castcasket.com/api/v1/admin/jobs/{id}', method: 'PATCH', body: { action: '{action}' }, token: 'write' });
  expect(r.links.map((l: { rel: string }) => l.rel)).toEqual(expect.arrayContaining(['home', 'status', 'repository']));
  expect(Array.isArray(r.warnings)).toBe(true);
});

test('site report: valid against the open spec (docs/site-report.openapi.json)', async ({ request }) => {
  const spec = JSON.parse(readFileSync('docs/site-report.openapi.json', 'utf8'));
  const body = await (await request.get('/api/v1/admin/report', { headers: READ })).json();
  const errors: string[] = [];
  check(spec, { $ref: '#/components/schemas/SiteReport' }, body, 'report', errors);
  expect(errors).toEqual([]);
  // The spec's own example is valid too.
  const example = spec.paths['/.well-known/site-report'].get.responses['200'].content['application/json'].example;
  const exampleErrors: string[] = [];
  check(spec, { $ref: '#/components/schemas/SiteReport' }, example, 'example', exampleErrors);
  expect(exampleErrors).toEqual([]);
});

test('site report: special collection metrics', async ({ request }) => {
  const report = await (await request.get('/api/v1/admin/report', { headers: READ })).json();
  const ids = report.metrics.map((m: { id: string }) => m.id);
  for (const id of ['collections.live', 'collections.featured', 'collections.scheduled', 'collections.drafts', 'collections.public']) expect(ids).toContain(id);
  // tests/collections.spec.ts leaves live collections behind.
  expect(report.metrics.find((m: { id: string }) => m.id === 'collections.live').value).toBeGreaterThan(0);
  expect(report.links.some((l: { url: string }) => l.url.endsWith('/admin/collections'))).toBe(true);
});

test('site report: content checks, with accuracy and problems to graph', async ({ request }) => {
  await request.post('/api/v1/admin/content', { headers: ADMIN, data: {} });
  const report = await (await request.get('/api/v1/admin/report', { headers: READ })).json();
  expect(report.checks.find((c: { id: string }) => c.id === 'content')).toMatchObject({ critical: false, observedAt: expect.any(String) });
  expect(report.metrics.find((m: { id: string }) => m.id === 'content.accuracy').value).toBeGreaterThan(0);
  for (const id of ['content.accuracy', 'content.problems']) expect(report.series.find((s: { id: string }) => s.id === id).points.length).toBeGreaterThan(0);
});
