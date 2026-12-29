/**
 * The API contract as OpenAPI 3.1: the machine-readable twin of docs/api.md.
 * Served at /openapi.json (public) and /openapi-admin.json (owner only), and
 * rendered as the /api docs page. Hand-written on purpose (no generator, no
 * dependency): keep it in step with the routes and the shapes in
 * src/lib/titles.ts and friends. tests/openapi.spec.ts fails when a route in
 * src/pages/api/v1 is missing here, and checks live responses against these
 * schemas (unknown fields fail too), so drift shows up in CI.
 */
import { site } from '../config/site';
import { LISTS } from './lists';
import { GENRES } from '../config/genres';
import { CREDIT_SORTS } from './person';
import { AGE_GROUPS, YEAR_SORTS } from './years';
import { REPORT_KINDS, REPORT_PROBLEMS, REPORT_STATUSES } from './reports';

type Schema = Record<string, unknown>;

/* ---------- Schema helpers ---------- */

const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const str = (description?: string, extra: Schema = {}): Schema => ({ type: 'string', ...(description ? { description } : {}), ...extra });
const int = (description?: string, extra: Schema = {}): Schema => ({ type: 'integer', ...(description ? { description } : {}), ...extra });
const num = (description?: string): Schema => ({ type: 'number', ...(description ? { description } : {}) });
const bool = (description?: string): Schema => ({ type: 'boolean', ...(description ? { description } : {}) });
const arr = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) });
const oneOf = (values: string[], description?: string): Schema => ({ type: 'string', enum: values, ...(description ? { description } : {}) });
const map = (values: Schema, description?: string): Schema => ({ type: 'object', additionalProperties: values, ...(description ? { description } : {}) });

/** Allows null: widens `type`, or wraps a $ref in oneOf. */
function nullable(s: Schema, description?: string): Schema {
  const d = description ?? (s.description as string | undefined);
  if (s.$ref) return { oneOf: [s, { type: 'null' }], ...(d ? { description: d } : {}) };
  const out: Schema = { ...s, type: [s.type, 'null'] };
  if (Array.isArray(s.enum)) out.enum = [...s.enum, null];
  if (d) out.description = d;
  return out;
}

/** An object; every property is required unless listed in `optional`. */
function obj(properties: Record<string, Schema>, opts: { optional?: string[]; description?: string } = {}): Schema {
  const optional = new Set(opts.optional ?? []);
  return {
    type: 'object',
    ...(opts.description ? { description: opts.description } : {}),
    properties,
    required: Object.keys(properties).filter((k) => !optional.has(k)),
  };
}

const date = (description?: string) => str(description, { format: 'date' });
const dateTime = (description?: string) => str(description, { format: 'date-time' });
const url = (description?: string) => str(description, { format: 'uri' });
const tmdbId = (description = 'TMDB id.') => int(description, { minimum: 1 });
const precision = (what: string) => nullable(oneOf(['day', 'month', 'year']), `How exact the ${what} date is. A year-only date is sent as YYYY-01-01.`);
const tone = oneOf(['alive', 'dead', 'mixed', 'unknown'], 'Tone for coloring.');
const json = (schema: Schema, example?: unknown) => ({ 'application/json': { schema, ...(example !== undefined ? { example } : {}) } });
const ok = (schema: Schema, description = 'OK', example?: unknown) => ({ description, content: json(schema, example) });
const err = (description: string) => ({ description, content: json(ref('Error')) });

/* ---------- Shared parameters and errors ---------- */

const pathParam = (name: string, description: string, schema: Schema = { type: 'integer', minimum: 1 }) => ({ name, in: 'path', required: true, description, schema });
const query = (name: string, description: string, schema: Schema, required = false) => ({ name, in: 'query', required, description, schema });
const region = query('region', 'Two-letter country code for `watch` (where to watch). Default US.', { type: 'string', pattern: '^[A-Za-z]{2}$', default: 'US', example: 'GB' });

const pageParams = (defaultLimit: number) => [
  query('page', 'Page, from 1.', { type: 'integer', minimum: 1, default: 1 }),
  query('limit', 'Items per page.', { type: 'integer', minimum: 1, maximum: 100, default: defaultLimit }),
];
const titleFilterParams = [
  query('genre', 'Genre slug (see /api/v1/genres).', oneOf(GENRES.map((g) => g.slug))),
  query('kind', 'Only movies or only shows.', oneOf(['movie', 'tv'])),
  query('deadMin', 'Lowest share of the cast dead, 0–100 (the alive share is the rest). Titles with no records are left out when set.', { type: 'integer', minimum: 0, maximum: 100 }),
  query('deadMax', 'Highest share of the cast dead, 0–100.', { type: 'integer', minimum: 0, maximum: 100 }),
  query('yearMin', 'Earliest year (first year for shows).', { type: 'integer', minimum: 1870, maximum: 2100 }),
  query('yearMax', 'Latest year (first year for shows).', { type: 'integer', minimum: 1870, maximum: 2100 }),
];

const lookupErrors = {
  '404': err('Not found (unknown id, or TMDB has no such title).'),
  '429': err('Too many lookups: 120 a minute per IP.'),
  '502': err('TMDB could not be reached.'),
  '503': err('The TMDB key is missing or rejected.'),
};
const meErrors = {
  '401': err('Sign in first (no or expired session).'),
  '503': err('Accounts are switched off on this server.'),
};
const changeErrors = {
  ...meErrors,
  '400': err('Bad input (the message says what to fix), or the body is not valid JSON.'),
  '415': err('Changes must send `content-type: application/json`.'),
};
const signedIn = [{ bearerAuth: [] }, { cookieAuth: [] }];
const optionalSession = [{}, { bearerAuth: [] }, { cookieAuth: [] }];
const body = (schema: Schema, example?: unknown) => ({ required: true, content: json(schema, example) });

/* ---------- Schemas ---------- */

const photo = nullable(
  obj({ small: url('185px wide.'), large: url('632px tall.'), source: oneOf(['tmdb', 'wikimedia']) }),
  'Best photo: TMDB profile, else Wikimedia Commons. Null when there is none.',
);
const life = {
  status: ref('LifeStatus'),
  born: nullable(date()),
  died: nullable(date()),
  age: nullable(int('Age today, or age at death.')),
  ageApproximate: bool('True when a date is only known to the month or year, so the age may be off by one.'),
  bornPrecision: precision('birth'),
  diedPrecision: precision('death'),
};
const statsLite = obj({ total: int(), alive: int(), dead: int(), unknown: int(), percentDead: nullable(int()), tone });
const genreSlugs = arr(oneOf(GENRES.map((g) => g.slug)), 'Genre slugs (see /api/v1/genres).');
const pageFields = {
  page: int('This page, from 1.'),
  limit: int('Items per page.'),
  total: int('Items matching the filters, across all pages.'),
  totalPages: int(),
  hasMore: bool('True when there is a next page.'),
};
const pickListSummary = { id: str('List id (used in /picks/{id}).'), name: str(), count: int('People on the list.'), path: str('e.g. /picks/abc123'), updatedAt: dateTime() };

const collectionSummaryProps: Record<string, Schema> = {
    slug: str('Used in /collections/{slug}.'),
    name: str(),
    description: nullable(str()),
    path: str('e.g. /collections/holiday-classics'),
    url: url(),
    state: ref('CollectionState'),
    featured: bool('Pinned to the home page while live.'),
    startsAt: nullable(dateTime('When it goes (or went) live; null: when published.')),
    endsAt: nullable(dateTime('When it moves (or moved) to the archive; null: never.')),
    counts: obj({ people: int(), movies: int(), shows: int(), total: int() }),
    images: arr(url(), 'Up to four photos and posters, for a card.'),
    updatedAt: dateTime(),
};

const mentionKind = oneOf(['movie', 'tv', 'person', 'list', 'collection']);
const postSummaryProps: Record<string, Schema> = {
  slug: str('Used in /blog/{slug}.'),
  title: str(),
  summary: nullable(str('One or two sentences: under the title, on cards, the meta description.')),
  path: str('e.g. /blog/the-stars-we-lost-in-2026'),
  url: url(),
  author: str('Byline (the site name unless set).'),
  date: dateTime('When it went (or goes) live.'),
  updatedAt: dateTime(),
  readingMinutes: int(),
  cover: nullable(ref('PostCover')),
  mentions: arr(ref('PostMention'), 'What the post embeds or links to, in order of first appearance.'),
};

