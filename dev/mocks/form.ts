// Harness mock for the form surface: name checks, group and subscription reads,
// the SKU query, and a PUT that answers 202 and succeeds after two polls.
import type { ArmResult } from '../../src/shared/types.ts';
import type { Mock } from './types.ts';

const ARM = 'https://management.azure.com';
/** Global names that someone else has (to see the "taken" hint). */
const TAKEN = new Set(['storders', 'stdata', 'kv-orders']);
const polls = new Map<string, number>();
let op = 0;

function err(code: number, msg: string): never {
  throw new Error(`ARM ${code}: ${msg}`);
}

export const formMock: Mock = {
  arm(ctx, method, path, apiVersion, body): ArmResult | undefined {
    const names = new Set(ctx.rows.map((r) => r[1].toLowerCase()));
    // Name checks (a read-like POST).
    const check = /^\/subscriptions\/[^/]+\/providers\/(Microsoft\.Storage|Microsoft\.KeyVault)\/checkNameAvailability$/i.exec(path);
    if (method === 'POST' && check) {
      const name = String((body as { name?: string } | undefined)?.name ?? '').toLowerCase();
      const taken = names.has(name) || TAKEN.has(name);
      return { status: 200, body: taken ? { nameAvailable: false, reason: 'AlreadyExists', message: `The name ${name} is already taken.` } : { nameAvailable: true } };
    }
    // A resource group: its tags (with case, as ARM has them).
    const rg = /^\/subscriptions\/([^/]+)\/resourcegroups\/([^/]+)$/i.exec(path);
    if (method === 'GET' && rg && apiVersion === '2021-04-01') {
      const row = ctx.rows.find((r) => r[2] === 'microsoft.resources/subscriptions/resourcegroups' && r[4] === rg[1] && r[1].toLowerCase() === rg[2]!.toLowerCase());
      if (!row) err(404, `Resource group '${rg[2]}' could not be found.`);
      const [, app = '', env = ''] = row[1].split('-');
      const cc = app === 'orders' ? '4410' : String(4000 + [...app].reduce((a, c) => a + c.charCodeAt(0), 0) % 1000);
      return { status: 200, body: { id: row[0], name: row[1], location: row[5], tags: { env, team: app, costcenter: cc } } };
    }
    // The subscription: its tenant (a key vault needs it).
    const sub = /^\/subscriptions\/([^/]+)$/i.exec(path);
    if (method === 'GET' && sub && apiVersion === '2022-12-01') {
      return { status: 200, body: { subscriptionId: sub[1], displayName: ctx.subs[sub[1]!], tenantId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } };
    }
    // Create: a resource group at once, the others as a long operation.
    if (method === 'PUT' && rg) return { status: 201, body: { id: path, name: rg[2], properties: { provisioningState: 'Succeeded' } } };
    if (method === 'PUT' && /\/providers\/(Microsoft\.Storage\/storageAccounts|Microsoft\.KeyVault\/vaults)\/[^/]+$/i.test(path)) {
      const id = `mock-form-op-${++op}`;
      return { status: 202, body: null, asyncUrl: `${ARM}${path.replace(/\/[^/]+\/[^/]+$/, '')}/operations/${id}?api-version=${apiVersion}` };
    }
    // Poll: in progress twice, then done.
    if (method === 'GET' && path.startsWith(ARM) && path.includes('/operations/mock-form-op-')) {
      const n = (polls.get(path) ?? 0) + 1;
      polls.set(path, n);
      return n < 3 ? { status: 202, body: { status: 'InProgress' } } : { status: 200, body: { status: 'Succeeded' } };
    }
    return undefined;
  },
  arg(ctx, query) {
    // The SKUs of the storage accounts in a group. The index has no SKU: make one up from the name.
    const m = /type =~ 'microsoft\.storage\/storageaccounts' and subscriptionId =~ '([^']+)' and resourceGroup =~ '([^']+)' \| summarize n = count\(\) by sku/.exec(query);
    if (!m) return undefined;
    const counts = new Map<string, number>();
    for (const r of ctx.rows) {
      if (r[2] !== 'microsoft.storage/storageaccounts' || r[4] !== m[1] || r[3].toLowerCase() !== m[2]!.toLowerCase()) continue;
      const sku = r[1].includes('prod') ? 'Standard_ZRS' : 'Standard_LRS';
      counts.set(sku, (counts.get(sku) ?? 0) + 1);
    }
    const rows = [...counts].sort((a, b) => b[1] - a[1]).map(([sku, n]) => ({ sku, n }));
    return { rows, total: rows.length };
  },
};
