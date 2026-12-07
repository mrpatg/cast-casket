/**
 * Which code this Worker is running: the git commit, branch and build time,
 * fixed when the site is built (see `define` in astro.config.mjs). Shown by
 * /health and the admin Status page, so you can tell at a glance whether the
 * live site runs the latest commit on main.
 */
declare const __BUILD_COMMIT__: string;
declare const __BUILD_BRANCH__: string;
declare const __BUILD_TIME__: string;

export const build = {
  /** Full commit SHA, or '' when unknown (e.g. built outside git). */
  commit: typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '',
  branch: typeof __BUILD_BRANCH__ === 'string' ? __BUILD_BRANCH__ : '',
  /** ISO time the site was built. */
  builtAt: typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : '',
};

/** Short commit, e.g. "269fb41", or "unknown". */
export const shortCommit = build.commit ? build.commit.slice(0, 7) : 'unknown';
