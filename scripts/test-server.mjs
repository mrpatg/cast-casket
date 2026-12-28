/**
 * Starts the built site on a throwaway local database for the regression
 * tests (see playwright.config.ts), pointed at the fake TMDB and Wikidata in
 * scripts/mock-upstream.mjs instead of the real ones. Tests run the cron job
 * with GET /cdn-cgi/handler/scheduled.
 */
import { execSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const STATE = process.env.TEST_STATE ?? '.wrangler/test-state';
const PORT = process.env.TEST_PORT ?? '8788';
const MOCK = `http://127.0.0.1:${process.env.MOCK_UPSTREAM_PORT ?? '8799'}`;

rmSync(STATE, { recursive: true, force: true });
execSync(`npx wrangler d1 migrations apply DB --local --persist-to ${STATE}`, { stdio: 'inherit' });

const vars = {
  TMDB_API_KEY: 'test-key',
  BETTER_AUTH_SECRET: 'test-only-secret-not-used-anywhere-else-0123456789',
  TMDB_BASE_URL: `${MOCK}/3`,
  TMDB_IMAGE_URL: `${MOCK}/t/p`,
  TMDB_EXPORT_URL: `${MOCK}/p/exports`,
  GOOGLE_CLIENT_ID: 'test-google-client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
  RESEND_API_KEY: 're_test',
  RESEND_BASE_URL: MOCK,
  ADMIN_TOKEN: 'test-admin-token',
  ADMIN_READ_TOKEN: 'test-read-token',
  ADMIN_EMAILS: 'owner-docs@example.com,owner-jobs@example.com,owner-collections@example.com,owner-blog@example.com',
  CF_API_TOKEN: 'cf-test',
  CF_ACCOUNT_ID: 'acct-test',
  CF_ZONE_ID: 'zone-test',
  CF_GRAPHQL_URL: `${MOCK}/graphql`,
  DNS_JSON_URL: `${MOCK}/dns-query`,
  LINK_CHECK_URL: `${MOCK}/link`,
  WIKIDATA_SPARQL_URL: `${MOCK}/sparql`,
  // No edge caching of shared D1 reads, so tests see writes at once (src/lib/cache.ts readCacheSeconds()).
  // The second server keeps them a second, which also turns on saved list counts (tests/list-counts.spec.ts).
  READ_CACHE_SECONDS: process.env.READ_CACHE_SECONDS ?? '0',
  // Count every request by kind of page (src/lib/paths.ts), not a sample.
  PATH_SAMPLE: '1',
  // Save every title at once (src/lib/demand.ts), unless the environment says otherwise (tests/demand.spec.ts).
  SAVE_MIN_VIEWS: process.env.SAVE_MIN_VIEWS ?? '0',
};
const args = ['wrangler', 'dev', '--port', PORT, '--persist-to', STATE, '--log-level', 'warn'];
for (const [k, v] of Object.entries(vars)) args.push('--var', `${k}:${v}`);

const child = spawn('npx', args, { stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
