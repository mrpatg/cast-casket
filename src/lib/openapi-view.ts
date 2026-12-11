/**
 * Turns the OpenAPI document (src/lib/openapi.ts) into plain rows for the
 * /api docs page: operations grouped by tag, type labels and flattened
 * field tables. No client-side code; the page is server-rendered HTML.
 */
import type { OpenApiDoc } from './openapi';

type Schema = Record<string, any>;

export interface Field {
  name: string;
  type: string;
  required: boolean;
  description: string;
  depth: number;
}

export interface Operation {
  id: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  signIn: 'required' | 'optional' | 'admin' | null;
  params: { name: string; in: string; type: string; required: boolean; description: string }[];
  body: { type: string; fields: Field[]; example?: string } | null;
  responses: { status: string; description: string; type: string | null; fields: Field[]; example?: string }[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A tiny, safe Markdown subset: paragraphs, "- " lists, **bold**, `code`, [links](url). */
export function md(text: string | undefined): string {
  if (!text) return '';
  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const out: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`);
    list = [];
  };
  for (const block of text.split(/\n{2,}/)) {
    for (const line of block.split('\n')) {
      if (line.startsWith('- ')) list.push(line.slice(2));
      else {
        flush();
        if (line.trim()) out.push(`<p>${inline(line)}</p>`);
      }
    }
    flush();
  }
  return out.join('');
}

const refName = (s: Schema) => (typeof s.$ref === 'string' ? s.$ref.split('/').pop()! : null);
export const schemaAnchor = (name: string) => `schema-${name}`;

/** A short type label as HTML (refs link to their schema). */
export function typeLabel(s: Schema | undefined): string {
  if (!s) return 'any';
  const name = refName(s);
  if (name) return `<a href="#${schemaAnchor(name)}">${esc(name)}</a>`;
  if (s.oneOf) return (s.oneOf as Schema[]).map(typeLabel).join(' | ');
  if (s.const !== undefined) return esc(JSON.stringify(s.const));
  if (s.enum) return (s.enum as unknown[]).map((v) => esc(JSON.stringify(v))).join(' | ');
  const types: string[] = Array.isArray(s.type) ? s.type : [s.type ?? 'any'];
  return types
    .map((t) => {
      if (t === 'array') return `${typeLabel(s.items)}[]`;
      if (t === 'object' && s.additionalProperties) return `map&lt;string, ${typeLabel(s.additionalProperties)}&gt;`;
      if (t === 'string' && s.format) return `string (${esc(s.format)})`;
      return esc(String(t));
    })
    .join(' | ');
}

/** The inline object inside a schema (itself, its non-null oneOf branch, or its array items), if any. */
function inlineObject(s: Schema): Schema | null {
  if (s.properties) return s;
  if (s.oneOf) {
    const objs = (s.oneOf as Schema[]).filter((x) => x.type !== 'null');
    return objs.length === 1 ? inlineObject(objs[0]) : null;
  }
  if (s.items) return inlineObject(s.items);
  return null;
}

/** Object fields as rows; nested inline objects follow their parent, indented. */
export function fields(s: Schema | undefined, depth = 0): Field[] {
  const o = s && inlineObject(s);
  if (!o?.properties) return [];
  const required = new Set<string>(o.required ?? []);
  return Object.entries(o.properties as Record<string, Schema>).flatMap(([name, p]) => {
    // A nested object is labeled "object" (or "object[]"); its own fields come right after, indented.
    const nested = inlineObject(p);
    return [{ name, type: typeLabel(p), required: required.has(name), description: md(p.description), depth }, ...(nested && !refName(p) ? fields(p, depth + 1) : [])];
  });
}

const signInOf = (security: unknown, adminTag: boolean): Operation['signIn'] => {
  if (adminTag) return 'admin';
  if (!Array.isArray(security)) return null;
  return security.some((s) => Object.keys(s).length === 0) ? 'optional' : 'required';
};

const example = (content: Schema | undefined) => {
  const e = content?.['application/json']?.example;
  return e === undefined ? undefined : JSON.stringify(e, null, 2);
};

export function operations(doc: OpenApiDoc, only?: (path: string) => boolean): Map<string, Operation[]> {
  const byTag = new Map<string, Operation[]>(doc.tags.map((t) => [t.name, []]));
  for (const [path, item] of Object.entries(doc.paths)) {
    if (only && !only(path)) continue;
    for (const [method, op] of Object.entries(item) as [string, Schema][]) {
      const tag = op.tags?.[0] ?? 'Other';
      const bodySchema = op.requestBody?.content?.['application/json']?.schema;
      const entry: Operation = {
        id: op.operationId ?? `${method}-${path}`,
        method: method.toUpperCase(),
        path,
        summary: op.summary ?? '',
        description: md(op.description),
        signIn: signInOf(op.security, tag === 'Admin'),
        params: (op.parameters ?? []).map((p: Schema) => ({ name: p.name, in: p.in, type: typeLabel(p.schema), required: Boolean(p.required), description: md(p.description) })),
        body: bodySchema ? { type: typeLabel(bodySchema), fields: refName(bodySchema) ? [] : fields(bodySchema), example: example(op.requestBody.content) } : null,
        responses: Object.entries((op.responses ?? {}) as Record<string, Schema>).map(([status, r]) => {
          const schema = r.content?.['application/json']?.schema ?? r.content?.['image/png']?.schema;
          return {
            status,
            description: md(r.description),
            type: schema && !schema.properties ? typeLabel(schema) : schema ? 'object' : null,
            fields: schema && !refName(schema) && status.startsWith('2') ? fields(schema) : [],
            example: example(r.content),
          };
        }),
      };
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag)!.push(entry);
    }
  }
  for (const [k, v] of byTag) if (!v.length) byTag.delete(k);
  return byTag;
}

export function schemaList(doc: OpenApiDoc, only?: (name: string) => boolean) {
  return Object.entries(doc.components.schemas)
    .filter(([name]) => !only || only(name))
    .map(([name, s]) => ({
      name,
      description: md((s as Schema).description),
      type: (s as Schema).properties ? null : typeLabel(s as Schema),
      fields: fields(s as Schema),
    }));
}
