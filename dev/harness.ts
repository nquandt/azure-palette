// Dev harness: runs the palette in a normal page with mock data.
import { isPaletteHotkey } from '../src/content/hotkey.ts';
import { type DataChange, Palette, type PaletteData } from '../src/palette/palette.ts';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import type { AuthStatus, Capabilities, IndexMeta, RecentEntry, ResourceTuple, Settings } from '../src/shared/types.ts';
import { packTags } from '../src/palette/enrich.ts';
import { mockArg, mockArm, mockAsk } from './mocks/index.ts';
import { mockEntraDetails, mockEntraLookup, mockEntraSearch } from './mocks/entra.ts';
import { KINDS_OF, type EntraKind } from '../src/shared/entra.ts';
import { estateRows } from '../test/fixtures/estate.ts';
import { generateTenant, type NamingStyle } from '../test/fixtures/tenant-gen.ts';
import type { MockCtx } from './mocks/types.ts';
import { MODEL_FILES } from '../src/model/files.ts';
import { classify, runnerInfo } from '../src/model/runner.ts';

const subs: Record<string, string> = {
  '11111111-1111-1111-1111-111111111111': 'Contoso Production',
  '22222222-2222-2222-2222-222222222222': 'Contoso Dev/Test',
  '33333333-3333-3333-3333-333333333333': 'Platform Shared',
};
const subIds = Object.keys(subs);
const apps = ['orders', 'payments', 'inventory', 'catalog', 'identity', 'notify', 'search', 'billing', 'gateway', 'reports'];
const envs = ['prod', 'dev', 'test'];
const locs = ['eastus', 'eastus2', 'westeurope', 'northeurope'];
const kinds: Array<[string, (a: string, e: string, i: number) => string]> = [
  ['Microsoft.App/containerApps', (a, e) => `ca-${a}-api-${e}`],
  ['Microsoft.App/containerApps', (a, e) => `ca-${a}-worker-${e}`],
  ['Microsoft.Web/sites', (a, e) => `app-${a}-web-${e}`],
  ['Microsoft.Storage/storageAccounts', (a, e, i) => `st${a}${e}${String(i).padStart(3, '0')}`],
  ['Microsoft.KeyVault/vaults', (a, e) => `kv-${a}-${e}`],
  ['Microsoft.Sql/servers', (a, e) => `sql-${a}-${e}`],
  ['Microsoft.Sql/servers/databases', (a, e) => `sql-${a}-${e}/sqldb-${a}`],
  ['Microsoft.Insights/components', (a, e) => `appi-${a}-${e}`],
  ['Microsoft.ManagedIdentity/userAssignedIdentities', (a, e) => `id-${a}-${e}`],
  ['Microsoft.ServiceBus/namespaces', (a, e) => `sb-${a}-${e}`],
];
const rows: ResourceTuple[] = [];
for (const [sub, name] of Object.entries(subs)) rows.push([`/subscriptions/${sub}`, name, 'microsoft.resources/subscriptions', '', sub, '', '']);
let i = 0;
for (const a of apps) for (const e of envs) {
  const sub = e === 'prod' ? subIds[0]! : subIds[1]!;
  const rg = `rg-${a}-${e}`;
  const loc = locs[(i++) % locs.length]!;
  rows.push([`/subscriptions/${sub}/resourceGroups/${rg}`, rg, 'microsoft.resources/subscriptions/resourcegroups', rg, sub, loc, '']);
  for (const [type, nm] of kinds) {
    const n = nm(a, e, i);
    rows.push([`/subscriptions/${sub}/resourceGroups/${rg}/providers/${type}/${n}`, n, type.toLowerCase(), rg, sub, loc, '', packTags({ env: e, owner: `team-${a}`, costCenter: `cc-${a.length * 100}` })]);
  }
}
// Short environment names, as many teams use them.
for (const [n, rg] of [['billing-api-p', 'rg-billing-p'], ['billing-api-d', 'rg-billing-d'], ['stbillingprd01', 'rg-billing-p']] as const) {
  rows.push([`/subscriptions/${subIds[0]}/resourceGroups/${rg}/providers/Microsoft.App/containerApps/${n}`, n, n.startsWith('st') ? 'microsoft.storage/storageaccounts' : 'microsoft.app/containerapps', rg, subIds[0]!, 'eastus', '', packTags({ owner: 'team-billing' })]);
}
for (const [type, n] of [['Microsoft.Cdn/profiles', 'front-door-prod'], ['Microsoft.Network/frontDoors', 'frontdoorprod-legacy'], ['Microsoft.App/managedEnvironments', 'cae-shared-prod'], ['Microsoft.ContainerRegistry/registries', 'crcontososhared'], ['Microsoft.OperationalInsights/workspaces', 'log-platform-prod'], ['Microsoft.Network/virtualNetworks', 'vnet-wms-prod'], ['Microsoft.Network/virtualNetworks', 'vnet-hub-prod'], ['Microsoft.ContainerService/managedClusters', 'aks-platform-prod']] as const) {
  rows.push([`/subscriptions/${subIds[2]}/resourceGroups/rg-platform/providers/${type}/${n}`, n, type.toLowerCase(), 'rg-platform', subIds[2]!, 'eastus', '']);
}
// ?tenant=caf|reverse|team|camel|legacy|random|mixed&seed=1&workloads=20&tagged=0.5:
// a generated tenant (test/fixtures/tenant-gen.ts) in place of the Contoso data.
// ?tenant=estate: one resource of each common type (test/fixtures/estate.ts).
{
  const q = new URLSearchParams(location.search);
  const style = q.get('tenant');
  if (style === 'estate') {
    rows.push(...estateRows({ prod: subIds[0]!, dev: subIds[1]! }));
  } else if (style) {
    const t = generateTenant({ seed: Number(q.get('seed') ?? 1), style: style as NamingStyle | 'mixed', workloads: Number(q.get('workloads') ?? 20), tagged: Number(q.get('tagged') ?? 0.5) });
    rows.length = 0;
    rows.push(...t.rows);
    for (const k of Object.keys(subs)) delete subs[k];
    Object.assign(subs, t.subs);
    subIds.splice(0, subIds.length, ...Object.keys(t.subs));
  }
}
const meta: IndexMeta = { gen: 'mock', chunks: 1, count: rows.length, syncedAt: Date.now() - 7 * 60_000, tenantId: 'contoso.onmicrosoft.com', subscriptions: subs };

