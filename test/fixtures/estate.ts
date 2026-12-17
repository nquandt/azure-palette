/**
 * A broad test estate: the resource types that engineers use most, with names
 * in the Cloud Adoption Framework style (prefix-workload-env). The tests and the
 * dev harness use it, so that no feature only works for one kind of resource.
 *
 * To cover a new type: add a row. test/estate.test.ts then checks its label,
 * that a search finds it, and (if `acts` is set) its Act card.
 */
import type { ResourceTuple } from '../../src/shared/types.ts';

export interface EstateType {
  /** The ARM type, as Resource Graph gives it (any case). */
  type: string;
  /** The name prefix (CAF abbreviation). An empty dash means no dashes (storage, registry). */
  prefix: string;
  workload: string;
  /** Resource Graph kind, for types with several products. */
  kind?: string;
  /** The label that the palette must show. */
  label: string;
  /** A word a user types for the type (a synonym); the search must still find it first. */
  say?: string;
  /** The Act verbs the type must support. */
  acts?: Array<'restart' | 'start' | 'stop' | 'enable' | 'disable'>;
  /** Only one resource, not one per environment (global or shared). */
  shared?: string;
  /** A child resource: the name of the parent goes first, with a slash. */
  child?: (env: string) => string;
}

export const ESTATE: EstateType[] = [
  // Compute
  { type: 'Microsoft.Compute/virtualMachines', prefix: 'vm', workload: 'jumpbox', label: 'Virtual machine', say: 'vm', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.Compute/virtualMachineScaleSets', prefix: 'vmss', workload: 'buildagents', label: 'VM scale set', say: 'scale set', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.Compute/disks', prefix: 'disk', workload: 'jumpbox-os', label: 'Disk' },
  { type: 'Microsoft.ContainerService/managedClusters', prefix: 'aks', workload: 'platform', label: 'Kubernetes service', say: 'kubernetes', acts: ['start', 'stop'] },
  { type: 'Microsoft.ContainerInstance/containerGroups', prefix: 'ci', workload: 'migrations', label: 'Container instance', say: 'aci', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.App/containerApps', prefix: 'ca', workload: 'checkout', label: 'Container App', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.App/jobs', prefix: 'caj', workload: 'nightly', label: 'Container App Job', say: 'job', acts: ['start'] },
  { type: 'Microsoft.App/managedEnvironments', prefix: 'cae', workload: 'platform', label: 'Container Apps Environment' },
  { type: 'Microsoft.ContainerRegistry/registries', prefix: 'cr', workload: 'platform', label: 'Container registry', say: 'acr', shared: 'crcontosoplatform' },
  { type: 'Microsoft.Web/sites', prefix: 'app', workload: 'portal', kind: 'app,linux', label: 'App Service', say: 'webapp', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.Web/sites/slots', prefix: 'app', workload: 'portal', kind: 'app,linux', label: 'App Service slot', child: (e) => `app-portal-${e}/staging`, acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.Web/sites', prefix: 'func', workload: 'invoices', kind: 'functionapp,linux', label: 'Function App', say: 'function', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.Web/sites', prefix: 'logic', workload: 'claims', kind: 'functionapp,workflowapp', label: 'Logic App (Standard)', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.Web/serverFarms', prefix: 'asp', workload: 'portal', label: 'App Service plan', say: 'plan' },
  { type: 'Microsoft.Web/staticSites', prefix: 'stapp', workload: 'docs', label: 'Static Web App', say: 'static' },
  { type: 'Microsoft.Logic/workflows', prefix: 'logic', workload: 'approvals', label: 'Logic App', say: 'workflow', acts: ['enable', 'disable'] },
  // Data
  { type: 'Microsoft.Sql/servers', prefix: 'sql', workload: 'billing', label: 'SQL server' },
  { type: 'Microsoft.Sql/servers/databases', prefix: 'sql', workload: 'billing', label: 'SQL database', child: (e) => `sql-billing-${e}/sqldb-billing` },
  { type: 'Microsoft.Sql/managedInstances', prefix: 'sqlmi', workload: 'legacy', label: 'SQL managed instance' },
  { type: 'Microsoft.DBforPostgreSQL/flexibleServers', prefix: 'psql', workload: 'ledger', label: 'PostgreSQL flexible server', say: 'postgres', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.DBforMySQL/flexibleServers', prefix: 'mysql', workload: 'wiki', label: 'MySQL flexible server', acts: ['restart', 'start', 'stop'] },
  { type: 'Microsoft.DocumentDB/databaseAccounts', prefix: 'cosmos', workload: 'profiles', label: 'Cosmos DB account', say: 'cosmos' },
  { type: 'Microsoft.Cache/Redis', prefix: 'redis', workload: 'sessions', label: 'Redis cache', say: 'cache' },
  { type: 'Microsoft.Storage/storageAccounts', prefix: 'st', workload: 'invoices', label: 'Storage account', say: 'storage' },
  { type: 'Microsoft.DataFactory/factories', prefix: 'adf', workload: 'ingest', label: 'Data factory', say: 'etl' },
  { type: 'Microsoft.Databricks/workspaces', prefix: 'dbw', workload: 'analytics', label: 'Databricks workspace', say: 'databricks' },
  { type: 'Microsoft.Synapse/workspaces', prefix: 'synw', workload: 'warehouse', label: 'Synapse workspace', say: 'synapse' },
  { type: 'Microsoft.Search/searchServices', prefix: 'srch', workload: 'catalog', label: 'AI Search' },
  // Messaging and integration
  { type: 'Microsoft.ServiceBus/namespaces', prefix: 'sbns', workload: 'orders', label: 'Service Bus namespace', say: 'queue' },
  { type: 'Microsoft.EventHub/namespaces', prefix: 'evhns', workload: 'telemetry', label: 'Event Hubs namespace', say: 'kafka' },
  { type: 'Microsoft.EventGrid/topics', prefix: 'evgt', workload: 'webhooks', label: 'Event Grid topic' },
  { type: 'Microsoft.SignalRService/SignalR', prefix: 'sigr', workload: 'chat', label: 'SignalR', say: 'websocket' },
  { type: 'Microsoft.ApiManagement/service', prefix: 'apim', workload: 'gateway', label: 'API Management', say: 'apim' },
  // Network
  { type: 'Microsoft.Network/virtualNetworks', prefix: 'vnet', workload: 'hub', label: 'Virtual network', say: 'vnet' },
  { type: 'Microsoft.Network/networkSecurityGroups', prefix: 'nsg', workload: 'hub-web', label: 'Network security group', say: 'nsg' },
  { type: 'Microsoft.Network/applicationGateways', prefix: 'agw', workload: 'edge', label: 'Application gateway', say: 'waf', acts: ['start', 'stop'] },
  { type: 'Microsoft.Network/loadBalancers', prefix: 'lbi', workload: 'build', label: 'Load balancer' },
  { type: 'Microsoft.Network/publicIPAddresses', prefix: 'pip', workload: 'edge', label: 'Public IP address' },
  { type: 'Microsoft.Network/privateEndpoints', prefix: 'pep', workload: 'ledger-psql', label: 'Private endpoint' },
  { type: 'Microsoft.Network/azureFirewalls', prefix: 'afw', workload: 'hub', label: 'Firewall', say: 'firewall' },
  { type: 'Microsoft.Network/bastionHosts', prefix: 'bas', workload: 'hub', label: 'Bastion', say: 'bastion' },
  { type: 'Microsoft.Network/privateDnsZones', prefix: '', workload: '', label: 'Private DNS zone', shared: 'privatelink.postgres.database.azure.com' },
  { type: 'Microsoft.Network/dnsZones', prefix: '', workload: '', label: 'DNS zone', shared: 'contoso.com' },
  { type: 'Microsoft.Cdn/profiles', prefix: 'afd', workload: 'edge', label: 'Front Door / CDN profile', shared: 'afd-contoso-edge' },
  // AI, monitoring, operations, security
  { type: 'Microsoft.CognitiveServices/accounts', prefix: 'oai', workload: 'assistant', kind: 'OpenAI', label: 'Azure OpenAI', say: 'openai' },
  { type: 'Microsoft.MachineLearningServices/workspaces', prefix: 'mlw', workload: 'forecast', label: 'Machine Learning workspace' },
  { type: 'Microsoft.Insights/components', prefix: 'appi', workload: 'portal', label: 'Application Insights' },
  { type: 'Microsoft.OperationalInsights/workspaces', prefix: 'log', workload: 'platform', label: 'Log Analytics workspace' },
  { type: 'Microsoft.Insights/actionGroups', prefix: 'ag', workload: 'oncall', label: 'Action group' },
  { type: 'Microsoft.RecoveryServices/vaults', prefix: 'rsv', workload: 'backup', label: 'Recovery Services vault' },
  { type: 'Microsoft.Automation/automationAccounts', prefix: 'aa', workload: 'runbooks', label: 'Automation account', say: 'runbook' },
  { type: 'Microsoft.KeyVault/vaults', prefix: 'kv', workload: 'platform', label: 'Key vault', say: 'vault' },
  { type: 'Microsoft.ManagedIdentity/userAssignedIdentities', prefix: 'id', workload: 'deployer', label: 'Managed identity' },
];

export const ESTATE_ENVS = ['prod', 'dev'] as const;

/** The name of a type's resource in an environment. */
export function estateName(t: EstateType, env: string): string {
  if (t.shared) return t.shared;
  if (t.child) return t.child(env);
  // Storage accounts and registries allow no dashes.
  if (t.prefix === 'st' || t.prefix === 'cr') return `${t.prefix}${t.workload.replace(/-/g, '')}${env}`;
  return `${t.prefix}-${t.workload}-${env}`;
}

/** Resource Graph rows for the estate. subs: environment → subscription id. */
export function estateRows(subs: Record<string, string>, loc = 'westeurope'): ResourceTuple[] {
  const rows: ResourceTuple[] = [];
  const groups = new Set<string>();
  for (const env of ESTATE_ENVS) {
    for (const t of ESTATE) {
      if (t.shared && env !== 'prod') continue;
      const sub = subs[env]!;
      const rg = t.shared ? 'rg-platform-shared' : `rg-${t.workload.split('-')[0]}-${env}`;
      if (!groups.has(`${sub}/${rg}`)) {
        groups.add(`${sub}/${rg}`);
        rows.push([`/subscriptions/${sub}/resourceGroups/${rg}`, rg, 'microsoft.resources/subscriptions/resourcegroups', rg, sub, loc, '']);
      }
      const name = estateName(t, env);
      const parts = t.type.split('/');
      // Child types: Microsoft.Sql/servers/databases + sql-billing-prod/sqldb-billing → .../servers/sql-billing-prod/databases/sqldb-billing.
      const names = name.split('/');
      const path = parts.slice(1).map((p, i) => `${p}/${names[i] ?? ''}`).join('/');
      const id = `/subscriptions/${sub}/resourceGroups/${rg}/providers/${parts[0]}/${path}`;
      rows.push([id, name, t.type.toLowerCase(), rg, sub, t.shared ? 'global' : loc, t.kind ?? '']);
    }
  }
  return rows;
}
