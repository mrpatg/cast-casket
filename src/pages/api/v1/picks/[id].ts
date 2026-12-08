import type { APIRoute } from 'astro';
import { apiError, options, privateJson } from '../../../../lib/api';
import { currentUser } from '../../../../lib/auth';
import { getPickList } from '../../../../lib/picks';

/** GET /api/v1/picks/{id} — a shared pick list, public. `mine` is true for its owner. */
export const GET: APIRoute = async ({ params, request }) => {
  const viewer = await currentUser(request);
  try {
    // Not cached: "mine" depends on who's asking.
    return privateJson(await getPickList(params.id ?? '', viewer?.id ?? null));
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500;
    return apiError(status === 404 ? 'No picks with that link.' : 'Something went wrong. Please try again.', status);
  }
};
export const OPTIONS: APIRoute = options;