let settings: Settings = { ...DEFAULT_SETTINGS, clientId: 'mock' };
let recents: RecentEntry[] = [];
const auth: AuthStatus = { signedIn: true, account: 'dev@contoso.com', tenantId: meta.tenantId };
const listeners: Array<(w: DataChange) => void> = [];
// ?logs=granted|needs-permission|needs-consent&ai=available|off|downloadable sets the mock capabilities.
// ?ai=local runs the real local model from /model/ (copy the files there) and /ort/.
const params = new URLSearchParams(location.search);
const localAi = params.get('ai') === 'local';
if (localAi) settings = { ...settings, ai: 'local' };
else if (params.get('ai')) settings = { ...settings, ai: 'on-device' };
const runner = {
  wasmBase: new URL('/ort/', location.href).href,
  getFile: async (url: string) => {
    const f = MODEL_FILES.find((m) => url.endsWith(`/${m.path}`));
    const res = f ? await fetch(`/model/${f.path}`) : undefined;
    return res?.ok ? res : undefined;
  },
};
const caps: Capabilities = {
  signedIn: true,
  logs: (params.get('logs') as Capabilities['logs'] | null) ?? 'needs-permission',
  ai: localAi ? 'available' : ((params.get('ai') as Capabilities['ai'] | null) ?? 'off'),
  // ?graph=none|users|all: the Microsoft Graph permissions (default all).
  graph: { users: params.get('graph') !== 'none', apps: !/none|users/.test(params.get('graph') ?? ''), groups: !/none|users/.test(params.get('graph') ?? '') },
};
const readable = (): EntraKind[] => (Object.keys(KINDS_OF) as Array<keyof typeof KINDS_OF>).flatMap((p) => (caps.graph[p] ? KINDS_OF[p] : []));
const logEl = document.getElementById('log')!;
const log = (s: string) => (logEl.textContent = `${s}\n${logEl.textContent}`);

