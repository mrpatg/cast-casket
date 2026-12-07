import type { APIRoute } from 'astro';
import { safeRedirect } from '../lib/http';
import { isThemeChoice, saveThemeChoice } from '../lib/theme';

/** POST /theme — saves Light, Dark or System from the header switch and returns to the page. */
export const POST: APIRoute = async ({ request, cookies, redirect, url }) => {
  const form = await request.formData();
  const choice = form.get('theme');
  if (isThemeChoice(choice)) saveThemeChoice(cookies, choice, url.protocol === 'https:');
  const back = form.get('next');
  return redirect(safeRedirect(typeof back === 'string' ? back : null, '/'), 303);
};
