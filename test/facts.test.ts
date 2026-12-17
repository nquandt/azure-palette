// Facts: the words of a question against the live properties of a resource.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aggregationFor, bestLeaves, flatten, freeIps, grainFor, intervalFor, parseFacts, pickMetric, prettyPath, subnetKql } from '../src/palette/surfaces/facts/match.ts';

// Shapes of real GET answers (properties only, shortened).
const CONTAINER_APP = {
  provisioningState: 'Succeeded',
  managedEnvironmentId: '/subscriptions/0/resourceGroups/rg-sand/providers/Microsoft.App/managedEnvironments/sand-env',
  latestRevisionName: 'sand-control--v12',
  latestRevisionFqdn: 'sand-control--v12.kindfield-1a2b3c.centralus.azurecontainerapps.io',
  outboundIpAddresses: ['20.1.2.3', '20.1.2.4'],
  configuration: {
    activeRevisionsMode: 'Single',
    ingress: { fqdn: 'sand-control.kindfield-1a2b3c.centralus.azurecontainerapps.io', external: true, targetPort: 8080, transport: 'Auto' },
    secrets: [{ name: 'db-password' }],
  },
  template: { containers: [{ name: 'app', image: 'cr.azurecr.io/sand:1.4', resources: { cpu: 0.5, memory: '1Gi' } }], scale: { minReplicas: 1, maxReplicas: 10 } },
};
const ENVIRONMENT = {
  defaultDomain: 'kindfield-1a2b3c.centralus.azurecontainerapps.io',
  staticIp: '20.84.1.2',
  vnetConfiguration: { internal: false, infrastructureSubnetId: '/subscriptions/0/.../subnets/aca' },
  appLogsConfiguration: { destination: 'log-analytics', logAnalyticsConfiguration: { customerId: 'abc', sharedKey: 'SECRET' } },
};
const AFD_DOMAIN = {
  hostName: 'www.contoso.com',
  tlsSettings: { certificateType: 'ManagedCertificate', minimumTlsVersion: 'TLS12' },
  domainValidationState: 'Approved',
};
const WEB_APP = {
  state: 'Running',
  defaultHostName: 'app-orders-web-prod.azurewebsites.net',
  hostNames: ['app-orders-web-prod.azurewebsites.net', 'orders.contoso.com'],
  httpsOnly: true,
  outboundIpAddresses: '20.1.1.1,20.1.1.2',
  siteConfig: { minTlsVersion: '1.2', scmMinTlsVersion: '1.2', ftpsState: 'Disabled', http20Enabled: true, linuxFxVersion: 'NODE|20-lts', alwaysOn: true },
};
const STORAGE = {
  minimumTlsVersion: 'TLS1_2',
  supportsHttpsTrafficOnly: true,
  primaryEndpoints: { blob: 'https://st.blob.core.windows.net/', web: 'https://st.z13.web.core.windows.net/' },
  publicNetworkAccess: 'Disabled',
};
const AKS = { kubernetesVersion: '1.30.5', currentKubernetesVersion: '1.30.5', fqdn: 'aks-prod-dns-1.hcp.eastus.azmk8s.io', agentPoolProfiles: [{ name: 'system', count: 3, vmSize: 'Standard_D4s_v5' }] };
const SQL = { fullyQualifiedDomainName: 'sql-orders-prod.database.windows.net', minimalTlsVersion: '1.2', version: '12.0', administratorLogin: 'sqladmin', publicNetworkAccess: 'Enabled' };
const VAULT = { vaultUri: 'https://kv-orders-prod.vault.azure.net/', enableSoftDelete: true, softDeleteRetentionInDays: 90, enableRbacAuthorization: true };

const top = (props: unknown, q: string) => {
  const ask = parseFacts(q);
  assert.ok(ask && ask.kind === 'props', `"${q}" is a props question`);
  return bestLeaves(flatten(props), ask.words).map((m) => m.path);
};

