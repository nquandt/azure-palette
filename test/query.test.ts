import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chipText, filterText, kqlString, marksOf, mergePlan, parse, planFor, planOfQuery, summary, textWithout, toKql, withPlanTag, type Filter } from '../src/palette/surfaces/query/grammar.ts';

const chips = (q: string) => planFor(q)?.plan.filters.map(chipText);

test('the design query: vms without owner tag in prod', () => {
  const p = planFor('vms without owner tag in prod');
  assert.ok(p);
  assert.equal(p.first, true);
  assert.deepEqual(p.plan.filters.map(chipText), ['type = Virtual machine', 'tag "owner" is missing', 'environment ~ prod']);
  assert.equal(summary(p.plan), 'virtual machines · no tag owner · prod');
  const kql = toKql(p.plan);
  assert.match(kql, /^resources\n\| where type =~ 'microsoft\.compute\/virtualmachines'/);
  assert.match(kql, /tostring\(tags\) !contains '"owner":'/);
  assert.match(kql, /\| project id, name, type, resourceGroup, location, tags/);
});

test('type words: plurals and synonyms', () => {
  const type = (q: string) => (planFor(q)?.plan.filters.find((f) => f.k === 'type') as Extract<Filter, { k: 'type' }> | undefined)?.def.label;
  assert.equal(type('virtual machines without tags'), 'Virtual machine');
  assert.equal(type('storage accounts without owner'), 'Storage account');
  assert.equal(type('key vaults missing tag owner'), 'Key vault');
  assert.equal(type('container apps in westeurope'), 'Container App');
  assert.equal(type('app services without tags'), 'App Service');
  assert.equal(type('web apps without tags'), 'Web app');
  assert.equal(type('functions without tags'), 'Function app');
  assert.equal(type('sql servers in eastus'), 'SQL server');
  assert.equal(type('databases without tags'), 'Database');
  assert.equal(type('cosmos without tags'), 'Cosmos DB account');
  assert.equal(type('aks clusters without tags'), 'Kubernetes service');
  assert.equal(type('disks without tags'), 'Disk');
  assert.equal(type('public ips in westeurope'), 'Public IP address');
  assert.equal(type('nsgs without owner'), 'Network security group');
  assert.equal(type('vnets in north europe'), 'Virtual network');
  assert.equal(type('resource groups without owner tag'), 'Resource group');
  assert.match(toKql(planFor('resource groups without owner tag')!.plan), /^resourcecontainers\n/);
  assert.match(toKql(planFor('functions without tags')!.plan), /kind contains 'functionapp'/);
});

test('tags', () => {
  assert.deepEqual(chips('storage accounts missing tag owner'), ['type = Storage account', 'tag "owner" is missing']);
  assert.deepEqual(chips('vms with no tags'), ['type = Virtual machine', 'no tags']);
  assert.deepEqual(chips('untagged disks'), ['no tags', 'type = Disk']);
  assert.deepEqual(chips('vms with tag env=prod'), ['type = Virtual machine', 'tag env = prod']);
  assert.deepEqual(chips('key vaults tagged costCenter'), ['type = Key vault', 'tag "costCenter" is set']);
  assert.deepEqual(chips('vms with owner tag'), ['type = Virtual machine', 'tag "owner" is set']);
  assert.match(toKql(planFor('vms with no tags')!.plan), /isnull\(tags\) or tostring\(tags\) == '\{\}'/);
});

