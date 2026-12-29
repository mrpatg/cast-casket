/**
 * Search-engine text and structured data for title pages: titles that match
 * how people search ("Cheers cast: who's still alive?"), a one-paragraph
 * answer, and schema.org JSON-LD with each actor's birth and death dates.
 */
import { site } from '../config/site';
import { onDate } from './format';
import type { TitlePage } from './titles';

function years(p: TitlePage): string {
  if (p.years?.start) return p.years.running ? `${p.years.start}–` : p.years.end && p.years.end !== p.years.start ? `${p.years.start}–${p.years.end}` : String(p.years.start);
  return p.released ? p.released.slice(0, 4) : '';
}

/** Full <title>. */
export function seoTitle(p: TitlePage): string {
  if (p.kind === 'season' || p.kind === 'episode') return `${p.title} ${p.subtitle} cast: who's still alive? · ${site.name}`;
  const y = years(p);
  return `${p.title}${y ? ` (${y})` : ''} cast: who's still alive? · ${site.name}`;
}

/**
 * Pages with no birth or death record for anyone say nothing TMDB doesn't, so they're
 * noindex. Only after a full lookup: when a source didn't answer (a warning), the page
 * may just be missing its records for now, and must not drop out of search for it.
 */
export const noLifeRecords = (p: { warnings: string[] } & ({ stats: { percentDead: number | null } } | { status: string; born: string | null })) =>
  !p.warnings.length && ('stats' in p ? p.stats.percentDead === null : p.status === 'unknown' && !p.born);

/** A plain-language answer, used as the meta description and shown on the page. */
export function answer(p: TitlePage): string {
  const name = p.subtitle ? `${p.title} ${p.subtitle}` : p.title;
  const s = p.stats;
  if (s.percentDead === null) return `We couldn't find birth or death records for the cast of ${name} yet.`;
  const parts = [
    s.dead === 0
      ? `All ${s.alive} cast members of ${name} with records are still alive.`
      : s.alive === 0
        ? `All ${s.dead} cast members of ${name} with records have died.`
        : `${s.alive} of the ${s.alive + s.dead} cast members of ${name} with records are still alive, and ${s.dead} have died (${s.percentDead}%).`,
  ];
  if (p.lastSurvivor) parts.push(`${p.lastSurvivor.name} is the last surviving ${p.lastSurvivor.scope === 'main' ? 'member of the main cast' : 'cast member'}.`);
  if (p.latestDeath) parts.push(`The most recent death was ${p.latestDeath.name} ${onDate(p.latestDeath.died, p.latestDeath.diedPrecision)}${p.latestDeath.age !== null ? `, aged ${p.latestDeath.age}` : ''}.`);
  return parts.join(' ');
}

/** schema.org JSON-LD: the movie, series, season or episode, its cast with life dates, and breadcrumbs. */
export function jsonLd(p: TitlePage): object[] {
  const url = `${site.url}${p.path}`;
  const type = { movie: 'Movie', tv: 'TVSeries', season: 'TVSeason', episode: 'TVEpisode' }[p.kind];
  const actors = p.cast.slice(0, 40).map((c) => ({
    '@type': 'Person',
    name: c.name,
    ...(c.born && c.bornPrecision === 'day' ? { birthDate: c.born } : {}),
    ...(c.died && c.diedPrecision === 'day' ? { deathDate: c.died } : {}),
    ...(c.photo ? { image: c.photo.small } : {}),
    sameAs: [c.links.wikipedia, c.links.imdb, c.links.tmdb].filter(Boolean),
  }));
  const work: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': type,
    name: p.subtitle && p.kind === 'episode' ? p.subtitle.replace(/^S\d+ E\d+ · /, '') : p.subtitle ?? p.title,
    url,
    description: answer(p),
    dateModified: p.checkedAt,
    ...(p.poster ? { image: p.poster } : {}),
    ...(p.released ? { datePublished: p.released } : {}),
    ...(p.genres.length ? { genre: p.genres } : {}),
    sameAs: [p.links.wikipedia, p.links.imdb, p.links.tmdb].filter(Boolean),
    actor: actors,
  };
  if (p.kind === 'tv' && p.episodeCount) work.numberOfEpisodes = p.episodeCount;
  if (p.kind === 'tv' && p.seasonCount) work.numberOfSeasons = p.seasonCount;
  if (p.show) work.partOfSeries = { '@type': 'TVSeries', name: p.show.title, url: `${site.url}${p.show.path}` };
  if (p.kind === 'season' && p.seasonNumber !== null) work.seasonNumber = p.seasonNumber;
  if (p.kind === 'episode') Object.assign(work, { episodeNumber: p.episodeNumber, partOfSeason: { '@type': 'TVSeason', seasonNumber: p.seasonNumber } });

  const crumbs = [{ name: site.name, url: site.url }];
  if (p.show) crumbs.push({ name: p.show.title, url: `${site.url}${p.show.path}` });
  if (p.kind === 'episode' && p.show) crumbs.push({ name: `Season ${p.seasonNumber}`, url: `${site.url}${p.show.path}/season/${p.seasonNumber}` });
  crumbs.push({ name: p.subtitle ?? p.title, url });
  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })),
  };
  return [work, breadcrumbs];
}

/** JSON for a <script type="application/ld+json">, safe against "</script>" in names. */
export const ldScript = (data: object) => JSON.stringify(data).replace(/</g, '\\u003c');
