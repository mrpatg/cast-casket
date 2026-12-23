/**
 * Regression tests: `npm test` builds the site, starts it on an empty local
 * database (scripts/test-server.mjs) with fake TMDB and Wikidata
 * (scripts/mock-upstream.mjs), and checks the pages and the API.
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = process.env.TEST_PORT ?? '8788';
const DEMAND_PORT = process.env.TEST_DEMAND_PORT ?? '8790';
const MOCK_PORT = process.env.MOCK_UPSTREAM_PORT ?? '8799';

export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    ...devices['Desktop Chrome'],
    ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
  },
  webServer: [
    {
      command: 'node scripts/mock-upstream.mjs',
      url: `http://127.0.0.1:${MOCK_PORT}/__calls`,
      reuseExistingServer: false,
      stdout: 'ignore',
    },
    {
      command: 'npm run build && node scripts/test-server.mjs',
      url: `http://localhost:${PORT}/health`,
      reuseExistingServer: false,
      timeout: 240_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    // The same build with the live rule for what gets saved (tests/demand.spec.ts); started after the build above.
    {
      command: 'node scripts/test-server.mjs',
      env: { ...(process.env as Record<string, string>), TEST_PORT: DEMAND_PORT, TEST_STATE: '.wrangler/test-state-demand', SAVE_MIN_VIEWS: '', READ_CACHE_SECONDS: '1' },
      url: `http://localhost:${DEMAND_PORT}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
