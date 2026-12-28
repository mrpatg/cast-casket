/**
 * Plain-text (Markdown) versions of title and person pages for AI crawlers
 * and agents: the same facts as the page in a couple of KB, with no images,
 * scripts or styles. Served at the page's own URL to known AI user agents (or
 * when Markdown is asked for in Accept), and to anyone at the URL plus ".md".
 * They use the same lookups as the pages (edge-cached TMDB, D1 people), and
 * skip what only the page draws: where to watch, the filmography browser.
 */
import { site } from '../config/site';
import { formatDate, onDate } from './format';
import { personPage, type PersonPage } from './person';
import { answer } from './seo';
import { episodePage, moviePage, seasonPage, tvPage, type CastMember, type TitlePage } from './titles';
import { throughYearsText } from './through-years';

/** AI crawlers and agents that read pages as text. Search engines (Googlebot, Bingbot) and link previewers get the normal page. */
export const AI_AGENT =
  /GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai|PerplexityBot|Perplexity-User|CCBot|Bytespider|Amazonbot|meta-externalagent|meta-externalfetcher|cohere-ai|cohere-training-data-crawler|DuckAssistBot|YouBot|Diffbot|MistralAI-User|AI2Bot|Ai2Bot-Dolma|Google-CloudVertexBot|PanguBot|Timpibot|ImagesiftBot|omgili|webzio-extended|Kangaroo Bot|TikTokSpider|iaskspider/i;

/** At most this many cast lines; the rest of the dead are named in one line, also capped. */
const CAST_LINES = 30;
const MORE_DEAD = 30;

/** Title and person page paths, with an optional ".md". */
const PAGE = /^\/(movie|person)\/(\d+)(?:-[^/]*)?$|^\/tv\/(\d+)(?:-[^/]*)?(?:\/season\/(\d+)(?:\/episode\/(\d+))?)?$/;

export type TextTarget = { kind: 'movie'; id: number } | { kind: 'person'; id: number } | { kind: 'tv'; id: number; season: number | null; episode: number | null };

/** What a path asks for, and whether it ended in ".md"; null for pages without a text version. */
export function textTarget(pathname: string): { target: TextTarget; explicit: boolean } | null {
  let path = pathname;
  const explicit = path.endsWith('.md');
  if (explicit) path = path.slice(0, -3);
  const m = PAGE.exec(path);
  if (!m) return null;
  if (m[1]) return { target: { kind: m[1] === 'movie' ? 'movie' : 'person', id: Number(m[2]) }, explicit };
  return { target: { kind: 'tv', id: Number(m[3]), season: m[4] === undefined ? null : Number(m[4]), episode: m[5] === undefined ? null : Number(m[5]) }, explicit };
}

/** Known AI agent, or a client that prefers Markdown to HTML. */
export function wantsText(request: Request): boolean {
  if (AI_AGENT.test(request.headers.get('user-agent') ?? '')) return true;
  const accept = request.headers.get('accept') ?? '';
  if (!accept.includes('text/markdown')) return false;
  const html = accept.indexOf('text/html');
  return html === -1 || accept.indexOf('text/markdown') < html;
}

