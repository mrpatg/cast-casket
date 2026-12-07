// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';
import { execSync } from 'node:child_process';

// Which commit is being built, shown by /health and /admin/status
// (src/lib/build-info.ts). Cloudflare Workers Builds sets WORKERS_CI_*.
/** @param {string} cmd */
const git = (cmd) => {
  try {
    return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};
const commit = process.env.WORKERS_CI_COMMIT_SHA || git('rev-parse HEAD');
const branch = process.env.WORKERS_CI_BRANCH || git('rev-parse --abbrev-ref HEAD');

// https://astro.build/config
export default defineConfig({
  output: 'server',
  adapter: cloudflare(),
  // Astro's built-in sessions are off: nothing needs them, and they add a KV
  // namespace that breaks preview deploys.
  session: false,
  vite: {
    plugins: [tailwindcss()],
    define: {
      __BUILD_COMMIT__: JSON.stringify(commit),
      __BUILD_BRANCH__: JSON.stringify(branch),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
  },
});
