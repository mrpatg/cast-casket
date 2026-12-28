/**
 * Blog posts: the owner's commentary about movies, shows, people, lists and
 * collections. The facts live on those permanent pages; a post tells a story
 * about them and links back. Made and changed only through the owner API
 * (/api/v1/admin/posts, also driven by /admin/posts), shown at /blog and
 * /blog/{slug}, the home page ("From the blog"), the RSS feed, the sitemap,
 * and as "Written about this" on every page a live post mentions.
 *
 * Posts are Markdown. A line that is only a shortcode embeds a card:
 *   {{movie:603}}  {{tv:1100}}  {{person:31}}  {{list:most-gone}}  {{collection:holiday-classics}}
 * (text after the ref is a caption: {{person:31 Sam Malone}}). Links can
 * point at the same refs, [The Matrix](movie:603), or at site pages
 * (/movie/603-the-matrix); both count as mentions. Raw HTML is shown as text.
 * A body may start with front matter (title, slug, summary, publish, author,
 * note) to fill those fields.
 *
 * The state is worked out from the row on every read, so nothing has to run
 * for a post to go live:
 *   draft      not published (only the owner can preview it)
 *   scheduled  published, publish_at still ahead
 *   live       published and due
 *   archived   archived by hand: still readable at its link (noindex), but
 *              off the blog, the home page, the feed, the sitemap and
 *              "Written about this"
 *
 * The Markdown is rendered once, on save (embeds become <cc-embed> tags), so
 * a page view reads D1 only: titles show their saved tally, people get their
 * status with one batched Wikidata query (like pick lists).
 */
