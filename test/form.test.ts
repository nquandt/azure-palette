import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KINDS, azCommand, bicep, groupTokens, guessGroupName, guessName, matchGroups, nameTemplate, parseCreate, pollState, putRequest, validateName } from '../src/palette/surfaces/form/catalog.ts';
import { toSearchItem } from '../src/palette/model.ts';
import type { FormValues } from '../src/palette/surfaces/form/catalog.ts';
import type { ResourceTuple } from '../src/shared/types.ts';

const P = '11111111-1111-1111-1111-111111111111';
const D = '22222222-2222-2222-2222-222222222222';
const subs = { [P]: 'Contoso Production', [D]: 'Contoso Dev/Test' };
const rg = (name: string, sub = P, loc = 'westeurope'): ResourceTuple => [`/subscriptions/${sub}/resourceGroups/${name}`, name, 'microsoft.resources/subscriptions/resourcegroups', name, sub, loc, ''];
const groups = [rg('rg-orders-prod'), rg('rg-orders-dev', D), rg('rg-payments-prod'), rg('rg-orders-prod-dr', P, 'northeurope')].map((r) => toSearchItem(r, subs));

test('grammar: verbs, kinds, group words and region', () => {
  const q = parseCreate('new storage account in orders prod westeurope');
  assert.equal(q?.kind.id, 'storage');
  assert.deepEqual(q?.words, ['orders', 'prod']);
  assert.equal(q?.region, 'westeurope');
  assert.equal(parseCreate('create a key vault for payments prod')?.kind.id, 'keyvault');
  assert.equal(parseCreate('add kv orders dev')?.kind.id, 'keyvault');
  assert.equal(parseCreate('make storage accounts in orders')?.kind.id, 'storage');
  assert.equal(parseCreate('create a new resource group orders staging east us 2')?.region, 'eastus2');
  assert.deepEqual(parseCreate('create a new resource group orders staging east us 2')?.words, ['orders', 'staging']);
  assert.equal(parseCreate('new kv orders prod weu')?.region, 'westeurope');
  assert.equal(parseCreate('new storage account')?.words.length, 0);
});

test('grammar: no row for searches and other intents', () => {
  for (const q of ['orders storage prod', 'storage new', 'new', 'add tag env=prod', 'add a tag owner', 'tags orders prod', 'new orders prod', 'create t:storage', 'newsletter storage', 'logs payments api']) {
    assert.equal(parseCreate(q), null, q);
  }
});

test('group match: words in the name, the environment and the subscription', () => {
  assert.equal(matchGroups(['orders', 'prod'], groups)[0]?.name, 'rg-orders-prod');
  assert.equal(matchGroups(['orders', 'production'], groups)[0]?.name, 'rg-orders-prod');
  assert.deepEqual(matchGroups(['orders', 'dev'], groups).map((g) => g.name), ['rg-orders-dev']);
  assert.deepEqual(matchGroups(['nothing'], groups), []);
  assert.deepEqual(matchGroups([], groups), []);
});

test('name pattern from the group or from other groups', () => {
  assert.deepEqual(groupTokens('rg-orders-prod'), ['orders', 'prod']);
  assert.deepEqual(nameTemplate('stordersprod001', 'rg-orders-prod'), { text: 'st{0}{1}', width: 3 });
  assert.equal(nameTemplate('random', 'rg-orders-prod'), null);
  const st = KINDS.storage;
  const same = [{ name: 'stordersprod001', rg: 'rg-orders-prod' }, { name: 'stordersprod004', rg: 'rg-orders-prod' }, { name: 'stpaymentsdev007', rg: 'rg-payments-dev' }];
  assert.deepEqual(guessName(st, 'rg-orders-prod', same, new Set()), { name: 'stordersprod005', hint: 'From the pattern of 2 accounts in this group' });
  assert.deepEqual(guessName(st, 'rg-billing-test', same, new Set()), { name: 'stbillingtest001', hint: 'From the pattern of 3 accounts in other groups' });
  // No pattern: prefix and group words.
  assert.equal(guessName(st, 'rg-billing-test', [], new Set()).name, 'stbillingtest');
  // Key vault: the name is taken, so a number is added.
  const kv = [{ name: 'kv-orders-prod', rg: 'rg-orders-prod' }];
  assert.equal(guessName(KINDS.keyvault, 'rg-orders-prod', kv, new Set(['kv-orders-prod'])).name, 'kv-orders-prod-2');
  assert.equal(guessName(KINDS.keyvault, 'rg-gateway-dev', kv, new Set(['kv-orders-prod'])).name, 'kv-gateway-dev');
  // Storage names stay within 24 characters.
  assert.ok(guessName(st, 'rg-averyveryverylongappname-prod', same, new Set()).name.length <= 24);
  assert.deepEqual(guessGroupName(['orders', 'staging'], groups), { name: 'rg-orders-staging', hint: 'From your text and the pattern of 4 groups' });
});

