// Harness mock for the Facts surface: live properties (with child resources),
// subnets, and Azure Monitor metric definitions and series.
import type { ArgResult, ArmResult } from '../../src/shared/types.ts';
import type { Mock, MockCtx } from './types.ts';

type Props = Record<string, unknown>;

/** Properties as the real GET (and Resource Graph) returns them, shortened. */
function propsFor(type: string, name: string, location: string): { properties: Props; sku?: Props; kind?: string; children?: Array<[string, Props]> } {
  const host = `${name}.kindfield-1a2b3c.${location}.azurecontainerapps.io`;
  switch (type) {
    case 'microsoft.app/containerapps':
      return {
        properties: {
          provisioningState: 'Succeeded', runningStatus: 'Running',
          latestRevisionName: `${name}--v12`, latestRevisionFqdn: host.replace(name, `${name}--v12`),
          outboundIpAddresses: ['20.84.1.10', '20.84.1.11'],
          configuration: { activeRevisionsMode: 'Single', ingress: { fqdn: host, external: true, targetPort: 8080, transport: 'Auto' }, secrets: [{ name: 'db-password' }] },
          template: { containers: [{ name: 'app', image: `crcontososhared.azurecr.io/${name}:1.4.2`, resources: { cpu: 0.5, memory: '1Gi' } }], scale: { minReplicas: 1, maxReplicas: 10 } },
        },
      };
    case 'microsoft.app/managedenvironments':
      return { properties: { defaultDomain: `kindfield-1a2b3c.${location}.azurecontainerapps.io`, staticIp: '20.84.1.2', zoneRedundant: true, vnetConfiguration: { internal: false, infrastructureSubnetId: '/subscriptions/x/resourceGroups/rg-platform/providers/Microsoft.Network/virtualNetworks/vnet-hub-prod/subnets/snet-aca' }, appLogsConfiguration: { destination: 'log-analytics', logAnalyticsConfiguration: { customerId: '7f1c-…', sharedKey: 'NEVER-SHOWN' } } } };
    case 'microsoft.web/sites':
      return { kind: 'app,linux', properties: { state: 'Running', defaultHostName: `${name}.azurewebsites.net`, hostNames: [`${name}.azurewebsites.net`], httpsOnly: true, outboundIpAddresses: '20.1.1.1,20.1.1.2', siteConfig: { minTlsVersion: '1.2', scmMinTlsVersion: '1.2', ftpsState: 'Disabled', http20Enabled: true, linuxFxVersion: 'NODE|20-lts', alwaysOn: true } } };
    case 'microsoft.storage/storageaccounts':
      return { kind: 'StorageV2', sku: { name: 'Standard_ZRS', tier: 'Standard' }, properties: { minimumTlsVersion: 'TLS1_2', supportsHttpsTrafficOnly: true, publicNetworkAccess: 'Disabled', primaryEndpoints: { blob: `https://${name}.blob.core.windows.net/`, file: `https://${name}.file.core.windows.net/`, web: `https://${name}.z13.web.core.windows.net/` } } };
    case 'microsoft.keyvault/vaults':
      return { properties: { vaultUri: `https://${name}.vault.azure.net/`, enableSoftDelete: true, softDeleteRetentionInDays: 90, enableRbacAuthorization: true, publicNetworkAccess: 'Enabled', sku: { family: 'A', name: 'standard' } } };
    case 'microsoft.sql/servers':
      return { properties: { fullyQualifiedDomainName: `${name}.database.windows.net`, minimalTlsVersion: '1.2', version: '12.0', administratorLogin: 'sqladmin', publicNetworkAccess: 'Enabled' } };
    case 'microsoft.servicebus/namespaces':
      return { sku: { name: 'Standard', tier: 'Standard' }, properties: { serviceBusEndpoint: `https://${name}.servicebus.windows.net:443/`, minimumTlsVersion: '1.2', zoneRedundant: false } };
    case 'microsoft.insights/components':
      return { kind: 'web', properties: { ConnectionString: 'NEVER-SHOWN', InstrumentationKey: 'NEVER-SHOWN', RetentionInDays: 90, IngestionMode: 'LogAnalytics' } };
    case 'microsoft.containerservice/managedclusters':
      return { properties: { kubernetesVersion: '1.30.5', currentKubernetesVersion: '1.30.5', fqdn: `${name}-dns-1a2b.hcp.${location}.azmk8s.io`, agentPoolProfiles: [{ name: 'system', count: 3, vmSize: 'Standard_D4s_v5', mode: 'System' }, { name: 'user', count: 5, vmSize: 'Standard_D8s_v5', mode: 'User' }], networkProfile: { networkPlugin: 'azure', serviceCidr: '10.0.0.0/16' } } };
    case 'microsoft.cdn/profiles':
      return {
        sku: { name: 'Premium_AzureFrontDoor' },
        properties: { frontDoorId: '0a1b2c3d-…', provisioningState: 'Succeeded' },
        children: [
          ['customdomains/www-contoso-com', { hostName: 'www.contoso.com', tlsSettings: { certificateType: 'ManagedCertificate', minimumTlsVersion: 'TLS12' }, domainValidationState: 'Approved' }],
          ['customdomains/api-contoso-com', { hostName: 'api.contoso.com', tlsSettings: { certificateType: 'CustomerCertificate', minimumTlsVersion: 'TLS10' }, domainValidationState: 'Approved' }],
          ['afdendpoints/contoso-prod', { hostName: 'contoso-prod-abc123.z01.azurefd.net', enabledState: 'Enabled' }],
        ],
      };
    case 'microsoft.network/frontdoors':
      return { properties: { cname: `${name}.azurefd.net`, frontendEndpoints: [{ name: 'www', properties: { hostName: 'legacy.contoso.com', customHttpsConfiguration: { minimumTlsVersion: '1.2' } } }] } };
    case 'microsoft.containerregistry/registries':
      return { sku: { name: 'Premium', tier: 'Premium' }, properties: { loginServer: `${name}.azurecr.io`, adminUserEnabled: false, publicNetworkAccess: 'Enabled' } };
    case 'microsoft.network/virtualnetworks':
      return { properties: { addressSpace: { addressPrefixes: ['10.20.0.0/16'] }, subnets: SUBNETS[name]?.map(([n, p]) => ({ name: n, properties: { addressPrefix: p } })) ?? [] } };
    default:
      return { properties: { provisioningState: 'Succeeded' } };
  }
}

