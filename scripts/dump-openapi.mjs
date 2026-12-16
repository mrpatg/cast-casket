// Prints the public OpenAPI spec (src/lib/openapi.ts) as JSON, without
// starting the site. Used by the mobile app contract check in CI:
//   node scripts/dump-openapi.mjs > openapi.json
import { build } from 'esbuild';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const dir = await mkdtemp(join(tmpdir(), 'openapi-'));
try {
  // Worker-only modules are stubbed: building the spec never calls them.
  const stub = join(dir, 'cloudflare-workers.mjs');
  await writeFile(stub, 'export const env = {}; export const waitUntil = () => {};\n');
  const out = join(dir, 'spec.mjs');
  await build({
    stdin: {
      contents: `import { publicSpec } from './src/lib/openapi.ts'; export default publicSpec();`,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: out,
    alias: { 'cloudflare:workers': stub },
    loader: { '.wasm': 'empty', '.bin': 'empty', '.ttf': 'empty', '.png': 'empty' },
    logLevel: 'error',
  });
  const { default: spec } = await import(pathToFileURL(out).href);
  process.stdout.write(JSON.stringify(spec, null, 2) + '\n');
} finally {
  await rm(dir, { recursive: true, force: true });
}
