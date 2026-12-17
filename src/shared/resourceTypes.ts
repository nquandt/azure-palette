/**
 * Friendly labels for common Azure resource types (keys are lower case).
 * Types that are not here get a label made from the last segment of the type.
 */
const LABELS: Record<string, string> = {
  'microsoft.resources/subscriptions': 'Subscription',
  'microsoft.resources/subscriptions/resourcegroups': 'Resource group',
  'microsoft.app/containerapps': 'Container App',
  'microsoft.app/managedenvironments': 'Container Apps Environment',
  'microsoft.app/jobs': 'Container App Job',
  'microsoft.containerregistry/registries': 'Container registry',
  'microsoft.containerservice/managedclusters': 'Kubernetes service',
  'microsoft.containerinstance/containergroups': 'Container instance',
  'microsoft.web/sites': 'App Service',
  'microsoft.web/sites/slots': 'App Service slot',
  'microsoft.web/serverfarms': 'App Service plan',
  'microsoft.web/staticsites': 'Static Web App',
  'microsoft.web/connections': 'API connection',
  'microsoft.logic/workflows': 'Logic App',
  'microsoft.storage/storageaccounts': 'Storage account',
  'microsoft.keyvault/vaults': 'Key vault',
  'microsoft.keyvault/managedhsms': 'Managed HSM',
  'microsoft.sql/servers': 'SQL server',
  'microsoft.sql/servers/databases': 'SQL database',
  'microsoft.sql/servers/elasticpools': 'SQL elastic pool',
  'microsoft.sql/managedinstances': 'SQL managed instance',
  'microsoft.dbforpostgresql/flexibleservers': 'PostgreSQL flexible server',
  'microsoft.dbformysql/flexibleservers': 'MySQL flexible server',
  'microsoft.documentdb/databaseaccounts': 'Cosmos DB account',
  'microsoft.cache/redis': 'Redis cache',
  'microsoft.cache/redisenterprise': 'Redis Enterprise',
  'microsoft.servicebus/namespaces': 'Service Bus namespace',
  'microsoft.eventhub/namespaces': 'Event Hubs namespace',
  'microsoft.eventgrid/topics': 'Event Grid topic',
  'microsoft.eventgrid/systemtopics': 'Event Grid system topic',
  'microsoft.eventgrid/domains': 'Event Grid domain',
  'microsoft.eventgrid/namespaces': 'Event Grid namespace',
  'microsoft.signalrservice/signalr': 'SignalR',
  'microsoft.signalrservice/webpubsub': 'Web PubSub',
  'microsoft.apimanagement/service': 'API Management',
  'microsoft.network/virtualnetworks': 'Virtual network',
  'microsoft.network/networksecuritygroups': 'Network security group',
  'microsoft.network/networkinterfaces': 'Network interface',
  'microsoft.network/publicipaddresses': 'Public IP address',
  'microsoft.network/loadbalancers': 'Load balancer',
  'microsoft.network/applicationgateways': 'Application gateway',
  'microsoft.network/applicationgatewaywebapplicationfirewallpolicies': 'WAF policy',
  'microsoft.network/frontdoors': 'Front Door (classic)',
  'microsoft.network/frontdoorwebapplicationfirewallpolicies': 'Front Door WAF policy',
  'microsoft.network/privateendpoints': 'Private endpoint',
  'microsoft.network/privatednszones': 'Private DNS zone',
  'microsoft.network/privatednszones/virtualnetworklinks': 'Private DNS zone link',
  'microsoft.network/dnszones': 'DNS zone',
  'microsoft.network/routetables': 'Route table',
  'microsoft.network/natgateways': 'NAT gateway',
  'microsoft.network/azurefirewalls': 'Firewall',
  'microsoft.network/firewallpolicies': 'Firewall policy',
  'microsoft.network/bastionhosts': 'Bastion',
  'microsoft.network/virtualnetworkgateways': 'Virtual network gateway',
  'microsoft.network/localnetworkgateways': 'Local network gateway',
  'microsoft.network/connections': 'Connection',
  'microsoft.network/networkwatchers': 'Network Watcher',
  'microsoft.network/trafficmanagerprofiles': 'Traffic Manager profile',
  'microsoft.network/privatelinkservices': 'Private Link service',
  'microsoft.cdn/profiles': 'Front Door / CDN profile',
  'microsoft.cdn/profiles/endpoints': 'CDN endpoint',
  'microsoft.cdn/profiles/afdendpoints': 'Front Door endpoint',
  'microsoft.compute/virtualmachines': 'Virtual machine',
  'microsoft.compute/virtualmachinescalesets': 'VM scale set',
  'microsoft.compute/disks': 'Disk',
  'microsoft.compute/snapshots': 'Snapshot',
  'microsoft.compute/images': 'Image',
  'microsoft.compute/availabilitysets': 'Availability set',
  'microsoft.compute/sshpublickeys': 'SSH key',
  'microsoft.compute/galleries': 'Compute gallery',
  'microsoft.compute/virtualmachines/extensions': 'VM extension',
  'microsoft.insights/components': 'Application Insights',
  'microsoft.insights/actiongroups': 'Action group',
  'microsoft.insights/metricalerts': 'Metric alert rule',
  'microsoft.insights/scheduledqueryrules': 'Log alert rule',
  'microsoft.insights/activitylogalerts': 'Activity log alert',
  'microsoft.insights/datacollectionrules': 'Data collection rule',
  'microsoft.insights/datacollectionendpoints': 'Data collection endpoint',
  'microsoft.insights/workbooks': 'Workbook',
  'microsoft.insights/webtests': 'Availability test',
  'microsoft.alertsmanagement/smartdetectoralertrules': 'Smart detector alert rule',
  'microsoft.operationalinsights/workspaces': 'Log Analytics workspace',
  'microsoft.operationsmanagement/solutions': 'Solution',
  'microsoft.portal/dashboards': 'Dashboard',
  'microsoft.managedidentity/userassignedidentities': 'Managed identity',
  'microsoft.authorization/roledefinitions': 'Role definition',
  'microsoft.automation/automationaccounts': 'Automation account',
  'microsoft.automation/automationaccounts/runbooks': 'Runbook',
  'microsoft.recoveryservices/vaults': 'Recovery Services vault',
  'microsoft.dataprotection/backupvaults': 'Backup vault',
  'microsoft.datafactory/factories': 'Data factory',
  'microsoft.synapse/workspaces': 'Synapse workspace',
  'microsoft.databricks/workspaces': 'Databricks workspace',
  'microsoft.machinelearningservices/workspaces': 'Machine Learning workspace',
  'microsoft.cognitiveservices/accounts': 'Azure AI services',
  'microsoft.search/searchservices': 'AI Search',
  'microsoft.botservice/botservices': 'Bot',
  'microsoft.devices/iothubs': 'IoT Hub',
  'microsoft.streamanalytics/streamingjobs': 'Stream Analytics job',
  'microsoft.kusto/clusters': 'Data Explorer cluster',
  'microsoft.appconfiguration/configurationstores': 'App Configuration',
  'microsoft.communication/communicationservices': 'Communication Service',
  'microsoft.notificationhubs/namespaces': 'Notification Hub namespace',
  'microsoft.relay/namespaces': 'Relay',
  'microsoft.resources/templatespecs': 'Template spec',
  'microsoft.resources/deploymentscripts': 'Deployment script',
  'microsoft.security/automations': 'Security automation',
  'microsoft.visualstudio/account': 'Azure DevOps organization',
  'microsoft.loadtestservice/loadtests': 'Load test',
  'microsoft.chaos/experiments': 'Chaos experiment',
  'microsoft.dashboard/grafana': 'Managed Grafana',
  'microsoft.monitor/accounts': 'Azure Monitor workspace',
};