const mockCtx: MockCtx = { rows, subs, log: (s) => log(s) };
// ?ask=1 turns Ask on with a mock endpoint.
// ?actions=assume&assumeAt=medium: the assume action setting.
if (params.get('actions') === 'assume') settings = { ...settings, actions: 'assume', assumeAt: (params.get('assumeAt') as Settings['assumeAt']) ?? 'high' };
// ?cards=tab&cardsAt=low: the cards setting.
if (params.get('cards') || params.get('cardsAt')) settings = { ...settings, cards: (params.get('cards') as Settings['cards']) ?? 'assume', cardsAt: (params.get('cardsAt') as Settings['cardsAt']) ?? 'high' };
if (params.get('ask')) settings = { ...settings, askEndpoint: 'https://mock.openai.azure.com', askModel: 'gpt-mock' };

const data: PaletteData = {
  loadIndex: async () => ({ meta, rows }),
  getRecents: async () => recents,
  touchRecent: async (id) => {
    const key = id.toLowerCase();
    const old = recents.find((r) => r.id === key);
    recents = [{ id: key, t: Date.now(), n: (old?.n ?? 0) + 1 }, ...recents.filter((r) => r.id !== key)];
    listeners.forEach((l) => l('recents'));
  },
  getSyncStatus: async () => ({ state: 'idle', fetched: rows.length, at: Date.now() }),
  getSettings: async () => settings,
  saveSettings: async (p) => ((settings = { ...settings, ...p }), settings),
  authStatus: async () => auth,
  signIn: async () => auth,
  signOut: async () => auth,
  sync: async () => log('sync requested'),
  openOptions: async () => log('open options'),
  openTab: async (url, active) => log(`NEW TAB (${active ? 'active' : 'background'}): ${url}`),
  capabilities: async () => caps,
  logScope: async (id) => ({ path: id, portalId: id }),
  queryLogs: async (id, query, timespan) => {
    log(`LOG QUERY ${timespan} ${id}\n${query}`);
    await new Promise((r) => setTimeout(r, 300));
    // Gateway: the query fails. Reports: no rows.
    if (/-gateway-/.test(id)) throw new Error('Log Analytics 403: The user does not have read access to the workspace.');
    if (/-reports-/.test(id)) return { tables: [{ columns: [{ name: 'message' }], rows: [] }] };
    // The app and environment of the resource, for messages that name its database ("sql-payments-prod").
    const [, app = 'payments', env = 'prod'] = /\/[a-z]+-([a-z]+)-(?:api|worker|web)-([a-z]+)$/i.exec(id) ?? [];
    const sql = `sql-${app}-${env}`;
    const errors = /has_any \('error'|success == false|ScStatus >= 500|in~ \('Error'/.test(query);
    // The count query of the Logs surface: counts by slot (0 = newest), 2 × bins slots.
    const slots = /slot < (\d+)/.exec(query);
    if (slots) {
      const bins = Number(slots[1]) / 2;
      // Errors: 35 in the span before, 212 now, rising toward the end. Lines: steady traffic.
      const shape = (i: number) => (errors ? (i < bins / 2 ? 1 : 1 + ((i - bins / 2) / (bins / 2)) * 9) : 8 + 3 * Math.sin(i / 2));
      const spread = (total: number) => {
        const w = Array.from({ length: bins }, (_, i) => shape(i));
        const sum = w.reduce((a, b) => a + b, 0);
        const out = w.map((x) => Math.floor((x / sum) * total));
        out[bins - 1]! += total - out.reduce((a, b) => a + b, 0);
        return out;
      };
      const cur = spread(errors ? 212 : 1840);
      const prev = errors ? Array.from({ length: bins }, (_, i) => (i % 6 === 0 ? 2 : 1)) : spread(1795);
      const out: unknown[][] = [];
      // Slot 0 is the newest bin; cur and prev are oldest first.
      cur.forEach((c, i) => c && out.push([bins - 1 - i, c]));
      prev.forEach((c, i) => c && out.push([2 * bins - 1 - i, c]));
      return { tables: [{ columns: [{ name: 'slot' }, { name: 'count' }], rows: out }] };
    }
    if (/summarize count/.test(query)) {
      return { tables: [{ columns: [{ name: 'message' }, { name: 'count' }], rows: [
        [`System.TimeoutException: upstream payments-gw did not answer in 30 s`, 148],
        [`Microsoft.Data.SqlClient.SqlException: Cannot open server '${sql}' requested by the login. Client IP is not allowed.`, 41],
        ['500 POST /api/charge', 17],
        ['Npgsql.NpgsqlException: connection refused', 6],
      ] }] };
    }
    const now = Date.now();
    const lines: Array<[number, string]> = [
      [12_000, 'GET /healthz 200 3 ms'],
      [40_000, 'POST /api/charge 201 84 ms'],
      [95_000, 'charge 7f2c accepted'],
      [130_000, `connected to ${sql}.database.windows.net (pool 4/20)`],
      [210_000, 'GET /api/charge/7f2c 200 12 ms'],
      [380_000, 'worker heartbeat: 3 jobs in queue'],
      [620_000, 'GET /healthz 200 2 ms'],
    ];
    return { tables: [{ columns: [{ name: 'TimeGenerated' }, { name: 'message' }], rows: lines.map(([ago, m]) => [new Date(now - ago).toISOString(), m]) }] };
  },
  aiRewrite: async (text) => {
    log(`AI: ${text}`);
    await new Promise((r) => setTimeout(r, 300));
    return /exception|error|fail|crash/i.test(text) ? 'errors payments api prod 12h' : 'iam orders dev';
  },
  classify: async (text) => {
    const r = await classify(runner, text);
    const i = runnerInfo();
    log(`MODEL ${r.verb} ${r.score.toFixed(2)} (margin ${r.margin.toFixed(2)}) ${r.ms} ms · ${i.device}, load ${i.loadMs} ms · "${text}"`);
    return r;
  },
  armRequest: (method, path, apiVersion, body) => mockArm(mockCtx, method, path, apiVersion, body),
  argQuery: (query, subscriptions, top) => mockArg(mockCtx, query, subscriptions, top),
  askChat: (request) => mockAsk(mockCtx, request),
  entraLookup: (guid) => mockEntraLookup(mockCtx, guid, readable()),
  entraSearch: (q, kinds) => mockEntraSearch(mockCtx, q, (kinds ?? ['app', 'sp', 'group', 'user']).filter((k) => readable().includes(k))),
  entraDetails: (o) => mockEntraDetails(mockCtx, o),
  pimRoles: async () => {
    mockCtx.log('ARM GET roleEligibilityScheduleInstances + roleAssignmentScheduleInstances asTarget()');
    await new Promise((r) => setTimeout(r, 300));
    const sub = '/subscriptions/11111111-1111-1111-1111-111111111111';
    return [
      { state: 'active', role: 'Contributor', scope: sub, scopeName: 'Contoso Production', end: new Date(Date.now() + 3 * 3600e3).toISOString() },
      { state: 'eligible', role: 'Key Vault Secrets Officer', scope: `${sub}/resourceGroups/rg-orders-prod`, scopeName: 'rg-orders-prod', end: new Date(Date.now() + 90 * 86400e3).toISOString() },
      { state: 'eligible', role: 'Owner', scope: sub, scopeName: 'Contoso Production' },
      { state: 'eligible', role: 'Reader', scope: '/subscriptions/22222222-2222-2222-2222-222222222222', scopeName: 'Contoso Dev/Test' },
    ];
  },
  onChange: (cb) => listeners.push(cb),
};

let currentUrl = 'https://portal.azure.com/#home';
const palette = new Palette(data, {
  origin: 'https://portal.azure.com',
  currentUrl: () => currentUrl,
  navigate: (url) => {
    currentUrl = url;
    log(`NAVIGATE: ${url}`);
  },
  document,
});
palette.preload();
(window as unknown as { palette: Palette }).palette = palette;

window.addEventListener('keydown', (e) => {
  if (isPaletteHotkey(e) && !palette.isVisible()) {
    e.preventDefault();
    palette.open();
  }
}, true);
document.getElementById('open')!.addEventListener('click', () => palette.open());
document.getElementById('theme')!.addEventListener('click', () => {
  const dark = document.body.classList.toggle('fxs-mode-dark');
  document.body.classList.toggle('fxs-mode-light', !dark);
});
document.getElementById('ctx-entra')!.addEventListener('click', () => {
  currentUrl = 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/6f2c9a1e-4b7d-4c3e-9a8f-1d2e3f4a5b6c';
  log(`current page: ${currentUrl}`);
});
document.getElementById('ctx')!.addEventListener('click', () => {
  currentUrl = `https://portal.azure.com/#@contoso.onmicrosoft.com/resource${rows.find((r) => r[1] === 'ca-orders-api-prod')![0]}/overview`;
  log(`current page: ${currentUrl}`);
});