/** [subnet, prefix, used IP configurations, delegation] for each virtual network. */
const SUBNETS: Record<string, Array<[string, string, number, string?]>> = {
  'vnet-wms-prod': [['snet-wms-app', '10.20.1.0/24', 61], ['snet-wms-db', '10.20.2.0/27', 24, 'Microsoft.DBforPostgreSQL/flexibleServers'], ['snet-wms-aca', '10.20.4.0/23', 312, 'Microsoft.App/environments']],
  'vnet-hub-prod': [['GatewaySubnet', '10.0.0.0/27', 2], ['AzureFirewallSubnet', '10.0.1.0/26', 1], ['snet-aca', '10.0.8.0/23', 40]],
};

const rowsOf = (ctx: MockCtx) => ctx.rows.map(([id, name, type, , , location, kind]) => ({ id, name, type, location, kind }));

function propsArg(ctx: MockCtx, query: string): ArgResult {
  const ids = [...query.matchAll(/id =~ '([^']+)'/g)].map((m) => m[1]!);
  const out: Array<Record<string, unknown>> = [];
  for (const r of rowsOf(ctx)) {
    if (!ids.includes(r.id.toLowerCase())) continue;
    const p = propsFor(r.type, r.name.split('/').pop()!, r.location);
    out.push({ id: r.id, kind: p.kind ?? r.kind, location: r.location, sku: p.sku ?? null, zones: null, identity: null, properties: p.properties });
    for (const [child, props] of p.children ?? []) out.push({ id: `${r.id}/${child}`, kind: '', location: 'global', sku: null, properties: props });
  }
  return { rows: out, total: out.length };
}