test('name validation', () => {
  assert.equal(validateName('storage', 'stordersprod002'), '');
  assert.notEqual(validateName('storage', 'st'), '');
  assert.notEqual(validateName('storage', 'st-orders'), '');
  assert.notEqual(validateName('storage', 'StOrders'), '');
  assert.notEqual(validateName('storage', 'a'.repeat(25)), '');
  assert.equal(validateName('keyvault', 'kv-orders-prod'), '');
  assert.notEqual(validateName('keyvault', '1kv'), '');
  assert.notEqual(validateName('keyvault', 'kv--orders'), '');
  assert.notEqual(validateName('keyvault', 'kv-orders-'), '');
  assert.equal(validateName('rg', 'rg-orders_(new).x'), '');
  assert.notEqual(validateName('rg', 'rg.'), '');
  assert.notEqual(validateName('rg', 'rg orders'), '');
  assert.notEqual(validateName('rg', ''), '');
});

const st: FormValues = { kind: 'storage', name: 'stordersprod002', sub: P, rg: 'rg-orders-prod', location: 'westeurope', sku: 'Standard_ZRS', tags: { env: 'prod', 'cost center': "4410's" } };

test('PUT request', () => {
  const r = putRequest(st);
  assert.equal(r.path, `/subscriptions/${P}/resourceGroups/rg-orders-prod/providers/Microsoft.Storage/storageAccounts/stordersprod002`);
  assert.equal(r.apiVersion, '2023-05-01');
  assert.deepEqual(r.body.sku, { name: 'Standard_ZRS' });
  const g = putRequest({ ...st, kind: 'rg', name: 'rg-x', tags: {} });
  assert.equal(g.path, `/subscriptions/${P}/resourcegroups/rg-x`);
  assert.deepEqual(g.body, { location: 'westeurope' });
  const kv = putRequest({ ...st, kind: 'keyvault', name: 'kv-x', sku: 'standard' }, 'tid');
  assert.deepEqual((kv.body.properties as Record<string, unknown>).sku, { family: 'A', name: 'standard' });
  assert.equal((kv.body.properties as Record<string, unknown>).enableRbacAuthorization, true);
});

test('az command', () => {
  assert.equal(
    azCommand(st),
    `az storage account create --name stordersprod002 --resource-group rg-orders-prod --location westeurope --sku Standard_ZRS --kind StorageV2 --min-tls-version TLS1_2 --allow-blob-public-access false --tags env=prod 'cost center=4410'\\''s' --subscription ${P}`,
  );
  assert.equal(azCommand({ ...st, kind: 'rg', name: 'rg-x', tags: {} }), `az group create --name rg-x --location westeurope --subscription ${P}`);
  assert.match(azCommand({ ...st, kind: 'keyvault', name: 'kv-x', sku: 'premium' }), /^az keyvault create --name kv-x .*--sku premium --enable-rbac-authorization true/);
});

test('Bicep', () => {
  assert.equal(
    bicep(st),
    `resource st 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stordersprod002'
  location: 'westeurope'
  sku: {
    name: 'Standard_ZRS'
  }
  kind: 'StorageV2'
  tags: {
    env: 'prod'
    'cost center': '4410\\'s'
  }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    supportsHttpsTrafficOnly: true
  }
}
`,
  );
  assert.match(bicep({ ...st, kind: 'keyvault', name: 'kv-x', sku: 'standard' }), /tenantId: subscription\(\)\.tenantId/);
  assert.match(bicep({ ...st, kind: 'rg', name: 'rg-x' }), /^targetScope = 'subscription'\n\nresource rg 'Microsoft.Resources\/resourceGroups@2021-04-01'/);
});

test('poll state', () => {
  assert.equal(pollState(202, null), '');
  assert.equal(pollState(200, { status: 'InProgress' }), '');
  assert.equal(pollState(200, { status: 'Succeeded' }), 'Succeeded');
  assert.equal(pollState(200, { properties: { provisioningState: 'Creating' } }), '');
  assert.equal(pollState(200, { properties: { provisioningState: 'Succeeded' } }), 'Succeeded');
  assert.equal(pollState(200, null), 'Succeeded');
  assert.equal(pollState(200, { status: 'Failed' }), 'Failed');
});
