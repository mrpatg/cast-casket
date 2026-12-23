/**
 * Public profiles: opt-in pages at /u/{handle} with a user's name, photo,
 * the movies, shows and people they follow, their picks, and how much of all
 * that has died ("Most of Pat's favorite actors are dead").
 *
 * Private is the default: a private profile answers 404 to everyone but its
 * owner, who sees a preview. Title tallies come from saved titles (D1); up to
 * `site.profile.titleLookups` unsaved ones are looked up per view and saved.
 */
import { desc, eq, inArray } from 'drizzle-orm';
import { site } from '../config/site';
import { getDb, schema } from '../db';
import { listFavorites, type Favorite } from './favorites';
import { formatSavedDate } from './format';
import { slugify } from './http';
import { lifeOf, personRecords } from './people';
import { image, UpstreamError } from './tmdb';
import { moviePage, statsFor, tvPage, type CastStats } from './titles';

const { profile, user, title, pickList, pickItem } = schema;

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 30;
const RESERVED = new Set([
  'admin', 'api', 'about', 'account', 'accounts', 'app', 'castcasket', 'help', 'home', 'lists', 'login', 'logout', 'me', 'movie', 'movies', 'new',
  'null', 'og', 'person', 'people', 'picks', 'privacy', 'profile', 'root', 'search', 'settings', 'signin', 'signup', 'status', 'support', 'terms',
  'tv', 'undefined', 'user', 'users', 'www',
]);

export interface ProfileSettings {
  public: boolean;
  handle: string;
  bio: string | null;
  path: string;
  shareUrl: string;
}

export interface ProfileTitle {
  kind: 'movie' | 'tv';
  id: number;
  name: string;
  path: string;
  poster: string | null;
  year: number | null;
  /** Null until the cast has been checked. */
  stats: Pick<CastStats, 'total' | 'alive' | 'dead' | 'unknown' | 'percentDead' | 'tone'> | null;
  lastSurvivor: { id: number; name: string } | null;
}

export interface ProfilePickList {
  id: string;
  name: string;
  path: string;
  count: number;
  stats: CastStats;
}

export interface ProfileFact {
  text: string;
  tone: CastStats['tone'];
}

export interface PublicProfile {
  handle: string;
  name: string;
  /** Profile photo (from Google sign-in), or null. */
  avatar: string | null;
  bio: string | null;
  public: boolean;
  /** True when the signed-in viewer owns this profile. */
  mine: boolean;
  path: string;
  shareUrl: string;
  joinedAt: string;
  /** The big line, e.g. "Most of Pat's favorite actors are dead". */
  headline: string;
  /** Color for the headline: dead when it's about deaths, alive when everyone's here. */
  headlineTone: CastStats['tone'];
  /** Share of everyone in their favorites and picks (title casts included) who has died. */
  score: { percentDead: number | null; alive: number; dead: number; label: string; tone: CastStats['tone'] };
  facts: ProfileFact[];
  people: { stats: CastStats; items: Favorite[] };
  titles: { stats: CastStats; items: ProfileTitle[] };
  picks: ProfilePickList[];
}

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const pathFor = (handle: string) => `/u/${handle}`;

/** Normalises a handle; throws a 400 with the reason when it can't be used. */
export function checkHandle(v: unknown): string {
  const h = clean(v, 60).toLowerCase().replace(/^@/, '');
  if (h.length < HANDLE_MIN || h.length > HANDLE_MAX) throw new UpstreamError(`Pick a profile name of ${HANDLE_MIN} to ${HANDLE_MAX} characters.`, 400);
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(h) || h.includes('--')) throw new UpstreamError('Use lowercase letters, numbers and single hyphens (not at the start or end).', 400);
  if (RESERVED.has(h)) throw new UpstreamError('That profile name is taken.', 409);
  return h;
}

const settingsOf = (row: { handle: string; public: boolean; bio: string | null }): ProfileSettings => ({
  public: row.public,
  handle: row.handle,
  bio: row.bio,
  path: pathFor(row.handle),
  shareUrl: `${site.url}${pathFor(row.handle)}`,
});

