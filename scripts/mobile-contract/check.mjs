#!/usr/bin/env node
// Checks a CastCasket OpenAPI spec against what the mobile app needs
// (contract/api-contract.json). No dependencies: Node 18+ only.
//
//   node tool/api-contract/check.mjs --spec openapi.json
//   node tool/api-contract/check.mjs --spec https://castcasket.com/openapi.json
//
// Options:
//   --spec <file|url>   OpenAPI 3.x JSON to check (required)
//   --contract <file>   contract file (default: contract/api-contract.json)
//   --strict            treat warnings as failures
//   --json              print a JSON report instead of text
//
// Exit codes: 0 compatible, 1 breaking changes found, 2 bad input.
// When GITHUB_STEP_SUMMARY is set, a Markdown report is appended to it.

import { readFile, appendFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const defaultContract = resolve(here, '../../contract/api-contract.json');

// ---------- loading ----------

export async function loadJson(src) {
  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`GET ${src}: HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(await readFile(src, 'utf8'));
}

/** Expands `$use` shapes so every operation has its own response/enums. */
export function expandContract(contract) {
  const shapes = contract.shapes ?? {};
  const operations = contract.operations.map((op) => {
    let response = op.response ?? {};
    let enums = op.enums ?? {};
    if (response.$use) {
      const shape = shapes[response.$use];
      if (!shape) throw new Error(`${op.id}: unknown shape ${response.$use}`);
      const { $use, ...rest } = response;
      response = { ...shape.response, ...rest };
      enums = { ...(shape.enums ?? {}), ...enums };
    }
    return { ...op, response, enums };
  });
  return { ...contract, operations };
}

// ---------- schema helpers ----------

function deref(spec, schema, seen = new Set()) {
  while (schema && schema.$ref) {
    if (seen.has(schema.$ref)) return {};
    seen.add(schema.$ref);
    const ref = schema.$ref;
    if (!ref.startsWith('#/')) return {}; // external refs: unverifiable
    let node = spec;
    for (const part of ref.slice(2).split('/')) {
      node = node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    }
    schema = node;
  }
  return schema ?? {};
}

/**
 * Flattens a schema (following $ref, allOf, oneOf, anyOf) into
 * { types, props: Map<name, schema[]>, items: schema[], enum, freeform }.
 */
function describe(spec, schema, depth = 0) {
  const out = {
    types: new Set(),
    props: new Map(),
    items: [],
    enum: null,
    freeform: false,
  };
  if (depth > 32) return out;
  schema = deref(spec, schema);
  const merge = (d) => {
    d.types.forEach((t) => out.types.add(t));
    for (const [k, v] of d.props) out.props.set(k, [...(out.props.get(k) ?? []), ...v]);
    out.items.push(...d.items);
    if (d.enum) out.enum = [...new Set([...(out.enum ?? []), ...d.enum])];
    out.freeform ||= d.freeform;
  };
  for (const key of ['allOf', 'oneOf', 'anyOf']) {
    for (const sub of schema[key] ?? []) merge(describe(spec, sub, depth + 1));
  }
  const t = schema.type;
  if (Array.isArray(t)) t.forEach((x) => out.types.add(x));
  else if (t) out.types.add(t);
  if (schema.nullable) out.types.add('null');
  if (schema.properties) {
    out.types.add('object');
    for (const [k, v] of Object.entries(schema.properties)) {
      out.props.set(k, [...(out.props.get(k) ?? []), v]);
    }
  }
  if (schema.items) {
    out.types.add('array');
    out.items.push(schema.items);
  }
  if (Array.isArray(schema.enum)) {
    out.enum = [...new Set([...(out.enum ?? []), ...schema.enum.filter((e) => e !== null)])];
  }
  if ('const' in schema && schema.const !== null) {
    out.enum = [...new Set([...(out.enum ?? []), schema.const])];
  }
  const hasShape =
    schema.properties || schema.items || schema.allOf || schema.oneOf || schema.anyOf;
  if (!hasShape && (!t || t === 'object') && schema.additionalProperties !== false && !schema.enum) {
    // `{}` or a bare object: the spec does not say what is inside.
    out.freeform = true;
  }
  return out;
}

function describeAll(spec, schemas) {
  const all = schemas.map((s) => describe(spec, s));
  const out = { types: new Set(), props: new Map(), items: [], enum: null, freeform: false };
  for (const d of all) {
    d.types.forEach((t) => out.types.add(t));
    for (const [k, v] of d.props) out.props.set(k, [...(out.props.get(k) ?? []), ...v]);
    out.items.push(...d.items);
    if (d.enum) out.enum = [...new Set([...(out.enum ?? []), ...d.enum])];
    out.freeform ||= d.freeform && d.props.size === 0;
  }
  return out;
}

/** "cast[].photo.small" -> [{name:"cast",array:true},{name:"photo"},{name:"small"}] */
function parseFieldPath(path) {
  return path.split('.').map((seg) =>
    seg.endsWith('[]') ? { name: seg.slice(0, -2), array: true } : { name: seg, array: false },
  );
}

/**
 * Finds a field in a response schema.
 * Returns { status: 'found', node } | { status: 'missing', at } |
 * { status: 'unverifiable', at }.
 */
function lookup(spec, rootSchema, fieldPath) {
  let node = describe(spec, rootSchema);
  const segs = parseFieldPath(fieldPath);
  const walked = [];
  for (const seg of segs) {
    if (node.props.size === 0 && node.freeform) {
      return { status: 'unverifiable', at: walked.join('.') || '(root)' };
    }
    const found = node.props.get(seg.name);
    walked.push(seg.name + (seg.array ? '[]' : ''));
    if (!found) return { status: 'missing', at: walked.join('.') };
    node = describeAll(spec, found);
    if (seg.array) {
      if (node.items.length === 0) {
        if (node.types.size && !node.types.has('array')) {
          return { status: 'found', node, notArray: true };
        }
        return { status: 'unverifiable', at: walked.join('.') };
      }
      node = describeAll(spec, node.items);
    }
  }
  return { status: 'found', node };
}

function parseExpected(spec) {
  const optional = spec.endsWith('?');
  const types = (optional ? spec.slice(0, -1) : spec).split('|').map((s) => s.trim());
  return { optional, types };
}

function typesCompatible(expected, actual) {
  if (actual.size === 0) return true; // spec gives no type: cannot tell
  for (const e of expected) {
    if (actual.has(e)) return true;
    // The app parses numbers leniently (num.toInt()).
    if (e === 'integer' && actual.has('number')) return true;
    if (e === 'number' && actual.has('integer')) return true;
  }
  return false;
}

// ---------- operations ----------

const norm = (p) => p.replace(/\{[^}]*\}/g, '{}').replace(/\/+$/, '');

function serverPrefixes(spec) {
  const prefixes = new Set(['']);
  for (const s of spec.servers ?? []) {
    try {
      const u = new URL(s.url, 'http://placeholder');
      const p = u.pathname.replace(/\/+$/, '');
      if (p) prefixes.add(p);
    } catch {
      /* ignore */
    }
  }
  return [...prefixes];
}

function findOperation(spec, method, path) {
  const want = [];
  for (const prefix of serverPrefixes(spec)) {
    if (path.startsWith(prefix)) want.push(norm(path.slice(prefix.length) || '/'));
  }
  for (const [specPath, rawItem] of Object.entries(spec.paths ?? {})) {
    if (!want.includes(norm(specPath))) continue;
    const item = deref(spec, rawItem);
    const op = item[method.toLowerCase()];
    return { specPath, item, op: op ? deref(spec, op) : null };
  }
  return null;
}

function successSchema(spec, op) {
  const responses = op.responses ?? {};
  const code =
    ['200', '201', '2XX', '2xx'].find((c) => responses[c]) ??
    Object.keys(responses).find((c) => /^2/.test(c)) ??
    (responses.default ? 'default' : null);
  if (!code) return { code: null, schema: null };
  const res = deref(spec, responses[code]);
  const content = res.content ?? {};
  const type =
    Object.keys(content).find((k) => k.includes('json')) ?? Object.keys(content)[0];
  return { code, schema: type ? content[type].schema ?? null : null };
}

export function check(spec, rawContract) {
  const contract = expandContract(rawContract);
  const findings = [];
  const seen = new Set();
  const add = (level, op, message) => {
    // The same endpoint can appear twice (lists: titles and deaths).
    const key = `${level}|${op.method} ${op.path}|${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ level, operation: op.id, feature: op.feature, endpoint: `${op.method} ${op.path}`, message });
  };

  if (!spec || typeof spec !== 'object' || !spec.paths) {
    throw new Error('The spec has no "paths": is it an OpenAPI document?');
  }

  for (const op of contract.operations) {
    const hit = findOperation(spec, op.method, op.path);
    if (!hit || !hit.op) {
      if (op.external) {
        add('info', op, `Not in the spec, not checked (${op.external}).`);
      } else if (hit && !hit.op) {
        add('error', op, `${hit.specPath} exists but no longer accepts ${op.method}.`);
      } else {
        add('error', op, 'Endpoint is missing from the spec.');
      }
      continue;
    }
    const { item, op: specOp } = hit;

    if (specOp.deprecated) add('warning', op, 'Endpoint is marked deprecated.');

    // Parameters
    const params = [...(item.parameters ?? []), ...(specOp.parameters ?? [])].map((p) =>
      deref(spec, p),
    );
    const sentQuery = new Set(op.query ?? []);
    for (const p of params) {
      if (p.in === 'query' && p.required && !sentQuery.has(p.name)) {
        add('error', op, `New required query parameter "${p.name}" that the app does not send.`);
      }
      if (p.in === 'header' && p.required && !/^authorization$/i.test(p.name)) {
        add('error', op, `New required header "${p.name}" that the app does not send.`);
      }
    }
    const specQuery = new Set(params.filter((p) => p.in === 'query').map((p) => p.name));
    for (const q of sentQuery) {
      if (!specQuery.has(q)) add('warning', op, `Query parameter "${q}" is no longer documented; the server may ignore it.`);
    }
    for (const [name, values] of Object.entries(op.pathParams ?? {})) {
      const p = params.find((x) => x.in === 'path' && x.name === name);
      const d = p?.schema ? describe(spec, p.schema) : null;
      if (d?.enum) {
        const gone = values.filter((v) => !d.enum.includes(v));
        if (gone.length) add('error', op, `Path parameter "${name}" no longer accepts: ${gone.join(', ')}.`);
      }
    }

    // Request body
    if (op.body) {
      const rb = deref(spec, specOp.requestBody ?? {});
      const content = rb.content ?? {};
      const type = Object.keys(content).find((k) => k.includes('json'));
      if (type && content[type].schema) {
        const bodySchema = deref(spec, content[type].schema);
        const sent = new Set(op.body);
        for (const r of bodySchema.required ?? []) {
          if (!sent.has(r)) add('error', op, `New required body field "${r}" that the app does not send.`);
        }
      }
    }

    // Response
    const fields = Object.entries(op.response ?? {});
    if (fields.length === 0) continue;
    const { code, schema } = successSchema(spec, specOp);
    if (!schema) {
      add('warning', op, `No JSON schema for the ${code ?? 'success'} response; fields not checked.`);
      continue;
    }
    const reportedMissing = [];
    const reportedUnverifiable = new Set();
    for (const [field, expect] of fields) {
      if (reportedMissing.some((m) => field.startsWith(m + '.') || field.startsWith(m + '[]'))) continue;
      const { optional, types } = parseExpected(expect);
      const r = lookup(spec, schema, field);
      if (r.status === 'unverifiable') {
        if (!reportedUnverifiable.has(r.at)) {
          reportedUnverifiable.add(r.at);
          add('info', op, `"${r.at}" has no documented properties; fields inside it not checked.`);
        }
        continue;
      }
      if (r.status === 'missing') {
        reportedMissing.push(field);
        add(optional ? 'warning' : 'error', op, `Response field "${field}" is gone${optional ? ' (the app hides it)' : ''}.`);
        continue;
      }
      if (r.notArray) {
        add(optional ? 'warning' : 'error', op, `Response field "${field.split('[]')[0]}" is no longer an array.`);
        continue;
      }
      if (!typesCompatible(types, r.node.types)) {
        const actual = [...r.node.types].join('|');
        add(optional ? 'warning' : 'error', op, `Response field "${field}" changed type: app expects ${types.join('|')}, spec says ${actual}.`);
      }
      const known = op.enums?.[field];
      if (known && r.node.enum) {
        const extra = r.node.enum.filter((v) => !known.includes(v));
        if (extra.length) add('warning', op, `Field "${field}" has new values the app does not know: ${extra.join(', ')}.`);
      }
    }
  }

  const errors = findings.filter((f) => f.level === 'error');
  const warnings = findings.filter((f) => f.level === 'warning');
  const uniq = (xs) => [...new Set(xs)].sort();
  return {
    ok: errors.length === 0,
    contractVersion: contract.contractVersion,
    specVersion: spec.info?.version ?? null,
    brokenFeatures: uniq(errors.map((f) => f.feature)),
    degradedFeatures: uniq(warnings.map((f) => f.feature)).filter(
      (f) => !errors.some((e) => e.feature === f),
    ),
    findings,
  };
}

