import type { APIRoute } from 'astro';
import { json } from '../../../lib/api';
import { changelog } from '../../../config/changelog';
import { site } from '../../../config/site';
import { build, shortCommit } from '../../../lib/build-info';

/** GET /api/v1/changelog — the running build and every change, newest first (src/config/changelog.ts). */
export const GET: APIRoute = () =>
  json({
    build: { version: shortCommit, built: build.builtAt || null },
    items: changelog.map((e) => ({ ...e, url: e.pr === null ? null : `${site.creator.github}/pull/${e.pr}` })),
  });
