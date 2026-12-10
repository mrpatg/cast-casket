import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { getDb, schema } from '../../../../db';
import { options, withUser } from '../../../../lib/api';
import { getProfileSettings } from '../../../../lib/profile';
import { myTally } from '../../../../lib/tally';

/**
 * GET /api/v1/me/stats — the header menu in one call: `{ user: { name, image },
 * profile: { public, path }, tally }`. The tally counts how many of the people
 * you follow, the casts of the movies and shows you follow, and your picks are
 * alive or dead (cached; recounted after any follow or pick change).
 */
export const GET: APIRoute = ({ request }) =>
  withUser(request, async (me) => {
    const [row, profile, tally] = await Promise.all([
      getDb().select({ image: schema.user.image }).from(schema.user).where(eq(schema.user.id, me.id)).get(),
      getProfileSettings(me.id, me.name),
      myTally(me.id),
    ]);
    const image = row?.image && /^https:\/\//.test(row.image) ? row.image : null;
    return { user: { name: me.name, image }, profile: { public: profile.public, path: profile.path }, tally };
  });
export const OPTIONS: APIRoute = options;
