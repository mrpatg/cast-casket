import type { APIRoute } from 'astro';
import { json } from '../lib/api';
import { tokens } from '../config/tokens';

/** GET /styleguide.json — design tokens for the Android app (src/config/tokens.ts, guide in docs/mobile/style-guide.md). */
export const GET: APIRoute = () => json(tokens, 200, 3600);