// ---------- reporting ----------

export function markdown(report, strict, heading = 'Mobile app API contract') {
  const failed = !report.ok || (strict && report.findings.some((f) => f.level === 'warning'));
  const lines = [];
  lines.push(failed ? `## ❌ ${heading}: breaking changes` : `## ✅ ${heading}: compatible`);
  lines.push('');
  lines.push(report.source ?? `Spec version: \`${report.specVersion ?? 'unknown'}\` · contract v${report.contractVersion}`);
  if (report.brokenFeatures.length) lines.push(`\n**Would break in the app:** ${report.brokenFeatures.join(', ')}`);
  if (report.degradedFeatures.length) lines.push(`\n**Might look degraded:** ${report.degradedFeatures.join(', ')}`);
  const icon = { error: '❌', warning: '⚠️', info: 'ℹ️' };
  for (const level of ['error', 'warning', 'info']) {
    const fs = report.findings.filter((f) => f.level === level);
    if (!fs.length) continue;
    lines.push('', `### ${icon[level]} ${level === 'error' ? 'Errors' : level === 'warning' ? 'Warnings' : 'Notes'} (${fs.length})`, '');
    for (const f of fs) lines.push(`- \`${f.endpoint}\` (${f.feature}): ${f.message}`);
  }
  if (failed) {
    lines.push(
      '',
      'If this change is intended, either keep the old field/endpoint until the app ships an update, ' +
        'move the change to `/api/v2`, or update `contract/api-contract.json` in castcasket-mobile together with the app.',
    );
  }
  return { text: lines.join('\n') + '\n', failed };
}

async function main(argv) {
  const args = { contract: defaultContract, strict: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--spec') args.spec = argv[++i];
    else if (a === '--contract') args.contract = argv[++i];
    else if (a === '--strict') args.strict = true;
    else if (a === '--json') args.json = true;
    else if (a === '-h' || a === '--help') {
      console.log('Usage: check.mjs --spec <openapi.json|url> [--contract file] [--strict] [--json]');
      return 0;
    } else {
      console.error(`Unknown argument: ${a}`);
      return 2;
    }
  }
  if (!args.spec) {
    console.error('Missing --spec <openapi.json|url>');
    return 2;
  }
  let report;
  try {
    const [spec, contract] = await Promise.all([loadJson(args.spec), loadJson(args.contract)]);
    report = check(spec, contract);
  } catch (e) {
    console.error(`api-contract: ${e.message}`);
    return 2;
  }
  const md = markdown(report, args.strict);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, md.text);
  console.log(args.json ? JSON.stringify({ ...report, failed: md.failed }, null, 2) : md.text);
  return md.failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