/** A free handle based on the user's name ("Pat Smith" → "pat-smith", then "pat-smith-2"…). */
async function freeHandle(name: string): Promise<string> {
  let base = slugify(name).slice(0, HANDLE_MAX - 4).replace(/-+$/, '');
  if (base.length < HANDLE_MIN || RESERVED.has(base)) base = `fan-${base}`.replace(/-+$/, '').slice(0, HANDLE_MAX - 4);
  const db = getDb();
  for (let i = 1; i < 8; i++) {
    const h = i === 1 ? base : `${base}-${i === 7 ? Math.floor(Math.random() * 9000 + 1000) : i}`;
    const taken = await db.select({ u: profile.userId }).from(profile).where(eq(profile.handle, h)).get();
    if (!taken) return h;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** The user's profile settings; creates a private one (with a handle from their name) on first use. */
export async function getProfileSettings(userId: string, name: string): Promise<ProfileSettings> {
  const db = getDb();
  const row = await db.select().from(profile).where(eq(profile.userId, userId)).get();
  if (row) return settingsOf(row);
  const handle = await freeHandle(name);
  await db.insert(profile).values({ userId, handle, public: false }).onConflictDoNothing();
  return settingsOf((await db.select().from(profile).where(eq(profile.userId, userId)).get())!);
}

/** Changes `public`, `handle` and/or `bio`. 409 when the handle is someone else's. */
export async function updateProfileSettings(userId: string, name: string, input: { public?: unknown; handle?: unknown; bio?: unknown }): Promise<ProfileSettings> {
  const current = await getProfileSettings(userId, name);
  const set: { public?: boolean; handle?: string; bio?: string | null; updatedAt: Date } = { updatedAt: new Date() };
  if (input.public !== undefined) {
    if (typeof input.public !== 'boolean') throw new UpstreamError('Send "public" as true or false.', 400);
    set.public = input.public;
  }
  if (input.handle !== undefined) {
    const h = checkHandle(input.handle);
    if (h !== current.handle) {
      const taken = await getDb().select({ u: profile.userId }).from(profile).where(eq(profile.handle, h)).get();
      if (taken && taken.u !== userId) throw new UpstreamError('That profile name is taken.', 409);
      set.handle = h;
    }
  }
  if (input.bio !== undefined) set.bio = clean(input.bio, 160) || null;
  await getDb().update(profile).set(set).where(eq(profile.userId, userId)).run();
  return getProfileSettings(userId, name);
}

/* ---------- The public page ---------- */

const emptyStats = () => statsFor([]);

/** Stats from counts (same verdicts and tones as a cast list). */
function statsFromCounts(alive: number, dead: number, unknown: number): CastStats {
  const s = statsFor([...Array(alive).fill({ status: 'alive' }), ...Array(dead).fill({ status: 'dead' }), ...Array(unknown).fill({ status: 'unknown' })]);
  return s;
}

function scoreLabel(pct: number | null): string {
  if (pct === null) return 'Just getting started';
  if (pct >= 75) return 'Lives among ghosts';
  if (pct >= 50) return 'An old soul';
  if (pct >= 25) return 'Classic taste';
  if (pct > 0) return 'Keeps it fresh';
  return 'Everyone made it';
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

async function titlesFor(favorites: Favorite[]): Promise<ProfileTitle[]> {
  const favs = favorites.filter((f): f is Favorite & { kind: 'movie' | 'tv' } => f.kind === 'movie' || f.kind === 'tv');
  if (!favs.length) return [];
  const keys = favs.map((f) => `${f.kind}:${f.id}`);
  const rows = new Map<string, typeof title.$inferSelect>();
  for (let i = 0; i < keys.length; i += 90) {
    const part = await getDb().select().from(title).where(inArray(title.key, keys.slice(i, i + 90))).all();
    for (const r of part) rows.set(r.key, r);
  }
  // Look up a few unsaved ones now (they're saved for next time).
  const missing = favs.filter((f) => !rows.has(`${f.kind}:${f.id}`)).slice(0, site.profile.titleLookups);
  const fresh = new Map<string, ProfileTitle['stats'] & { year: number | null; poster: string | null; lastSurvivor: ProfileTitle['lastSurvivor'] }>();
  await Promise.all(
    missing.map(async (f) => {
      try {
        const p = f.kind === 'movie' ? await moviePage(f.id) : await tvPage(f.id);
        const year = p.years?.start ?? (p.released ? Number(p.released.slice(0, 4)) : null);
        fresh.set(`${f.kind}:${f.id}`, {
          ...p.stats,
          year,
          poster: p.poster,
          lastSurvivor: p.lastSurvivor?.scope === 'cast' ? { id: p.lastSurvivor.id, name: p.lastSurvivor.name } : null,
        });
      } catch (err) {
        console.error('profile title lookup failed', f.kind, f.id, err);
      }
    }),
  );
  return favs.map((f) => {
    const key = `${f.kind}:${f.id}`;
    const r = rows.get(key);
    const n = fresh.get(key);
    const base = { kind: f.kind, id: f.id, name: f.name, path: f.path, poster: f.image };
    if (r) {
      const s = statsFromCounts(r.alive, r.dead, r.unknown);
      return {
        ...base,
        poster: f.image ?? image(r.poster, 'w185'),
        year: r.startYear,
        stats: { total: r.castTotal, alive: r.alive, dead: r.dead, unknown: r.unknown, percentDead: r.percentDead, tone: s.tone },
        lastSurvivor: r.lastSurvivorId && r.lastSurvivorName ? { id: r.lastSurvivorId, name: r.lastSurvivorName } : null,
      };
    }
    if (n) return { ...base, year: n.year, stats: { total: n.total, alive: n.alive, dead: n.dead, unknown: n.unknown, percentDead: n.percentDead, tone: n.tone }, lastSurvivor: n.lastSurvivor };
    return { ...base, year: null, stats: null, lastSurvivor: null };
  });
}

async function picksFor(userId: string): Promise<ProfilePickList[]> {
  const db = getDb();
  const lists = await db.select().from(pickList).where(eq(pickList.userId, userId)).orderBy(desc(pickList.updatedAt)).limit(site.profile.pickLists).all();
  if (!lists.length) return [];
  const items = await db
    .select({ listId: pickItem.listId, personId: pickItem.personId })
    .from(pickItem)
    .where(
      inArray(
        pickItem.listId,
        lists.map((l) => l.id),
      ),
    )
    .all();
  const records = items.length ? await personRecords(items.map((i) => i.personId), []) : new Map();
  return lists.map((l) => {
    const mine = items.filter((i) => i.listId === l.id);
    return { id: l.id, name: l.name, path: `/picks/${l.id}`, count: mine.length, stats: statsFor(mine.map((i) => ({ status: lifeOf(records.get(i.personId)).status }))) };
  });
}

function factsFor(people: Favorite[], peopleStats: CastStats, titles: ProfileTitle[], titleStats: CastStats, picks: ProfilePickList[]): ProfileFact[] {
  const facts: ProfileFact[] = [];
  const knownPeople = peopleStats.alive + peopleStats.dead;
  if (knownPeople) {
    facts.push({
      text:
        peopleStats.dead === 0
          ? knownPeople === 1 ? 'Their favorite actor is still alive' : `All ${knownPeople} favorite actors are still alive`
          : `${peopleStats.dead} of ${plural(knownPeople, 'favorite actor', 'favorite actors')} ${peopleStats.dead === 1 ? 'has' : 'have'} died`,
      tone: peopleStats.tone,
    });
  }
  const checked = titles.filter((t) => t.stats?.percentDead !== null && t.stats);
  if (checked.length && titleStats.percentDead !== null) {
    facts.push({
      text: `${titleStats.dead.toLocaleString('en-US')} of ${plural(titleStats.alive + titleStats.dead, 'cast member', 'cast members')} across ${plural(checked.length, 'favorite title', 'favorite movies and shows')} ${titleStats.dead === 1 ? 'has' : 'have'} died (${titleStats.percentDead}%)`,
      tone: titleStats.tone,
    });
    const hardest = [...checked].sort((a, b) => b.stats!.percentDead! - a.stats!.percentDead! || b.stats!.dead - a.stats!.dead)[0];
    if (hardest.stats!.dead > 0) facts.push({ text: `Hit hardest: ${hardest.name}, ${hardest.stats!.percentDead}% of the cast gone`, tone: 'dead' });
    const survivor = checked.find((t) => t.lastSurvivor);
    if (survivor) facts.push({ text: `${survivor.lastSurvivor!.name} is the last one standing from ${survivor.name}`, tone: 'mixed' });
  }
  const latest = people.filter((p) => p.status === 'dead' && p.died).sort((a, b) => (b.died! > a.died! ? 1 : -1))[0];
  if (latest) facts.push({ text: `Most recent loss: ${latest.name}, ${formatSavedDate(latest.died!)}`, tone: 'dead' });
  const pickTotals = picks.reduce((t, p) => ({ alive: t.alive + p.stats.alive, dead: t.dead + p.stats.dead }), { alive: 0, dead: 0 });
  if (pickTotals.alive + pickTotals.dead) {
    const s = statsFromCounts(pickTotals.alive, pickTotals.dead, 0);
    facts.push({ text: `Picks: ${pickTotals.alive} of ${pickTotals.alive + pickTotals.dead} still alive`, tone: s.tone });
  }
  return facts;
}

function headlineFor(name: string, peopleStats: CastStats, titleStats: CastStats, score: PublicProfile['score']): { text: string; tone: CastStats['tone'] } {
  const known = peopleStats.alive + peopleStats.dead;
  if (known >= 2 && peopleStats.alive === 0) return { text: `All of ${name}'s favorite actors are dead`, tone: 'dead' };
  if (known >= 2 && peopleStats.dead > peopleStats.alive) return { text: `Most of ${name}'s favorite actors are dead`, tone: 'dead' };
  if (titleStats.dead > 0) return { text: `${plural(titleStats.dead, 'cast member', 'cast members')} from ${name}'s favorite movies and shows ${titleStats.dead === 1 ? 'has' : 'have'} died`, tone: 'dead' };
  if (known)
    return peopleStats.dead === 0
      ? { text: `All of ${name}'s favorite actors are still alive`, tone: 'alive' }
      : { text: `${peopleStats.alive} of ${known} of ${name}'s favorite actors are still alive`, tone: peopleStats.tone };
  if (score.percentDead !== null) return { text: `${score.percentDead}% of ${name}'s picks have died`, tone: score.tone };
  return { text: `${name} hasn't followed anyone yet`, tone: 'unknown' };
}

export interface Tally {
  favorites: Favorite[];
  people: Favorite[];
  titles: ProfileTitle[];
  picks: ProfilePickList[];
  peopleStats: CastStats;
  titleStats: CastStats;
  /** Alive and dead across followed people, the casts of followed titles and picks. */
  score: PublicProfile['score'];
}

/**
 * Everything a user follows with alive/dead counts: the numbers behind the
 * profile page, the account page and the header score (src/lib/tally.ts).
 */
export async function tallyFor(userId: string): Promise<Tally> {
  const favorites = await listFavorites(userId);
  const people = favorites.filter((f) => f.kind === 'person');
  const [titles, picks] = await Promise.all([titlesFor(favorites), picksFor(userId)]);
  const peopleStats = statsFor(people.map((p) => ({ status: p.status ?? 'unknown' })));
  const titleSum = titles.reduce((t, x) => (x.stats ? { alive: t.alive + x.stats.alive, dead: t.dead + x.stats.dead, unknown: t.unknown + x.stats.unknown } : t), { alive: 0, dead: 0, unknown: 0 });
  const titleStats = titles.length ? statsFromCounts(titleSum.alive, titleSum.dead, titleSum.unknown) : emptyStats();
  const alive = peopleStats.alive + titleSum.alive + picks.reduce((n, p) => n + p.stats.alive, 0);
  const dead = peopleStats.dead + titleSum.dead + picks.reduce((n, p) => n + p.stats.dead, 0);
  const all = statsFromCounts(alive, dead, 0);
  const score = { percentDead: all.percentDead, alive, dead, label: scoreLabel(all.percentDead), tone: all.tone };
  return { favorites, people, titles, picks, peopleStats, titleStats, score };
}

/**
 * The profile at /u/{handle}. 404 unless it's public or the viewer owns it.
 */
export async function getPublicProfile(handle: string, viewerId: string | null): Promise<PublicProfile> {
  const h = handle.toLowerCase();
  if (!/^[a-z0-9-]{1,60}$/.test(h)) throw new UpstreamError('No profile with that name.', 404);
  const row = await getDb()
    .select({ p: profile, name: user.name, image: user.image, createdAt: user.createdAt })
    .from(profile)
    .innerJoin(user, eq(user.id, profile.userId))
    .where(eq(profile.handle, h))
    .get();
  const mine = !!row && viewerId === row.p.userId;
  if (!row || (!row.p.public && !mine)) throw new UpstreamError('No profile with that name.', 404);

  const { people, titles, picks, peopleStats, titleStats, score } = await tallyFor(row.p.userId);
  const name = row.name;
  const headline = headlineFor(name, peopleStats, titleStats, score);
  return {
    handle: row.p.handle,
    name,
    avatar: row.image && /^https:\/\//.test(row.image) ? row.image : null,
    bio: row.p.bio,
    public: row.p.public,
    mine,
    path: pathFor(row.p.handle),
    shareUrl: `${site.url}${pathFor(row.p.handle)}`,
    joinedAt: row.createdAt.toISOString(),
    headline: headline.text,
    headlineTone: headline.tone,
    score,
    facts: factsFor(people, peopleStats, titles, titleStats, picks),
    people: { stats: peopleStats, items: people },
    titles: { stats: titleStats, items: titles },
    picks,
  };
}