const schemas: Record<string, Schema> = {
  Error: obj({ error: str('What went wrong, in plain words.') }, { description: 'Every error has this shape, with a fitting HTTP status.' }),
  LifeStatus: oneOf(['alive', 'dead', 'unknown'], 'dead: a death is on record (`died` is null when only the decade or century is known). alive: a birth date, no death date, age 105 or under. unknown: anything else.'),
  Links: obj({ tmdb: nullable(url()), imdb: nullable(url()), wikipedia: nullable(url()), wikidata: nullable(url()) }),
  CastStats: obj(
    {
      total: int(),
      alive: int(),
      dead: int(),
      unknown: int(),
      percentDead: nullable(int('Share of those with a known status who have died, 0–100. Unknowns are left out; null when nobody is known.')),
      verdict: str('One-line verdict, e.g. "Mostly alive".'),
      tone,
    },
    { description: 'Alive/dead counts for a cast or a list of people.' },
  ),
  CastMember: obj({
    id: tmdbId('TMDB person id.'),
    name: str(),
    character: str(),
    episodeCount: nullable(int('TV: episodes they appear in (whole show or this season).')),
    order: int('Billing position, 0 first.'),
    guest: bool('Episode pages: true for guest stars.'),
    ...life,
    photo,
    links: ref('Links'),
  }),
  LastSurvivor: obj(
    { id: tmdbId(), name: str(), character: str(), age: nullable(int()), scope: oneOf(['cast', 'main'], 'cast: the whole cast on record. main: the top-billed 10.') },
    { description: 'The one cast member still alive when at least two others have died.' },
  ),
  AgeThen: obj({ id: tmdbId(), name: str(), character: str(), ageThen: int('Age on the release date (shows: the premiere).'), approximate: bool('The birth date is known only to the month or year.') }),
  ThroughYears: obj(
    {
      year: int('Year it came out (shows: premiered).'),
      counted: int('Cast members counted: born by the release, not dead before it, and alive or with a date of death.'),
      averageAge: nullable(int(), 'Average age at the release. Null, like youngest and oldest, with fewer than 5 exact birth dates.'),
      youngest: nullable(ref('AgeThen')),
      oldest: nullable(ref('AgeThen')),
      milestones: arr(obj({ years: int('10, 25, 50 or 75.'), year: int(), alive: int('Still alive at the end of that year.') }), 'Finished years only.'),
      halfGoneYear: nullable(int('First year by whose end at least half of those counted had died.')),
      firstDeath: nullable(obj({ id: tmdbId(), name: str(), died: date(), diedPrecision: precision('death'), age: nullable(int()) }), 'The first of those counted to die. Null when nobody has, or the dates are too vague to tell.'),
      people: arr(ref('AgeThen'), 'Top-billed cast in billing order, up to 8.'),
    },
    { description: 'The cast through the years: ages at the release and how many were still alive later.' },
  ),
  Accent: obj({ light: str('CSS color readable on light backgrounds.'), dark: str('CSS color readable on dark backgrounds.'), hue: num('0–360.') }, { description: 'Accent colors taken from the poster or photo.' }),
  InterestPoint: obj({ day: date(), views: int(), followers: int('Total as of that day.'), picks: int('Total as of that day.') }),
  Community: obj({
    followers: int('People following it (favorites).'),
    picks: int('People only: pick lists that include them.'),
    titleFollowers: int('People only: follows of the movies and shows in their top credits.'),
    views30d: int('Views in the last 30 days (website and API, bots left out).'),
    history: arr(ref('InterestPoint'), 'People only: one entry per day with activity in the last year, oldest first.'),
  }),
  WatchProvider: obj({ id: int(), name: str(), logo: nullable(url('Square logo (TMDB w92).')) }),
  WatchInfo: obj(
    {
      region: str('Two-letter country code.'),
      link: url('TMDB\'s "where to watch" page for this country.'),
      stream: arr(ref('WatchProvider'), 'Subscription, free and free with ads (up to 8).'),
      rent: arr(ref('WatchProvider'), 'Up to 8. A service that rents and sells is listed only here.'),
      buy: arr(ref('WatchProvider'), 'Up to 8.'),
      attribution: { type: 'string', const: 'JustWatch', description: 'Show this credit wherever you show the providers (required).' },
    },
    { description: 'Where to watch, JustWatch data via TMDB.' },
  ),
  TitlePage: obj(
    {
      kind: oneOf(['movie', 'tv', 'season', 'episode']),
      id: tmdbId('TMDB id of the movie or show.'),
      title: str(),
      subtitle: nullable(str('Season or episode name, e.g. "Season 3" or "S3 E5 · The One With…".')),
      path: str('Site path, e.g. /tv/1668-friends/season/3.'),
      show: nullable(obj({ id: tmdbId(), title: str(), path: str() }), 'Seasons and episodes: the show they belong to.'),
      seasonNumber: nullable(int()),
      episodeNumber: nullable(int()),
      overview: str(),
      poster: nullable(url()),
      backdrop: nullable(url('Header image, 780px wide (episodes: the still).')),
      backdropLarge: nullable(url('The same image at 1280px (link preview image).')),
      genres: arr(str(), 'TMDB\'s genre names, e.g. "Action & Adventure".'),
      genreIds: arr(int(), 'TMDB genre ids; /api/v1/genres maps them to the filterable genres.'),
      released: nullable(date('Movies: release date. Episodes: air date.')),
      years: nullable(obj({ start: nullable(int()), end: nullable(int('Null while still running.')), running: bool() }), 'TV: first and last year aired.'),
      status: nullable(str('TMDB status, e.g. "Ended".')),
      runtimeMinutes: nullable(int()),
      episodeCount: nullable(int()),
      seasonCount: nullable(int()),
      summary: str('Human summary line, e.g. "Ran 1994–2004 · 236 episodes · 10 seasons".'),
      links: ref('Links'),
      stats: ref('CastStats'),
      mainCastStats: nullable(ref('CastStats'), 'Stats for the top-billed 10, when the cast is longer than that.'),
      latestDeath: nullable(obj({ id: tmdbId(), name: str(), died: date(), diedPrecision: precision('death'), age: nullable(int()) }), 'Most recent death in the cast.'),
      lastSurvivor: nullable(ref('LastSurvivor')),
      throughYears: nullable(ref('ThroughYears'), 'Movies and shows at least 5 years old with dates for at least 5 of the cast; null otherwise.'),
      cast: arr(ref('CastMember'), 'Episode pages add guest stars (guest: true). Whole series are capped at the top 150 by episodes.'),
      castTotal: int('Cast size before any cap.'),
      seasons: arr(obj({ number: int('0 is Specials.'), name: str(), episodeCount: int(), airDate: nullable(date()), poster: nullable(url()), path: str() }), 'TV shows only; empty otherwise.'),
      episodes: arr(obj({ number: int(), name: str(), airDate: nullable(date()), still: nullable(url()), path: str() }), 'Seasons only; empty otherwise.'),
      warnings: arr(str(), 'Explains gaps, e.g. Wikidata down or lesser-billed cast not checked yet (they fill in on later requests).'),
      checkedAt: dateTime('When the cast status was checked.'),
      accent: nullable(ref('Accent')),
      community: ref('Community'),
      watch: nullable(ref('WatchInfo'), 'Where to watch in ?region= (default US). Null when nothing is listed there. Seasons and episodes use the show\'s.'),
    },
    { optional: ['accent', 'community', 'watch'], description: 'A movie, show, season or episode with its cast. The core of the API (src/lib/titles.ts).' },
  ),
  SearchResult: obj({
    kind: oneOf(['movie', 'tv']),
    id: tmdbId(),
    title: str(),
    year: nullable(int()),
    overview: str(),
    poster: nullable(url()),
    path: str(),
    genres: genreSlugs,
    tally: nullable(ref('SearchTally'), 'The saved cast tally when the title has been looked up before; null until then.'),
  }),
  SearchTally: obj({
    castTotal: int(),
    alive: int(),
    dead: int(),
    unknown: int(),
    percentDead: nullable(int('0–100; null when nobody\'s status is known.')),
    checkedAt: dateTime('When the cast was last checked.'),
  }),
  Filters: obj(
    {
      genre: nullable(oneOf(GENRES.map((g) => g.slug)), 'Genre slug.'),
      kind: nullable(oneOf(['movie', 'tv'])),
      deadMin: nullable(int('Lowest share of the cast dead, 0–100.')),
      deadMax: nullable(int('Highest share of the cast dead, 0–100.')),
      yearMin: nullable(int('Earliest year (first year for shows).')),
      yearMax: nullable(int('Latest year (first year for shows).')),
    },
    { description: 'The filters applied, after cleanup: null means not filtered (0–100 for the cast range counts as not filtered).' },
  ),
  Genre: obj({ slug: str('Use in ?genre=.'), name: str(), movie: arr(int(), 'TMDB movie genre ids it covers.'), tv: arr(int(), 'TMDB TV genre ids it covers.') }),
  GenreCount: obj({ slug: str(), name: str(), count: int('How many have this genre. The picked genre is always listed, even at 0.') }),
  PersonResult: obj({ id: tmdbId(), name: str(), photo: nullable(url()), knownFor: arr(str(), 'Titles they are known for.'), path: str() }),
  SearchPage: obj({
    query: str(),
    page: int(),
    totalPages: int(),
    totalResults: int(),
    nextPage: nullable(int('The TMDB page to ask for next (?page=), or null at the end.')),
    scannedPages: int('TMDB pages this response read: 1 without filters, up to 5 with them (it keeps reading until 10 match).'),
    hasMore: bool('True when there are more TMDB pages (ask for nextPage).'),
    filters: ref('Filters'),
    hidden: int('Movies and shows read but left out by the filters.'),
    genres: arr(ref('GenreCount'), 'Genres among the movies and shows read that match the other filters (the genre filter aside), most first. Offer only these in a genre picker.'),
    results: arr(ref('SearchResult'), 'Movies and TV shows (filtered).'),
    people: arr(ref('PersonResult'), 'People on the same TMDB results page.'),
  }),
  PersonCredit: obj({ kind: oneOf(['movie', 'tv']), id: tmdbId(), title: str(), year: nullable(int()), character: str(), poster: nullable(url()), path: str(), date: nullable(date('Release or first-air date.')), genres: genreSlugs }),
  PersonCredits: obj(
    {
      id: tmdbId(),
      name: str(),
      path: str(),
      sort: oneOf(CREDIT_SORTS),
      filters: ref('Filters'),
      genres: arr(ref('GenreCount'), 'Every genre in their credits (before filters), most credits first.'),
      items: arr(ref('PersonCredit')),
      ...pageFields,
    },
    { description: 'A person\'s whole filmography, filtered and paged.' },
  ),
  PersonPage: obj({
    id: tmdbId(),
    name: str(),
    path: str(),
    ...life,
    photo,
    biography: str(),
    links: ref('Links'),
    knownFor: arr(ref('PersonCredit'), 'Top 24 credits.'),
    creditCount: int('Movies and shows they\'re credited in (not as themselves).'),
    genres: arr(ref('GenreCount'), 'Every genre in their credits, most first. Filter the whole list with /person/{id}/credits?genre=.'),
    photos: arr(obj({ small: url(), large: url() }), 'Up to 4, the main one first.'),
    recentCredits: arr(ref('PersonCredit'), 'Released in the last year or coming up, newest last.'),
    community: ref('Community'),
    accent: nullable(ref('Accent')),
    warnings: arr(str()),
  }),
  ListTitle: obj({
    kind: oneOf(['movie', 'tv']),
    id: tmdbId(),
    title: str(),
    path: str(),
    year: nullable(int()),
    endYear: nullable(int()),
    poster: nullable(url()),
    genres: arr(oneOf(GENRES.map((g) => g.slug)), 'Genre slugs; empty until the title\'s genres are known.'),
    castTotal: int(),
    alive: int(),
    dead: int(),
    unknown: int(),
    percentDead: nullable(int()),
    latestDeath: nullable(obj({ id: tmdbId(), name: str(), died: date() })),
    lastSurvivor: nullable(obj({ id: tmdbId(), name: str() }), 'The only one alive when at least two have died.'),
    checkedAt: dateTime(),
  }),
  ListDeath: obj({
    id: tmdbId(),
    name: str(),
    path: str('Their person page, e.g. /person/5-jane-doe.'),
    died: date(),
    diedPrecision: precision('death'),
    age: nullable(int()),
    photo: nullable(url()),
    wikipedia: nullable(url()),
    titles: arr(obj({ title: str(), path: str(), character: nullable(str()) }), 'Up to 4 saved titles, biggest cast first.'),
    latest: nullable(obj({ title: str(), path: str(), character: nullable(str()), kind: oneOf(['movie', 'tv']), year: nullable(int()) }), 'Most recent saved title.'),
    credits: obj({ movies: int(), shows: int() }, { description: 'Saved movies and shows they were in.' }),
  }),
  YearDeath: obj({
    id: tmdbId(),
    name: str(),
    path: str('Their person page.'),
    died: date(),
    diedPrecision: precision('death'),
    age: nullable(int('Age at death.')),
    photo: nullable(url()),
    knownFor: nullable(
      obj({ kind: oneOf(['movie', 'tv']), id: tmdbId(), title: str(), path: str(), year: nullable(int()), role: nullable(str()) }),
      'The title they\'re best known for. Null until looked up, or when they have no acting credits.',
    ),
  }),
  YearCount: obj({
    year: int(),
    path: str(),
    complete: bool('False while the year is still going.'),
    ready: bool('The best-known people have been worked out.'),
    total: int('People who died that year.'),
    top: arr(str(), 'Up to 3 best-known names; empty until ready.'),
  }),
  YearReview: obj(
    {
      year: int(),
      path: str(),
      url: url(),
      complete: bool('False while the year is still going.'),
      ready: bool('The best-known people have been worked out; until then `best` and each month\'s `top` are empty.'),
      total: int('People who died that year.'),
      medianAge: nullable(int()),
      months: arr(obj({ month: int(undefined, { minimum: 1, maximum: 12 }), name: str(), count: int(), top: arr(ref('YearDeath'), 'Up to 3, best known first.') }), 'All twelve.'),
      monthUnknown: int('Deaths known only to the year.'),
      ages: arr(obj({ key: oneOf(AGE_GROUPS.map((g) => g.key)), label: str(), count: int() })),
      ageUnknown: int(),
      best: arr(ref('YearDeath'), 'The 12 best-known people.'),
      titles: arr(
        obj({
          kind: oneOf(['movie', 'tv']),
          id: tmdbId(),
          title: str(),
          path: str(),
          poster: nullable(url()),
          year: nullable(int()),
          lost: int('Cast members who died that year.'),
          castTotal: int(),
          people: arr(obj({ id: tmdbId(), name: str(), path: str() }), 'Up to 4 of them, best known first.'),
        }),
        'Movies and shows that lost the most cast that year (at least 3).',
      ),
      people: obj(
        {
          filters: obj({ month: nullable(int()), age: nullable(oneOf(AGE_GROUPS.map((g) => g.key))), sort: oneOf([...YEAR_SORTS]) }),
          ...pageFields,
          items: arr(ref('YearDeath')),
        },
        { description: 'Everyone, filtered and paged.' },
      ),
    },
    { description: 'Who died in a year, from the casts of saved titles.' },
  ),
  List: obj(
    {
      name: oneOf(Object.keys(LISTS)),
      heading: str(),
      short: str(),
      description: str(),
      filters: ref('Filters'),
      genres: arr(ref('GenreCount'), 'Genres among everything matching the other filters (the genre filter aside), most first. Offer only these in a genre picker. For recent-deaths: people who were in a saved title of that genre.'),
      ...pageFields,
      items: arr({ oneOf: [ref('ListTitle'), ref('ListDeath')] }, 'ListDeath for recent-deaths, ListTitle for every other list.'),
    },
    { description: 'A list built from saved titles (D1 only, never a live TMDB call).' },
  ),
  Changelog: obj({
    build: obj({ version: str('Short commit of the running build.'), built: nullable(dateTime()) }),
    items: arr(obj({ date: date('Day merged (UTC).'), pr: nullable(int()), title: str(), changes: arr(str()), url: nullable(url('The pull request.')) }), 'Newest first.'),
  }),
  SiteStatus: obj({
    status: oneOf(['ok', 'degraded', 'down']),
    checkedAt: dateTime(),
    version: str('Short commit.'),
    services: arr(obj({ name: str(), ok: bool(), detail: str() })),
    lastCronRun: nullable(
      obj(
        {
          at: dateTime(),
          ms: int(),
          added: arr(str()),
          refreshed: arr(str()),
          alerts: obj({ checked: int(), newlyDead: int(), emailed: int() }),
          purged: int('Expired cache rows deleted by this run (each run sweeps one slice of the cache table).'),
        },
        { optional: ['purged'] },
      ),
    ),
    counts: nullable(obj({ titles: int(), deaths: int() })),
  }),
  ApiIndex: obj({ name: str(), version: int(), docs: url(), openapi: url(), endpoints: map(str()), attribution: str() }),
  Health: obj({
    status: oneOf(['ok', 'error']),
    db: oneOf(['ok', 'unreachable']),
    migrated: bool('Every migration this build ships with is applied.'),
    pending: arr(str(), 'Migration files not applied yet (only when migrated is false).'),
    tmdb: str('"configured" or "missing TMDB_API_KEY".'),
    version: str(),
    branch: str(),
    built: str(),
  }, { optional: ['pending'] }),

  /* Accounts */
  AuthUser: obj(
    { id: str(), name: str(), email: str(undefined, { format: 'email' }), emailVerified: bool(), image: nullable(str()), createdAt: dateTime(), updatedAt: dateTime() },
    { description: 'Better Auth user.' },
  ),
  AuthResult: obj(
    { token: str('Session token; also in the set-auth-token header. Send it as Authorization: Bearer <token>.'), user: ref('AuthUser'), redirect: bool(), url: nullable(str()) },
    { optional: ['redirect', 'url'] },
  ),
  Me: obj({
    user: obj({ id: str(), name: str(), email: str(undefined, { format: 'email' }), emailVerified: bool() }),
    favorites: arr(obj({ kind: ref('FavoriteKind'), id: tmdbId() }), 'Just kind and id, for marking buttons.'),
    picks: arr(ref('PickListSummary')),
    followedPicks: arr(ref('FollowedPickList')),
  }),
  FavoriteKind: oneOf(['movie', 'tv', 'person']),
  Favorite: obj(
    {
      kind: ref('FavoriteKind'),
      id: tmdbId(),
      name: str('From TMDB, never from the client.'),
      image: nullable(url()),
      path: str(),
      addedAt: dateTime(),
      status: ref('LifeStatus'),
      born: nullable(date()),
      died: nullable(date()),
      age: nullable(int()),
    },
    { optional: ['status', 'born', 'died', 'age'], description: 'A followed movie, show or person. People also get status, born, died and age.' },
  ),
  CollectionState: oneOf(['draft', 'scheduled', 'live', 'ended', 'archived'], 'Worked out from the dates: draft (not published), scheduled (starts later), live, ended (its end date passed; in the archive), archived (by hand). The public API only shows live, ended and archived.'),
  CollectionSummary: obj(collectionSummaryProps),
  PostState: oneOf(['draft', 'scheduled', 'live', 'archived'], 'Worked out from the fields: draft (not published), scheduled (publishAt still ahead), live, archived (by hand: still readable at its link, but off the blog, the feed and "Written about this"). The public API shows live and archived posts.'),
  PostMention: obj({
    kind: mentionKind,
    ref: str('TMDB id (movie, tv, person) or slug (list, collection), as text. Together with kind it is the ref, e.g. "movie:603".'),
    name: str(),
    path: str('The page on this site, e.g. /movie/603-the-matrix.'),
    image: nullable(url('Poster or photo.')),
    year: nullable(int('Movies and shows: first year.')),
  }),
  PostCover: obj({
    ref: str('The mention whose image it is, e.g. "movie:603".'),
    small: url(),
    large: url(),
    wide: bool('A backdrop (16:9) rather than a portrait photo or poster.'),
  }),
  PostSummary: obj(postSummaryProps),
  Post: obj({
    ...postSummaryProps,
    state: oneOf(['live', 'archived'], 'Archived posts stay readable but are off the blog and the feed.'),
    html: str('The body as HTML. Embedded cards are plain links in `<p class="cc-embed">` with `data-embed="movie:603"`; every link is absolute.'),
  }),
  CollectionTitle: obj({
    kind: oneOf(['movie', 'tv']),
    id: tmdbId(),
    name: str(),
    path: str(),
    year: nullable(int()),
    poster: nullable(url()),
    note: nullable(str()),
    position: int('Place in the whole collection, from 0 (people and titles share one order).'),
    tally: nullable(ref('ListTitle'), 'The saved cast tally; null until the title has been looked up.'),
  }),
  Collection: obj({
    ...collectionSummaryProps,
    people: arr(ref('PickPerson'), 'In collection order.'),
    titles: arr(ref('CollectionTitle'), 'In collection order.'),
    stats: ref('CastStats'),
    titleStats: obj({ titles: int(), checked: int('Titles with a saved tally.'), alive: int(), dead: int(), unknown: int(), percentDead: nullable(int()) }, { description: 'Across the casts of its movies and shows.' }),
    headline: str('e.g. "14 of 20 still alive".'),
    warnings: arr(str()),
  }),
  PickListSummary: obj(pickListSummary),
  FollowedPickList: obj({ ...pickListSummary, owner: obj({ name: str() }) }),
  PickPerson: obj({ id: tmdbId(), name: str(), note: nullable(str('What they were picked for, e.g. "Sam Malone in Cheers".')), position: int(), ...life, photo, links: ref('Links'), path: str() }),
  PickList: obj({
    id: str(),
    name: str(),
    note: nullable(str()),
    owner: obj({ name: str() }),
    mine: bool('True for the signed-in owner.'),
    path: str(),
    shareUrl: url(),
    createdAt: dateTime(),
    updatedAt: dateTime(),
    maxPeople: int('20.'),
    followers: int('People following the list.'),
    following: bool('True when the signed-in viewer follows it (always false for the owner).'),
    people: arr(ref('PickPerson')),
    stats: ref('CastStats'),
    headline: str('e.g. "14 of 20 still alive".'),
    warnings: arr(str()),
  }),
  ProfileSettings: obj({ public: bool('Private by default.'), handle: str('3–30 lowercase letters, numbers and single hyphens.'), bio: nullable(str('Up to 160 characters.')), path: str('/u/{handle}'), shareUrl: url() }),
  Score: obj({ percentDead: nullable(int()), alive: int(), dead: int(), label: str('A one-liner, e.g. "Classic taste".'), tone }),
  PublicProfile: obj({
    handle: str(),
    name: str(),
    avatar: nullable(url('Google photo.')),
    bio: nullable(str()),
    public: bool(),
    mine: bool('True when the viewer owns it.'),
    path: str(),
    shareUrl: url(),
    joinedAt: dateTime(),
    headline: str('e.g. "Most of Pat\'s favorite actors are dead".'),
    headlineTone: tone,
    score: ref('Score'),
    facts: arr(obj({ text: str(), tone })),
    people: obj({ stats: ref('CastStats'), items: arr(ref('Favorite')) }),
    titles: obj({
      stats: ref('CastStats'),
      items: arr(obj({ kind: oneOf(['movie', 'tv']), id: tmdbId(), name: str(), path: str(), poster: nullable(url()), year: nullable(int()), stats: nullable(statsLite, 'Null until the cast has been checked.'), lastSurvivor: nullable(obj({ id: tmdbId(), name: str() })) })),
    }),
    picks: arr(obj({ id: str(), name: str(), path: str(), count: int(), stats: ref('CastStats') }), 'The 12 most recently changed.'),
  }),
  TallyCounts: obj({ alive: int(), dead: int(), unknown: int() }),
  MyTally: obj({
    alive: int('Everyone counted below.'),
    dead: int(),
    percentDead: nullable(int()),
    label: str(),
    tone,
    people: obj({ count: int(), alive: int(), dead: int(), unknown: int() }, { description: 'People you follow.' }),
    titles: obj({ count: int(), checked: int('How many of count have been counted so far.'), alive: int(), dead: int(), unknown: int() }, { description: 'Casts of the movies and shows you follow.' }),
    picks: obj({ lists: int(), alive: int(), dead: int() }),
    byTitle: map(obj({ alive: int(), dead: int(), unknown: int(), percentDead: nullable(int()) }), 'Keyed "movie:603" / "tv:1668", for titles counted so far.'),
    checkedAt: dateTime(),
  }),
  AlertPrefs: obj({ deathAlerts: bool(), emailVerified: bool(), emailEnabled: bool('False when the server has no email sender.') }),

  /* Embeds */
  Embed: obj({
    kind: oneOf(['movie', 'tv', 'person']),
    id: tmdbId(),
    name: str(),
    path: str('Page on this site.'),
    url: url('Full link to the page, tagged ?ref=embed.'),
    image: nullable(url('Poster or photo (small).')),
    subtitle: str('e.g. "Movie · 1999", "TV · 1994–2004" or "Born Sep 2, 1964 · aged 62".'),
    headline: str('e.g. "12% of the cast has died" or "Still alive".'),
    short: str('The flat badge\'s value, e.g. "12% gone", "all alive", "alive · 62", "died 2024".'),
    tone,
    stats: nullable(obj({ total: int(), alive: int(), dead: int(), unknown: int(), percentDead: nullable(int()) }), 'Movies and shows; null for people.'),
    person: nullable(obj({ status: oneOf(['alive', 'dead', 'unknown']), born: nullable(date()), died: nullable(date()), age: nullable(int()), ageApproximate: bool() }), 'People; null for movies and shows.'),
    note: nullable(str('Latest loss, last one standing, or what they\'re known for.')),
    checkedAt: dateTime('When the numbers were last checked.'),
    refresh: obj({
      tier: oneOf(Object.keys(site.embed.tiers), 'news: a death in the last 30 days; watch: older living cast or person; active: anyone else alive; settled: everyone has died.'),
      seconds: int('How long this is kept before it\'s worked out again.'),
      nextCheck: dateTime(),
    }),
    embed: obj({
      script: str('HTML to paste (recommended): a link inside a div.castcasket, plus the loader script.'),
      loader: url('The loader script, /embed/v1.js.'),
      widget: url('The card as an <iframe> page, for sites that strip scripts (?theme=light|dark).'),
      badge: url('SVG badge.'),
      card: url('Bigger SVG card badge (&theme=dark).'),
      iframe: str('HTML to paste where scripts aren\'t allowed.'),
      html: str('HTML image badge linking to the page.'),
      markdown: str('Markdown image badge linking to the page.'),
    }),
  }),
};

