import type { APIRoute } from 'astro';
import { json } from '../lib/api';
import { publicSpec } from '../lib/openapi';

/** GET /openapi.json — the public API as OpenAPI 3.1 (src/lib/openapi.ts). Rendered at /api. */
export const GET: APIRoute = () => json(publicSpec(), 200, 3600);
