import { browseTypeUrl, hashUrl, iamUrl, resourceUrl } from '../shared/portal.ts';
import { typeLabel } from '../shared/resourceTypes.ts';
import type { SearchItem } from './search.ts';

export interface RunContext {
  /** True if the user asked for the other open target (Ctrl/Cmd+Enter, Ctrl-click). */
  alt: boolean;
  /** True for a middle click: open in a background tab. */
  background?: boolean;
  /** Always open in a new tab. */
  newTab?: boolean;
}

export interface Command {
  id: string;
  title: string;
  subtitle?: string;
  /** Badge text, 1–2 chars. */
  badge?: string;
  /** Extra words for the filter. */
  keywords?: string;
  /** Shows the Ctrl/Cmd+Enter hint: the command opens a page. */
  opensPage?: boolean;
  /** False: the palette stays open after the command runs. */
  closes?: boolean;
  run(ctx: RunContext): unknown;
}

export interface Env {
  origin: string;
  tenantId: string;
  /** Opens a URL with the user's open setting (alt = the other target). */
  open(url: string, ctx: RunContext): void;
  copy(text: string, what: string): void;
  setQuery(q: string): void;
  findById(id: string): SearchItem | undefined;
}

/** Portal pages. Each route was checked against portal.azure.com. */
const PORTAL_PAGES: Array<[string, string, string, string]> = [
  ['home', 'Home', '#home', 'start'],
  ['all', 'All resources', '#browse/all', 'browse list'],
  ['rgs', 'Resource groups', '#browse/resourcegroups', 'browse list'],
  ['subs', 'Subscriptions', '#view/Microsoft_Azure_Billing/SubscriptionsBladeV2', 'billing'],
  ['arg', 'Resource Graph Explorer', '#view/HubsExtension/ArgQueryBlade', 'kql query arg'],
  ['cost', 'Cost Management', '#view/Microsoft_Azure_CostManagement/Menu/~/overview', 'billing budget spend'],
  ['monitor', 'Monitor', '#view/Microsoft_Azure_Monitoring/AzureMonitoringBrowseBlade/~/overview', 'alerts metrics logs'],
  ['entra', 'Microsoft Entra ID', '#view/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/~/Overview', 'aad active directory users groups app registrations'],
  ['pim-azure', 'PIM: activate an Azure resource role', '#view/Microsoft_Azure_PIMCommon/ActivationMenuBlade/~/azurerbac', 'pim privileged identity management activate elevate jit eligible role azure resource'],
  ['pim-entra', 'PIM: activate a Microsoft Entra role', '#view/Microsoft_Azure_PIMCommon/ActivationMenuBlade/~/aadmigratedroles', 'pim privileged identity management activate elevate jit eligible role entra directory admin'],
  ['pim-groups', 'PIM: activate a group membership', '#view/Microsoft_Azure_PIMCommon/ActivationMenuBlade/~/aadgroup', 'pim privileged identity management activate elevate jit eligible group'],
  ['pim', 'Privileged Identity Management', '#view/Microsoft_Azure_PIMCommon/CommonMenuBlade/~/quickStart', 'pim privileged identity management requests approve approvals pending'],
];

export function portalCommands(env: Env): Command[] {
  return PORTAL_PAGES.map(([id, title, hash, keywords]) => ({
    id: `go:${id}`,
    title: `Go to ${title}`,
    subtitle: 'Portal page',
    badge: '→',
    keywords,
    opensPage: true,
    run: (ctx) => env.open(hashUrl(env.origin, hash), ctx),
  }));
}

