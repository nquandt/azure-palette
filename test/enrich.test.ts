import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyAliases, detectEnv, envOfWord, packTags, parseAliases, unpackTags } from '../src/palette/enrich.ts';
import { toSearchItem } from '../src/palette/model.ts';
import { Searcher, parseQuery } from '../src/palette/search.ts';
import type { ResourceTuple } from '../src/shared/types.ts';

const SUB = '00000000-0000-0000-0000-000000000001';
const SUB2 = '00000000-0000-0000-0000-000000000002';
const subs = { [SUB]: 'Contoso Production', [SUB2]: 'Contoso Shared' };
const none = new Map<string, string>();

test('detectEnv reads the name, the group, the subscription and tags', () => {
  assert.equal(detectEnv('payments-api-prd', 'rg-x', '', none), 'prod');
  assert.equal(detectEnv('payments-api-p', 'rg-x', '', none), 'prod');
  assert.equal(detectEnv('payments-api', 'rg-payments-d', '', none), 'dev');
  assert.equal(detectEnv('stbillingprod022', 'rg-x', '', none), 'prod');
  assert.equal(detectEnv('app-orders-stg01', 'rg-x', '', none), 'stage');
  assert.equal(detectEnv('api', 'rg', 'Contoso Production', none), 'prod');
  assert.equal(detectEnv('orders-api-prod', 'rg', '', new Map([['environment', 'UAT']])), 'uat', 'a tag wins');
  // Not an environment.
  assert.equal(detectEnv('kv-latest', 'rg-shared', 'Contoso Shared', none), '');
  assert.equal(detectEnv('p', 'rg', '', none), '', 'one letter alone');
  assert.equal(detectEnv('app-pdf', 'rg', '', none), '');
  assert.equal(envOfWord('PRD'), 'prod');
  assert.equal(envOfWord('p'), undefined, 'one letter is never an environment in a query');
});

test('packTags keeps the labels and drops portal links', () => {
  const p = packTags({ Owner: 'Team Orders', env: 'prd', 'hidden-link:/x': 'y', costCenter: null });
  assert.deepEqual([...unpackTags(p)], [['owner', 'Team Orders'], ['env', 'prd'], ['costcenter', '']]);
  assert.equal(packTags(null), '');
});

test('aliases replace whole words only', () => {
  const a = parseAliases('pmt = payments\nord=orders, bad line');
  assert.equal(applyAliases('pmt ord api', a), 'payments orders api');
  assert.equal(applyAliases('pmtx t:pmt !pmt', a), 'pmtx t:pmt !pmt');
});

function row(name: string, type: string, rg: string, sub = SUB, tags?: Record<string, string>): ResourceTuple {
  const r: ResourceTuple = [`/subscriptions/${sub}/resourceGroups/${rg}/providers/${type}/${name}`, name, type.toLowerCase(), rg, sub, 'eastus', ''];
  if (tags) r.push(packTags(tags));
  return r;
}
const rows: ResourceTuple[] = [
  row('payments-api-p', 'Microsoft.App/containerApps', 'rg-payments', SUB2),
  row('payments-api-d', 'Microsoft.App/containerApps', 'rg-payments', SUB2),
  row('payments-api', 'Microsoft.App/containerApps', 'rg-pay', SUB2, { env: 'production', owner: 'team-checkout' }),
  row('stpaymentsprd01', 'Microsoft.Storage/storageAccounts', 'rg-payments', SUB2),
  row('sql-payments', 'Microsoft.Sql/servers', 'rg-payments', SUB2),
  row('cosmos-orders', 'Microsoft.DocumentDB/databaseAccounts', 'rg-orders', SUB2),
  row('kv-payments-dev', 'Microsoft.KeyVault/vaults', 'rg-payments', SUB2),
];
const s = new Searcher();
s.setItems(rows.map((r) => toSearchItem(r, subs)));
const find = (q: string) => s.search(parseQuery(q), 20).results.map((r) => r.item.name).sort();

test('an environment word finds every form of the environment', () => {
  // sql-payments has no known environment: it stays, after the resources that are known to be prod.
  assert.deepEqual(find('payments prod'), ['payments-api', 'payments-api-p', 'sql-payments', 'stpaymentsprd01']);
  const ranked = s.search(parseQuery('payments prod'), 20).results.map((r) => r.item.name);
  assert.equal(ranked[ranked.length - 1], 'sql-payments');
  assert.deepEqual(find('payments prd'), find('payments prod'));
  assert.deepEqual(find('payments development'), ['kv-payments-dev', 'payments-api-d', 'sql-payments']);
  assert.deepEqual(find('payments e:prod t:ca'), ['payments-api', 'payments-api-p']);
  assert.deepEqual(find('payments !prod t:ca'), ['payments-api-d']);
});

test('type synonyms and tags', () => {
  assert.deepEqual(find('database'), ['cosmos-orders', 'sql-payments']);
  assert.deepEqual(find('secrets payments'), ['kv-payments-dev']);
  assert.deepEqual(find('checkout'), ['payments-api'], 'a tag value');
  assert.deepEqual(find('tag:owner'), ['payments-api']);
  assert.deepEqual(find('tag:owner=checkout'), ['payments-api']);
  assert.deepEqual(find('tag:owner=billing'), []);
  // A name match ranks before a tag match.
  const top = s.search(parseQuery('payments'), 20).results[0]!.item.name;
  assert.ok(top.startsWith('payments') || top === 'sql-payments');
});