/* ---------- Paths ---------- */

const V1 = '/api/v1';
const titleExample = {
  kind: 'movie', id: 238, title: 'The Godfather', path: '/movie/238-the-godfather', released: '1972-03-14',
  summary: 'Released in 1972 · 175 min · 58 cast members',
  stats: { total: 58, alive: 9, dead: 45, unknown: 4, percentDead: 83, verdict: 'Mostly gone', tone: 'dead' },
  cast: [{ id: 3084, name: 'Marlon Brando', character: 'Don Vito Corleone', status: 'dead', born: '1924-04-03', died: '2004-07-01', age: 80 }],
  '…': 'trimmed; numbers are illustrative',
};

const paths: Record<string, Record<string, Schema>> = {
  [V1]: { get: { tags: ['Site'], summary: 'List the main endpoints', operationId: 'apiIndex', responses: { '200': ok(ref('ApiIndex')) } } },
  [`${V1}/search`]: {
    get: {
      tags: ['Titles'], summary: 'Search movies, shows and people', operationId: 'search',
      description: 'TMDB search can\'t filter, so a filtered search reads TMDB results pages (20 each) from `page` on until 10 movies and shows match or it has read 5 pages; carry on with `?page={nextPage}`. `genres` lists the genres among what was read, for the genre picker. `deadMin`/`deadMax` only match titles looked up before (`tally` set). People come from the first page read and are never filtered.',
      parameters: [
        query('q', 'Search words (up to 100 characters).', { type: 'string' }, true),
        query('page', 'TMDB results page to start from (use nextPage from the last response).', { type: 'integer', minimum: 1, maximum: 500, default: 1 }),
        ...titleFilterParams,
      ],
      responses: { '200': ok(ref('SearchPage')), '400': err('No ?q=, or a bad filter.'), ...lookupErrors },
    },
  },
  [`${V1}/movie/{id}`]: {
    get: {
      tags: ['Titles'], summary: 'A movie and its cast', operationId: 'getMovie',
      parameters: [pathParam('id', 'TMDB movie id. A slug after it is fine (603-the-matrix).'), region],
      responses: { '200': ok(ref('TitlePage'), 'TitlePage with kind "movie".', titleExample), ...lookupErrors },
    },
  },
  [`${V1}/tv/{id}`]: {
    get: {
      tags: ['Titles'], summary: 'A TV show, its whole-series cast and seasons', operationId: 'getShow',
      parameters: [pathParam('id', 'TMDB show id.'), region],
      responses: { '200': ok(ref('TitlePage'), 'TitlePage with kind "tv": cast is the top 150 by episodes, plus seasons.'), ...lookupErrors },
    },
  },
  [`${V1}/tv/{id}/season/{season}`]: {
    get: {
      tags: ['Titles'], summary: 'One season: its cast and episodes', operationId: 'getSeason',
      parameters: [pathParam('id', 'TMDB show id.'), pathParam('season', 'Season number; 0 is Specials.', { type: 'integer', minimum: 0 }), region],
      responses: { '200': ok(ref('TitlePage'), 'TitlePage with kind "season", with episodes.'), ...lookupErrors },
    },
  },
  [`${V1}/tv/{id}/season/{season}/episode/{episode}`]: {
    get: {
      tags: ['Titles'], summary: 'One episode: cast and guest stars', operationId: 'getEpisode',
      parameters: [pathParam('id', 'TMDB show id.'), pathParam('season', 'Season number; 0 is Specials.', { type: 'integer', minimum: 0 }), pathParam('episode', 'Episode number.'), region],
      responses: { '200': ok(ref('TitlePage'), 'TitlePage with kind "episode"; guest stars have guest: true.'), ...lookupErrors },
    },
  },
  [`${V1}/people/search`]: {
    get: {
      tags: ['People'], summary: 'Search people', operationId: 'searchPeople',
      parameters: [query('q', 'Name to search for.', { type: 'string' }, true)],
      responses: { '200': ok(obj({ query: str(), results: arr(ref('PersonResult'), 'Up to 20.') })), '400': err('No ?q='), ...lookupErrors },
    },
  },
  [`${V1}/person/{id}`]: {
    get: {
      tags: ['People'], summary: 'A person: alive or dead, dates, photos and credits', operationId: 'getPerson',
      parameters: [pathParam('id', 'TMDB person id.')],
      responses: { '200': ok(ref('PersonPage')), ...lookupErrors },
    },
  },
  [`${V1}/lists/{name}`]: {
    get: {
      tags: ['Lists'], summary: 'A list of titles or deaths', operationId: 'getList',
      description: `${Object.entries(LISTS).map(([k, v]) => `- \`${k}\`: ${v.description}`).join('\n')}\n\nEvery list is paged (\`page\`, \`limit\`) and takes the title filters. \`recent-deaths\` takes only \`genre\` and \`kind\` (people who were in a saved title of that genre or kind); the others are ignored.`,
      parameters: [pathParam('name', 'Which list.', oneOf(Object.keys(LISTS))), ...pageParams(30), ...titleFilterParams],
      responses: { '200': ok(ref('List')), '400': err('A bad filter or page.'), '404': err('Unknown list.'), '429': lookupErrors['429'] },
    },
  },
  [`${V1}/deaths`]: {
    get: { tags: ['Lists'], summary: 'Every year in review, newest first', operationId: 'listYears', responses: { '200': ok(obj({ items: arr(ref('YearCount')) })), '429': lookupErrors['429'] } },
  },
  [`${V1}/deaths/{year}`]: {
    get: {
      tags: ['Lists'], summary: 'A year in review: who died, by month, age and best-known title', operationId: 'getYear',
      description: 'The filters, order and paging apply only to `people`.',
      parameters: [
        pathParam('year', 'From 1950 to this year.', { type: 'integer', minimum: site.years.first }),
        query('month', 'Only deaths in this month.', { type: 'integer', minimum: 1, maximum: 12 }),
        query('age', 'Only this age group.', oneOf(AGE_GROUPS.map((g) => g.key))),
        query('sort', 'known (best known first) or date (latest first).', { ...oneOf([...YEAR_SORTS]), default: 'known' }),
        ...pageParams(30),
      ],
      responses: { '200': ok(ref('YearReview')), '400': err('A bad filter or page.'), '404': err('No such year.'), '429': lookupErrors['429'] },
    },
  },
  [`${V1}/person/{id}/credits`]: {
    get: {
      tags: ['People'], summary: 'A person\'s whole filmography, filtered and paged', operationId: 'getPersonCredits',
      description: 'Every movie and show they\'re credited in, with the genres in their work and how many credits each has (for genre chips). Same TMDB data as /person/{id}, so it costs no extra lookup.',
      parameters: [
        pathParam('id', 'TMDB person id.'),
        query('genre', 'Genre slug (see /api/v1/genres).', oneOf(GENRES.map((g) => g.slug))),
        query('kind', 'Only movies or only shows.', oneOf(['movie', 'tv'])),
        query('yearMin', 'Earliest year.', { type: 'integer', minimum: 1870, maximum: 2100 }),
        query('yearMax', 'Latest year.', { type: 'integer', minimum: 1870, maximum: 2100 }),
        query('sort', 'popular (most votes on TMDB), newest or oldest.', { ...oneOf(CREDIT_SORTS), default: 'popular' }),
        ...pageParams(24),
      ],
      responses: { '200': ok(ref('PersonCredits')), '400': err('A bad filter, sort or page.'), ...lookupErrors },
    },
  },
  [`${V1}/genres`]: {
    get: {
      tags: ['Titles'], summary: 'Every genre you can filter by', operationId: 'listGenres',
      description: 'One list for movies and shows. TMDB\'s combined TV genres count as both (a "Sci-Fi & Fantasy" show is science fiction and fantasy).',
      responses: { '200': ok(obj({ items: arr(ref('Genre')) })) },
    },
  },
  [`${V1}/changelog`]: { get: { tags: ['Site'], summary: 'The running build and every change, newest first', operationId: 'getChangelog', responses: { '200': ok(ref('Changelog')) } } },
  [`${V1}/status`]: { get: { tags: ['Site'], summary: 'Service status, last background run and counts', operationId: 'getStatus', responses: { '200': ok(ref('SiteStatus')) } } },
  '/health': {
    get: {
      tags: ['Site'], summary: 'Health check: Worker, database and build', operationId: 'health',
      responses: { '200': ok(ref('Health')), '503': { description: 'Database unreachable or not migrated.', content: json(ref('Health')) } },
    },
  },
  [`${V1}/embed`]: {
    get: {
      tags: ['Embeds'], summary: 'Several embeds at once, with their card markup', operationId: 'getEmbeds',
      description: `What /embed/v1.js calls: one request for every widget on a page. Each item is read from the edge cache (kept for its refresh tier); at most ${site.embed.batchLookups} uncached ones are worked out per call and the rest come back \`pending: true\` to ask again shortly. Unknown ids come back with \`embed: null\` and \`pending: false\`. \`html\` is the card (draw it in a Shadow DOM with the script's styles).`,
      parameters: [query('items', 'Up to 20 comma-separated `kind:id` pairs (`movie`, `tv` or `person`), e.g. `movie:603,person:6384`.', { type: 'string', example: 'movie:603,person:6384' }, true)],
      responses: {
        '200': ok(obj({ items: arr(obj({ key: str('"movie:603".'), embed: nullable(ref('Embed')), html: nullable(str('The card markup.')), pending: bool('Not worked out yet: ask again in a second or two.') })) })),
        '400': err('No items, a bad item, or more than 20.'),
        '429': lookupErrors['429'],
      },
    },
  },
  '/embed/v1.js': {
    get: {
      tags: ['Embeds'], summary: 'Loader script for live widgets', operationId: 'embedLoader',
      description: 'Put `<div class="castcasket" data-kind="movie" data-id="603"><a href="…">fallback link</a></div>` on a page with `<script async src="https://castcasket.com/embed/v1.js"></script>`. It finds every such element, asks `/api/v1/embed` for all of them at once (20 per call) and draws each card in a Shadow DOM. `data-theme="light"` or `"dark"` overrides the device. Call `CastCasket.load()` after adding elements later. Cached a day; breaking changes get `/embed/v2.js`.',
      responses: { '200': { description: 'JavaScript.', content: { 'text/javascript': { schema: { type: 'string' } } } } },
    },
  },
  [`${V1}/embed/{kind}/{id}`]: {
    get: {
      tags: ['Embeds'], summary: 'What a badge or embedded card shows, with the code to paste', operationId: 'getEmbed',
      description: `Same data as \`/embed/{kind}/{id}\` and \`/badge/{kind}/{id}.svg\`. Each is kept for its refresh tier (${Object.entries(site.embed.tiers).map(([k, v]) => `${k} ${v / 3600} h`).join(', ')}), so this answers from the edge cache most of the time; \`refresh.nextCheck\` says when it's worked out again. For a look in the browser only: a check that scripts and apps can't pass guards this address, so call \`${V1}/embed?items={kind}:{id}\` instead, whose \`embed\` is the same object.`,
      parameters: [pathParam('kind', 'What to embed.', oneOf(['movie', 'tv', 'person'])), pathParam('id', 'TMDB id.')],
      responses: { '200': ok(ref('Embed')), ...lookupErrors },
    },
  },
  '/embed/{kind}/{id}': {
    get: {
      tags: ['Embeds'], summary: 'The card as an <iframe> page (no-script fallback)', operationId: 'embedWidget',
      description: 'For sites that strip scripts. A small HTML card (420×180 suggested) linking to the page: poster or photo, the verdict, the status bar. No scripts or cookies; any site may frame it. Light or dark by the device unless `theme` is set. Cached for its refresh tier.',
      parameters: [pathParam('kind', 'What to embed.', oneOf(['movie', 'tv', 'person'])), pathParam('id', 'TMDB id.'), query('theme', 'Colors.', oneOf(['auto', 'light', 'dark']))],
      responses: { '200': { description: 'HTML page.', content: { 'text/html': { schema: { type: 'string' } } } }, '404': { description: 'No such thing.' } },
    },
  },
  '/badge/{kind}/{file}': {
    get: {
      tags: ['Embeds'], summary: 'Image badge (SVG)', operationId: 'embedBadge',
      description: '`/badge/movie/{id}.svg`, `/badge/tv/{id}.svg` or `/badge/person/{id}.svg`. `flat` (default) is a small two-part badge, e.g. "Midnight Ferry | 40% gone"; `card` is 400×112 with the status bar (`theme=dark` for dark backgrounds). Cached for its refresh tier.',
      parameters: [
        pathParam('kind', 'What to embed.', oneOf(['movie', 'tv', 'person'])),
        pathParam('file', '`{id}.svg`.', { type: 'string', example: '603.svg' }),
        query('style', 'Badge style.', oneOf(['flat', 'card'])),
        query('theme', 'Card colors.', oneOf(['light', 'dark'])),
      ],
      responses: { '200': { description: 'SVG image.', content: { 'image/svg+xml': { schema: { type: 'string' } } } }, '404': { description: 'No such thing.' } },
    },
  },
  '/og/{kind}/{file}': {
    get: {
      tags: ['Images'], summary: 'Share image (1200×630 PNG)', operationId: 'shareImage',
      description: 'Cards for share sheets and link previews: `/og/movie/{id}.png`, `/og/tv/{id}.png`, `/og/person/{id}.png`, `/og/picks/{id}.png`, `/og/profile/{handle}.png` (public profiles only) and `/og/site/default.png`. Cached a day (profiles an hour).',
      parameters: [pathParam('kind', 'What the card is for.', oneOf(['movie', 'tv', 'person', 'picks', 'profile', 'site'])), pathParam('file', '`{id}.png`, `{handle}.png` or `default.png`.', { type: 'string', example: '603.png' })],
      responses: { '200': { description: 'PNG image.', content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } }, '404': { description: 'No such thing.' } },
    },
  },

  /* Accounts: Better Auth */
  '/api/auth/sign-up/email': {
    post: {
      tags: ['Auth'], summary: 'Create an account', operationId: 'signUp',
      description: 'Sends the welcome email, which is also the email confirmation. Read the `set-auth-token` response header (or `token`) and send `Authorization: Bearer <token>` from then on. Sessions last 60 days.',
      requestBody: body(obj({ name: str(), email: str(undefined, { format: 'email' }), password: str('At least 8 characters.', { minLength: 8 }) })),
      responses: { '200': { ...ok(ref('AuthResult')), headers: { 'set-auth-token': { description: 'The bearer token.', schema: { type: 'string' } } } }, '422': err('Email already in use, or bad input.'), '429': err('Too many attempts.') },
    },
  },
  '/api/auth/sign-in/email': {
    post: {
      tags: ['Auth'], summary: 'Sign in with email and password', operationId: 'signIn',
      requestBody: body(obj({ email: str(undefined, { format: 'email' }), password: str() })),
      responses: { '200': { ...ok(ref('AuthResult')), headers: { 'set-auth-token': { description: 'The bearer token.', schema: { type: 'string' } } } }, '401': err('Wrong email or password.'), '429': err('Too many attempts.') },
    },
  },
  '/api/auth/sign-out': { post: { tags: ['Auth'], summary: 'Sign out (ends this session)', operationId: 'signOut', security: signedIn, responses: { '200': ok(obj({ success: bool() })) } } },
  '/api/auth/get-session': {
    get: {
      tags: ['Auth'], summary: 'The current session, or null', operationId: 'getSession', security: optionalSession,
      responses: { '200': ok(nullable(obj({ session: obj({ id: str(), userId: str(), token: str(), expiresAt: dateTime(), createdAt: dateTime(), updatedAt: dateTime(), ipAddress: nullable(str()), userAgent: nullable(str()) }, { optional: ['ipAddress', 'userAgent'] }), user: ref('AuthUser') }))) },
    },
  },
  '/api/auth/send-verification-email': {
    post: {
      tags: ['Auth'], summary: 'Send the email confirmation again', operationId: 'sendVerificationEmail',
      requestBody: body(obj({ email: str(undefined, { format: 'email' }), callbackURL: str(undefined, { example: '/account?verified=1' }) })),
      responses: { '200': ok(obj({ status: bool() })), '429': err('5 emails a minute per IP.') },
    },
  },
  '/api/auth/request-password-reset': {
    post: {
      tags: ['Auth'], summary: 'Email a password reset link', operationId: 'requestPasswordReset',
      description: 'Same answer whether or not the account exists. The link goes to `https://castcasket.com/reset-password?token=…`, works once, for 2 hours.',
      requestBody: body(obj({ email: str(undefined, { format: 'email' }), redirectTo: str(undefined, { example: '/reset-password' }) })),
      responses: { '200': ok(obj({ status: bool(), message: str() }, { optional: ['message'] })), '429': err('5 emails a minute per IP.') },
    },
  },
  '/api/auth/reset-password': {
    post: {
      tags: ['Auth'], summary: 'Set a new password with a reset token', operationId: 'resetPassword', description: 'Signs out every session.',
      requestBody: body(obj({ token: str(), newPassword: str(undefined, { minLength: 8 }) })),
      responses: { '200': ok(obj({ status: bool() })), '400': err('Expired or used token.') },
    },
  },
  '/api/auth/sign-in/social': {
    post: {
      tags: ['Auth'], summary: 'Sign in with Google', operationId: 'signInSocial',
      description: 'Two ways, both only when Google is configured on the server. **Website:** send `callbackURL`; the answer has `url`, send the browser there. Google returns to `/api/auth/callback/google`, which redirects to `callbackURL`. **App:** send `idToken` from the phone\'s Google account picker, made out to the website\'s Web client ID; the answer has `token` and `user`, with no redirect. A Google address that already has an account signs in to it if that account\'s email is confirmed, otherwise 401 `OAUTH_LINK_ERROR`.',
      requestBody: body(obj({ provider: { type: 'string', const: 'google' }, callbackURL: str('Website only.'), errorCallbackURL: str('Website only.'), idToken: obj({ token: str('Google ID token.') }) }, { optional: ['callbackURL', 'errorCallbackURL', 'idToken'] })),
      responses: {
        '200': ok(obj({ redirect: bool('true with `url`, false with `token`.'), url: url('Website: where to send the browser.'), token: str('App: the session token, also in `set-auth-token`.'), user: ref('AuthUser') }, { optional: ['url', 'token', 'user'] })),
        '401': err('Invalid ID token, or an account with this email that isn\'t confirmed.'),
      },
    },
  },

  /* Signed in */
  [`${V1}/me`]: { get: { tags: ['Account'], summary: 'You: user, favorites, pick lists and followed lists', operationId: 'getMe', security: signedIn, responses: { '200': ok(ref('Me')), ...meErrors } } },
  [`${V1}/me/stats`]: {
    get: {
      tags: ['Account'], summary: 'Header score: name, photo and alive/dead tally', operationId: 'getMyStats', security: signedIn,
      responses: { '200': ok(obj({ user: obj({ name: str(), image: nullable(url()) }), profile: obj({ public: bool(), path: str() }), tally: ref('MyTally'), admin: bool('True for the site owner (a confirmed ADMIN_EMAILS address): the menu shows an Admin link.') })), ...meErrors },
    },
  },
  [`${V1}/me/favorites`]: {
    get: { tags: ['Account'], summary: 'What you follow (people with current status)', operationId: 'listFavorites', security: signedIn, responses: { '200': ok(obj({ items: arr(ref('Favorite'), 'Newest first.') })), ...meErrors } },
    post: {
      tags: ['Account'], summary: 'Follow a movie, show or person', operationId: 'addFavorite', security: signedIn,
      description: 'Names and images are looked up on TMDB. Up to 500.',
      requestBody: body(obj({ kind: ref('FavoriteKind'), id: tmdbId() }), { kind: 'person', id: 3084 }),
      responses: { '200': ok(obj({ item: ref('Favorite') })), ...changeErrors, '404': err('TMDB has no such id.') },
    },
  },
  [`${V1}/me/favorites/{kind}/{id}`]: {
    delete: {
      tags: ['Account'], summary: 'Unfollow', operationId: 'removeFavorite', security: signedIn,
      parameters: [pathParam('kind', 'movie, tv or person.', ref('FavoriteKind')), pathParam('id', 'TMDB id.')],
      responses: { '200': ok(obj({ removed: bool() })), ...meErrors, '404': err('Unknown kind or id.') },
    },
  },
  [`${V1}/me/picks`]: {
    get: { tags: ['Pick lists'], summary: 'Your pick lists', operationId: 'listPickLists', security: signedIn, responses: { '200': ok(obj({ items: arr(ref('PickListSummary')) })), ...meErrors } },
    post: {
      tags: ['Pick lists'], summary: 'Create a pick list', operationId: 'createPickList', security: signedIn, description: 'Up to 50 lists.',
      requestBody: body(obj({ name: str('Up to 80 characters.'), note: str('Up to 300 characters.') }, { optional: ['note'] }), { name: 'Cheers crew' }),
      responses: { '200': ok(ref('PickList')), ...changeErrors },
    },
  },
  [`${V1}/me/picks/{id}`]: {
    patch: {
      tags: ['Pick lists'], summary: 'Rename, change the note or reorder', operationId: 'updatePickList', security: signedIn,
      parameters: [pathParam('id', 'List id.', { type: 'string' })],
      requestBody: body(obj({ name: str(), note: nullable(str()), order: arr(tmdbId(), 'Person ids in the new order; anyone left out keeps their place after them.') }, { optional: ['name', 'note', 'order'] })),
      responses: { '200': ok(ref('PickList')), ...changeErrors, '404': err('Not your list, or no such list.') },
    },
    delete: {
      tags: ['Pick lists'], summary: 'Delete a pick list', operationId: 'deletePickList', security: signedIn,
      parameters: [pathParam('id', 'List id.', { type: 'string' })],
      responses: { '200': ok(obj({ deleted: bool() })), ...meErrors, '404': err('Not your list, or no such list.') },
    },
  },
  [`${V1}/me/picks/{id}/people`]: {
    post: {
      tags: ['Pick lists'], summary: 'Add a person to a list', operationId: 'addPick', security: signedIn, description: 'Max 20 people; adding someone twice does nothing.',
      parameters: [pathParam('id', 'List id.', { type: 'string' })],
      requestBody: body(obj({ personId: tmdbId('TMDB person id.'), note: str('Up to 120 characters, e.g. "Sam Malone in Cheers".') }, { optional: ['note'] })),
      responses: { '200': ok(ref('PickList')), ...changeErrors, '404': err('Not your list, or TMDB has no such person.') },
    },
  },
  [`${V1}/me/picks/{id}/people/{personId}`]: {
    delete: {
      tags: ['Pick lists'], summary: 'Remove a person from a list', operationId: 'removePick', security: signedIn,
      parameters: [pathParam('id', 'List id.', { type: 'string' }), pathParam('personId', 'TMDB person id.')],
      responses: { '200': ok(ref('PickList')), ...meErrors, '404': err('Not your list, or no such person.') },
    },
  },
  [`${V1}/collections`]: {
    get: {
      tags: ['Collections'], summary: 'Special collections, live or archived', operationId: 'listCollections',
      description: 'Hand-picked collections of people, movies and shows. `view=live` (default): live now, featured first. `view=archive`: ended or archived, most recent first. Cached 5 minutes.',
      parameters: [query('view', 'Which ones.', oneOf(['live', 'archive']), false), ...pageParams(24)],
      responses: { '200': ok(obj({ view: oneOf(['live', 'archive']), items: arr(ref('CollectionSummary')), ...pageFields })), '400': err('Bad view, page or limit.') },
    },
  },
  [`${V1}/collections/{slug}`]: {
    get: {
      tags: ['Collections'], summary: 'One special collection', operationId: 'getCollection',
      description: 'Its people with alive/dead status (same rules as cast lists) and its movies and shows with their saved cast tallies. Drafts and scheduled collections are 404. Cached 5 minutes.',
      parameters: [pathParam('slug', 'Collection slug.', { type: 'string' })],
      responses: { '200': ok(ref('Collection')), '404': err('No such public collection.'), '500': err('Something went wrong.') },
    },
  },
  [`${V1}/posts`]: {
    get: {
      tags: ['Blog'], summary: 'Blog posts, newest first', operationId: 'listPosts',
      description: 'Live posts, newest first. `about` keeps the posts that mention one movie, show, person, list or collection (the "Written about this" strip on those pages). Cached 5 minutes.',
      parameters: [
        query('about', 'A ref: movie:603, tv:1100, person:31, list:most-gone or collection:holiday-classics.', { type: 'string', example: 'movie:603' }),
        ...pageParams(12),
      ],
      responses: { '200': ok(obj({ items: arr(ref('PostSummary')), about: nullable(str('The ref asked for, normalized.')), ...pageFields })), '400': err('Bad about, page or limit.'), '500': err('Something went wrong.') },
    },
  },
  [`${V1}/posts/{slug}`]: {
    get: {
      tags: ['Blog'], summary: 'One blog post', operationId: 'getPost',
      description: 'Its HTML, cover and what it mentions. Drafts and scheduled posts are 404. Cached 5 minutes. For the web page with cards, open `path`.',
      parameters: [pathParam('slug', 'Post slug.', { type: 'string' })],
      responses: { '200': ok(ref('Post')), '404': err('No such public post.'), '500': err('Something went wrong.') },
    },
  },
  [`${V1}/picks/{id}`]: {
    get: {
      tags: ['Pick lists'], summary: 'A shared pick list (public)', operationId: 'getPickList', security: optionalSession,
      description: 'Anyone with the link. Signed in, `mine` and `following` are filled in. Never cached.',
      parameters: [pathParam('id', 'List id.', { type: 'string' })],
      responses: { '200': ok(ref('PickList')), '404': err('No such list.') },
    },
  },
  [`${V1}/me/followed-picks`]: {
    get: { tags: ['Pick lists'], summary: 'Other people\'s lists you follow', operationId: 'listFollowedPicks', security: signedIn, responses: { '200': ok(obj({ items: arr(ref('FollowedPickList'), 'Newest follow first.') })), ...meErrors } },
    post: {
      tags: ['Pick lists'], summary: 'Follow someone\'s pick list', operationId: 'followPickList', security: signedIn, description: 'Following twice does nothing. Up to 200.',
      requestBody: body(obj({ id: str('List id.') })),
      responses: { '200': ok(ref('PickList')), ...changeErrors, '404': err('No such list.') },
    },
  },
  [`${V1}/me/followed-picks/{id}`]: {
    delete: {
      tags: ['Pick lists'], summary: 'Stop following a pick list', operationId: 'unfollowPickList', security: signedIn,
      parameters: [pathParam('id', 'List id.', { type: 'string' })],
      responses: { '200': ok(obj({ removed: bool() })), ...meErrors },
    },
  },
  [`${V1}/me/profile`]: {
    get: { tags: ['Profiles'], summary: 'Your public profile settings', operationId: 'getProfileSettings', security: signedIn, description: 'Private by default; a handle is made from your name on first use.', responses: { '200': ok(ref('ProfileSettings')), ...meErrors } },
    put: {
      tags: ['Profiles'], summary: 'Change your profile settings', operationId: 'updateProfileSettings', security: signedIn,
      requestBody: body(obj({ public: bool(), handle: str('3–30 lowercase letters, numbers and single hyphens.'), bio: nullable(str('Up to 160 characters.')) }, { optional: ['public', 'handle', 'bio'] })),
      responses: { '200': ok(ref('ProfileSettings')), ...changeErrors, '409': err('That handle is taken.') },
    },
  },
  [`${V1}/users/{handle}`]: {
    get: {
      tags: ['Profiles'], summary: 'A public profile', operationId: 'getProfile', security: optionalSession,
      parameters: [pathParam('handle', 'Profile handle.', { type: 'string' })],
      responses: { '200': ok(ref('PublicProfile')), '404': err('No such profile, or it is private (its owner still sees it, with mine: true).') },
    },
  },
  [`${V1}/me/alerts`]: {
    get: { tags: ['Alerts'], summary: 'Death alert settings', operationId: 'getAlerts', security: signedIn, responses: { '200': ok(ref('AlertPrefs')), ...meErrors } },
    put: {
      tags: ['Alerts'], summary: 'Turn death alert emails on or off', operationId: 'setAlerts', security: signedIn,
      description: 'When on, the background job emails you when someone you follow dies (favorite people, everyone in your picks, casts of favorite titles). Only deaths in the last 60 days, never one from before you opted in, never the same person twice.',
      requestBody: body(obj({ deathAlerts: bool() })),
      responses: { '200': ok(ref('AlertPrefs')), ...changeErrors, '409': err('Confirm the email address first.') },
    },
  },
  [`${V1}/reports`]: {
    post: {
      tags: ['Site'], summary: 'Report a mistake about a person, movie or show', operationId: 'reportMistake',
      description: 'No account needed. The same open problem reported again adds to its count. No IP, email or account is kept. 5 a minute per IP.',
      requestBody: body(
        obj({ kind: oneOf([...REPORT_KINDS]), id: tmdbId(), problem: oneOf([...REPORT_PROBLEMS], 'status: alive or dead is wrong. dates, photo, links, other.'), note: str(`Optional, up to ${site.growth.reportNoteChars} characters.`) }, { optional: ['note'] }),
        { kind: 'person', id: 9201, problem: 'status', note: 'Died last week, per the news.' },
      ),
      responses: { '201': ok(obj({ ok: bool(), id: int('Report id.'), count: int('Times this open problem has been reported.') }), 'Saved'), '400': err('Bad kind, id or problem, or invalid JSON.'), '415': err('Not JSON.'), '429': err('Too many reports: 5 a minute per IP.') },
    },
  },
  [`${V1}/alerts/unsubscribe`]: {
    post: {
      tags: ['Alerts'], summary: 'One-click unsubscribe (no sign-in)', operationId: 'unsubscribe',
      description: 'The token comes from an alert email. Also the target of the emails\' List-Unsubscribe header. Send it as ?token= or as JSON.',
      parameters: [query('token', 'Unsubscribe token.', { type: 'string' })],
      requestBody: { required: false, content: json(obj({ token: str() })) },
      responses: { '200': ok(obj({ ok: bool() })), '400': err('Missing token.'), '404': err('Not a valid token.') },
    },
  },
};

