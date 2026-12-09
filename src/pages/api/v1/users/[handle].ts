import type { APIRoute } from 'astro';
import { apiError, options, privateJson } from '../../../../lib/api';
import { currentUser } from '../../../../lib/auth';
import { getPublicProfile } from '../../../../lib/profile';

/** GET /api/v1/users/{handle} — a public profile (404 when private, except to its owner). */
export const GET: APIRoute = async ({ params, request }) => {
  const viewer = await currentUser(request);
  try {
    // Not cached: "mine" depends on who's asking, and going private must take effect at once.
    return privateJson(await getPublicProfile(params.handle ?? '', viewer?.id ?? null));
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    if (status === 500) console.error('profile API failed', err);
    return apiError(status === 404 ? 'No profile with that name.' : 'Something went wrong. Please try again.', status);
  }
};
export const OPTIONS: APIRoute = options;