/** The types that have a friendly label. */
export const KNOWN_TYPES: string[] = Object.keys(LABELS);

const cache = new Map<string, string>();

export function typeLabel(type: string): string {
  const t = type.toLowerCase();
  let label = cache.get(t);
  if (label) return label;
  label = LABELS[t] ?? deriveLabel(type);
  cache.set(t, label);
  return label;
}

/**
 * The label of a resource: some types hold several products, told apart by the
 * kind (Resource Graph "kind"). Function apps and Logic Apps (Standard) are
 * Microsoft.Web/sites; Azure OpenAI is a Cognitive Services account.
 */
export function resourceLabel(type: string, kind = ''): string {
  const t = type.toLowerCase();
  const k = kind.toLowerCase();
  if (t === 'microsoft.web/sites' || t === 'microsoft.web/sites/slots') {
    if (k.includes('workflowapp')) return 'Logic App (Standard)';
    if (k.includes('functionapp')) return t.endsWith('slots') ? 'Function App slot' : 'Function App';
  }
  if (t === 'microsoft.cognitiveservices/accounts' && k === 'openai') return 'Azure OpenAI';
  return typeLabel(type);
}

/** "Microsoft.Foo/barBazes" -> "Bar bazes". */
function deriveLabel(type: string): string {
  const last = type.split('/').pop() ?? type;
  const words = last.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Microsoft.App/containerApps" -> "Microsoft.App". */
export function typeProvider(type: string): string {
  return type.split('/')[0] ?? type;
}

/** Two-letter badge text for a type: initials of the label. */
export function typeBadge(type: string): string {
  const words = typeLabel(type).split(/[\s/()-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  const w = words[0] ?? '?';
  return (w.slice(0, 2)).replace(/^./, (c) => c.toUpperCase());
}

const BADGE_COLORS = [
  '#0078d4', '#8661c5', '#0099bc', '#107c10', '#ca5010', '#c239b3',
  '#038387', '#5c2e91', '#486860', '#986f0b', '#e3008c', '#4f6bed',
];

/** A stable color per provider namespace. */
export function typeColor(type: string): string {
  const p = typeProvider(type).toLowerCase();
  let h = 0;
  for (let i = 0; i < p.length; i++) h = (h * 31 + p.charCodeAt(i)) | 0;
  return BADGE_COLORS[Math.abs(h) % BADGE_COLORS.length]!;
}