import { and, asc, desc, eq, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { Marked, type Tokens } from 'marked';
import { env } from 'cloudflare:workers';
import { site } from '../config/site';
import { getDb, schema } from '../db';
import { image, tmdb, UpstreamError, type TmdbMovie, type TmdbPerson, type TmdbTv } from './tmdb';
import { moviePath, tvPath } from './titles';
import { personPath } from './person';
import { LISTS, savedTallies, type ListTitle } from './lists';
import { slugify } from './http';
import { edgeCached, readCacheSeconds } from './cache';
import { peopleWithStatus, type PickPerson } from './picks';
import { collectionSummariesBySlug, type CollectionSummary } from './collections';

const { post, postMention, collection, interestDay } = schema;

export type PostState = 'draft' | 'scheduled' | 'live' | 'archived';
export const POST_STATES: PostState[] = ['draft', 'scheduled', 'live', 'archived'];
export type MentionKind = 'movie' | 'tv' | 'person' | 'list' | 'collection';
export const MENTION_KINDS: MentionKind[] = ['movie', 'tv', 'person', 'list', 'collection'];

export interface PostMention {
  kind: MentionKind;
  /** TMDB id (movie, tv, person) or slug (list, collection), as text. */
  ref: string;
  name: string;
  path: string;
  /** Poster, photo or collection image. */
  image: string | null;
  year: number | null;
}

export interface PostCover {
  /** e.g. "movie:603". */
  ref: string;
  small: string;
  large: string;
  /** A backdrop (wide) rather than a portrait photo or poster. */
  wide: boolean;
}

export interface PostSummary {
  slug: string;
  title: string;
  summary: string | null;
  /** e.g. /blog/the-stars-we-lost-in-2026 */
  path: string;
  url: string;
  author: string;
  /** When it went (or goes) live. */
  date: string;
  updatedAt: string;
  readingMinutes: number;
  cover: PostCover | null;
  mentions: PostMention[];
}

export interface Post extends PostSummary {
  state: PostState;
  /**
   * The body as HTML. Embeds are plain links in a <p class="cc-embed">
   * (data-embed="movie:603"); links are absolute.
   */
  html: string;
}

type Row = typeof post.$inferSelect;
type MentionRow = typeof postMention.$inferSelect;

const now = () => Math.floor(Date.now() / 1000);
const iso = (s: number | null) => (s === null ? null : new Date(s * 1000).toISOString());
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const bad = (message: string, status = 400) => new UpstreamError(message, status);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- State ---------- */

export function stateOf(r: Pick<Row, 'published' | 'publishAt' | 'archivedAt'>, t = now()): PostState {
  if (r.archivedAt !== null) return 'archived';
  if (!r.published) return 'draft';
  if (r.publishAt !== null && r.publishAt > t) return 'scheduled';
  return 'live';
}

/** Readable by anyone at its link: live, or archived after being published. */
const isPublic = (r: Row, t = now()) => r.published && (stateOf(r, t) === 'live' || stateOf(r, t) === 'archived');

const liveWhere = (t: number): SQL => and(eq(post.published, true), isNull(post.archivedAt), or(isNull(post.publishAt), lte(post.publishAt, t)))!;
const dateOf = (r: Row) => r.publishAt ?? r.publishedAt ?? r.createdAt;
const dateSql = sql`coalesce(${post.publishAt}, ${post.publishedAt}, ${post.createdAt})`;

/* ---------- Refs and paths ---------- */

const REF = /^(movie|tv|person|list|collection):([a-z0-9]+(?:-[a-z0-9]+)*)$/;

export function parseRef(v: string): { kind: MentionKind; ref: string } | null {
  const m = REF.exec(v.trim().toLowerCase());
  if (!m) return null;
  const kind = m[1] as MentionKind;
  if ((kind === 'movie' || kind === 'tv' || kind === 'person') && !/^[1-9]\d{0,9}$/.test(m[2])) return null;
  return { kind, ref: m[2] };
}

/** The ref a link points at: "movie:603", or a site path such as /movie/603-the-matrix or /tv/1100-x/season/2. */
function refOfHref(href: string): { kind: MentionKind; ref: string } | null {
  const direct = parseRef(href);
  if (direct) return direct;
  let path = href;
  const host = site.url.replace(/^https?:\/\//, '');
  const abs = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(href);
  if (abs) {
    if (abs[1].toLowerCase().replace(/^www\./, '') !== host) return null;
    path = abs[2] ?? '/';
  }
  const m = /^\/(movie|tv|person)\/(\d+)(?:[-/?#]|$)/.exec(path) ?? /^\/(lists|collections)\/([a-z0-9-]+)\/?(?:[?#]|$)/.exec(path);
  if (!m) return null;
  return parseRef(`${m[1] === 'lists' ? 'list' : m[1] === 'collections' ? 'collection' : m[1]}:${m[2]}`);
}

function pathOf(kind: MentionKind, ref: string, name: string): string {
  if (kind === 'movie') return moviePath(Number(ref), name);
  if (kind === 'tv') return tvPath(Number(ref), name);
  if (kind === 'person') return personPath(Number(ref), name);
  if (kind === 'list') return `/lists/${ref}`;
  return `/collections/${ref}`;
}

function mentionOf(m: MentionRow): PostMention {
  const kind = m.kind as MentionKind;
  const img = kind === 'collection' ? m.imagePath : image(m.imagePath, 'w185');
  return { kind, ref: m.ref, name: m.name, path: pathOf(kind, m.ref, m.name), image: img, year: m.year };
}

/* ---------- Front matter ---------- */

const FRONT_KEYS = ['title', 'slug', 'summary', 'publish', 'publishat', 'author', 'note', 'cover'] as const;

/** Splits "---\nkey: value\n---\nbody". Unknown keys (e.g. status) are ignored. */
export function frontMatter(text: string): { fields: Record<string, string>; body: string } {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fields: {}, body: text };
  const fields: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^\s*([A-Za-z]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    if (!(FRONT_KEYS as readonly string[]).includes(key)) continue;
    let value = kv[2];
    if (/^".*"$|^'.*'$/.test(value)) value = value.slice(1, -1).replace(/\\"/g, '"');
    fields[key === 'publishat' ? 'publish' : key] = value;
  }
  return { fields, body: text.slice(m[0].length).replace(/^\s*\n/, '') };
}

/* ---------- Markdown ---------- */

interface EmbedToken {
  type: 'ccEmbed';
  raw: string;
  kind: MentionKind;
  ref: string;
  caption: string;
}

const EMBED_LINE = /^[ \t]*\{\{\s*([a-z]+:[a-z0-9-]+)\s*([^}\n]*?)\s*\}\}[ \t]*(?:\n+|$)/i;

/** One Marked instance per render: names are needed for link paths. */
function markdown(names: Map<string, MentionRow>) {
  const m = new Marked({ gfm: true, breaks: false, async: false });
  m.use({
    extensions: [
      {
        name: 'ccEmbed',
        level: 'block',
        start(src: string) {
          const i = src.search(/(?:^|\n)[ \t]*\{\{/);
          return i < 0 ? undefined : src[i] === '\n' ? i + 1 : i;
        },
        tokenizer(src: string) {
          const hit = EMBED_LINE.exec(src);
          if (!hit) return undefined;
          const ref = parseRef(hit[1]);
          if (!ref) return undefined;
          return { type: 'ccEmbed', raw: hit[0], kind: ref.kind, ref: ref.ref, caption: clean(hit[2], 160) } satisfies EmbedToken;
        },
        renderer(token) {
          const t = token as unknown as EmbedToken;
          return `<cc-embed ref="${t.kind}:${t.ref}"${t.caption ? ` caption="${esc(t.caption)}"` : ''}></cc-embed>\n`;
        },
      },
    ],
    renderer: {
      // No raw HTML: it's shown as text.
      html({ text }: Tokens.HTML | Tokens.Tag) {
        return esc(text);
      },
      // The post title is the page's h1, so the body starts at h2.
      heading({ tokens, depth }: Tokens.Heading) {
        const d = Math.min(6, depth + 1);
        return `<h${d}>${this.parser.parseInline(tokens)}</h${d}>\n`;
      },
      link({ href, title, tokens }: Tokens.Link) {
        const text = this.parser.parseInline(tokens);
        const ref = refOfHref(href);
        if (ref) {
          const known = names.get(`${ref.kind}:${ref.ref}`);
          const path = known ? pathOf(ref.kind, ref.ref, known.name) : null;
          if (path) return `<a href="${esc(path)}" data-mention="${ref.kind}:${ref.ref}">${text}</a>`;
          return text;
        }
        if (!/^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(href)) return text;
        const external = /^https?:\/\//i.test(href);
        return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${external ? ' rel="noopener"' : ''}>${text}</a>`;
      },
      image({ href, title, text }: Tokens.Image) {
        if (!/^https:\/\//i.test(href)) return esc(text);
        return `<img src="${esc(href)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy" />`;
      },
    },
  });
  return m;
}

/** Every ref the body embeds or links to, in order, without repeats. */
export function refsIn(body: string): { kind: MentionKind; ref: string }[] {
  const md = markdown(new Map());
  const tokens = md.lexer(body);
  const out = new Map<string, { kind: MentionKind; ref: string }>();
  md.walkTokens(tokens, (t) => {
    let r: { kind: MentionKind; ref: string } | null = null;
    if ((t as { type: string }).type === 'ccEmbed') r = { kind: (t as unknown as EmbedToken).kind, ref: (t as unknown as EmbedToken).ref };
    else if (t.type === 'link') r = refOfHref((t as Tokens.Link).href);
    if (r && !out.has(`${r.kind}:${r.ref}`)) out.set(`${r.kind}:${r.ref}`, r);
  });
  return [...out.values()];
}

function render(body: string, names: Map<string, MentionRow>): string {
  return markdown(names).parse(body, { async: false }) as string;
}

const wordCount = (body: string) => body.replace(/\{\{[^}]*\}\}/g, ' ').replace(/[#*_>`[\]()!-]/g, ' ').split(/\s+/).filter(Boolean).length;
const minutes = (words: number) => Math.max(1, Math.round(words / 220));

/* ---------- Mentions (looked up on save) ---------- */

async function lookUp(kind: MentionKind, ref: string): Promise<Omit<MentionRow, 'postId' | 'position'>> {
  if (kind === 'list') {
    const l = (LISTS as Record<string, { heading: string; short: string }>)[ref];
    if (!l) throw bad(`There's no list called "${ref}". Lists: ${Object.keys(LISTS).join(', ')}.`);
    return { kind, ref, name: l.short, imagePath: null, backdropPath: null, year: null };
  }
  if (kind === 'collection') {
    const c = await getDb().select({ name: collection.name }).from(collection).where(eq(collection.slug, ref)).get();
    if (!c) throw bad(`There's no collection called "${ref}".`);
    return { kind, ref, name: c.name, imagePath: null, backdropPath: null, year: null };
  }
  const id = Number(ref);
  try {
    if (kind === 'person') {
      const p = await tmdb<TmdbPerson>(`/person/${id}`, { append_to_response: 'external_ids' });
      return { kind, ref, name: p.name, imagePath: p.profile_path ?? null, backdropPath: null, year: null };
    }
    if (kind === 'movie') {
      const m = await tmdb<TmdbMovie>(`/movie/${id}`, { append_to_response: 'credits,external_ids' }, site.cache.title);
      return { kind, ref, name: m.title, imagePath: m.poster_path ?? null, backdropPath: m.backdrop_path ?? null, year: m.release_date ? Number(m.release_date.slice(0, 4)) || null : null };
    }
    const s = await tmdb<TmdbTv>(`/tv/${id}`, { append_to_response: 'aggregate_credits,external_ids' }, site.cache.title);
    return { kind, ref, name: s.name, imagePath: s.poster_path ?? null, backdropPath: s.backdrop_path ?? null, year: s.first_air_date ? Number(s.first_air_date.slice(0, 4)) || null : null };
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) throw bad(`TMDB has no ${kind === 'tv' ? 'show' : kind} ${id}.`);
    throw err;
  }
}

/** Mention rows for these refs, reusing stored ones and looking up only new ones. */
async function resolve(refs: { kind: MentionKind; ref: string }[], existing: MentionRow[], postId: number): Promise<MentionRow[]> {
  if (refs.length > site.posts.maxMentions) throw bad(`A post can mention up to ${site.posts.maxMentions} things (this one has ${refs.length}).`);
  const have = new Map(existing.map((e) => [`${e.kind}:${e.ref}`, e]));
  const fresh = refs.filter((r) => !have.has(`${r.kind}:${r.ref}`));
  const tmdbNew = fresh.filter((r) => r.kind === 'movie' || r.kind === 'tv' || r.kind === 'person').length;
  if (tmdbNew > site.posts.lookupsPerChange) throw bad(`Add at most ${site.posts.lookupsPerChange} new people, movies and shows per save (this one adds ${tmdbNew}).`);
  const found = await Promise.all(fresh.map((r) => lookUp(r.kind, r.ref)));
  const looked = new Map(fresh.map((r, i) => [`${r.kind}:${r.ref}`, found[i]]));
  return refs.map((r, position) => {
    const key = `${r.kind}:${r.ref}`;
    const info = have.get(key) ?? looked.get(key)!;
    return { postId, kind: r.kind, ref: r.ref, name: info.name, imagePath: info.imagePath, backdropPath: info.backdropPath, year: info.year, position };
  });
}

/** The cover: `wanted` if it's among the mentions with an image (else an error when `strict`), or the first backdrop, then the first photo or poster. */
function coverOf(rows: MentionRow[], wanted: string | null, strict = true): { ref: string; path: string } | null {
  if (wanted) {
    const r = rows.find((x) => `${x.kind}:${x.ref}` === wanted);
    const path = r ? r.backdropPath ?? r.imagePath : null;
    if (r && path) return { ref: wanted, path };
    if (strict) throw bad(`cover must be a person, movie or show the post mentions (with an image), e.g. "movie:603".`);
  }
  const wide = rows.find((x) => x.backdropPath);
  if (wide) return { ref: `${wide.kind}:${wide.ref}`, path: wide.backdropPath! };
  const any = rows.find((x) => (x.kind === 'person' || x.kind === 'movie' || x.kind === 'tv') && x.imagePath);
  return any ? { ref: `${any.kind}:${any.ref}`, path: any.imagePath! } : null;
}

function coverFrom(r: Pick<Row, 'coverRef' | 'coverPath'>): PostCover | null {
  if (!r.coverRef || !r.coverPath) return null;
  const wide = r.coverRef.startsWith('movie:') || r.coverRef.startsWith('tv:');
  return wide
    ? { ref: r.coverRef, small: image(r.coverPath, 'w780')!, large: image(r.coverPath, 'w1280')!, wide }
    : { ref: r.coverRef, small: image(r.coverPath, 'w342')!, large: image(r.coverPath, 'h632')!, wide };
}

/* ---------- Reading ---------- */

async function mentionsFor(ids: number[]): Promise<Map<number, MentionRow[]>> {
  const out = new Map<number, MentionRow[]>();
  for (const id of ids) out.set(id, []);
  if (!ids.length) return out;
  const rows = await getDb().select().from(postMention).where(inArray(postMention.postId, ids.slice(0, 90))).orderBy(asc(postMention.position)).all();
  for (const r of rows) out.get(r.postId)?.push(r);
  return out;
}

function summaryOf(r: Row, mentions: MentionRow[]): PostSummary {
  return {
    slug: r.slug,
    title: r.title,
    summary: r.summary,
    path: `/blog/${r.slug}`,
    url: `${site.url}/blog/${r.slug}`,
    author: r.author ?? site.name,
    date: iso(dateOf(r))!,
    updatedAt: iso(r.updatedAt)!,
    readingMinutes: minutes(r.words),
    cover: coverFrom(r),
    mentions: mentions.map(mentionOf),
  };
}

async function summaries(rows: Row[]): Promise<PostSummary[]> {
  const m = await mentionsFor(rows.map((r) => r.id));
  return rows.map((r) => summaryOf(r, m.get(r.id) ?? []));
}

export interface PostPage {
  items: PostSummary[];
  /** The ref asked for with ?about=, if any. */
  about: string | null;
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

/** Live posts, newest first; `about` ("movie:603") keeps those that mention it. */
export async function listPosts(q: { page?: number; limit?: number; about?: string | null } = {}): Promise<PostPage> {
  const limit = Math.min(Math.max(1, Math.floor(q.limit ?? site.posts.perPage)), 100);
  const page = Math.max(1, Math.floor(q.page ?? 1));
  const about = q.about ? parseRef(q.about) : null;
  if (q.about && !about) throw bad('about is a ref such as movie:603, tv:1100, person:31, list:most-gone or collection:holiday-classics.');
  const t = now();
  const where = about
    ? and(liveWhere(t), sql`${post.id} IN (SELECT post_id FROM post_mention WHERE kind = ${about.kind} AND ref = ${about.ref})`)!
    : liveWhere(t);
  const db = getDb();
  const [rows, count] = await Promise.all([
    db.select().from(post).where(where).orderBy(desc(dateSql), desc(post.id)).limit(limit).offset((page - 1) * limit).all(),
    db.select({ n: sql<number>`count(*)` }).from(post).where(where).get(),
  ]);
  const total = Number(count?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return { items: await summaries(rows), about: about ? `${about.kind}:${about.ref}` : null, page, limit, total, totalPages, hasMore: page < totalPages };
}

/** The newest live posts, for the home page. Edge cached; never throws. */
export async function latestPosts(limit = site.posts.homeMax): Promise<PostSummary[]> {
  try {
    return await edgeCached(`posts:latest:${limit}`, readCacheSeconds(), async () => (await listPosts({ limit })).items);
  } catch (err) {
    console.error('latest posts failed', err);
    return [];
  }
}

/** "Written about this": live posts that mention a page's movie, show, person, list or collection. Edge cached; never throws. */
export async function postsAbout(kind: MentionKind, ref: string | number, limit = site.posts.aboutMax): Promise<PostSummary[]> {
  try {
    const key = `${kind}:${String(ref).toLowerCase()}`;
    return await edgeCached(`posts:about:${key}:${limit}`, readCacheSeconds(), async () => {
      // Cheap check first: most pages have no posts.
      const hit = await env.DB.prepare('SELECT 1 FROM post_mention WHERE kind = ? AND ref = ? LIMIT 1').bind(kind, String(ref).toLowerCase()).first();
      if (!hit) return [];
      return (await listPosts({ about: key, limit })).items;
    });
  } catch (err) {
    console.error('posts about failed', err);
    return [];
  }
}

/** Every live post for the sitemap. */
export async function sitemapPosts(): Promise<{ path: string; lastmod: string }[]> {
  const rows = await getDb().select({ slug: post.slug, updatedAt: post.updatedAt }).from(post).where(liveWhere(now())).orderBy(desc(dateSql)).limit(5000).all();
  return rows.map((r) => ({ path: `/blog/${r.slug}`, lastmod: new Date(r.updatedAt * 1000).toISOString().slice(0, 10) }));
}

/** Newest live posts with their HTML, for the RSS feed. */
export async function feedPosts(limit = site.posts.feedMax): Promise<(PostSummary & { html: string })[]> {
  const rows = await getDb().select().from(post).where(liveWhere(now())).orderBy(desc(dateSql), desc(post.id)).limit(limit).all();
  const m = await mentionsFor(rows.map((r) => r.id));
  return rows.map((r) => {
    const mentions = m.get(r.id) ?? [];
    return { ...summaryOf(r, mentions), html: plainHtml(r.html, mentions) };
  });
}

const EMBED_TAG = /<cc-embed ref="([a-z]+:[a-z0-9-]+)"(?: caption="([^"]*)")?><\/cc-embed>\n?/g;

/** The HTML for feeds and the API: embeds become plain links, and links are absolute. */
function plainHtml(html: string, mentions: MentionRow[]): string {
  const byRef = new Map(mentions.map((m) => [`${m.kind}:${m.ref}`, m]));
  return html
    .replace(EMBED_TAG, (_, ref: string, caption?: string) => {
      const m = byRef.get(ref);
      if (!m) return '';
      const label = `${esc(m.name)}${m.year ? ` (${m.year})` : ''}`;
      return `<p class="cc-embed"><a href="${esc(site.url + pathOf(m.kind as MentionKind, m.ref, m.name))}" data-embed="${ref}">${label}</a>${caption ? ` ${caption}` : ''}</p>\n`;
    })
    .replace(/(<a href=")\/(?!\/)/g, `$1${site.url}/`);
}

async function rowBySlug(slug: string): Promise<Row | undefined> {
  return slug ? getDb().select().from(post).where(eq(post.slug, slug.toLowerCase())).get() : undefined;
}

/** One post for the API. Drafts and scheduled posts are 404 unless `preview` (the owner). */
export async function getPost(slug: string, opts: { preview?: boolean } = {}): Promise<Post & { id: number }> {
  const row = await rowBySlug(slug);
  if (!row || (!opts.preview && !isPublic(row))) throw bad('No post with that link.', 404);
  const mentions = (await mentionsFor([row.id])).get(row.id) ?? [];
  return { id: row.id, ...summaryOf(row, mentions), state: stateOf(row), html: plainHtml(row.html, mentions) };
}

/** What an embed card shows on the web page. */
export type Embed =
  | { kind: 'person'; ref: string; caption: string | null; person: PickPerson }
  | { kind: 'movie' | 'tv'; ref: string; caption: string | null; title: ListTitle }
  | { kind: 'list'; ref: string; caption: string | null; name: string; description: string; path: string }
  | { kind: 'collection'; ref: string; caption: string | null; collection: CollectionSummary | null; name: string; path: string };

export type Segment = { html: string } | { embed: Embed };

export interface PostView extends Post {
  id: number;
  /** The body split into HTML and embed cards, in order. */
  segments: Segment[];
  warnings: string[];
}

/**
 * One post for its web page: the body in segments with every embed filled
 * in (people with status, titles with their saved tally). D1 plus at most
 * one Wikidata query. Drafts and scheduled posts are 404 unless `preview`.
 */
export async function postView(slug: string, opts: { preview?: boolean } = {}): Promise<PostView> {
  const row = await rowBySlug(slug);
  if (!row || (!opts.preview && !isPublic(row))) throw bad('No post with that link.', 404);
  const mentions = (await mentionsFor([row.id])).get(row.id) ?? [];
  const warnings: string[] = [];
  return { id: row.id, ...summaryOf(row, mentions), state: stateOf(row), html: plainHtml(row.html, mentions), segments: await segmentsOf(row.html, mentions, warnings), warnings };
}

async function segmentsOf(html: string, mentions: MentionRow[], warnings: string[]): Promise<Segment[]> {
  const byRef = new Map(mentions.map((m) => [`${m.kind}:${m.ref}`, m]));
  const parts: ({ html: string } | { ref: string; caption: string | null })[] = [];
  let last = 0;
  for (const m of html.matchAll(EMBED_TAG)) {
    if (m.index! > last) parts.push({ html: html.slice(last, m.index) });
    parts.push({ ref: m[1], caption: m[2] ? m[2].replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&') : null });
    last = m.index! + m[0].length;
  }
  if (last < html.length) parts.push({ html: html.slice(last) });
  const embedded = [...new Set(parts.filter((p): p is { ref: string; caption: string | null } => 'ref' in p).map((p) => p.ref))].map((r) => byRef.get(r)).filter((m): m is MentionRow => !!m);
  const people = embedded.filter((m) => m.kind === 'person');
  const titles = embedded.filter((m) => m.kind === 'movie' || m.kind === 'tv');
  const colls = embedded.filter((m) => m.kind === 'collection');
  const [status, tallies, collSummaries] = await Promise.all([
    people.length
      ? peopleWithStatus(people.map((m, i) => ({ personId: Number(m.ref), name: m.name, profilePath: m.imagePath, note: null, position: i })), warnings)
      : Promise.resolve([] as PickPerson[]),
    savedTallies(titles.map((m) => `${m.kind}:${m.ref}`)),
    colls.length ? collectionSummariesBySlug(colls.map((m) => m.ref)) : Promise.resolve(new Map<string, CollectionSummary>()),
  ]);
  const personById = new Map(status.map((p) => [String(p.id), p]));
  const lists = LISTS as Record<string, { short: string; description: string }>;
  return parts.flatMap((p): Segment[] => {
    if ('html' in p) return [{ html: p.html }];
    const m = byRef.get(p.ref);
    if (!m) return [];
    const kind = m.kind as MentionKind;
    if (kind === 'person') {
      const person = personById.get(m.ref);
      return person ? [{ embed: { kind, ref: p.ref, caption: p.caption, person } }] : [];
    }
    if (kind === 'movie' || kind === 'tv') {
      const tally = tallies.get(p.ref);
      const title: ListTitle = tally ?? {
        kind, id: Number(m.ref), title: m.name, path: pathOf(kind, m.ref, m.name), year: m.year, endYear: null, poster: image(m.imagePath, 'w185'),
        genres: [], castTotal: 0, alive: 0, dead: 0, unknown: 0, percentDead: null, latestDeath: null, lastSurvivor: null, checkedAt: '',
      };
      return [{ embed: { kind, ref: p.ref, caption: p.caption, title } }];
    }
    if (kind === 'list') {
      const l = lists[m.ref];
      return l ? [{ embed: { kind, ref: p.ref, caption: p.caption, name: l.short, description: l.description, path: `/lists/${m.ref}` } }] : [];
    }
    return [{ embed: { kind: 'collection', ref: p.ref, caption: p.caption, collection: collSummaries.get(m.ref) ?? null, name: m.name, path: `/collections/${m.ref}` } }];
  });
}

/* ---------- Owner ---------- */

export interface AdminPost extends PostSummary {
  id: number;
  state: PostState;
  published: boolean;
  /** Anyone can read it at its link: live, or archived after being published. */
  public: boolean;
  publishAt: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  createdBy: 'token' | 'session';
  note: string | null;
  words: number;
  views: { last7d: number; last30d: number };
  /** Things worth fixing, e.g. "No summary". */
  problems: string[];
}

export interface AdminPostDetail extends AdminPost {
  /** The Markdown as written. */
  body: string;
  /** Rendered, as the API serves it. */
  html: string;
  /** Mentions you can pick as the cover. */
  coverChoices: string[];
}

export interface PostsOverview {
  summary: Record<PostState, number> & { total: number };
  /** Scheduled posts, soonest first. */
  upcoming: { id: number; slug: string; title: string; at: string }[];
  limits: typeof site.posts;
  posts: AdminPost[];
}

async function viewsFor(ids: number[]): Promise<Map<number, { last7d: number; last30d: number }>> {
  const out = new Map<number, { last7d: number; last30d: number }>();
  if (!ids.length) return out;
  const day = (n: number) => new Date(Date.now() - n * 86400 * 1000).toISOString().slice(0, 10);
  const res = await env.DB.prepare(
    `SELECT tmdb_id AS id, SUM(CASE WHEN day >= ?1 THEN views ELSE 0 END) AS w, SUM(views) AS m
       FROM interest_day WHERE kind = 'post' AND day >= ?2 GROUP BY tmdb_id`,
  )
    .bind(day(6), day(29))
    .all<{ id: number; w: number; m: number }>();
  for (const r of res.results ?? []) out.set(Number(r.id), { last7d: Number(r.w ?? 0), last30d: Number(r.m ?? 0) });
  return out;
}

function adminOf(r: Row, mentions: MentionRow[], views: { last7d: number; last30d: number } | undefined, t: number): AdminPost {
  const state = stateOf(r, t);
  const problems: string[] = [];
  if (!r.summary) problems.push('No summary: search results and link previews will have nothing to show.');
  if (!mentions.length) problems.push("Mentions nothing: it won't show on any movie, show or person page.");
  if (!r.coverPath) problems.push('No cover image: embed or link a person, movie or show.');
  if (state === 'draft' && r.publishAt !== null && r.publishAt <= t) problems.push('Its publish date has passed: publishing now dates it today.');
  return {
    id: r.id,
    ...summaryOf(r, mentions),
    state,
    published: r.published,
    public: isPublic(r, t),
    publishAt: iso(r.publishAt),
    publishedAt: iso(r.publishedAt),
    archivedAt: iso(r.archivedAt),
    createdAt: iso(r.createdAt)!,
    createdBy: r.createdBy === 'session' ? 'session' : 'token',
    note: r.note,
    words: r.words,
    views: views ?? { last7d: 0, last30d: 0 },
    problems,
  };
}

/** Everything the owner needs: counts per state, what's scheduled, and every post (newest first within each state). */
export async function postsOverview(): Promise<PostsOverview> {
  const rows = await getDb().select().from(post).orderBy(desc(post.updatedAt)).limit(500).all();
  const ids = rows.map((r) => r.id);
  const [mentions, views] = await Promise.all([mentionsForAll(ids), viewsFor(ids)]);
  const t = now();
  const all = rows.map((r) => adminOf(r, mentions.get(r.id) ?? [], views.get(r.id), t));
  const order: Record<PostState, number> = { scheduled: 0, draft: 1, live: 2, archived: 3 };
  all.sort((a, b) => order[a.state] - order[b.state] || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const summary = { draft: 0, scheduled: 0, live: 0, archived: 0, total: all.length };
  for (const p of all) summary[p.state]++;
  const upcoming = all
    .filter((p) => p.state === 'scheduled')
    .map((p) => ({ id: p.id, slug: p.slug, title: p.title, at: p.date }))
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  return { summary, upcoming, limits: { ...site.posts }, posts: all };
}

/** mentionsFor() for more than 90 posts. */
async function mentionsForAll(ids: number[]): Promise<Map<number, MentionRow[]>> {
  const out = new Map<number, MentionRow[]>();
  for (let i = 0; i < ids.length; i += 90) for (const [k, v] of await mentionsFor(ids.slice(i, i + 90))) out.set(k, v);
  return out;
}

/** Counts per state, for the admin hub and the site report (D1 only). */
export async function postCounts(): Promise<PostsOverview['summary'] & { nextAt: string | null }> {
  const rows = await getDb().select({ published: post.published, publishAt: post.publishAt, archivedAt: post.archivedAt }).from(post).limit(5000).all();
  const t = now();
  const summary = { draft: 0, scheduled: 0, live: 0, archived: 0, total: rows.length };
  let next: number | null = null;
  for (const r of rows) {
    const s = stateOf(r, t);
    summary[s]++;
    if (s === 'scheduled' && (next === null || r.publishAt! < next)) next = r.publishAt;
  }
  return { ...summary, nextAt: iso(next) };
}

async function rowById(id: number): Promise<Row> {
  const row = Number.isSafeInteger(id) && id > 0 ? await getDb().select().from(post).where(eq(post.id, id)).get() : undefined;
  if (!row) throw bad('No such post.', 404);
  return row;
}

export async function adminPost(id: number): Promise<AdminPostDetail> {
  const row = await rowById(id);
  const [mentions, views] = await Promise.all([mentionsFor([id]), viewsFor([id])]);
  const m = mentions.get(id) ?? [];
  return {
    ...adminOf(row, m, views.get(id), now()),
    body: row.body,
    html: plainHtml(row.html, m),
    coverChoices: m.filter((x) => x.backdropPath || ((x.kind === 'person' || x.kind === 'movie' || x.kind === 'tv') && x.imagePath)).map((x) => `${x.kind}:${x.ref}`),
  };
}

/** Unix seconds from an ISO date/time or unix seconds; null clears it. Throws on anything else. */
function parseWhen(v: unknown, field: string): number | null {
  if (v === null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return Math.floor(v > 1e12 ? v / 1000 : v);
  if (typeof v === 'string') {
    const s = v.trim();
    const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  throw bad(`${field} must be an ISO date or time (e.g. 2026-12-31 or 2026-12-31T14:00:00Z), or null.`);
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function freeSlug(base: string): Promise<string> {
  const root = (base || 'post').slice(0, 80).replace(/-+$/, '');
  const db = getDb();
  for (let n = 1; n < 50; n++) {
    const slug = n === 1 ? root : `${root}-${n}`;
    if (!(await db.select({ id: post.id }).from(post).where(eq(post.slug, slug)).get())) return slug;
  }
  throw bad('Pick another slug: that one is taken.', 409);
}

async function slugFree(slug: string, exceptId?: number): Promise<string> {
  const hit = await getDb().select({ id: post.id }).from(post).where(eq(post.slug, slug)).get();
  if (hit && hit.id !== exceptId) throw bad(`The slug "${slug}" is taken.`, 409);
  return slug;
}

interface Fields {
  title?: string;
  slug?: string;
  summary?: string | null;
  body?: string;
  cover?: string | null;
  author?: string | null;
  note?: string | null;
  publishAt?: number | null;
}

/**
 * Reads the fields of a create or change. A body that starts with front
 * matter fills title, slug, summary, publish(At), author, note and cover
 * when they aren't sent on their own.
 */
function readFields(input: Record<string, unknown>): Fields {
  const f: Fields = {};
  let given: Record<string, unknown> = { ...input };
  if (input.body !== undefined) {
    if (typeof input.body !== 'string') throw bad('body is the post in Markdown (a string).');
    const fm = frontMatter(input.body);
    given = {
      ...(fm.fields.title !== undefined ? { title: fm.fields.title } : {}),
      ...(fm.fields.slug !== undefined ? { slug: fm.fields.slug } : {}),
      ...(fm.fields.summary !== undefined ? { summary: fm.fields.summary } : {}),
      ...(fm.fields.publish !== undefined ? { publishAt: fm.fields.publish } : {}),
      ...(fm.fields.author !== undefined ? { author: fm.fields.author } : {}),
      ...(fm.fields.note !== undefined ? { note: fm.fields.note } : {}),
      ...(fm.fields.cover !== undefined ? { cover: fm.fields.cover } : {}),
      ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
      body: fm.body,
    };
    if (fm.body.length > site.posts.maxBodyChars) throw bad(`A post is at most ${site.posts.maxBodyChars} characters.`);
    f.body = fm.body.replace(/\r\n/g, '\n');
  }
  if (given.title !== undefined) {
    f.title = clean(given.title, 140);
    if (!f.title) throw bad('Give the post a title.');
  }
  if (given.slug !== undefined && given.slug !== null && given.slug !== '') {
    const slug = String(given.slug).trim().toLowerCase();
    if (!SLUG.test(slug) || slug.length > 90) throw bad('A slug is lowercase letters, digits and hyphens (up to 90), e.g. stars-we-lost-in-2026.');
    f.slug = slug;
  }
  if (given.summary !== undefined) f.summary = clean(given.summary, 320) || null;
  if (given.author !== undefined) f.author = clean(given.author, 80) || null;
  if (given.note !== undefined) f.note = typeof given.note === 'string' ? given.note.trim().slice(0, 2000) || null : given.note === null ? null : (() => { throw bad('note is text or null.'); })();
  if (given.cover !== undefined) {
    if (given.cover === null || given.cover === '') f.cover = null;
    else {
      const r = typeof given.cover === 'string' ? parseRef(given.cover) : null;
      if (!r || r.kind === 'list' || r.kind === 'collection') throw bad('cover is a ref such as movie:603 or person:31, or null for the first one with an image.');
      f.cover = `${r.kind}:${r.ref}`;
    }
  }
  if (given.publishAt !== undefined) f.publishAt = parseWhen(given.publishAt, 'publishAt');
  return f;
}

/** Renders a body without saving it: what the editor's preview and a dashboard check show. Looks up new mentions on TMDB. */
export async function previewPost(input: Record<string, unknown>, postId?: number): Promise<{ title: string | null; summary: string | null; html: string; mentions: PostMention[]; cover: PostCover | null; words: number; readingMinutes: number }> {
  const f = readFields({ ...input, body: typeof input.body === 'string' ? input.body : '' });
  const body = f.body ?? '';
  const existing = postId ? await getDb().select().from(postMention).where(eq(postMention.postId, postId)).all() : [];
  const rows = await resolve(refsIn(body), existing, postId ?? 0);
  const names = new Map(rows.map((r) => [`${r.kind}:${r.ref}`, r]));
  const cover = coverOf(rows, f.cover ?? null);
  const words = wordCount(body);
  return {
    title: f.title ?? null,
    summary: f.summary ?? null,
    html: plainHtml(render(body, names), rows),
    mentions: rows.map(mentionOf),
    cover: cover ? coverFrom({ coverRef: cover.ref, coverPath: cover.path }) : null,
    words,
    readingMinutes: minutes(words),
  };
}

async function writeMentions(postId: number, rows: MentionRow[], set: Partial<Row>): Promise<void> {
  const db = getDb();
  const writes = [
    db.delete(postMention).where(eq(postMention.postId, postId)),
    ...chunk(rows.map((r) => ({ ...r, postId })), 8).map((part) => db.insert(postMention).values(part)),
    db.update(post).set(set).where(eq(post.id, postId)),
  ];
  await db.batch(writes as unknown as Parameters<typeof db.batch>[0]);
}

const chunk = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Renders a body: HTML, words, mention rows and the cover. */
async function build(postId: number, body: string, cover: string | null, existing: MentionRow[], strictCover = true) {
  const rows = await resolve(refsIn(body), existing, postId);
  const names = new Map(rows.map((r) => [`${r.kind}:${r.ref}`, r]));
  // A cover kept from before falls back quietly when the new body no longer mentions it.
  const c = coverOf(rows, cover, strictCover);
  return { rows, html: render(body, names), words: wordCount(body), coverRef: c?.ref ?? null, coverPath: c?.path ?? null };
}

/** Creates a post: a draft unless "publish": true (then live, or scheduled when publishAt is ahead). */
export async function createPost(input: Record<string, unknown>, by: 'token' | 'session'): Promise<AdminPostDetail> {
  const f = readFields(input);
  if (!f.title) throw bad('Give the post a title (or a "title:" line in its front matter).');
  if (f.body === undefined || !f.body.trim()) throw bad('Write the post: "body" is Markdown.');
  if (input.publish !== undefined && typeof input.publish !== 'boolean') throw bad('publish is true or false.');
  const publish = input.publish === true;
  const slug = f.slug ? await slugFree(f.slug) : await freeSlug(slugify(f.title));
  // Look everything up before writing, so a bad mention leaves nothing behind.
  const b = await build(0, f.body, f.cover ?? null, []);
  const t = now();
  const publishAt = publish && f.publishAt !== undefined && f.publishAt !== null && f.publishAt <= t ? null : (f.publishAt ?? null);
  const created = await getDb()
    .insert(post)
    .values({
      slug,
      title: f.title,
      summary: f.summary ?? null,
      body: f.body,
      html: b.html,
      words: b.words,
      coverRef: f.cover ? f.cover : null,
      coverPath: null,
      author: f.author ?? null,
      note: f.note ?? null,
      published: publish,
      publishAt,
      archivedAt: null,
      createdBy: by,
      createdAt: t,
      updatedAt: t,
      publishedAt: publish ? t : null,
    })
    .returning({ id: post.id })
    .get();
  await writeMentions(created.id, b.rows, { coverRef: b.coverRef, coverPath: b.coverPath, updatedAt: t });
  // Keep the chosen cover (null means "first with an image").
  if (!f.cover) await getDb().update(post).set({ coverRef: b.coverRef }).where(eq(post.id, created.id)).run();
  return adminPost(created.id);
}

export const POST_ACTIONS = ['publish', 'unpublish', 'archive', 'unarchive'] as const;

/**
 * Changes fields and/or runs an action: publish (scheduled or live by
 * publishAt; a publishAt already past means now), unpublish (back to draft),
 * archive, unarchive. A new "body" is rendered and its mentions looked up.
 */
export async function updatePost(id: number, input: Record<string, unknown>): Promise<AdminPostDetail> {
  const row = await rowById(id);
  const f = readFields(input);
  const action = input.action;
  if (action !== undefined && !POST_ACTIONS.includes(action as (typeof POST_ACTIONS)[number])) throw bad(`action is one of ${POST_ACTIONS.join(', ')}.`);
  if (!Object.keys(f).length && action === undefined) throw bad('Nothing to change.');
  const t = now();
  const set: Partial<Row> = { updatedAt: t };
  if (f.title !== undefined) set.title = f.title;
  if (f.slug !== undefined && f.slug !== row.slug) set.slug = await slugFree(f.slug, id);
  if (f.summary !== undefined) set.summary = f.summary;
  if (f.author !== undefined) set.author = f.author;
  if (f.note !== undefined) set.note = f.note;
  if (f.publishAt !== undefined) set.publishAt = f.publishAt;
  if (f.body !== undefined && !f.body.trim()) throw bad("body can't be empty.");
  if (action === 'publish') {
    set.published = true;
    set.publishedAt = row.publishedAt ?? t;
    const at = set.publishAt !== undefined ? set.publishAt : row.publishAt;
    if (at !== null && at <= t && !row.published) set.publishAt = null;
  } else if (action === 'unpublish') set.published = false;
  else if (action === 'archive') set.archivedAt = row.archivedAt ?? t;
  else if (action === 'unarchive') set.archivedAt = null;
  if (f.body !== undefined || f.cover !== undefined) {
    const body = f.body ?? row.body;
    const existing = await getDb().select().from(postMention).where(eq(postMention.postId, id)).all();
    const b = await build(id, body, f.cover !== undefined ? f.cover : row.coverRef, existing, f.cover !== undefined);
    set.body = body;
    set.html = b.html;
    set.words = b.words;
    set.coverRef = b.coverRef;
    set.coverPath = b.coverPath;
    await writeMentions(id, b.rows, set);
  } else {
    await getDb().update(post).set(set).where(eq(post.id, id)).run();
  }
  return adminPost(id);
}

export async function deletePost(id: number): Promise<{ deleted: true; id: number; slug: string }> {
  const row = await rowById(id);
  const db = getDb();
  await db.batch([
    db.delete(postMention).where(eq(postMention.postId, id)),
    db.delete(post).where(eq(post.id, id)),
    db.delete(interestDay).where(and(eq(interestDay.kind, 'post'), eq(interestDay.tmdbId, id))),
  ]);
  return { deleted: true, id, slug: row.slug };
}
