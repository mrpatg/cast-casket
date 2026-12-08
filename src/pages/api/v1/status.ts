import type { APIRoute } from 'astro';
import { json } from '../../../lib/api';
import { siteStatus } from '../../../lib/status';

/** GET /api/v1/status — service status, last background run and counts (src/lib/status.ts). */
export const GET: APIRoute = async () => json(await siteStatus(), 200, 30);
