#!/usr/bin/env node
/**
 * Stops a deploy that would put old or unmerged code on the live site.
 * Runs before `npm run deploy` and `npm run deploy:ci` (see package.json).
 *
 * The live site should only ever run what's on the production branch
 * (`master`, or DEPLOY_BRANCH). Two ways an old version can go live instead:
 *
 * - On Cloudflare Workers Builds: a build for another branch runs a deploy
 *   command (for example the non-production/preview command was set to
 *   `npm run deploy:ci`), which replaces production with that branch.
 * - On your computer: `npm run deploy` from a copy that's behind GitHub
 *   (not pulled), on another branch, or with uncommitted changes.
 * - On your computer: `npm run deploy:ci`. It doesn't build: it deploys
 *   whatever is already in dist/ (wrangler follows dist/server/wrangler.json),
 *   so an old local build goes live even on an up-to-date master. That is what
 *   put the Dec 10 build back on the live site on Dec 15. deploy:ci is for
 *   Workers Builds only; locally, `npm run deploy` builds first.
 *
 * Set ALLOW_ANY_DEPLOY=1 to skip these checks for a deliberate one-off.
 */
import { execSync } from 'node:child_process';

const PRODUCTION = process.env.DEPLOY_BRANCH || 'master';

function stop(lines) {
  console.error(['', 'Deploy stopped: this would put the wrong version on the live site.', ...lines.map((l) => `  ${l}`), '', 'Set ALLOW_ANY_DEPLOY=1 to deploy anyway.', ''].join('\n'));
  process.exit(1);
}

const git = (cmd) => execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();

if (process.env.ALLOW_ANY_DEPLOY === '1') {
  console.log('deploy-guard: skipped (ALLOW_ANY_DEPLOY=1).');
  process.exit(0);
}

if (process.env.WORKERS_CI === '1') {
  // Cloudflare Workers Builds: only the production branch may deploy.
  const branch = process.env.WORKERS_CI_BRANCH ?? '';
  if (branch && branch !== PRODUCTION) {
    stop([
      `Cloudflare is building branch "${branch}", not "${PRODUCTION}".`,
      'Only the production branch should run "npm run deploy:ci".',
      'Fix: Worker → Settings → Build → Branch control: set the non-production',
      'branch (preview) command back to "npx wrangler versions upload" (or the default),',
      'or turn off builds for non-production branches.',
    ]);
  }
  console.log(`deploy-guard: deploying ${PRODUCTION} @ ${(process.env.WORKERS_CI_COMMIT_SHA ?? '').slice(0, 7) || 'unknown'}.`);
  process.exit(0);
}

if (process.env.CI) {
  // Some other CI system: trust it, nothing local to compare against.
  process.exit(0);
}

// A deploy from someone's computer.
if (process.env.npm_lifecycle_event === 'deploy:ci') {
  stop([
    '"npm run deploy:ci" is for Cloudflare Workers Builds only. It does not build,',
    'so it would deploy whatever old build is sitting in dist/.',
    'To deploy from this computer use "npm run deploy" (it builds first).',
    'To apply database migrations only: npm run db:migrate:remote',
  ]);
}

let branch;
try {
  branch = git('rev-parse --abbrev-ref HEAD');
} catch {
  stop(['This folder isn\'t a git checkout, so there\'s no way to tell which version it is.']);
}
if (branch !== PRODUCTION) {
  stop([`You're on branch "${branch}". Switch first: git checkout ${PRODUCTION} && git pull`]);
}
if (git('status --porcelain --untracked-files=no')) {
  stop(['You have uncommitted changes. Commit and merge them through GitHub, or stash them.']);
}
try {
  git(`fetch --quiet origin ${PRODUCTION}`);
} catch {
  stop([`Couldn't reach GitHub to check that this copy is up to date (git fetch origin ${PRODUCTION}).`]);
}
const local = git('rev-parse HEAD');
const remote = git(`rev-parse origin/${PRODUCTION}`);
if (local !== remote) {
  const behind = git(`rev-list --count HEAD..origin/${PRODUCTION}`);
  const ahead = git(`rev-list --count origin/${PRODUCTION}..HEAD`);
  stop([
    `This copy doesn't match GitHub's ${PRODUCTION} (${behind} commit(s) behind, ${ahead} ahead).`,
    Number(behind) > 0 ? 'Deploying it would roll the live site back. Run: git pull' : `Push your commits through a pull request first.`,
  ]);
}
console.log(`deploy-guard: ${PRODUCTION} @ ${local.slice(0, 7)} matches GitHub.`);