/** "Browse all: <type>" for each type in the index, with the count. */
export function browseCommands(env: Env, typeCounts: Map<string, number>): Command[] {
  const out: Command[] = [];
  for (const [type, count] of typeCounts) {
    if (type.startsWith('microsoft.resources/')) continue;
    out.push({
      id: `browse:${type}`,
      title: `Browse all: ${typeLabel(type)}`,
      subtitle: `${count ? `${count.toLocaleString()} in index` : 'None in your index'} · ${type}`,
      badge: '≡',
      keywords: type,
      opensPage: true,
      run: (ctx) => env.open(browseTypeUrl(env.origin, type), ctx),
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

function quoteValue(v: string): string {
  return v.replace(/\s+/g, '');
}

/** Actions for one resource, resource group or subscription. The first one is the default. */
export function resourceActions(env: Env, item: SearchItem): Command[] {
  const url = (blade?: string) => resourceUrl(env.origin, env.tenantId, item.id, blade);
  const isSub = item.type === 'microsoft.resources/subscriptions';
  const isRg = item.type === 'microsoft.resources/subscriptions/resourcegroups';
  const actions: Command[] = [
    { id: 'open', title: 'Open', badge: '↵', opensPage: true, run: (ctx) => env.open(url(), ctx) },
    { id: 'open-alt', title: 'Open in new tab', badge: '⧉', run: () => env.open(url(), { alt: false, newTab: true }) },
    { id: 'iam', title: 'Access control (IAM)', badge: 'IA', keywords: 'rbac roles permissions users', opensPage: true, run: (ctx) => env.open(iamUrl(env.origin, env.tenantId, item.id), ctx) },
    { id: 'activity', title: 'Activity log', badge: 'AL', keywords: 'events eventlogs audit', opensPage: true, run: (ctx) => env.open(url('eventlogs'), ctx) },
    { id: 'tags', title: 'Tags', badge: 'TG', opensPage: true, run: (ctx) => env.open(url('tags'), ctx) },
    { id: 'locks', title: 'Locks', badge: 'LK', opensPage: true, run: (ctx) => env.open(url('locks'), ctx) },
  ];

  if (!isSub && !isRg && item.rg) {
    const rgId = `/subscriptions/${item.sub}/resourceGroups/${item.rg}`;
    actions.push({
      id: 'open-rg',
      title: `Open resource group: ${item.rg}`,
      badge: 'RG',
      opensPage: true,
      run: (ctx) => env.open(resourceUrl(env.origin, env.tenantId, env.findById(rgId)?.id ?? rgId), ctx),
    });
  }
  if (!isSub && item.sub) {
    actions.push({
      id: 'open-sub',
      title: `Open subscription: ${item.subName}`,
      badge: 'SU',
      opensPage: true,
      run: (ctx) => env.open(resourceUrl(env.origin, env.tenantId, `/subscriptions/${item.sub}`), ctx),
    });
  }
  if (isRg) {
    actions.push({
      id: 'filter-in-rg',
      title: `Search in this resource group`,
      subtitle: `rg:^${item.name}$`,
      badge: '⌕',
      closes: false,
      run: () => env.setQuery(`rg:^${quoteValue(item.name)}$ `),
    });
  } else if (!isSub) {
    actions.push(
      {
        id: 'filter-rg',
        title: `Search in resource group: ${item.rg}`,
        subtitle: `rg:^${item.rg}$`,
        badge: '⌕',
        closes: false,
        run: () => env.setQuery(`rg:^${quoteValue(item.rg)}$ `),
      },
      {
        id: 'filter-type',
        title: `Search all of type: ${item.typeLabel}`,
        subtitle: `t:^${item.type}$`,
        badge: '⌕',
        closes: false,
        run: () => env.setQuery(`t:^${item.type}$ `),
      },
      {
        id: 'browse-type',
        title: `Browse all: ${item.typeLabel}`,
        badge: '≡',
        opensPage: true,
        run: (ctx) => env.open(browseTypeUrl(env.origin, item.type), ctx),
      },
    );
  } else {
    actions.push({
      id: 'filter-sub',
      title: `Search in this subscription`,
      badge: '⌕',
      closes: false,
      run: () => env.setQuery(`s:${quoteValue(item.sub)} `),
    });
  }
  actions.push(
    { id: 'copy-id', title: 'Copy resource ID', subtitle: item.id, badge: '⎘', run: () => env.copy(item.id, 'Resource ID') },
    { id: 'copy-name', title: 'Copy name', subtitle: item.name, badge: '⎘', run: () => env.copy(item.name, 'Name') },
    { id: 'copy-link', title: 'Copy portal link', badge: '⎘', run: () => env.copy(url(), 'Portal link') },
  );
  return actions;
}