test('facts: parse finds the fact words and keeps the resource words', () => {
  assert.deepEqual(parseFacts('sand container url'), { kind: 'props', words: ['url'], rest: 'sand container' });
  assert.deepEqual(parseFacts('min tls version front door'), { kind: 'props', words: ['min', 'tls', 'version'], rest: 'front door' });
  assert.deepEqual(parseFacts("what's the kubernetes version of aks prod?"), { kind: 'props', words: ['kubernetes', 'version'], rest: 'aks prod' });
  assert.equal(parseFacts('url'), null);
  assert.equal(parseFacts('orders api prod'), null);
  assert.equal(parseFacts('restart orders'), null);
});

test('facts: parse finds metric questions and subnet questions', () => {
  assert.deepEqual(parseFacts('request per minute in the last hour for orders api'), { kind: 'metric', words: ['request'], rest: 'orders api', perMinute: true });
  assert.deepEqual(parseFacts('cpu orders prod 24h'), { kind: 'metric', words: ['cpu'], rest: 'orders prod', perMinute: false });
  assert.deepEqual(parseFacts('available ips in wms subnet'), { kind: 'subnets', words: ['available', 'ips'], rest: 'wms' });
  assert.notEqual(parseFacts('free ips snet-aca')?.kind, 'subnets', 'no subnet word: a name is not enough');
  assert.equal(parseFacts('replicas orders api')?.kind, 'props');
  assert.equal(parseFacts('replicas orders api last hour')?.kind, 'metric');
});

test('facts: the url of a container app, an environment and a web app', () => {
  assert.equal(top(CONTAINER_APP, 'sand url')[0], 'configuration.ingress.fqdn');
  assert.equal(top(ENVIRONMENT, 'sand env url')[0], 'defaultDomain');
  assert.equal(top(WEB_APP, 'orders web url')[0], 'defaultHostName');
  assert.ok(top(STORAGE, 'st orders endpoint').includes('primaryEndpoints.blob'));
  assert.equal(top(VAULT, 'orders vault uri')[0], 'vaultUri');
  assert.equal(top(SQL, 'orders sql fqdn')[0], 'fullyQualifiedDomainName');
});

test('facts: tls, versions, ip, port and scale', () => {
  assert.equal(top(AFD_DOMAIN, 'min tls version front door')[0], 'tlsSettings.minimumTlsVersion');
  assert.equal(top(WEB_APP, 'min tls version orders web')[0], 'siteConfig.minTlsVersion');
  assert.equal(top(STORAGE, 'tls st orders')[0], 'minimumTlsVersion');
  assert.equal(top(SQL, 'min tls sql orders')[0], 'minimalTlsVersion');
  assert.deepEqual(top(AKS, 'kubernetes version aks prod').slice(0, 2).sort(), ['currentKubernetesVersion', 'kubernetesVersion']);
  assert.equal(top(ENVIRONMENT, 'ip sand env')[0], 'staticIp');
  assert.equal(top(CONTAINER_APP, 'port sand control')[0], 'configuration.ingress.targetPort');
  assert.ok(top(CONTAINER_APP, 'max replicas sand control').includes('template.scale.maxReplicas'));
  assert.equal(top(WEB_APP, 'runtime orders web')[0], 'siteConfig.linuxFxVersion');
  assert.equal(top(CONTAINER_APP, 'image sand control')[0], 'template.containers[0].image');
});

test('facts: secrets are never leaves', () => {
  const paths = flatten({ ...ENVIRONMENT, connectionString: 'x', primaryKey: 'y', accessKeys: ['z'], sasToken: 's', password: 'p' }).map((l) => l.path);
  assert.ok(!paths.some((p) => /sharedkey|connectionstring|primarykey|accesskeys|sastoken|password/i.test(p)), paths.join(', '));
  assert.ok(paths.includes('staticIp'));
});

test('facts: pretty paths', () => {
  assert.equal(prettyPath('configuration.ingress.fqdn'), 'Configuration › Ingress › FQDN');
  assert.equal(prettyPath('tlsSettings.minimumTlsVersion'), 'TLS settings › Minimum TLS version');
  assert.equal(prettyPath('template.containers[0].image'), 'Template › Containers #0 › Image');
});

