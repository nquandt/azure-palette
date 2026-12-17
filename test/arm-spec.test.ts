// The Act catalog against the Azure REST API specs (test/fixtures/arm-spec.json,
// made by scripts/gen-arm-catalog.mts). See docs/arm-catalog.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { API, CATALOG, ROLLOUT } from '../src/palette/surfaces/act/catalog.ts';
import { VERSION } from '../src/shared/version.ts';

type Spec = Record<string, { v: string; a?: string[]; b?: string[] }>;
const SPEC = JSON.parse(readFileSync(new URL('./fixtures/arm-spec.json', import.meta.url), 'utf8')) as Spec;

/** A resource ID of a type: "microsoft.web/sites/slots" gives .../providers/microsoft.web/sites/n1/slots/n2. */
function idOf(type: string): string {
  const [ns, ...parts] = type.split('/');
  return `/subscriptions/0/resourceGroups/rg/providers/${ns}${parts.map((p, i) => `/${p}/n${i}`).join('')}`;
}

/** The type and the action of a POST path: ".../containerApps/a/revisions/r/restart" gives containerapps/revisions and restart. */
function opOf(path: string): { type: string; action: string } {
  const segs = path.slice(path.lastIndexOf('/providers/') + 11).split('/');
  const action = segs.pop()!;
  const type = [segs[0], ...segs.slice(1).filter((_, i) => i % 2 === 0)].join('/').toLowerCase();
  return { type, action };
}

test('arm spec: each Act operation exists in the specs, with the right body', () => {
  for (const def of CATALOG) {
    const { type, action } = opOf(def.path(idOf(def.type), { revision: 'r1' }));
    const spec = SPEC[type];
    assert.ok(spec, `${def.type} ${def.verb}: no spec for ${type}`);
    const plain = spec.a?.includes(action);
    const withBody = spec.b?.includes(action);
    assert.ok(plain || withBody, `${def.type} ${def.verb}: ${type} has no POST ${action} (it has ${[...(spec.a ?? []), ...(spec.b ?? [])].join(', ')})`);
    if (withBody) assert.notEqual(def.body, undefined, `${def.type} ${def.verb}: ${action} needs a body`);
    assert.equal(def.apiVersion, ROLLOUT[def.type] ?? spec.v, `${def.type} ${def.verb}: api-version ${def.apiVersion}, the newest stable is ${spec.v}`);
    assert.equal(def.permission.toLowerCase(), `${type}/${action}/action`.toLowerCase(), `${def.type} ${def.verb}: permission`);
  }
});

test('arm spec: the API table has the newest stable api-version of each type', () => {
  for (const [type, v] of Object.entries(API)) assert.equal(v, SPEC[type]?.v, type);
});

test('arm spec: a ROLLOUT version is older than the spec version', () => {
  for (const [type, v] of Object.entries(ROLLOUT)) assert.ok(v < API[type]!, `${type}: ROLLOUT ${v} is not older than ${API[type]}; remove the row`);
});

test('arm spec: the version constant matches the manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../src/manifest.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(VERSION, manifest.version);
});
