import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-11',
  title: 'API docs',
  changes: [
    'A new API page lists every endpoint with its parameters, responses and examples.',
    'The same documentation is available as a standard OpenAPI file at /openapi.json, for building apps on top of CastCasket.',
  ],
} satisfies ChangelogFile;
