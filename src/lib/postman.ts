/**
 * The public API as a Postman collection (v2.1), served at /postman.json and
 * offered on /api. Built from the OpenAPI document on every request, like
 * /openapi.json, so it follows every API change with no manual step:
 * one folder per tag, one request per operation, `{{baseUrl}}` and `{{token}}`
 * as collection variables. Sign-up and sign-in save the session token into
 * `{{token}}`, so signed-in requests work right after.
 */
import type { OpenApiDoc } from './openapi';

type Schema = Record<string, any>;
type Param = { name: string; in: string; required?: boolean; description?: string; schema?: Schema; example?: unknown };

export const POSTMAN_SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** Follows a local $ref (#/components/schemas/Name). */
function resolve(doc: OpenApiDoc, s: Schema | undefined): Schema | undefined {
  let out = s;
  for (let i = 0; out?.$ref && i < 10; i++) out = doc.components.schemas[String(out.$ref).split('/').pop()!];
  return out;
}

/** A sample value for a schema: its example, default or first enum value, else a placeholder by type. */
export function sample(doc: OpenApiDoc, s: Schema | undefined, depth = 0): unknown {
  const r = resolve(doc, s);
  if (!r || depth > 6) return null;
  if (r.example !== undefined) return r.example;
  if (r.default !== undefined) return r.default;
  if (Array.isArray(r.enum)) return r.enum.find((v: unknown) => v !== null) ?? null;
  if (r.oneOf || r.anyOf) return sample(doc, (r.oneOf ?? r.anyOf).find((o: Schema) => o.type !== 'null'), depth + 1);
  const type = Array.isArray(r.type) ? r.type.find((t: string) => t !== 'null') : r.type;
  switch (type) {
    case 'object':
      return Object.fromEntries(Object.entries((r.properties ?? {}) as Record<string, Schema>).map(([k, v]) => [k, sample(doc, v, depth + 1)]));
    case 'array':
      return [sample(doc, r.items, depth + 1)];
    case 'integer':
    case 'number':
      return r.minimum ?? 0;
    case 'boolean':
      return false;
    case 'string':
      return r.format === 'email' ? 'you@example.com' : r.format === 'date' ? '2000-01-01' : r.format === 'date-time' ? '2000-01-01T00:00:00Z' : r.minLength ? 'x'.repeat(r.minLength) : '';
    default:
      return null;
  }
}

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const paramValue = (doc: OpenApiDoc, p: Param) => text(p.example ?? resolve(doc, p.schema)?.example ?? resolve(doc, p.schema)?.default ?? (p.required ? sample(doc, p.schema) : ''));

/** True when the operation needs a session (bearer works; the cookie is the website's). */
const needsToken = (op: Schema) => Array.isArray(op.security) && op.security.length > 0 && !op.security.some((s: Schema) => Object.keys(s).length === 0);
const setsToken = (op: Schema) => Object.values((op.responses ?? {}) as Record<string, Schema>).some((r) => r?.headers?.['set-auth-token']);

function request(doc: OpenApiDoc, path: string, method: string, op: Schema, shared: Param[]) {
  const params = [...shared, ...((op.parameters ?? []) as Param[])];
  const segments = path.replace(/^\//, '').split('/').map((s) => s.replace(/\{([^}]+)\}/g, ':$1'));
  const query = params.filter((p) => p.in === 'query').map((p) => ({ key: p.name, value: paramValue(doc, p), description: p.description ?? '', ...(p.required ? {} : { disabled: true }) }));
  const enabled = query.filter((q) => !('disabled' in q));
  const raw = `{{baseUrl}}/${segments.join('/')}${enabled.length ? `?${enabled.map((q) => `${q.key}=${q.value}`).join('&')}` : ''}`;
  const content = op.requestBody?.content?.['application/json'];
  const body = content ? (content.example ?? sample(doc, content.schema)) : undefined;
  const item: Schema = {
    name: op.summary ?? `${method.toUpperCase()} ${path}`,
    request: {
      method: method.toUpperCase(),
      header: content ? [{ key: 'Content-Type', value: 'application/json' }] : [],
      url: {
        raw,
        host: ['{{baseUrl}}'],
        path: segments,
        ...(query.length ? { query } : {}),
        ...(path.includes('{') ? { variable: params.filter((p) => p.in === 'path').map((p) => ({ key: p.name, value: paramValue(doc, p), description: p.description ?? '' })) } : {}),
      },
      ...(op.description ? { description: op.description } : {}),
      ...(body !== undefined ? { body: { mode: 'raw', raw: JSON.stringify(body, null, 2), options: { raw: { language: 'json' } } } } : {}),
      ...(needsToken(op) ? { auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] } } : {}),
    },
    response: [],
  };
  if (setsToken(op)) {
    item.event = [{
      listen: 'test',
      script: { type: 'text/javascript', exec: ["const token = pm.response.headers.get('set-auth-token');", "if (token) pm.collectionVariables.set('token', token);"] },
    }];
  }
  return item;
}

/** The OpenAPI document as a Postman v2.1 collection. */
export function postmanCollection(doc: OpenApiDoc) {
  const folders = new Map<string, Schema[]>(doc.tags.map((t) => [t.name, []]));
  for (const [path, pathItem] of Object.entries(doc.paths)) {
    const shared = (pathItem.parameters ?? []) as unknown as Param[];
    for (const method of METHODS) {
      const op = pathItem[method] as Schema | undefined;
      if (!op) continue;
      const tag = (op.tags?.[0] as string | undefined) ?? 'Other';
      if (!folders.has(tag)) folders.set(tag, []);
      folders.get(tag)!.push(request(doc, path, method, op, shared));
    }
  }
  const baseUrl = doc.servers[0]?.url ?? '';
  return {
    info: {
      name: String(doc.info.title),
      description: `${String(doc.info.description ?? '')}\n\nMade from ${baseUrl}/openapi.json (API version ${String(doc.info.version)}). Sign up or sign in first: the token is saved in {{token}} for the signed-in requests.`,
      schema: POSTMAN_SCHEMA,
    },
    item: [...folders]
      .filter(([, items]) => items.length)
      .map(([name, items]) => ({ name, description: doc.tags.find((t) => t.name === name)?.description ?? '', item: items })),
    variable: [
      { key: 'baseUrl', value: baseUrl, type: 'string' },
      { key: 'token', value: '', type: 'string' },
    ],
  };
}
