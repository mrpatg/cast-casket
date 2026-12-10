import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../lib/api';
import { getProfileSettings, updateProfileSettings } from '../../../../lib/profile';

/**
 * GET /api/v1/me/profile — `{ public, handle, bio, path, shareUrl }` (private by default).
 * PUT with any of `{ "public": true|false, "handle": "pat", "bio": "…" }`
 * (400 for a bad handle, 409 when it's taken).
 */
export const GET: APIRoute = ({ request }) => withUser(request, (user) => getProfileSettings(user.id, user.name));
export const PUT: APIRoute = ({ request }) => withUser(request, (user, body) => updateProfileSettings(user.id, user.name, body));
export const OPTIONS: APIRoute = options;
