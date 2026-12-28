#!/usr/bin/env node
/**
 * Fake TMDB and Wikidata for the regression tests (tests/fixtures/data.mjs).
 * TMDB: GET /3/<path>, needs api_key=test-key. Wikidata: POST /sparql.
 * GET /__calls lists how many times each TMDB path was requested, so tests
 * can check the D1 cache. Resend: POST /emails (needs key re_test) stores the
 * email; GET /__emails lists them, newest last. TMDB daily exports:
 * GET /p/exports/{movie_ids|tv_series_ids}_MM_DD_YYYY.json.gz (gzipped JSON lines).
 * GET /__tmdb?busy=<n> makes TMDB answer 429 to the next n calls for ?path=.
 * GET /__wikidata?fail or ?delay=<ms> makes Wikidata refuse or answer late.
 */
import { createServer } from 'node:http';
import { deflateSync, gzipSync } from 'node:zlib';
import { exportsFor, longSearch, manySearch, people, searchPeople, tmdb } from '../tests/fixtures/data.mjs';

const PORT = Number(process.env.MOCK_UPSTREAM_PORT ?? 8799);
const calls = {};

/** A tiny solid-color PNG (TMDB images: /t/p/{size}/{file}). Teal for posters, gray for "/gray…" files. */
function png(r, g, b, w = 8, h = 12) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const emails = [];

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

/** Set by GET /__wikidata?fail or ?delay=<ms> (neither: back to normal). */
let wikidata = { fail: false, delay: 0 };

/** Set by GET /__tmdb?path=/search/multi&busy=<n>: the next n calls for that path get a 429. */
let busy = { path: '', left: 0 };

/** Set by GET /__content. */
let content = { mail: true, broken: null };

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
  if (url.pathname.startsWith('/t/p/')) {
    res.writeHead(200, { 'content-type': 'image/png' });
    // Watch provider logos (/svc{id}.png): a different color per service.
    const svc = url.pathname.match(/\/svc(\d+)\./);
    if (svc) {
      const palette = [[200, 30, 45], [30, 90, 200], [240, 170, 20], [110, 50, 160], [20, 140, 80], [60, 60, 70]];
      const [r, g, b] = palette[Number(svc[1]) % palette.length];
      return res.end(png(r, g, b, 8, 8));
    }
    return res.end(url.pathname.includes('/gray') ? png(128, 128, 128) : png(20, 150, 140));
  }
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
          : { // A bigger first day than the latest: the report must show the latest, not the peak.
            d1StorageAdaptiveGroups: [
              { dimensions: { date: variables.endDate }, max: { databaseSizeBytes: 2_000_000 } },
              ...(day < variables.endDate ? [{ dimensions: { date: day }, max: { databaseSizeBytes: 9_000_000 } }] : []),
            ] };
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
  // Content checks: DNS answers and outside links. GET /__content?mail (has mail records) and ?broken=<text> (links containing it answer 404).
  if (url.pathname === '/__content') {
    content = { mail: url.searchParams.has('mail'), broken: url.searchParams.get('broken') };
    return send(res, 200, content);
  }
  if (url.pathname === '/dns-query') return send(res, 200, content.mail ? { Status: 0, Answer: [{ type: 15, data: '10 mx.example.' }] } : { Status: 0 });
  if (url.pathname === '/link') return send(res, content.broken && url.searchParams.get('url').includes(content.broken) ? 404 : 200, {});
  if (url.pathname === '/__tmdb') {
    busy = { path: url.searchParams.get('path') ?? '', left: Number(url.searchParams.get('busy') ?? 0) };
    return send(res, 200, busy);
  }
  if (url.pathname === '/__wikidata') {
    wikidata = { fail: url.searchParams.has('fail'), delay: Number(url.searchParams.get('delay') ?? 0) };
    return send(res, 200, wikidata);
  }
  if (url.pathname === '/sparql' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls['/sparql'] = (calls['/sparql'] ?? 0) + 1;
      if (wikidata.fail) return send(res, 429, { error: 'Too Many Requests' });
      setTimeout(() => send(res, 200, sparql(new URLSearchParams(body).get('query') ?? '')), wikidata.delay);
    });
    return;
  }
  const exp = url.pathname.match(/^\/p\/exports\/(movie_ids|tv_series_ids)_\d\d_\d\d_\d{4}\.json\.gz$/);
  if (exp) {
    calls[`/exports/${exp[1]}`] = (calls[`/exports/${exp[1]}`] ?? 0) + 1;
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    return res.end(gzipSync(exportsFor(exp[1]).map((r) => JSON.stringify(r)).join('\n') + '\n'));
  }
  if (url.pathname.startsWith('/3/')) {
    if (url.searchParams.get('api_key') !== 'test-key') return send(res, 401, { status_message: 'Invalid API key' });
    const path = url.pathname.slice(2);
    calls[path] = (calls[path] ?? 0) + 1;
    if (path === busy.path && busy.left > 0) {
      busy.left--;
      return send(res, 429, { status_message: 'Your request count is over the allowed limit.' });
    }
    if (path === '/search/multi') {
      const q = (url.searchParams.get('query') ?? '').toLowerCase();
      if (q === 'many') return send(res, 200, manySearch(Number(url.searchParams.get('page') ?? '1')));
      if (q === 'longwinded') return send(res, 200, longSearch);
      const data = tmdb[path];
      const results = data.results.filter((r) => (r.title ?? r.name).toLowerCase().includes(q) || q === 'all');
      return send(res, 200, { ...data, results, total_results: results.length });
    }
    if (path === '/search/person') return send(res, 200, searchPeople(url.searchParams.get('query') ?? ''));
    return tmdb[path] ? send(res, 200, tmdb[path]) : send(res, 404, { status_message: 'Not found' });
  }
  send(res, 404, { error: 'unknown mock route' });
}).listen(PORT, () => console.log(`mock upstream on ${PORT}`));
