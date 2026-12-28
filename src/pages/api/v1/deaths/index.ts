import type { APIRoute } from 'astro';
import { options, respond } from '../../../../lib/api';
import { yearCounts } from '../../../../lib/years';

/** GET /api/v1/deaths: every year in review, newest first (src/lib/years.ts). */
export const GET: APIRoute = () => respond(async () => ({ items: await yearCounts() }));
export const OPTIONS: APIRoute = options;
