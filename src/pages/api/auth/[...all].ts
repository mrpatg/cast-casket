import type { APIRoute } from 'astro';
import { apiError } from '../../../lib/api';
import { authConfigured, getAuth } from '../../../lib/auth';

/** Every Better Auth endpoint (sign-up, sign-in, sign-out, get-session, …) under /api/auth/*. */
export const ALL: APIRoute = ({ request }) => (authConfigured() ? getAuth().handler(request) : apiError('Accounts are switched off (BETTER_AUTH_SECRET is not set).', 503));
