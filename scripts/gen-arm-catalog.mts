/**
 * Generates test/fixtures/arm-spec.json from the Azure REST API specs
 * (https://github.com/Azure/azure-rest-api-specs, OpenAPI 2.0 files). The
 * extension does not ship it: test/arm-spec.test.ts checks the Act catalog
 * (src/palette/surfaces/act/catalog.ts) against it.
 *
 * For each resource type in a resource group:
 *   v  the newest stable api-version of the type
 *   a  the POST actions on the resource without a required body ("restart", "start", ...)
 *   b  the POST actions that need a JSON body (MySQL "restart")
 *
 * With --props, it also writes the properties ("p": [path, description]) to
 * <scratch>/arm-props.json, for research only (about 3 MB). Secrets are dropped:
 * x-ms-secret, format "password", or a name like key, secret, password, token.
 *
 * Usage:
 *   node scripts/gen-arm-catalog.mts <specs folder> [--props <file>]
 * The specs folder is a sparse clone with the newest stable folder of each service:
 *   git clone --depth 1 --filter=blob:none --sparse --no-checkout https://github.com/Azure/azure-rest-api-specs.git
 *   then sparse-checkout "/specification/<svc>/resource-manager/<...>/stable/<newest>/*.json"
 * See docs/arm-catalog.md.
 */
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('Usage: node scripts/gen-arm-catalog.mts <specs folder>');

type Json = Record<string, unknown>;
const files = new Map<string, Json | null>();
function load(file: string): Json | null {
  if (!files.has(file)) {
    try {
      files.set(file, JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) as Json);
    } catch {
      files.set(file, null);
    }
  }
  return files.get(file)!;
}

/** Follows a $ref ("#/definitions/X" or "./other.json#/definitions/X"). */
function deref(schema: Json, file: string): [Json, string] | null {
  let s = schema;
  let f = file;
  for (let i = 0; i < 10 && typeof s.$ref === 'string'; i++) {
    const [path, ptr = ''] = (s.$ref as string).split('#');
    if (path) f = resolve(dirname(f), path);
    const doc = load(f);
    if (!doc) return null;
    let cur: unknown = doc;
    for (const part of ptr.split('/').filter(Boolean)) cur = (cur as Json | undefined)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    if (!cur || typeof cur !== 'object') return null;
    s = cur as Json;
  }
  return [s, f];
}

const SECRET_NAME = /(password|secret|(^|[a-z])key(s)?$|^key|keyvalue|token|connectionstring|sas|credential|primarykey|secondarykey|accesskey|privatekey|certificatedata|pfx)/i;
const MAX_PROPS = 300;
const MAX_DEPTH = 5;

/** The words of a description: the first sentence, at most 90 characters. */
function short(d: unknown): string {
  if (typeof d !== 'string') return '';
  const s = d.replace(/\s+/g, ' ').trim().split(/(?<=\.)\s/)[0]!;
  return s.length > 90 ? `${s.slice(0, 87)}...` : s;
}

/** Collects the leaf properties of a schema. */
function walk(schema: Json, file: string, prefix: string, depth: number, out: Map<string, string>, seen: Set<string>): void {
  if (out.size >= MAX_PROPS || depth > MAX_DEPTH) return;
  const r = deref(schema, file);
  if (!r) return;
  const [s, f] = r;
  const key = `${f}|${JSON.stringify(schema.$ref ?? '')}|${prefix}`;
  if (seen.has(key)) return;
  seen.add(key);
  for (const part of (s.allOf as Json[] | undefined) ?? []) {
    // allOf parents like Resource or TrackedResource: their id, name and tags are not facts.
    const ref = String(part.$ref ?? '');
    if (/common-types|\/(Proxy|Tracked|Azure)?Resource$|\/Resource$/.test(ref)) continue;
    walk(part, f, prefix, depth, out, seen);
  }
  const props = s.properties as Record<string, Json> | undefined;
  for (const [name, raw] of Object.entries(props ?? {})) {
    if (out.size >= MAX_PROPS) return;
    if (SECRET_NAME.test(name) || raw['x-ms-secret'] === true || raw.format === 'password') continue;
    const rr = deref(raw, f);
    if (!rr) continue;
    const [p, pf] = rr;
    if (p['x-ms-secret'] === true || p.format === 'password') continue;
    const path = prefix ? `${prefix}.${name}` : name;
    // A nested resource (a subnet's NSG, a NIC's IP configuration): its id only.
    if (prefix && name === 'properties') continue;
    if (prefix && p.properties && (p.properties as Json).properties && (p.properties as Json).id) {
      out.set(`${path}.id`, short(raw.description ?? p.description));
      continue;
    }
    const desc = short(raw.description ?? p.description);
    if (p.type === 'array') {
      const items = p.items as Json | undefined;
      const ir = items ? deref(items, pf) : null;
      if (ir && (ir[0].properties || ir[0].allOf)) walk(ir[0], ir[1], `${path}[]`, depth + 1, out, seen);
      else out.set(path, desc);
    } else if (p.properties || p.allOf) {
      walk(p, pf, path, depth + 1, out, seen);
    } else if (p.type !== 'object' || p.additionalProperties === undefined) {
      out.set(path, desc);
    }
  }
}

