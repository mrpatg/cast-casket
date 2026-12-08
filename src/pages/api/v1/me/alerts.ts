import type { APIRoute } from 'astro';
import { options, withUser } from '../../../../lib/api';
import { getAlertPrefs, setDeathAlerts } from '../../../../lib/alerts';

/**
 * GET /api/v1/me/alerts — `{ deathAlerts, emailVerified, emailEnabled }`.
 * PUT with `{ "deathAlerts": true|false }` turns death alert emails on or off
 * (409 until the email address is confirmed).
 */
export const GET: APIRoute = ({ request }) => withUser(request, (user) => getAlertPrefs(user.id));
export const PUT: APIRoute = ({ request }) => withUser(request, (user, body) => setDeathAlerts(user.id, body.deathAlerts));
export const OPTIONS: APIRoute = options;