function subnetArg(ctx: MockCtx, query: string): ArgResult {
  const words = [...new Set([...query.matchAll(/contains '([^']+)'/g)].map((m) => m[1]!))];
  const out: Array<Record<string, unknown>> = [];
  for (const r of rowsOf(ctx).filter((x) => x.type === 'microsoft.network/virtualnetworks')) {
    for (const [name, prefix, used, delegation] of SUBNETS[r.name] ?? []) {
      if (!words.every((w) => name.toLowerCase().includes(w) || r.name.toLowerCase().includes(w))) continue;
      out.push({ vnet: r.name, vnetId: r.id, name, prefix, used, delegation: delegation ?? '' });
    }
  }
  return { rows: out, total: out.length };
}

/** [name, display name, unit, primary aggregation] for each type. */
const METRICS: Record<string, Array<[string, string, string, string]>> = {
  'microsoft.app/containerapps': [['Requests', 'Requests', 'Count', 'Total'], ['UsageNanoCores', 'CPU Usage', 'NanoCores', 'Average'], ['WorkingSetBytes', 'Memory Working Set Bytes', 'Bytes', 'Average'], ['Replicas', 'Replica Count', 'Count', 'Maximum'], ['RestartCount', 'Replica Restart Count', 'Count', 'Total']],
  'microsoft.web/sites': [['Requests', 'Requests', 'Count', 'Total'], ['CpuTime', 'CPU Time', 'Seconds', 'Total'], ['MemoryWorkingSet', 'Memory working set', 'Bytes', 'Average'], ['Http5xx', 'Http Server Errors', 'Count', 'Total'], ['HttpResponseTime', 'Response Time', 'Seconds', 'Average']],
  'microsoft.storage/storageaccounts': [['Transactions', 'Transactions', 'Count', 'Total'], ['SuccessE2ELatency', 'Success E2E Latency', 'MilliSeconds', 'Average'], ['UsedCapacity', 'Used capacity', 'Bytes', 'Average']],
  'microsoft.sql/servers/databases': [['cpu_percent', 'CPU percentage', 'Percent', 'Average'], ['dtu_consumption_percent', 'DTU percentage', 'Percent', 'Average'], ['connection_successful', 'Successful Connections', 'Count', 'Total']],
  'microsoft.servicebus/namespaces': [['IncomingMessages', 'Incoming Messages', 'Count', 'Total'], ['ActiveMessages', 'Count of active messages', 'Count', 'Average'], ['ServerErrors', 'Server Errors', 'Count', 'Total']],
  'microsoft.containerservice/managedclusters': [['node_cpu_usage_percentage', 'CPU Usage Percentage', 'Percent', 'Average'], ['node_memory_working_set_percentage', 'Memory Working Set Percentage', 'Percent', 'Average']],
};

function metricsArm(path: string): ArmResult | undefined {
  const m = /^https:\/\/management\.azure\.com(\/subscriptions\/.+?)\/providers\/Microsoft\.Insights\/(metricDefinitions|metrics)\?(.*)$/.exec(path);
  if (!m) return undefined;
  const id = m[1]!;
  // "microsoft.app/containerapps/name" -> "microsoft.app/containerapps"; child types keep each type segment.
  const segs = id.toLowerCase().replace(/^.*?\/providers\//, '').split('/');
  const type = [segs[0], ...segs.slice(1).filter((_, i) => i % 2 === 0)].join('/');
  const defs = METRICS[type] ?? [];
  if (m[2] === 'metricDefinitions') {
    return { status: 200, body: { value: defs.map(([n, l, unit, agg]) => ({ name: { value: n, localizedValue: l }, unit, primaryAggregationType: agg, supportedAggregationTypes: ['Average', 'Total', 'Maximum', 'Minimum', 'Count'] })) } };
  }
  const q = new URLSearchParams(m[3]);
  const def = defs.find((d) => d[0] === q.get('metricnames'));
  if (!def) return { status: 400, body: { error: { code: 'BadRequest', message: `Failed to find metric configuration for provider: ${type}, metric: ${q.get('metricnames')}` } } };
  const minutes = q.get('interval') === 'PT1M' ? 1 : q.get('interval') === 'PT5M' ? 5 : q.get('interval') === 'PT1H' ? 60 : 1440;
  const span = q.get('timespan') ?? 'PT1H';
  const total = /P(\d+)D/.test(span) ? Number(/P(\d+)D/.exec(span)![1]) * 1440 : /PT(\d+)H/.test(span) ? Number(/PT(\d+)H/.exec(span)![1]) * 60 : 60;
  const n = Math.min(500, Math.round(total / minutes));
  const agg = (q.get('aggregation') ?? 'Average').toLowerCase();
  const base = def[2] === 'Percent' ? 35 : def[2] === 'Bytes' ? 4.2e8 : def[2] === 'NanoCores' ? 2.1e8 : def[0] === 'Requests' ? 420 * minutes : 12;
  const now = Date.now();
  const data = Array.from({ length: n }, (_, i) => ({ timeStamp: new Date(now - (n - i) * minutes * 60_000).toISOString(), [agg]: Math.max(0, base * (1 + 0.35 * Math.sin(i / 6) + 0.15 * Math.sin(i * 1.7))) }));
  return { status: 200, body: { value: [{ name: { value: def[0], localizedValue: def[1] }, unit: def[2], timeseries: [{ data }] }] } };
}

export const factsMock: Mock = {
  arg(ctx, query) {
    if (!query.includes('// palette-facts')) return undefined;
    return /mv-expand subnet/.test(query) ? subnetArg(ctx, query) : propsArg(ctx, query);
  },
  arm(_ctx, method, path) {
    if (method !== 'GET') return undefined;
    return metricsArm(path);
  },
};