const adminSession = [{ adminToken: [] }, { cookieAuth: [] }];
/** Reads: the full token, the read-only token, and (jobs, spec) a signed-in owner. */
const adminReadSession = [{ adminToken: [] }, { adminReadToken: [] }, { cookieAuth: [] }];
const adminRead = [{ adminToken: [] }, { adminReadToken: [] }];
const readOnly = { '403': err('The read-only token can\'t make changes; use ADMIN_TOKEN.') };
const adminErrors = { '404': err('Not the owner (the endpoint pretends not to exist).') };
/** GETs under /api/v1/ share the per-IP lookup limit (middleware), owner or not. */
const adminLimited = { '429': err('Too many requests from this IP (only without a valid token): GETs under /api/v1/ share the 120-a-minute lookup limit.') };
const adminFailed = { '500': err('Something went wrong on the server.') };
const adminPaths: Record<string, Record<string, Schema>> = {
  '/openapi-admin.json': {
    get: {
      tags: ['Admin'], summary: 'This spec: the public API plus the owner endpoints', operationId: 'adminSpec', security: adminReadSession,
      description: 'OpenAPI 3.1. Takes either owner token or a signed-in owner (a confirmed address in ADMIN_EMAILS). Not rate limited.',
      responses: { '200': ok({ type: 'object', additionalProperties: true, description: 'An OpenAPI 3.1 document.' }), ...adminErrors },
    },
  },
  [`${V1}/admin/report`]: {
    get: {
      tags: ['Admin'], summary: 'Site report: health, costs, limits, metrics and jobs in one call', operationId: 'adminReport', security: adminRead,
      description: 'The open "site report" shape (spec version 1, docs/site-report.md) that a central dashboard polls on every site. Meant for the read-only ADMIN_READ_TOKEN. Each part is read on its own: one that fails is null or empty, with a warning. Costs come from the usage report (cached 10 minutes).',
      responses: { '200': ok(ref('SiteReport')), ...adminErrors, ...adminLimited, '500': err('The report could not be built.') },
    },
  },
  [`${V1}/admin/usage`]: {
    get: {
      tags: ['Admin'], summary: 'Usage and estimated cost for a month', operationId: 'adminUsage', security: adminRead,
      description: 'Same `version: 1` shape on every site, for a central dashboard. Kept by the server for 10 minutes (a past month for 30 days). See docs/api.md for what each part means.',
      parameters: [query('month', 'YYYY-MM; default this month so far. A value that doesn\'t match is ignored (this month, not a 400): check `period.month` in the answer.', { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' })],
      responses: { '200': ok(ref('UsageReport')), ...adminErrors, ...adminLimited, '500': err('The report could not be built.') },
    },
  },
  [`${V1}/admin/users`]: {
    get: {
      tags: ['Admin'], summary: 'Aggregate user metrics (no personal data)', operationId: 'adminUsers', security: adminRead,
      description: 'Read live from D1. No user ids, names, emails or IP addresses.',
      responses: { '200': ok(ref('UserReport')), ...adminErrors, ...adminLimited, '500': err('The report could not be built.') },
    },
  },
  [`${V1}/admin/growth`]: {
    get: {
      tags: ['Admin'], summary: 'Growth: where visitors come from, signups, activation, sharing, sitemap and news moments', operationId: 'adminGrowth', security: adminRead,
      description: `Aggregates only, read live from D1. Arrivals are a visitor's first page view (no source cookie yet) or any page view with ?ref= or ?utm_source=; bots are skipped. An account is activated when it follows ${site.growth.activationFollows}+ people or titles within ${site.growth.activationHours} hours of signing up. Rates are percentages with one decimal, null when there is nothing to divide by.`,
      responses: { '200': ok(ref('GrowthReport')), ...adminErrors, ...adminLimited, '500': err('The report could not be built.') },
    },
  },
  [`${V1}/admin/reports`]: {
    get: {
      tags: ['Admin'], summary: '"Report a mistake" submissions', operationId: 'adminReports', security: adminReadSession,
      description: 'Newest activity first, with how many there are per status.',
      parameters: [
        query('status', 'Which reports (default open).', oneOf([...REPORT_STATUSES, 'all'])),
        query('limit', 'Up to 200.', { type: 'integer', minimum: 1, maximum: 200, default: 50 }),
        query('offset', 'Skip this many.', { type: 'integer', minimum: 0, default: 0 }),
      ],
      responses: { '200': ok(ref('MistakeReportList')), '400': err('Unknown status.'), ...adminErrors, ...adminLimited, ...adminFailed },
    },
  },
  [`${V1}/admin/reports/{id}`]: {
    get: {
      tags: ['Admin'], summary: 'One mistake report', operationId: 'adminReport1', security: adminReadSession,
      parameters: [pathParam('id', 'Report id.')],
      responses: { '200': ok(ref('MistakeReport')), '404': err('No such report, or not the owner.'), ...adminLimited, ...adminFailed },
    },
    patch: {
      tags: ['Admin'], summary: 'Mark a report fixed or dismissed, or re-check the record', operationId: 'adminUpdateReport', security: adminSession,
      description: '`recheck: true` drops the cached record (Wikidata/TMDB) for that person or title, so the next view looks it up again. Send status, recheck or both.',
      parameters: [pathParam('id', 'Report id.')],
      requestBody: body(obj({ status: oneOf([...REPORT_STATUSES]), recheck: bool() }, { optional: ['status', 'recheck'] }), { status: 'fixed', recheck: true }),
      responses: { '200': ok(ref('MistakeReport')), '400': err('Bad status or recheck, nothing to change, or invalid JSON.'), '415': err('Not JSON.'), ...readOnly, '404': err('No such report, or not the owner.'), ...adminFailed },
    },
  },
  [`${V1}/admin/content`]: {
    get: {
      tags: ['Admin'], summary: 'Content checks: is what the site says still true, with history', operationId: 'adminContent', security: adminReadSession,
      description: `Run by the cron job every ${site.contentChecks.everyDays} days: saved people sampled against Wikidata, impossible dates, home page examples, the contact address, outside links, the daily new-deaths job and the read-through by hand. Reads D1 only. Also shown at /admin/content.`,
      responses: { '200': ok(ref('ContentReport')), ...adminErrors, ...adminLimited, ...adminFailed },
    },
    post: {
      tags: ['Admin'], summary: 'Run the content checks now', operationId: 'adminRunContentChecks', security: adminSession,
      description: 'Takes up to a minute. Replaces the results of an earlier run the same day. Sends no email.',
      requestBody: body(obj({})),
      responses: { '200': ok(ref('ContentReport')), '400': err('Invalid JSON.'), '415': err('Not JSON.'), ...readOnly, ...adminErrors, ...adminFailed },
    },
  },
  [`${V1}/admin/jobs`]: {
    get: {
      tags: ['Admin'], summary: 'Background jobs, job types, run limits and recent cron runs', operationId: 'adminJobs', security: adminReadSession,
      description: 'Active jobs first, then the 50 most recent. `runs` is the last six hours of cron runs (every 10 minutes), each step timed. Also shown at /admin/jobs.',
      responses: { '200': ok(ref('JobsOverview')), ...adminErrors, ...adminLimited, ...adminFailed },
    },
    post: {
      tags: ['Admin'], summary: 'Queue a background job', operationId: 'adminQueueJob', security: adminSession,
      description: 'The cron job works through it a batch per run. Types and their params are listed by GET (`types`). Seeder: `{"type": "seed", "params": {"kind": "movie", "limit": 10000}}`. TMDB changes: `{"type": "changes", "params": {"days": 1}}` (also queued daily by itself). New deaths: `{"type": "deaths", "params": {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}}`, up to 14 days back (also queued daily by itself, from the last day read). Genre backfill: `{"type": "genres"}` (also queued hourly by itself while a saved title has no genres).',
      requestBody: body(obj({ type: oneOf(['seed', 'changes', 'deaths', 'genres', 'best-known']), params: map({}, 'Depends on the type.'), batchSize: int('Items per cron run (default per type, at most the run limit).', { minimum: 1 }), priority: int('-100 to 100; higher runs first (default per type).', { minimum: -100, maximum: 100 }) }, { optional: ['params', 'batchSize', 'priority'] }), { type: 'seed', params: { kind: 'movie', limit: 10000 } }),
      responses: { '200': ok(ref('JobDetail')), '400': err('Unknown type, bad params, a value out of range, or invalid JSON.'), '415': err('Not JSON.'), ...readOnly, ...adminErrors, ...adminFailed },
    },
  },
  [`${V1}/admin/jobs/{id}`]: {
    get: {
      tags: ['Admin'], summary: 'One background job, with its recent failures', operationId: 'adminJob', security: adminReadSession,
      parameters: [pathParam('id', 'Job id.')],
      responses: { '200': ok(ref('JobDetail')), '404': err('No such job, or not the owner.'), ...adminLimited, ...adminFailed },
    },
    patch: {
      tags: ['Admin'], summary: 'Pause, resume, cancel or retry a job, or change its batch size', operationId: 'adminUpdateJob', security: adminSession,
      description: '`retry` puts failed items back in the queue. A change takes effect from the next cron run; a batch already running finishes.',
      parameters: [pathParam('id', 'Job id.')],
      requestBody: body(obj({ action: oneOf(['pause', 'resume', 'cancel', 'retry']), batchSize: int('1 to the run limit (limits.maxItemsPerRun).', { minimum: 1 }), priority: int('-100 to 100; higher runs first.', { minimum: -100, maximum: 100 }) }, { optional: ['action', 'batchSize', 'priority'] }), { action: 'pause' }),
      responses: { '200': ok(ref('JobDetail')), '400': err('That change isn\'t possible now (e.g. resuming a finished job), nothing to change, a value out of range, or invalid JSON.'), '415': err('Not JSON.'), ...readOnly, '404': err('No such job, or not the owner.'), ...adminFailed },
    },
  },
};

const collectionId = pathParam('id', 'Collection id (numeric; stays the same when the slug changes).');
const collectionItemInput = {
  oneOf: [
    obj({ kind: oneOf(['person', 'movie', 'tv']), id: tmdbId(), note: nullable(str('Up to 120 characters, e.g. "Sam Malone in Cheers".')) }, { optional: ['note'] }),
    str('"person:31", "movie:603 A note", or a TMDB or CastCasket link (text after it is the note).', { example: 'movie:603' }),
  ],
};
const collectionFields = {
  name: str('Up to 100 characters.'),
  slug: str('Lowercase letters, digits and hyphens. Default: from the name.', { pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' }),
  description: nullable(str('Up to 400 characters.')),
  startsAt: nullable(str('ISO date or time (or unix seconds) it goes live; null: as soon as it is published.')),
  endsAt: nullable(str('ISO date or time it moves to the archive; null: never.')),
  featured: bool('Pin to the home page while live.'),
  featureRank: int('-100 to 100; higher shows first among featured.', { minimum: -100, maximum: 100 }),
  items: { oneOf: [arr(collectionItemInput), str('One item per line, as in the strings above.')], description: 'Replaces every item, in this order. At most 60; at most 25 new ones (looked up on TMDB) per call.' },
};
const collectionErrors = { '400': err('Bad input (the message says what to fix), or invalid JSON.'), '409': err('That slug is taken.'), '415': err('Not JSON.'), ...readOnly };
adminPaths[`${V1}/admin/collections`] = {
  get: {
    tags: ['Admin'], summary: 'Special collections: every one with its state, schedule, views and problems', operationId: 'adminCollections', security: adminReadSession,
    description: 'Counts per state, the scheduled starts and ends (soonest first), the limits, and every collection (live, scheduled, draft, ended, archived). States are worked out from the dates on each read: nothing has to run for a collection to go live or come down. Also shown at /admin/collections.',
    responses: { '200': ok(ref('CollectionsOverview')), ...adminErrors, ...adminLimited, ...adminFailed },
  },
  post: {
    tags: ['Admin'], summary: 'Create a special collection', operationId: 'adminCreateCollection', security: adminSession,
    description: 'A draft unless `publish` is true. Names and images come from TMDB. `fromPickList` copies the people (and notes) of a pick list first.',
    requestBody: body(obj({ ...collectionFields, publish: bool('Publish now (live, or scheduled when startsAt is ahead).'), fromPickList: str('A pick list id (from /picks/{id}).') }, { optional: [...Object.keys(collectionFields).filter((k) => k !== 'name'), 'publish', 'fromPickList'] }), {
      name: 'Holiday classics', description: 'Who from the cast of the holiday favorites is still with us.', startsAt: '2026-12-01', endsAt: '2027-01-02', featured: true, publish: true, items: ['movie:9001', 'tv:9100 Every Christmas special'],
    }),
    responses: { '200': ok(ref('AdminCollectionDetail')), ...collectionErrors, '404': err('fromPickList: no such pick list, or not the owner.'), ...adminFailed },
  },
};
adminPaths[`${V1}/admin/collections/{id}`] = {
  get: {
    tags: ['Admin'], summary: 'One special collection with its items', operationId: 'adminCollection', security: adminReadSession,
    parameters: [collectionId],
    responses: { '200': ok(ref('AdminCollectionDetail')), '404': err('No such collection, or not the owner.'), ...adminLimited, ...adminFailed },
  },
  patch: {
    tags: ['Admin'], summary: 'Change a collection, publish, unpublish, archive or unarchive it', operationId: 'adminUpdateCollection', security: adminSession,
    description: '`publish`: live now, or scheduled when startsAt is ahead. `unpublish`: back to a private draft. `archive`: into the public archive now (off the home page). Sending `items` replaces them all.',
    parameters: [collectionId],
    requestBody: body(obj({ ...collectionFields, action: oneOf(['publish', 'unpublish', 'archive', 'unarchive']) }, { optional: [...Object.keys(collectionFields), 'action'] }), { action: 'publish' }),
    responses: { '200': ok(ref('AdminCollectionDetail')), ...collectionErrors, '404': err('No such collection, or not the owner.'), ...adminFailed },
  },
  delete: {
    tags: ['Admin'], summary: 'Delete a collection for good', operationId: 'adminDeleteCollection', security: adminSession,
    description: 'Archive it instead to keep the page up.',
    parameters: [collectionId],
    responses: { '200': ok(obj({ deleted: { type: 'boolean', const: true }, id: int(), slug: str() })), ...readOnly, '404': err('No such collection, or not the owner.'), ...adminFailed },
  },
};
adminPaths[`${V1}/admin/collections/{id}/items`] = {
  post: {
    tags: ['Admin'], summary: 'Add one item to a collection', operationId: 'adminAddCollectionItem', security: adminSession,
    description: 'Looked up on TMDB. Goes at the end, or at `position` (from 0). An item already in moves there and keeps its note unless a new one is sent.',
    parameters: [collectionId],
    requestBody: body({ oneOf: [obj({ kind: oneOf(['person', 'movie', 'tv']), id: tmdbId(), note: nullable(str()), position: int(undefined, { minimum: 0 }) }, { optional: ['note', 'position'] }), obj({ ref: str('e.g. "person:31 Sam Malone in Cheers".'), position: int(undefined, { minimum: 0 }) }, { optional: ['position'] })] }, { kind: 'person', id: 1, note: 'The ferry captain' }),
    responses: { '200': ok(ref('AdminCollectionDetail')), ...collectionErrors, '404': err('No such collection, or not the owner.'), ...adminFailed },
  },
  put: {
    tags: ['Admin'], summary: 'Replace every item of a collection, in order', operationId: 'adminSetCollectionItems', security: adminSession,
    description: 'Items already in keep their stored names and images; only new ones are looked up (at most 25 per call).',
    parameters: [collectionId],
    requestBody: body(obj({ items: collectionFields.items }), { items: ['person:1', 'movie:9001 The one with the ferry'] }),
    responses: { '200': ok(ref('AdminCollectionDetail')), ...collectionErrors, '404': err('No such collection, or not the owner.'), ...adminFailed },
  },
};
adminPaths[`${V1}/admin/collections/{id}/items/{ref}`] = {
  delete: {
    tags: ['Admin'], summary: 'Remove one item from a collection', operationId: 'adminRemoveCollectionItem', security: adminSession,
    parameters: [collectionId, pathParam('ref', '"person:31", "movie:603" or "tv:1100".', { type: 'string', example: 'person:31' })],
    responses: { '200': ok(ref('AdminCollectionDetail')), '400': err('Not a valid ref.'), ...readOnly, '404': err('No such collection or item, or not the owner.'), ...adminFailed },
  },
};

const postId = pathParam('id', 'Post id (numeric; stays the same when the slug changes).');
const postFields = {
  title: str('Up to 140 characters.'),
  slug: str('Lowercase letters, digits and hyphens. Default: from the title.'),
  summary: nullable(str('Up to 320 characters.')),
  body: str('The post in Markdown. A line that is only `{{movie:603}}` (or tv:, person:, list:, collection:, with an optional caption after the ref) embeds a card; `[text](movie:603)` and links to site pages count as mentions too. Raw HTML is shown as text. It may start with front matter (`---` lines with title, slug, summary, publish, author, note, cover), which fills those fields when they are not sent on their own.'),
  cover: nullable(str('A mention to use as the cover ("movie:603"); null: the first one with an image.')),
  author: nullable(str('Byline; null: the site name.')),
  note: nullable(str('Only the owner sees it (sources, why this topic).')),
  publishAt: nullable(dateTime('When it goes live once published; null: as soon as it is published. A date (2026-12-31) means midnight UTC.')),
};
const postErrors = { '400': err('Bad input (the message says what to fix, e.g. an unknown mention), or invalid JSON.'), '409': err('That slug is taken.'), '415': err('Not JSON.'), ...readOnly };
adminPaths[`${V1}/admin/posts`] = {
  get: {
    tags: ['Admin'], summary: 'Blog posts: every one with its state, schedule, views and problems', operationId: 'adminPosts', security: adminReadSession,
    description: 'Counts per state, the scheduled posts (soonest first), the limits, and every post (scheduled, drafts, live, archived). States are worked out from the fields on each read: nothing has to run for a scheduled post to go live. Also shown at /admin/posts.',
    responses: { '200': ok(ref('PostsOverview')), ...adminErrors, ...adminLimited, ...adminFailed },
  },
  post: {
    tags: ['Admin'], summary: 'Create a blog post', operationId: 'adminCreatePost', security: adminSession,
    description: 'A draft unless `publish` is true (then live, or scheduled when `publishAt` is ahead; a `publishAt` already past means now). New people, movies and shows it mentions are looked up on TMDB (at most 25 per call, 40 mentions in all); a bad mention saves nothing.',
    requestBody: body(obj({ ...postFields, publish: bool('Publish now (live, or scheduled when publishAt is ahead).') }, { optional: [...Object.keys(postFields).filter((k) => k !== 'body'), 'publish'] }), {
      title: 'The movie stars we lost in 2026',
      summary: 'Who died this year, and the casts they leave behind.',
      body: 'It was a hard year for westerns.\n\n{{person:1}}\n\nSee also [the list](list:recent-deaths).',
      publishAt: '2026-12-31T14:00:00Z',
    }),
    responses: { '200': ok(ref('AdminPostDetail')), ...postErrors, ...adminFailed },
  },
};
adminPaths[`${V1}/admin/posts/preview`] = {
  post: {
    tags: ['Admin'], summary: 'Render a post without saving it', operationId: 'adminPreviewPost', security: adminSession,
    description: 'What the editor preview shows: the HTML, mentions, cover and reading time for a `body` (front matter allowed). Looks up new mentions on TMDB like a save. `id` reuses that post\'s stored mentions. Saves nothing.',
    requestBody: body(obj({ body: postFields.body, cover: postFields.cover, id: int('An existing post, to reuse its mentions.') }, { optional: ['cover', 'id'] }), { body: '{{movie:9001}}' }),
    responses: { '200': ok(ref('PostPreview')), ...postErrors, ...adminFailed },
  },
};
adminPaths[`${V1}/admin/posts/{id}`] = {
  get: {
    tags: ['Admin'], summary: 'One blog post with its Markdown', operationId: 'adminPost', security: adminReadSession,
    parameters: [postId],
    responses: { '200': ok(ref('AdminPostDetail')), '404': err('No such post, or not the owner.'), ...adminLimited, ...adminFailed },
  },
  patch: {
    tags: ['Admin'], summary: 'Change a post, publish, unpublish, archive or unarchive it', operationId: 'adminUpdatePost', security: adminSession,
    description: 'Any of the fields, and/or an `action`: publish (live, or scheduled by publishAt; a publishAt already past means now), unpublish (back to draft), archive, unarchive. A new `body` is rendered and its mentions looked up again.',
    parameters: [postId],
    requestBody: body(obj({ ...postFields, action: oneOf(['publish', 'unpublish', 'archive', 'unarchive']) }, { optional: [...Object.keys(postFields), 'action'] }), { action: 'publish', publishAt: '2026-12-31T14:00:00Z' }),
    responses: { '200': ok(ref('AdminPostDetail')), ...postErrors, '404': err('No such post, or not the owner.'), ...adminFailed },
  },
  delete: {
    tags: ['Admin'], summary: 'Delete a post for good', operationId: 'adminDeletePost', security: adminSession,
    description: 'Removes the post, its mentions and its view counts. To take a post down but keep its link working, archive it instead.',
    parameters: [postId],
    responses: { '200': ok(obj({ deleted: { type: 'boolean', const: true }, id: int(), slug: str() })), ...readOnly, '404': err('No such post, or not the owner.'), ...adminFailed },
  },
};

const counts = (description?: string) => map(num(), description);
const followed = obj({ kind: ref('FavoriteKind'), id: tmdbId(), name: str(), path: nullable(str()), followers: int() });
const jobProps: Record<string, Schema> = {
    id: int(),
    type: str('"seed", "changes", "deaths", "genres" or "best-known".'),
    label: str(),
    params: map({}, 'As queued.'),
    status: oneOf(['queued', 'running', 'paused', 'done', 'cancelled', 'failed']),
    phase: oneOf(['load', 'process'], 'load: building the item list. process: working through it.'),
    priority: int(),
    batchSize: int('Most items per cron run.'),
    progress: obj({ total: int(), done: int(), skipped: int('Already saved, or gone from TMDB.'), failed: int(), remaining: int(), percent: nullable(num()) }),
    runs: int('Cron runs that worked on it.'),
    ratePerHour: nullable(num('Items handled per hour since it started.')),
    etaSeconds: nullable(int('Time left at that rate.')),
    lastError: nullable(str()),
    createdBy: str('"token", "session" or "cron".'),
    createdAt: dateTime(),
    startedAt: nullable(dateTime()),
    lastRunAt: nullable(dateTime()),
    finishedAt: nullable(dateTime()),
};

const usd = (d?: string) => num(d);
const reportStatus = oneOf(['ok', 'warn', 'over']);
const CHANNEL = oneOf(['search', 'ai', 'social', 'community', 'share', 'campaign', 'referral', 'direct', 'unknown'], 'Group of sources.');
const adminCollectionProps: Record<string, Schema> = {
  ...collectionSummaryProps,
  id: int('Stable id for the admin endpoints.'),
  published: bool('False while a draft.'),
  public: bool('Anyone can see it: live, ended, or archived after being published.'),
  featureRank: int(),
  archivedAt: nullable(dateTime()),
  createdAt: dateTime(),
  publishedAt: nullable(dateTime('First published.')),
  createdBy: oneOf(['token', 'session']),
  nextChange: nullable(obj({ change: oneOf(['goes-live', 'ends']), at: dateTime() })),
  views: obj({ last7d: int(), last30d: int() }, { description: 'Page and API views (people, not bots).' }),
  problems: arr(str(), 'Things worth fixing, e.g. an empty collection.'),
};

const adminPostProps: Record<string, Schema> = {
  ...postSummaryProps,
  id: int('Stable id for the admin endpoints.'),
  state: ref('PostState'),
  published: bool('False while a draft.'),
  public: bool('Anyone can read it at its link: live, or archived after being published.'),
  publishAt: nullable(dateTime('Set publish time; null: when published.')),
  publishedAt: nullable(dateTime('First published.')),
  archivedAt: nullable(dateTime()),
  createdAt: dateTime(),
  createdBy: oneOf(['token', 'session']),
  note: nullable(str('Owner-only note.')),
  words: int(),
  views: obj({ last7d: int(), last30d: int() }, { description: 'Page and API views (people, not bots).' }),
  problems: arr(str(), 'Things worth fixing, e.g. no summary or no cover.'),
};

const adminSchemas: Record<string, Schema> = {
  AdminPost: obj(adminPostProps),
  AdminPostDetail: obj({
    ...adminPostProps,
    body: str('The Markdown as written (front matter removed).'),
    html: str('Rendered, as the public API serves it.'),
    coverChoices: arr(str(), 'Mentions with an image, usable as `cover`.'),
  }),
  PostsOverview: obj({
    summary: obj({ draft: int(), scheduled: int(), live: int(), archived: int(), total: int() }),
    upcoming: arr(obj({ id: int(), slug: str(), title: str(), at: dateTime() }), 'Scheduled posts, soonest first.'),
    limits: obj({ maxMentions: int(), lookupsPerChange: int('New people, movies and shows looked up on TMDB per save.'), maxBodyChars: int(), homeMax: int('Latest posts on the home page.'), aboutMax: int('Posts in "Written about this".'), perPage: int(), feedMax: int('Posts in the RSS feed.'), cacheSeconds: int('How long public pages and answers are cached, so how late a scheduled post can show.') }),
    posts: arr(ref('AdminPost'), 'Scheduled first, then drafts, live, archived; newest first within each.'),
  }),
  PostPreview: obj({
    title: nullable(str('From the front matter, if any.')),
    summary: nullable(str('From the front matter, if any.')),
    html: str(),
    mentions: arr(ref('PostMention')),
    cover: nullable(ref('PostCover')),
    words: int(),
    readingMinutes: int(),
  }),
  AdminCollection: obj(adminCollectionProps),
  AdminCollectionDetail: obj({
    ...adminCollectionProps,
    items: arr(obj({ kind: oneOf(['person', 'movie', 'tv']), id: tmdbId(), name: str(), note: nullable(str()), position: int(), image: nullable(url()), path: str(), year: nullable(int()) })),
  }),
  CollectionsOverview: obj({
    summary: obj({ draft: int(), scheduled: int(), live: int(), ended: int(), archived: int(), total: int(), featuredLive: int('Live and featured: on the home page now.'), public: int() }),
    upcoming: arr(obj({ id: int(), slug: str(), name: str(), change: oneOf(['goes-live', 'ends']), at: dateTime() }), 'Scheduled starts and ends, soonest first.'),
    limits: obj({ maxItems: int(), lookupsPerChange: int('New items looked up on TMDB per change.'), homeMax: int('Featured collections shown on the home page.'), cacheSeconds: int('How long public pages and answers are cached, so how late a scheduled change can show.') }),
    collections: arr(ref('AdminCollection'), 'Live first, then scheduled, drafts, ended, archived.'),
  }),
  SiteReport: obj(
    {
      spec: { type: 'string', const: 'site-report' },
      specVersion: { type: 'integer', const: 1 },
      generatedAt: dateTime(),
      site: obj({ id: str('Stable slug.'), name: str(), url: url(), description: str(), version: str('Short commit.'), environment: str(), repository: url(), platform: str() }),
      status: oneOf(['ok', 'degraded', 'down'], 'down: a critical check fails. degraded: any check is not ok.'),
      checks: arr(obj({ id: str(), label: str(), status: oneOf(['ok', 'warn', 'fail']), critical: bool(), detail: str(), observedAt: dateTime() }, { optional: ['observedAt'] })),
      costs: nullable(
        obj({
          currency: str(),
          period: obj({ month: str('YYYY-MM'), start: date(), end: date(), current: bool() }),
          estimated: usd(),
          projected: nullable(usd()),
          lines: arr(
            obj(
              { provider: str(), service: str(), account: str('Opaque id of the Cloudflare account (hash), same on every site on it.'), usage: counts(), included: nullable(counts()), estimated: usd(), projected: nullable(usd()), note: str() },
              { optional: ['account', 'note'] },
            ),
          ),
          fixed: arr(obj({ name: str(), monthly: usd(), account: str(), note: str() }, { optional: ['account', 'note'] })),
        }),
      ),
      limits: arr(
        obj({ id: str('Stable id, e.g. "cloudflare.d1.database-size".'), label: str(), used: num(), limit: num(), unit: str(), period: oneOf(['day', 'month', 'none']), kind: oneOf(['hard', 'included']), share: num(), status: reportStatus }),
        'The usage report\'s limits, with `key` named `id`. Worst first.',
      ),
      limitStatus: reportStatus,
      metrics: arr(obj({ id: str(), label: str(), value: nullable(num()), unit: str(), window: oneOf(['total', 'day', '7d', '30d', 'month']), group: str(), previous: nullable(num('The same window one step earlier.')) }, { optional: ['previous'] })),
      series: arr(obj({ id: str(), label: str(), unit: str(), points: arr(obj({ date: date(), value: nullable(num()) })) })),
      jobs: nullable(
        obj({
          summary: obj({ active: int(), paused: int(), failed: int(), finished24h: int() }),
          items: arr(
            obj({
              id: str(),
              type: str(),
              label: str(),
              status: oneOf(['queued', 'running', 'paused', 'done', 'cancelled', 'failed']),
              progress: obj({ total: nullable(int()), done: int(), failed: int(), percent: nullable(num()) }),
              etaSeconds: nullable(int()),
              lastError: nullable(str()),
              createdAt: dateTime(),
              updatedAt: nullable(dateTime()),
              actions: arr(oneOf(['pause', 'resume', 'cancel', 'retry']), 'Allowed now, with ADMIN_TOKEN.'),
            }),
          ),
          control: obj({ url: str('Template with {id}.'), method: oneOf(['PATCH']), body: map(str()), token: oneOf(['write']) }),
        }),
      ),
      links: arr(obj({ rel: str(), label: str(), url: url() })),
      warnings: arr(str()),
    },
    { description: 'Open "site report" shape, spec version 1 (docs/site-report.md).' },
  ),
  ContentReport: obj({
    lastRunAt: nullable(dateTime()),
    everyDays: int(),
    accuracy: nullable(num('Percent of sampled people whose saved status matches Wikidata, at the last run that could check it.')),
    problems: int('Checks with a problem at the last run.'),
    checks: arr(
      obj({
        id: oneOf(['accuracy', 'dates', 'examples', 'contact', 'links', 'updates', 'review']),
        label: str(),
        about: str('What it looks at.'),
        status: oneOf(['ok', 'problem', 'skipped'], 'skipped: it could not be checked this time.'),
        checked: int(),
        found: int('How many were wrong.'),
        detail: str(),
        items: arr(obj({ text: str(), url: url() }, { optional: ['url'] }), 'What was wrong, at most 10.'),
      }),
      'The last run.',
    ),
    history: arr(obj({ day: date(), accuracy: nullable(num()), sampled: int(), problems: int(), skipped: int() }), 'One entry per run, oldest first (about a year).'),
    reviews: arr(obj({ date: date(), pr: nullable(int()), issues: arr(int(), 'GitHub issues opened for what was wrong.'), summary: str() }), 'Read-throughs by hand, newest first.'),
  }),
  Job: obj(jobProps),
  JobDetail: obj({
    ...jobProps,
    cursor: { description: 'Job state between runs (e.g. the export file read, or the next feed page).' },
    recentFailures: arr(obj({ ref: str('e.g. "movie:603".'), error: nullable(str()), at: nullable(dateTime()) }), 'The 20 most recent.'),
  }),
  JobsOverview: obj({
    generatedAt: dateTime(),
    limits: obj({ cronEveryMinutes: int(), maxItemsPerRun: int(), timeBudgetMs: int(), dailyChanges: bool() }),
    types: arr(obj({ type: str(), label: str(), description: str(), priority: int(), defaultBatchSize: int(), params: map(str(), 'Param name → what it means.') })),
    jobs: arr(ref('Job')),
    runs: arr(
      obj(
        {
          at: dateTime(),
          ms: int(),
          added: arr(str()),
          refreshed: arr(str()),
          alerts: obj({ checked: int(), newlyDead: int(), emailed: int() }),
          purged: int(),
          jobs: arr(obj({ id: int(), type: str(), phase: oneOf(['load', 'process']), items: int(), done: int(), skipped: int(), failed: int(), status: str(), error: str() }, { optional: ['error'] })),
          steps: arr(obj({ name: str(), ok: bool(), ms: int(), error: str() }, { optional: ['error'] })),
        },
        { optional: ['purged', 'jobs', 'steps'] },
      ),
      'Newest first.',
    ),
  }),
  UsageReport: obj({
    site: str(),
    url: url(),
    version: { type: 'integer', const: 1 },
    generatedAt: dateTime(),
    period: obj({ month: str('YYYY-MM'), start: date(), end: date('Last day counted.'), days: int(), daysInMonth: int(), current: bool() }),
    currency: { type: 'string', const: 'USD' },
    lines: arr(
      obj(
        { provider: str(), service: str(), usage: counts('What was used this period.'), included: nullable(counts('What the plan includes per month.')), estimatedUsd: num('Beyond what is included, if this site were alone on the account.'), projectedUsd: nullable(num('The month so far plus the pace of the last few full days for the days left.')), note: str() },
        { optional: ['note'] },
      ),
    ),
    fixed: arr(obj({ name: str(), monthlyUsd: num(), note: str() }, { optional: ['note'] })),
    totals: obj({ usageUsd: num(), fixedUsd: num(), estimatedUsd: num(), projectedUsd: nullable(num()) }),
    storage: nullable(obj({ databaseBytes: int(), tables: arr(obj({ name: str(), rows: int() }), 'Largest first.') })),
    limits: arr(
      obj({
        key: str('Stable id, e.g. "cloudflare.d1.database-size".'),
        label: str(),
        used: num(),
        limit: num(),
        unit: oneOf(['bytes', 'requests', 'rows', 'cpu-ms', 'emails']),
        period: oneOf(['day', 'month', 'none']),
        kind: oneOf(['hard', 'included'], 'hard: things stop past it. included: past it you pay more.'),
        share: num('used ÷ limit (can pass 1).'),
        status: oneOf(['ok', 'warn', 'over']),
      }),
      'Worst first.',
    ),
    limitStatus: oneOf(['ok', 'warn', 'over']),
    traffic: obj({
      daily: arr(
        obj(
          { date: date(), requests: int(), errors: int(), cpuMs: num(), d1RowsRead: int(), d1RowsWritten: int(), edgeRequests: int(), bytes: int(), cachedBytes: int(), pageViews: int(), uniqueVisitors: int() },
          { optional: ['edgeRequests', 'bytes', 'cachedBytes', 'pageViews', 'uniqueVisitors'] },
        ),
        'One per day of the period. Edge fields only with CF_ZONE_ID.',
      ),
      edge: nullable(
        obj({
          requests: int(), cachedRequests: int(), cacheRatio: num(), bytes: int(), cachedBytes: int(), pageViews: int(), uniqueVisitors: int(), threats: int(),
          statusCodes: counts('Requests by HTTP status.'),
          countries: arr(obj({ country: str(), requests: int(), bytes: int() }), 'Top 10.'),
        }),
        'Null without CF_ZONE_ID.',
      ),
      site: nullable(obj({ pageViews: nullable(counts('Human page views by kind.')), users: int(), newUsers: int(), newFollows: int(), newPickLists: int() })),
      paths: arr(
        obj({ date: date(), path: str(), browsers: int(), bots: int(), tmdb: int(), wikidata: int() }),
        'Requests that reached the site and the lookups they caused, by kind of page, for the last 7 days of the period. Estimated from a sample.',
      ),
    }),
    warnings: arr(str()),
  }),
  UserReport: obj({
    site: str(),
    version: { type: 'integer', const: 1 },
    generatedAt: dateTime(),
    users: obj({ total: int(), verified: int(), unverified: int() }),
    signups: obj({ last1d: int(), last7d: int(), last30d: int(), daily: arr(obj({ date: date(), signups: int() }), '30 days, today last.') }),
    signInMethods: obj({ email: int(), google: int(), both: int(), other: counts() }),
    active: obj({ last1d: int(), last7d: int(), last30d: int(), signedIn: int() }),
    follows: obj({
      total: int(),
      byKind: obj({ movie: int(), tv: int(), person: int() }),
      usersWithAny: int(),
      averagePerUser: num(),
      averagePerFollower: num(),
      distribution: obj({ none: int(), '1': int(), '2-5': int(), '6-20': int(), '21+': int() }),
      last7d: int(),
      last30d: int(),
    }),
    topFollowed: obj({ titles: arr(followed), people: arr(followed) }),
    picks: obj({ lists: int(), people: int(), usersWithAny: int() }),
    alerts: obj({ optedIn: int(), optedInVerified: int(), emailsSentLast30d: int(), alertsSent: int() }),
    profiles: obj({ public: nullable(int()) }),
  }),
};

const rate = obj({ signups: int(), activated: int(), rate: nullable(num('Percent, one decimal.')) });
const reportSchema = obj({
  id: int(),
  kind: oneOf([...REPORT_KINDS]),
  tmdbId: tmdbId(),
  name: nullable(str('From our own records, when known.')),
  path: nullable(str('Page on the site.')),
  problem: oneOf([...REPORT_PROBLEMS]),
  problemLabel: str(),
  note: nullable(str()),
  count: int('Times reported while open.'),
  status: oneOf([...REPORT_STATUSES]),
  createdAt: dateTime(),
  updatedAt: dateTime(),
});
adminSchemas.MistakeReport = reportSchema;
adminSchemas.MistakeReportList = obj({ items: arr(ref('MistakeReport')), total: int('Matching the status filter.'), counts: obj({ open: int(), fixed: int(), dismissed: int() }) });
adminSchemas.GrowthReport = obj({
  site: str(),
  version: { type: 'integer', const: 1 },
  generatedAt: dateTime(),
  visits: obj({
    last1d: int('Today (UTC).'),
    last7d: int(),
    previous7d: int('The 7 days before that.'),
    last30d: int(),
    daily: arr(obj({ date: date(), visits: int(), signups: int() }), '30 days, today last.'),
    byChannel: arr(obj({ channel: CHANNEL, visits7d: int(), visits30d: int(), signups30d: int(), activated30d: int() })),
    bySource: arr(obj({ source: str('"google", "reddit", "share", "direct", "campaign-<name>", a referring host, …'), channel: CHANNEL, visits7d: int(), visits30d: int(), signups30d: int(), activated30d: int() }), 'Top 30 by visits in 30 days. Accounts from before tracking count as "unknown".'),
    byLanding: arr(obj({ landing: str('person, movie, tv, list, picks, profile, home, search or other.'), visits30d: int(), signups30d: int() })),
  }),
  funnel: obj({ visits: int(), signups: int(), activated: int(), signupRate: nullable(num()), activationRate: nullable(num()) }, { description: 'Last 30 days.' }),
  activation: obj({ follows: int(), hours: int(), last7d: rate, last30d: rate }, { description: 'Cohorts of accounts at least `hours` old: created 1–8 and 1–31 days ago.' }),
  shares: obj({ visits7d: int(), visits30d: int(), signups30d: int() }, { description: 'Links shared with the Share button (?ref=share).' }),
  sitemap: obj({
    url: url(),
    files: arr(str(), 'Files the index lists, under /sitemaps/.'),
    urls: obj({ pages: int(), titles: int('Saved titles with a known death.'), people: int('People who have died, and living people in those titles.'), total: int() }),
    people: obj({ alive: int(), dead: int() }),
    lastUpdated: nullable(date()),
    newTitles7d: int('Titles first saved in the last 7 days.'),
  }),
  reports: obj({ open: int('Open reports.'), openReports: int('Submissions behind them (repeats count).'), last7d: int(), total: int(), oldestOpen: nullable(dateTime()) }),
  newsMoments: obj({
    days: int(),
    items: arr(obj({ personId: tmdbId(), name: str(), path: str(), died: date(), followers: int(), views7d: int(), titles: int('Saved titles they were in.') }), 'Most followed, then most viewed, up to 10.'),
  }),
});

const description = `JSON for the ${site.name} website and apps: search a movie or TV show and see who in the cast is alive or dead.

- **IDs** are TMDB ids. Every response allows any origin (CORS \`*\`). Public lookups are cacheable for 5 minutes; signed-in answers are \`private, no-store\`.
- **Errors** are \`{"error": "message"}\` with a fitting status. Lookups are limited to 120 a minute per IP (\`429\`).
- **Stability:** fields may be added in v1 but are never renamed or removed; a breaking change gets \`/api/v2\`. Clients should ignore fields they don't know.
- **Accounts:** sign up or in at \`/api/auth/*\`, read the \`set-auth-token\` response header, and send \`Authorization: Bearer <token>\` on every request (sessions last 60 days). Changes must send \`content-type: application/json\` (\`415\` otherwise).
- **Attribution:** credit TMDB in any app that shows this data ("This product uses the TMDB API but is not endorsed or certified by TMDB."), and JustWatch wherever you show where to watch.`;

const tags = [
  { name: 'Titles', description: 'Movies, shows, seasons and episodes with their cast.' },
  { name: 'People', description: 'Actors and actresses.' },
  { name: 'Lists', description: 'Lists built from saved titles.' },
  { name: 'Site', description: 'Index, changelog, status and health.' },
  { name: 'Images', description: 'Share cards.' },
  { name: 'Embeds', description: 'Badges and live cards for other sites, refreshed on a schedule that fits how likely they are to change.' },
  { name: 'Auth', description: 'Better Auth endpoints the app needs: sign up, sign in, sessions, email confirmation, password reset.' },
  { name: 'Account', description: 'Signed in: you and what you follow ("follow" is a favorite).' },
  { name: 'Pick lists', description: 'Named lineups of up to 20 people, shareable and followable.' },
  { name: 'Blog', description: 'Posts by the site owner about movies, shows, people, lists and collections, linking to their pages. Also at /blog and /blog/rss.xml.' },
  { name: 'Collections', description: 'Hand-picked special collections of people, movies and shows (made by the site owner), with live, scheduled and archived ones.' },
  { name: 'Profiles', description: 'Opt-in public profiles.' },
  { name: 'Alerts', description: 'Death alert emails.' },
];

const securitySchemes = {
  bearerAuth: { type: 'http', scheme: 'bearer', description: 'Session token from the `set-auth-token` header of sign-up or sign-in (the app).' },
  cookieAuth: { type: 'apiKey', in: 'cookie', name: '__Secure-better-auth.session_token', description: 'The website\'s session cookie (better-auth.session_token on http://localhost).' },
};

export type OpenApiDoc = {
  openapi: string;
  info: Record<string, unknown>;
  servers: { url: string }[];
  tags: { name: string; description: string }[];
  paths: Record<string, Record<string, Schema>>;
  components: { schemas: Record<string, Schema>; securitySchemes: Record<string, Schema> };
};

/** The public API: everything but the owner's endpoints. */
export function publicSpec(): OpenApiDoc {
  return {
    openapi: '3.1.0',
    info: {
      title: `${site.name} API`,
      version: '1',
      description,
      contact: { name: site.name, url: `${site.url}/api` },
      license: { name: 'Data: TMDB and Wikidata terms', url: 'https://www.themoviedb.org/api-terms-of-use' },
    },
    servers: [{ url: site.url }],
    tags,
    paths,
    components: { schemas, securitySchemes },
  };
}

/** Public API plus the owner-only endpoints (served only to the owner). */
export function adminSpec(): OpenApiDoc {
  const doc = publicSpec();
  return {
    ...doc,
    info: { ...doc.info, title: `${site.name} API (with owner endpoints)` },
    tags: [...doc.tags, {
        name: 'Admin',
        description:
          'Owner only; everyone else gets 404, as if the endpoint did not exist. Two bearer tokens: `ADMIN_TOKEN` (everything) and the optional, read-only `ADMIN_READ_TOKEN` (every GET; changes answer 403), meant for a dashboard. The jobs endpoints and this spec also take a signed-in owner session (a confirmed address in ADMIN_EMAILS). Changes must send JSON. Answers are `private, no-store`. A valid token skips the per-IP limit; without one, GETs under /api/v1/ share the 120-a-minute limit. No CORS preflight (OPTIONS): call these from a server.',
      }],
    paths: { ...doc.paths, ...adminPaths },
    components: {
      schemas: { ...doc.components.schemas, ...adminSchemas },
      securitySchemes: {
        ...doc.components.securitySchemes,
        adminToken: { type: 'http', scheme: 'bearer', description: 'The ADMIN_TOKEN secret: every owner endpoint, reads and changes.' },
        adminReadToken: { type: 'http', scheme: 'bearer', description: 'The ADMIN_READ_TOKEN secret (optional): every owner GET, no changes. For a dashboard.' },
      },
    },
  };
}
