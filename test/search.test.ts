import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Searcher, fuzzyScore, highlights, isRefinement, parseQuery } from '../src/palette/search.ts';
import { toSearchItem } from '../src/palette/model.ts';
import type { ResourceTuple } from '../src/shared/types.ts';

const SUB = '00000000-0000-0000-0000-000000000001';
const SUB2 = '00000000-0000-0000-0000-000000000002';
const subs = { [SUB]: 'Contoso Production', [SUB2]: 'Contoso Dev' };

function row(name: string, type: string, rg: string, sub = SUB, loc = 'eastus'): ResourceTuple {
  return [`/subscriptions/${sub}/resourceGroups/${rg}/providers/${type}/${name}`, name, type.toLowerCase(), rg, sub, loc, ''];
}

const rows: ResourceTuple[] = [
  row('orders-api', 'Microsoft.App/containerApps', 'rg-orders'),
  row('orders-db', 'Microsoft.Sql/servers', 'rg-orders'),
  row('front-door-prod', 'Microsoft.Cdn/profiles', 'rg-edge'),
  row('frontdoorprod', 'Microsoft.Network/frontDoors', 'rg-legacy'),
  row('stordersprod001', 'Microsoft.Storage/storageAccounts', 'rg-orders'),
  row('kv-orders-dev', 'Microsoft.KeyVault/vaults', 'rg-orders-dev', SUB2, 'westeurope'),
  row('orders-api', 'Microsoft.App/containerApps', 'rg-orders-dev', SUB2, 'westeurope'),
  row('payments-worker', 'Microsoft.App/containerApps', 'rg-payments'),
  row('cae-shared', 'Microsoft.App/managedEnvironments', 'rg-shared'),
  row('test-vm', 'Microsoft.Compute/virtualMachines', 'rg-test'),
];

function setup() {
  const s = new Searcher();
  s.setItems(rows.map((r) => toSearchItem(r, subs)));
  return s;
}

function names(q: string, limit = 10) {
  return setup().search(parseQuery(q), limit).results.map((r) => `${r.item.name}@${r.item.rg}`);
}

test('parseQuery reads fields and operators', () => {
  assert.deepEqual(parseQuery("orders t:ca !test 'exact ^pre suf$ ^eq$ rg:"), [
    { field: undefined, mode: 'fuzzy', text: 'orders', negate: false },
    { field: 'type', mode: 'fuzzy', text: 'ca', negate: false },
    { field: undefined, mode: 'exact', text: 'test', negate: true },
    { field: undefined, mode: 'exact', text: 'exact', negate: false },
    { field: undefined, mode: 'prefix', text: 'pre', negate: false },
    { field: undefined, mode: 'suffix', text: 'suf', negate: false },
    { field: undefined, mode: 'equal', text: 'eq', negate: false },
  ]);
  // Unknown keys stay as plain text.
  assert.equal(parseQuery('foo:bar')[0]!.text, 'foo:bar');
});

test('fuzzy prefers word starts (initials)', () => {
  const a = fuzzyScore('front-door-prod', 'front-door-prod', 'fdp');
  const b = fuzzyScore('frontdoorprod', 'frontdoorprod', 'fdp');
  assert.ok(a > b, `${a} > ${b}`);
  assert.equal(fuzzyScore('abc', 'abc', 'abd'), -1);
  const out: number[] = [];
  fuzzyScore('front-door-prod', 'front-door-prod', 'fdp', false, out);
  assert.deepEqual(out, [0, 6, 11]);
});

test('initials rank the acronym match first', () => {
  assert.equal(names('fdp')[0], 'front-door-prod@rg-edge');
});

test('a free term can match the type at word starts', () => {
  const r = names('orders ca');
  assert.deepEqual(r.slice(0, 2).sort(), ['orders-api@rg-orders', 'orders-api@rg-orders-dev']);
  assert.ok(!r.includes('orders-db@rg-orders'));
});

test('type filter', () => {
  const ca = names('t:containerapp');
  assert.deepEqual(ca.slice(0, 3).sort(), ['orders-api@rg-orders', 'orders-api@rg-orders-dev', 'payments-worker@rg-payments']);
  // "Container Apps Environment" also matches, but ranks lower.
  assert.deepEqual(ca.slice(3), ['cae-shared@rg-shared']);
  assert.deepEqual(names('t:microsoft.sql'), ['orders-db@rg-orders']);
});

test('short type filters match at word starts only', () => {
  // "kv" is Key vault; "ca" must not match Key vault through "microsoft.keyvault/vaults".
  assert.deepEqual(names('t:kv'), ['kv-orders-dev@rg-orders-dev']);
  assert.ok(names('t:ca').every((n) => /orders-api|payments|cae-shared/.test(n)));
});

test('subscription, group and location filters', () => {
  assert.deepEqual(names('orders s:dev').sort(), ['kv-orders-dev@rg-orders-dev', 'orders-api@rg-orders-dev']);
  assert.deepEqual(names('api l:westeu'), ['orders-api@rg-orders-dev']);
  assert.deepEqual(names('rg:^rg-orders$').sort(), ['orders-api@rg-orders', 'orders-db@rg-orders', 'stordersprod001@rg-orders']);
});

test('negation', () => {
  const r = names('orders !dev');
  assert.ok(r.length > 0);
  assert.ok(r.every((n) => !n.includes('dev')));
});

