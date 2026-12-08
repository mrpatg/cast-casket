#!/usr/bin/env node
/**
 * Fake TMDB and Wikidata for the regression tests (tests/fixtures/data.mjs).
 * TMDB: GET /3/<path>, needs api_key=test-key. Wikidata: POST /sparql.
 * GET /__calls lists how many times each TMDB path was requested, so tests
 * can check the D1 cache. Resend: POST /emails (needs key re_test) stores the
 * email; GET /__emails lists them, newest last.
 */
import { createServer } from 'node:http';
import { people, searchPeople, tmdb } from '../tests/fixtures/data.mjs';

const PORT = Number(process.env.MOCK_UPSTREAM_PORT ?? 8799);
const calls = {};
const emails = [];

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

function sparql(query) {
  const ids = [...(query.match(/VALUES \?tmdb \{([^}]*)\}/)?.[1] ?? '').matchAll(/"(\d+)"/g)].map((m) => m[1]);
  const t = (d, p = 11) => (d ? { dob: { value: `${d}T00:00:00Z` }, dobp: { value: String(p) } } : {});
  const bindings = [];
  for (const id of ids) {
    const w = people[id]?.wd;
    if (!w) continue;
    bindings.push({
      tmdb: { value: id },
      item: { value: `http://www.wikidata.org/entity/Q${8000000 + Number(id)}` },
      ...t(w.born, w.bornP),
      ...(w.died ? { dod: { value: `${w.died}T00:00:00Z` }, dodp: { value: String(w.diedP ?? 11) } } : {}),
      ...(w.article ? { article: { value: w.article } } : {}),
      ...(w.imdb ? { imdb: { value: w.imdb } } : {}),
      ...(w.image ? { image: { value: w.image } } : {}),
    });
  }
  return { head: { vars: [] }, results: { bindings } };
}

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === '/__calls') return send(res, 200, calls);
  if (url.pathname === '/__emails') return send(res, 200, emails);
  // Cloudflare GraphQL Analytics (usage report): fixed numbers per dataset.
  if (url.pathname === '/graphql' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer cf-test') return send(res, 200, { data: null, errors: [{ message: 'Authentication error' }] });
      const q = JSON.parse(body).query;
      const { variables } = JSON.parse(body);
      const day = variables.startDate;
      if (q.includes('httpRequests1dGroups')) {
        if (variables.zone !== 'zone-test') return send(res, 200, { data: null, errors: [{ message: 'zone not found' }] });
        const sum = (requests, cached) => ({
          requests, bytes: requests * 10_000, cachedRequests: cached, cachedBytes: cached * 10_000, pageViews: requests / 2, threats: 1,
          responseStatusMap: [{ edgeResponseStatus: 200, requests: requests - 10 }, { edgeResponseStatus: 404, requests: 10 }],
          countryMap: [{ clientCountryName: 'US', requests: requests - 100, bytes: 1 }, { clientCountryName: 'GB', requests: 100, bytes: 1 }],
        });
        return send(res, 200, { data: { viewer: { zones: [{ httpRequests1dGroups: [
          { dimensions: { date: day }, sum: sum(1000, 600), uniq: { uniques: 40 } },
        ] }] } }, errors: null });
      }
      const account = q.includes('workersInvocationsAdaptive')
        ? { workersInvocationsAdaptive: [{ dimensions: { date: day }, sum: { requests: 12_000_000, errors: 3, subrequests: 900, cpuTimeUs: 40_000_000_000 } }] }
        : q.includes('d1AnalyticsAdaptiveGroups')
          ? { d1AnalyticsAdaptiveGroups: [{ dimensions: { date: day }, sum: { rowsRead: 1_000_000, rowsWritten: 60_000_000, readQueries: 500, writeQueries: 200 } }] }
          : { d1StorageAdaptiveGroups: [{ max: { databaseSizeBytes: 2_000_000 } }] };
      send(res, 200, { data: { viewer: { accounts: [account] } }, errors: null });
    });
    return;
  }
  if (url.pathname === '/emails' && req.method === 'POST') {
    if (req.headers.authorization !== 'Bearer re_test') return send(res, 401, { message: 'Invalid API key' });
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const email = { id: `email_${emails.length + 1}`, ...JSON.parse(body) };
      emails.push(email);
      send(res, 200, { id: email.id });
    });
    return;
  }
  if (url.pathname === '/sparql' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls['/sparql'] = (calls['/sparql'] ?? 0) + 1;
      send(res, 200, sparql(new URLSearchParams(body).get('query') ?? ''));
    });
    return;
  }
  if (url.pathname.startsWith('/3/')) {
    if (url.searchParams.get('api_key') !== 'test-key') return send(res, 401, { status_message: 'Invalid API key' });
    const path = url.pathname.slice(2);
    calls[path] = (calls[path] ?? 0) + 1;
    if (path === '/search/multi') {
      const q = (url.searchParams.get('query') ?? '').toLowerCase();
      const data = tmdb[path];
      const results = data.results.filter((r) => (r.title ?? r.name).toLowerCase().includes(q) || q === 'all');
      return send(res, 200, { ...data, results, total_results: results.length });
    }
    if (path === '/search/person') return send(res, 200, searchPeople(url.searchParams.get('query') ?? ''));
    return tmdb[path] ? send(res, 200, tmdb[path]) : send(res, 404, { status_message: 'Not found' });
  }
  send(res, 404, { error: 'unknown mock route' });
}).listen(PORT, () => console.log(`mock upstream on ${PORT}`));