test('facts: free IPs in a subnet', () => {
  assert.deepEqual(freeIps('10.0.1.0/24', 10), { size: 256, free: 241 });
  assert.deepEqual(freeIps('10.0.0.0/29', 0), { size: 8, free: 3 });
  assert.equal(freeIps('fd00::/64', 0), null);
});

test('facts: the metric for the words', () => {
  const defs = [
    { name: { value: 'Requests', localizedValue: 'Requests' }, unit: 'Count', primaryAggregationType: 'Total', supportedAggregationTypes: ['Total', 'Average'] },
    { name: { value: 'RequestsInApplicationQueue' }, unit: 'Count', primaryAggregationType: 'Average' },
    { name: { value: 'CpuPercentage', localizedValue: 'CPU Percentage' }, unit: 'Percent', primaryAggregationType: 'Average' },
    { name: { value: 'MemoryWorkingSet', localizedValue: 'Memory working set' }, unit: 'Bytes', primaryAggregationType: 'Average' },
    { name: { value: 'Http5xx', localizedValue: 'Http Server Errors' }, unit: 'Count', primaryAggregationType: 'Total' },
  ];
  assert.equal(pickMetric(defs, ['request'])?.name.value, 'Requests');
  assert.equal(pickMetric(defs, ['cpu'])?.name.value, 'CpuPercentage');
  assert.equal(pickMetric(defs, ['memory'])?.name.value, 'MemoryWorkingSet');
  assert.equal(pickMetric(defs, ['5xx'])?.name.value, 'Http5xx');
  assert.equal(pickMetric(defs, ['dtu']), undefined);
  assert.equal(aggregationFor(defs[0]!), 'Total');
  assert.equal(aggregationFor(defs[2]!), 'Average');
  assert.deepEqual(intervalFor('PT1H', false), { interval: 'PT1M', label: 'per minute' });
  assert.deepEqual(intervalFor('P1D', false), { interval: 'PT5M', label: 'per 5 minutes' });
  assert.deepEqual(intervalFor('P1D', true), { interval: 'PT1M', label: 'per minute' });
  assert.deepEqual(intervalFor('P7D', false), { interval: 'PT1H', label: 'per hour' });
});

test('the subnet query is valid KQL: every operator after the table has a pipe', () => {
  for (const words of [['wms'], ['hub', 'app'], []]) {
    const kql = subnetKql(words);
    assert.match(kql, /^resources \| where type =~ 'microsoft\.network\/virtualnetworks' \| mv-expand subnet = properties\.subnets /);
    assert.doesNotMatch(kql, /[^|]\s+(mv-expand|project|take|where|summarize|extend)\s/, kql);
  }
  assert.doesNotMatch(subnetKql([]), /where\s+\|/);
});

test('the metric grain is one that the metric supports', () => {
  const minute = { interval: 'PT1M', label: 'per minute' };
  const used = { name: { value: 'UsedCapacity' }, metricAvailabilities: [{ timeGrain: 'PT1H' }, { timeGrain: 'P1D' }] };
  assert.deepEqual(grainFor(used, minute), { interval: 'PT1H', label: 'per hour' });
  assert.deepEqual(grainFor(used, { interval: 'P1D', label: 'per day' }), { interval: 'P1D', label: 'per day' });
  const req = { name: { value: 'Requests' }, metricAvailabilities: [{ timeGrain: 'PT1M' }, { timeGrain: 'PT5M' }, { timeGrain: 'PT1H' }] };
  assert.deepEqual(grainFor(req, minute), minute);
  assert.deepEqual(grainFor(req, { interval: 'PT15M', label: 'x' }), { interval: 'PT1H', label: 'per hour' });
  assert.deepEqual(grainFor({ name: { value: 'X' } }, minute), minute);
  assert.deepEqual(grainFor({ name: { value: 'X' }, metricAvailabilities: [{ timeGrain: 'PT5M' }] }, { interval: 'P1D', label: 'per day' }), { interval: 'PT5M', label: 'per 5 minutes' });
});