test('exact match is not fuzzy', () => {
  assert.deepEqual(names("'ordersprod"), ['stordersprod001@rg-orders']);
});

test('refinement uses the earlier matches and gives the same result', () => {
  const s = setup();
  s.search(parseQuery('or'), 10);
  const inc = s.search(parseQuery('orders a'), 10).results.map((r) => r.index);
  const full = setup().search(parseQuery('orders a'), 10).results.map((r) => r.index);
  assert.deepEqual(inc, full);
  assert.ok(isRefinement(parseQuery('or'), parseQuery('ord t:c')));
  assert.ok(!isRefinement(parseQuery('foo t'), parseQuery('foo t:')));
  assert.ok(!isRefinement(parseQuery('!foo'), parseQuery('!fooo')));
});

test('highlights point at the matched chars', () => {
  const item = toSearchItem(rows[0]!, subs);
  const hl = highlights(item, parseQuery('oapi ca'));
  assert.deepEqual(hl.name, [0, 7, 8, 9]);
  assert.deepEqual(hl.typeLabel, [0, 10]);
});

test('search is fast on 100k items', () => {
  const big: ResourceTuple[] = [];
  const words = ['orders', 'payments', 'api', 'web', 'func', 'prod', 'dev', 'test', 'shared', 'core', 'data', 'edge'];
  const types = ['Microsoft.App/containerApps', 'Microsoft.Web/sites', 'Microsoft.Storage/storageAccounts', 'Microsoft.KeyVault/vaults'];
  for (let i = 0; i < 100_000; i++) {
    const n = `${words[i % 12]}-${words[Math.floor(i / 12) % 12]}-${words[Math.floor(i / 144) % 12]}-${i}`;
    big.push(row(n, types[i % 4]!, `rg-${words[(i * 3) % 12]}`));
  }
  const s = new Searcher();
  s.setItems(big.map((r) => toSearchItem(r, subs)));
  let t0 = performance.now();
  s.search(parseQuery('o'), 50);
  const first = performance.now() - t0;
  t0 = performance.now();
  s.search(parseQuery('orpa'), 50);
  const refine = performance.now() - t0;
  s.reset();
  t0 = performance.now();
  const r = s.search(parseQuery('orders api t:ca'), 50);
  const full = performance.now() - t0;
  console.log(`100k: "o" ${first.toFixed(1)}ms, refine ${refine.toFixed(1)}ms, "orders api t:ca" ${full.toFixed(1)}ms, ${r.total} hits`);
  assert.ok(r.total > 0);
  assert.ok(first < 500 && full < 500);
});

import { iamUrl, resourceUrl, tenantDomainFromUrl } from '../src/shared/portal.ts';

test('portal links use the form the portal uses', () => {
  const id = '/subscriptions/s/resourceGroups/rg/providers/Microsoft.App/containerApps/ca';
  assert.equal(resourceUrl('https://portal.azure.com', 'contoso.onmicrosoft.com', id), `https://portal.azure.com/#@contoso.onmicrosoft.com/resource${id}/overview`);
  assert.equal(resourceUrl('https://portal.azure.com', 'contoso.onmicrosoft.com', id, 'tags'), `https://portal.azure.com/#@contoso.onmicrosoft.com/resource${id}/tags`);
  const P = 'https://portal.azure.com';
  assert.equal(iamUrl(P, 'c.onmicrosoft.com', id), `${P}/#view/Microsoft_Azure_AD/AccessControlBlade/scope/${encodeURIComponent(id)}`);
  assert.equal(iamUrl(P, 'c.onmicrosoft.com', '/subscriptions/s/resourceGroups/rg'), `${P}/#@c.onmicrosoft.com/resource/subscriptions/s/resourceGroups/rg/users`);
  assert.equal(iamUrl(P, '', '/subscriptions/s'), `${P}/#/resource/subscriptions/s/users`);
  assert.equal(tenantDomainFromUrl(`https://portal.azure.com/#@contoso.onmicrosoft.com/resource${id}/overview`), 'contoso.onmicrosoft.com');
  assert.equal(tenantDomainFromUrl('https://portal.azure.com/#@12345678-90ab-cdef-1234-567890abcdef/resource/x'), undefined);
  assert.equal(tenantDomainFromUrl('https://portal.azure.com/#home'), undefined);
});

test('a filter-only query ranks the resource group or subscription that it names first', () => {
  const rgRow: ResourceTuple = [`/subscriptions/${SUB}/resourceGroups/rg-orders`, 'rg-orders', 'microsoft.resources/subscriptions/resourcegroups', 'rg-orders', SUB, 'eastus', ''];
  const subRow: ResourceTuple = [`/subscriptions/${SUB}`, 'Contoso Production', 'microsoft.resources/subscriptions', '', SUB, '', ''];
  const s = new Searcher();
  s.setItems([...rows, rgRow, subRow].map((r) => toSearchItem(r, subs)));
  const top = (q: string) => s.search(parseQuery(q), 10).results[0]!.item;
  assert.equal(top('rg:orders').type, 'microsoft.resources/subscriptions/resourcegroups');
  assert.equal(top('rg:orders t:sql').name, 'orders-db');
  assert.equal(top('s:production').type, 'microsoft.resources/subscriptions');
  // With a free word, the resources rank by that word.
  assert.equal(top('rg:orders api').name, 'orders-api');
});