const date = (d: string | null, p: 'day' | 'month' | 'year' | null = 'day') => (d ? formatDate(d, p ?? 'day') : '');
const url = (path: string) => `${site.url}${path}`;
/** Keeps page text from breaking the Markdown (names in links, table-like pipes). */
const esc = (s: string) => s.replace(/[\[\]\\|*_`<>]/g, (c) => `\\${c}`).replace(/\s+/g, ' ').trim();

function castLine(c: CastMember): string {
  const role = c.character ? ` as ${esc(c.character)}` : '';
  const eps = c.episodeCount ? `, ${c.episodeCount} ep.` : '';
  const approx = c.ageApproximate ? '~' : '';
  const status =
    c.status === 'dead'
      ? `died ${c.died ? date(c.died, c.diedPrecision) : '(date unknown)'}${c.age !== null ? ` at ${approx}${c.age}` : ''}`
      : c.status === 'alive'
        ? `alive, ${approx}${c.age}`
        : 'unknown';
  return `- [${esc(c.name)}](${url(`/person/${c.id}`)})${role}${eps}: ${status}`;
}

export function titleText(p: TitlePage): string {
  const name = p.subtitle ? `${p.title}: ${p.subtitle}` : p.title;
  const s = p.stats;
  const facts = [
    p.years?.start ? `Years: ${p.years.start}${p.years.running ? '–present' : p.years.end && p.years.end !== p.years.start ? `–${p.years.end}` : ''}` : p.released ? `Released: ${date(p.released)}` : '',
    p.genres.length ? `Genres: ${p.genres.join(', ')}` : '',
    p.seasonCount ? `Seasons: ${p.seasonCount}` : '',
    p.episodeCount ? `Episodes: ${p.episodeCount}` : '',
    p.runtimeMinutes ? `Runtime: ${p.runtimeMinutes} min` : '',
    `Cast: ${s.total} (${s.alive} alive, ${s.dead} dead, ${s.unknown} unknown${s.percentDead !== null ? `; ${s.percentDead}% of those with records have died` : ''})`,
    p.mainCastStats && p.mainCastStats.percentDead !== null ? `Main cast: ${p.mainCastStats.alive} alive, ${p.mainCastStats.dead} dead` : '',
    p.show ? `Show: [${esc(p.show.title)}](${url(p.show.path)})` : '',
  ].filter(Boolean);
  const shown = p.cast.slice(0, CAST_LINES);
  const moreDead = p.cast.slice(CAST_LINES).filter((c) => c.status === 'dead');
  const lines = [
    `# ${esc(name)} cast: who's still alive?`,
    '',
    answer(p),
    '',
    ...facts.map((f) => `- ${f}`),
    '',
    p.overview ? `${esc(p.overview)}\n` : '',
    p.throughYears ? `## The cast through the years\n\n${throughYearsText(p.throughYears, p).map(esc).join(' ')}\n` : '',
    `## Cast (top ${shown.length} of ${p.castTotal})`,
    '',
    ...shown.map(castLine),
    moreDead.length
      ? `\nAlso died: ${moreDead.slice(0, MORE_DEAD).map((c) => `${esc(c.name)} (${c.died ? date(c.died, c.diedPrecision) : 'date unknown'})`).join(', ')}${moreDead.length > MORE_DEAD ? `, and ${moreDead.length - MORE_DEAD} more` : ''}.`
      : '',
    p.seasons.length ? `\n## Seasons\n\n${p.seasons.map((x) => `- [${esc(x.name)}](${url(x.path)}): ${x.episodeCount} episodes`).join('\n')}` : '',
    '',
    `Full page with photos and the whole cast: ${url(p.path)}`,
    [p.links.wikipedia, p.links.imdb].filter(Boolean).length ? `More: ${[p.links.wikipedia, p.links.imdb].filter(Boolean).join(' · ')}` : '',
    `Checked ${date(p.checkedAt.slice(0, 10))}. Alive or dead comes from Wikidata, with TMDB as a backup; cast data from TMDB.`,
  ];
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim() + '\n';
}

export function personText(p: PersonPage): string {
  const approx = p.ageApproximate ? 'about ' : '';
  const answerText =
    p.status === 'dead'
      ? `No. ${p.name} ${p.died ? `died ${onDate(p.died, p.diedPrecision)}` : 'has died (date unknown)'}${p.age !== null ? ` at the age of ${approx}${p.age}` : ''}.`
      : p.status === 'alive'
        ? `Yes. ${p.name} is alive and ${approx}${p.age} years old.`
        : `We couldn't find a record either way for ${p.name}.`;
  const bio = p.biography.length > 700 ? `${p.biography.slice(0, 700).replace(/\s+\S*$/, '')}…` : p.biography;
  const lines = [
    `# Is ${esc(p.name)} still alive?`,
    '',
    esc(answerText),
    '',
    p.born ? `- Born: ${date(p.born, p.bornPrecision)}` : '',
    p.died ? `- Died: ${date(p.died, p.diedPrecision)}` : '',
    `- Credits: ${p.creditCount} movies and shows`,
    '',
    bio ? `${esc(bio)}\n` : '',
    p.knownFor.length ? `## Known for\n\n${p.knownFor.slice(0, 12).map((c) => `- [${esc(c.title)}](${url(c.path)})${c.year ? ` (${c.year}${c.kind === 'tv' ? ', TV' : ''})` : ''}${c.character ? ` as ${esc(c.character)}` : ''}`).join('\n')}\n` : '',
    `Full page: ${url(p.path)}`,
    [p.links.wikipedia, p.links.imdb].filter(Boolean).length ? `More: ${[p.links.wikipedia, p.links.imdb].filter(Boolean).join(' · ')}` : '',
  ];
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim() + '\n';
}

/** Looks up the page and writes its text, with its canonical path. Throws like the page lookups do. */
export async function pageText(t: TextTarget): Promise<{ text: string; path: string }> {
  if (t.kind === 'person') {
    const p = await personPage(t.id, false);
    return { text: personText(p), path: p.path };
  }
  if (t.kind === 'movie') return pageOf(await moviePage(t.id, undefined, false));
  const p =
    t.season === null
        ? await tvPage(t.id, undefined, false)
        : t.episode === null
          ? await seasonPage(t.id, t.season, undefined, false)
          : await episodePage(t.id, t.season, t.episode, undefined, false);
  return pageOf(p);
}

const pageOf = (p: TitlePage) => ({ text: titleText(p), path: p.path });