interface TypeOut {
  v: string;
  b: string[];
  /** The api-version of the file that gave p (not in the output). */
  pv?: string;
  a: string[];
  p: Array<[string, string]>;
}
const catalog: Record<string, TypeOut> = {};

/** "/subscriptions/{s}/resourceGroups/{rg}/providers/Microsoft.App/containerApps/{n}" gives "microsoft.app/containerapps". */
function typeOf(path: string): { type: string; instance: boolean; action?: string } | null {
  const i = path.lastIndexOf('/providers/');
  if (i < 0 || !/\/resourceGroups\/\{/i.test(path.slice(0, i))) return null;
  const segs = path.slice(i + 11).split('/').filter(Boolean);
  const ns = segs.shift();
  if (!ns || ns.startsWith('{')) return null;
  const parts = [ns];
  let instance = false;
  let action: string | undefined;
  for (let j = 0; j < segs.length; j++) {
    const s = segs[j]!;
    if (s.startsWith('{')) {
      instance = true;
      continue;
    }
    if (instance && j === segs.length - 1) {
      action = s;
      break;
    }
    if (!instance && parts.length > 1) return null;
    parts.push(s);
    instance = false;
  }
  return { type: parts.join('/').toLowerCase(), instance, action };
}

function walkDir(d: string, acc: string[]): string[] {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walkDir(p, acc);
    else if (n.endsWith('.json')) acc.push(p);
  }
  return acc;
}

for (const file of walkDir(join(root, 'specification'), [])) {
  if (!/[\\/]stable[\\/]/.test(file)) continue;
  const doc = load(file);
  const paths = doc?.paths as Record<string, Json> | undefined;
  const version = String((doc?.info as Json | undefined)?.version ?? '');
  if (!paths || !/^\d{4}-\d{2}-\d{2}$/.test(version)) continue;
  for (const [path, ops] of Object.entries(paths)) {
    const t = typeOf(path);
    if (!t?.instance) continue;
    const entry = (catalog[t.type] ??= { v: version, a: [], b: [], p: [] });
    if (version > entry.v) entry.v = version;
    if (t.action) {
      const post = ops.post as Json | undefined;
      const body = ((post?.parameters as Json[] | undefined) ?? []).map((p) => deref(p, file)?.[0]).find((p) => p?.in === 'body');
      if (post && /^[a-z][a-zA-Z]+$/.test(t.action) && !/^list|^regenerate|^get|key|secret|token|credential|sas/i.test(t.action)) {
        const list = body?.required ? entry.b : entry.a;
        if (!entry.a.includes(t.action) && !entry.b.includes(t.action)) list.push(t.action);
      }
      continue;
    }
    const get = ops.get as Json | undefined;
    const schema = ((get?.responses as Json | undefined)?.['200'] as Json | undefined)?.schema as Json | undefined;
    // The newest file gives the properties; on a tie, the longer list.
    if (!schema || (entry.pv && entry.pv > version)) continue;
    const r = deref(schema, file);
    const bag = r && ((r[0].properties as Record<string, Json> | undefined)?.properties ?? findProps(r[0], r[1]));
    if (!r || !bag) continue;
    const out = new Map<string, string>();
    walk(bag, r[1], '', 0, out, new Set());
    if (entry.pv === version && out.size <= entry.p.length) continue;
    entry.p = [...out];
    entry.pv = version;
  }
}

/** The "properties" bag of a resource schema that has it in an allOf part. */
function findProps(s: Json, f: string): Json | undefined {
  for (const part of (s.allOf as Json[] | undefined) ?? []) {
    const r = deref(part, f);
    const p = (r?.[0].properties as Record<string, Json> | undefined)?.properties;
    if (p) return p;
  }
  return undefined;
}

const entries = Object.entries(catalog)
  .filter(([, e]) => e.p.length || e.a.length || e.b.length)
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const spec = Object.fromEntries(
  entries.map(([t, e]) => [t, { v: e.v, ...(e.a.length ? { a: e.a.sort() } : {}), ...(e.b.length ? { b: e.b.sort() } : {}) }]),
);
// One type on a line: small diffs when the specs change.
const text = `{\n${entries.map(([t]) => `${JSON.stringify(t)}:${JSON.stringify(spec[t])}`).join(',\n')}\n}\n`;
writeFileSync('test/fixtures/arm-spec.json', text);
const acts = entries.reduce((s, [, e]) => s + e.a.length + e.b.length, 0);
console.log(`${entries.length} types, ${acts} actions, ${(text.length / 1024).toFixed(0)} KB -> test/fixtures/arm-spec.json`);
const propsAt = process.argv.indexOf('--props');
if (propsAt > 0) {
  const file = process.argv[propsAt + 1]!;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(Object.fromEntries(entries.map(([t, e]) => [t, { v: e.v, p: e.p }]))));
  console.log(`properties -> ${file}`);
}
