import type { APIRoute } from 'astro';
import { formatDate } from '../../../lib/format';
import { parseId } from '../../../lib/http';
import { personImage, picksImage, profileImage, siteImage, titleImage, yearImage } from '../../../lib/og';
import { getPublicProfile } from '../../../lib/profile';
import { personPage } from '../../../lib/person';
import { getPickList } from '../../../lib/picks';
import { parseYear, yearReview } from '../../../lib/years';
import { moviePage, tvPage, type TitlePage } from '../../../lib/titles';

/**
 * GET /og/{movie|tv|person}/{id}.png, /og/picks/{id}.png, /og/profile/{handle}.png /og/deaths/{year}.png and /og/site/default.png — share images
 * (src/lib/og.ts). Cached at the edge for a day (profiles for an hour).
 */
const DAY = 86400;
/** Profiles change with every follow and can go private, so their cards expire sooner. */
const HOUR = 3600;

const titleLine = (p: TitlePage) =>
  [p.kind === 'tv' ? 'TV' : 'Movie', p.years?.start ? `${p.years.start}–${p.years.running ? 'now' : (p.years.end ?? '')}` : p.released?.slice(0, 4), p.episodeCount ? `${p.episodeCount} episodes` : null]
    .filter(Boolean)
    .join(' · ');

async function draw(kind: string, id: string): Promise<Uint8Array | null> {
  if (kind === 'site') return id === 'default' ? siteImage() : null;
  if (kind === 'picks') {
    if (!/^[\w-]{4,40}$/.test(id)) return null;
    const list = await getPickList(id, null);
    return picksImage({ name: list.name, owner: list.owner.name, headline: list.headline, stats: list.stats, people: list.people.map((x) => ({ photo: x.photo?.small ?? null, status: x.status })) });
  }
  if (kind === 'profile') {
    // Public profiles only (viewer null): a private one is 404 here too.
    const p = await getPublicProfile(id, null);
    const images = [...p.titles.items.map((t) => t.poster), ...p.people.items.map((f) => f.image)].filter((u): u is string => !!u);
    const line = p.score.percentDead === null ? p.score.label : `${p.score.label} · ${p.score.percentDead}% of their favorites gone`;
    return profileImage({ name: p.name, handle: p.handle, avatar: p.avatar, headline: p.headline, line, tone: p.headlineTone, stats: { alive: p.score.alive, dead: p.score.dead, unknown: 0 }, images });
  }
  if (kind === 'deaths') {
    const year = parseYear(id);
    const y = year && (await yearReview(year, { titles: false }));
    if (!y) return null;
    const line = `${y.total.toLocaleString('en-US')} movie and TV people ${y.complete ? 'who died' : 'lost so far'}`;
    return yearImage({ year: y.year, line, people: y.best.map((p) => ({ name: p.name, photo: p.photo })) });
  }
  const n = parseId(id);
  if (n === null) return null;
  if (kind === 'movie' || kind === 'tv') {
    const p = kind === 'movie' ? await moviePage(n, undefined, false) : await tvPage(n, undefined, false);
    const extra = p.lastSurvivor?.scope === 'cast' ? `last one standing: ${p.lastSurvivor.name}` : null;
    return titleImage({ title: p.title, line: titleLine(p), poster: p.poster, stats: p.stats, extra });
  }
  if (kind === 'person') {
    const p = await personPage(n, false);
    const age = p.age !== null ? `, aged ${p.ageApproximate ? 'about ' : ''}${p.age}` : '';
    const line = p.status === 'dead' ? `Died ${p.died ? formatDate(p.died, p.diedPrecision ?? 'day') : '(date unknown)'}${age}` : p.status === 'alive' ? `Alive${age}` : 'No birth or death date on record';
    return personImage({ name: p.name, status: p.status, line, photo: p.photo?.large ?? null, knownFor: p.knownFor.slice(0, 3).map((k) => k.title).join(', ') });
  }
  return null;
}

export const GET: APIRoute = async ({ params, request }) => {
  const kind = params.kind ?? '';
  const match = /^(.+)\.png$/.exec(params.file ?? '');
  if (!match) return new Response('Not found', { status: 404 });
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(new URL(request.url).origin + new URL(request.url).pathname);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return hit;
  try {
    const png = await draw(kind, match[1]);
    if (!png) return new Response('Not found', { status: 404 });
    const res = new Response(png as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/png', 'cache-control': `public, max-age=${kind === 'profile' ? HOUR : DAY}` } });
    await cache?.put(key, res.clone()).catch(() => undefined);
    return res;
  } catch (err) {
    const status = (err as { status?: number }).status === 404 ? 404 : 500;
    if (status === 500) console.error('share image failed', kind, params.file, err);
    return new Response(status === 404 ? 'Not found' : 'Could not draw this image', { status, headers: { 'cache-control': 'no-store' } });
  }
};
