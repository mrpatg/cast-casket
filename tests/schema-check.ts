/** Shared by tests/openapi.spec.ts and tests/site-report.spec.ts. */
type Schema = Record<string, any>;
type Doc = { components: { schemas: Record<string, Schema> } };

/* ---------- A small JSON Schema checker (the subset src/lib/openapi.ts uses) ---------- */

export function check(doc: Doc, schema: Schema, value: unknown, at: string, errors: string[]): void {
  if (schema.$ref) return check(doc, doc.components.schemas[schema.$ref.split('/').pop()], value, at, errors);
  if (schema.oneOf) {
    const results = (schema.oneOf as Schema[]).map((s) => {
      const e: string[] = [];
      check(doc, s, value, at, e);
      return e;
    });
    if (!results.some((e) => e.length === 0)) errors.push(...results.sort((a, b) => a.length - b.length)[0]);
    return;
  }
  if (schema.const !== undefined && value !== schema.const) errors.push(`${at}: expected ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  if (!schema.type) return;
  const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
  if (!types.includes(actual) && !(actual === 'integer' && types.includes('number'))) {
    errors.push(`${at}: expected ${types.join(' | ')}, got ${actual}`);
    return;
  }
  if (actual === 'array' && schema.items) (value as unknown[]).forEach((v, i) => check(doc, schema.items, v, `${at}[${i}]`, errors));
  if (actual === 'object') {
    const o = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (!(k in o)) errors.push(`${at}.${k}: missing`);
    for (const [k, v] of Object.entries(o)) {
      if (schema.properties?.[k]) check(doc, schema.properties[k], v, `${at}.${k}`, errors);
      else if (schema.additionalProperties) check(doc, schema.additionalProperties, v, `${at}.${k}`, errors);
      else errors.push(`${at}.${k}: not in the spec`);
    }
  }
}

