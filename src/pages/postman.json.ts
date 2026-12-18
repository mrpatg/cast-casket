import type { APIRoute } from 'astro';
import { json } from '../lib/api';
import { publicSpec } from '../lib/openapi';
import { postmanCollection } from '../lib/postman';

/** GET /postman.json — the public API as a Postman v2.1 collection, made from /openapi.json (src/lib/postman.ts). Offered on /api. */
export const GET: APIRoute = () => json(postmanCollection(publicSpec()), 200, 3600);