test('locations, groups, names, environments', () => {
  assert.deepEqual(chips('vms in westeurope'), ['type = Virtual machine', 'location = westeurope']);
  assert.deepEqual(chips('vms in west europe'), ['type = Virtual machine', 'location = westeurope']);
  assert.deepEqual(chips('storage in east us 2'), ['type = Storage account', 'location = eastus2']);
  assert.deepEqual(chips('key vaults in rg-orders-prod'), ['type = Key vault', 'resource group = rg-orders-prod']);
  assert.deepEqual(chips('vms in group rg-legacy'), ['type = Virtual machine', 'resource group = rg-legacy']);
  assert.deepEqual(chips('storage accounts named orders'), ['type = Storage account', 'name contains "orders"']);
  assert.deepEqual(chips('container apps called payments'), ['type = Container App', 'name contains "payments"']);
  assert.deepEqual(chips('vms without owner tag in prd'), ['type = Virtual machine', 'tag "owner" is missing', 'environment ~ prod']);
  assert.deepEqual(chips('dev vms without tags'), ['environment ~ dev', 'type = Virtual machine', 'no tags']);
  assert.match(toKql(planFor('vms without tags in prod')!.plan), /tostring\(tags\.env\) in~ \('prod', 'prd', 'production'/);
});

test('counts', () => {
  const c = planFor('count vms by location')!;
  assert.equal(c.plan.count, 'location');
  assert.equal(c.first, true);
  assert.match(toKql(c.plan), /\| summarize count\(\) by location\n\| order by count_ desc$/);
  const h = planFor('how many storage accounts')!;
  assert.equal(h.plan.count, '');
  assert.match(toKql(h.plan), /\| summarize count\(\)$/);
  assert.equal(planFor('count resources by type')!.plan.count, 'type');
  assert.equal(planFor('count key vaults by resource group')!.plan.count, 'resourceGroup');
});

test('states: unattached disks, stopped vms', () => {
  const u = planFor('unattached disks')!;
  assert.equal(u.first, true);
  assert.deepEqual(u.plan.filters.map(chipText), ['not attached', 'type = Disk']);
  assert.match(toKql(u.plan), /isempty\(managedBy\)/);
  const s = planFor('stopped vms in prod')!;
  assert.ok(s);
  assert.match(toKql(s.plan), /PowerState\/deallocated/);
});

test('starts with query / find all / list all', () => {
  const q = planFor('query storage in prod')!;
  assert.equal(q.first, true);
  assert.ok(planFor('find all key vaults'));
  assert.equal(planFor('list all vms')?.first, false);
});

test('plain searches stay fuzzy search', () => {
  for (const q of ['orders api prod', 'payments prod', 'kv orders', 'storage prod', 'vms', 'ca-orders-api-prod', 'stbillingprd01', 'orders', 'sql payments dev', 'logs payments api', 'restart orders prod', 'in', 'no']) {
    assert.equal(planFor(q), undefined, q);
  }
});

test('a clear query goes first, a weaker one goes below', () => {
  assert.equal(planFor('vms in westeurope')?.first, false);
  assert.equal(planFor('vms tagged owner')?.first, false);
  assert.equal(planFor('vms without owner')?.first, true);
  assert.equal(planFor('how many vms')?.first, true);
});

test('KQL strings are escaped', () => {
  assert.equal(kqlString("it's"), "'it\\'s'");
  assert.equal(kqlString('a\\b'), "'a\\\\b'");
  assert.equal(kqlString('a\nb'), "'a b'");
  const kql = toKql(planFor("vms named o'brien")!.plan);
  assert.match(kql, /name contains 'o\\'brien'/);
  const tag = toKql(planFor('vms with tag team=a"b')!.plan);
  assert.match(tag, /contains '"team":"a\\\\"b"'/);
});

test('+ filter merges into the plan', () => {
  const p = planFor('vms without owner tag in prod')!.plan;
  const m = mergePlan(p, 'in westeurope');
  assert.deepEqual(m.filters.map(chipText), ['type = Virtual machine', 'tag "owner" is missing', 'environment ~ prod', 'location = westeurope']);
  const e = mergePlan(p, 'dev');
  assert.deepEqual(e.filters.map(chipText), ['type = Virtual machine', 'tag "owner" is missing', 'environment ~ dev']);
  assert.equal(mergePlan(p, 'count by location').count, 'location');
});

test('the plan tag round-trips', () => {
  const p = planFor('count vms by location')!.plan;
  assert.deepEqual(planOfQuery(withPlanTag(p, toKql(p))), p);
  assert.equal(planOfQuery('resources | limit 1'), undefined);
  assert.equal(parse(''), undefined);
});

test('marks: the places in the text that made each filter', () => {
  const text = 'count vms by location, in westeurope';
  const p = parse(text)!;
  const got = marksOf(p).map((m) => [text.slice(m.start, m.end), m.kind]);
  assert.deepEqual(got, [['count', 'count'], ['vms', 'type'], ['by location', 'count'], ['in westeurope', 'loc']]);
});

test('textWithout removes only the words of one filter', () => {
  const p = parse('vms without owner tag in westeurope')!;
  const loc = p.plan.filters.find((f) => f.k === 'loc')!;
  assert.equal(textWithout(p, [loc]), 'vms without owner tag');
  assert.equal(textWithout(parse('count vms by location')!, ['count']), 'vms');
});

test('filterText reads back as the same filter', () => {
  for (const f of [{ k: 'loc', loc: 'eastus' }, { k: 'rg', rg: 'my-orders' }, { k: 'type', def: { label: 'x', plural: 'x', types: ['microsoft.web/sites'] } }] as Filter[]) {
    const back = parse(filterText(f)!)!.plan.filters[0]!;
    assert.equal(back.k, f.k);
    if (f.k === 'type' && back.k === 'type') assert.deepEqual(back.def.types, f.def.types);
    else assert.deepEqual(back, f);
  }
});
