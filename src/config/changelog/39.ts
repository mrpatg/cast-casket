import type { ChangelogFile } from '../changelog';

export default {
  date: '2026-12-18',
  title: 'API in Postman with one download',
  changes: [
    'The API page now has a ready-made Postman collection and the OpenAPI spec as downloads, so developers can try every endpoint in Postman, Insomnia or Bruno right away.',
    'Both always match the live API.',
  ],
} satisfies ChangelogFile;
