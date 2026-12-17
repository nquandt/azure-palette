// Harness mock for the query surface. It reads the plan from the first line of
// the query (see withPlanTag) and runs the filters on the harness rows, plus a
// few VMs and disks that the index does not have.
import { TAG_SEP, packTags } from '../../src/palette/enrich.ts';
import { type Filter, type Plan, envWordsOf, planOfQuery } from '../../src/palette/surfaces/query/grammar.ts';
import type { ResourceTuple } from '../../src/shared/types.ts';
import type { Mock, MockCtx } from './types.ts';

interface Res {
  id: string;
  name: string;
  type: string;
  resourceGroup: string;
  subscriptionId: string;
  location: string;
  kind: string;
  tags: Record<string, string> | null;
  managedBy?: string;
  power?: string;
}

const PROD = '11111111-1111-1111-1111-111111111111';
const DEV = '22222222-2222-2222-2222-222222222222';
const VM = 'microsoft.compute/virtualmachines';
const DISK = 'microsoft.compute/disks';

/** [name, rg, sub, location, tags, power state or managedBy] */
const EXTRA: Array<[string, string, string, string, Record<string, string> | null, string, string?]> = [
  ['vm-orders-batch-prod', 'rg-orders-prod', PROD, 'westeurope', { env: 'prod', costCenter: 'cc-600' }, VM, 'running'],
  ['vm-payments-jump-prod', 'rg-payments-prod', PROD, 'eastus', { env: 'prod' }, VM, 'running'],
  ['vm-legacy-ftp-prd01', 'rg-legacy-prd', PROD, 'westeurope', null, VM, 'deallocated'],
  ['vm-reports-etl-prod', 'rg-reports-prod', PROD, 'northeurope', { env: 'prod', costCenter: 'cc-700' }, VM, 'stopped'],
  ['vm-gateway-edge-prod', 'rg-gateway-prod', PROD, 'eastus', { env: 'prod', owner: 'team-gateway' }, VM, 'running'],
  ['vm-orders-dev01', 'rg-orders-dev', DEV, 'westeurope', { env: 'dev', owner: 'team-orders' }, VM, 'deallocated'],
  ['vm-build-agent-dev', 'rg-build-dev', DEV, 'eastus2', null, VM, 'running'],
  ['vm-orders-batch-prod_OsDisk_1', 'rg-orders-prod', PROD, 'westeurope', { env: 'prod' }, DISK, 'vm-orders-batch-prod'],
  ['disk-legacy-ftp-data-old', 'rg-legacy-prd', PROD, 'westeurope', null, DISK],
  ['disk-reports-scratch', 'rg-reports-dev', DEV, 'northeurope', { env: 'dev' }, DISK],
];

/** Tags written by the tag-all PATCH, by lower-case ID. */
const written = new Map<string, Record<string, string>>();

function unpack(packed: string | undefined): Record<string, string> | null {
  if (!packed) return null;
  const out: Record<string, string> = {};
  for (const p of packed.split(TAG_SEP)) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i)] = p.slice(i + 1);
  }
  return out;
}

function all(ctx: MockCtx): Res[] {
  const fromIndex = ctx.rows.map((r: ResourceTuple): Res => ({ id: r[0], name: r[1], type: r[2], resourceGroup: r[3], subscriptionId: r[4], location: r[5], kind: r[6], tags: unpack(r[7]) }));
  const extra = EXTRA.map(([name, rg, sub, location, tags, type, x]): Res => ({
    id: `/subscriptions/${sub}/resourceGroups/${rg}/providers/${type === VM ? 'Microsoft.Compute/virtualMachines' : 'Microsoft.Compute/disks'}/${name}`,
    name, type, resourceGroup: rg, subscriptionId: sub, location, kind: '', tags: unpack(packTags(tags)),
    ...(type === VM ? { power: `PowerState/${x}` } : { managedBy: x ? `/subscriptions/${sub}/resourceGroups/${rg}/providers/Microsoft.Compute/virtualMachines/${x}` : '' }),
  }));
  return [...fromIndex, ...extra].map((r) => {
    const w = written.get(r.id.toLowerCase());
    return w ? { ...r, tags: { ...(r.tags ?? {}), ...w } } : r;
  });
}

/** A tag value by key, ignoring the case of the key (like the KQL on the JSON of the tags). */
function tag(r: Res, key: string): string | undefined {
  const k = Object.keys(r.tags ?? {}).find((x) => x.toLowerCase() === key.toLowerCase());
  return k === undefined ? undefined : r.tags![k];
}

/** The same test as the KQL of each filter (grammar.ts toKql). */
function test(f: Filter, r: Res): boolean {
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  switch (f.k) {
    case 'type': {
      if (!f.def.types.includes(r.type.toLowerCase())) return false;
      const k = f.def.kind;
      return !k || (k.startsWith('!') ? !r.kind.includes(k.slice(1)) : r.kind.includes(k));
    }
    case 'env': {
      const words = envWordsOf(f.env);
      const re = new RegExp(`\\b(${words.join('|')})\\d*\\b`, 'i');
      return words.includes((r.tags?.env ?? '').toLowerCase()) || re.test(`${r.name} ${r.resourceGroup}`);
    }
    case 'tagMissing': return tag(r, f.key) === undefined;
    case 'tagSet': return tag(r, f.key) !== undefined;
    case 'tagEq': return eq(tag(r, f.key) ?? '\u0000', f.value);
    case 'noTags': return !r.tags || !Object.keys(r.tags).length;
    case 'loc': return eq(r.location, f.loc);
    case 'rg': return eq(r.resourceGroup, f.rg);
    case 'name': return r.name.toLowerCase().includes(f.text.toLowerCase());
    case 'unattached': return !r.managedBy;
    case 'power': return f.state === 'running' ? r.power === 'PowerState/running' : r.power === 'PowerState/stopped' || r.power === 'PowerState/deallocated';
  }
}

function run(ctx: MockCtx, plan: Plan, top: number) {
  const containers = plan.filters.some((f) => f.k === 'type' && f.def.containers);
  const rows = all(ctx)
    .filter((r) => (r.type === 'microsoft.resources/subscriptions/resourcegroups') === containers && r.type !== 'microsoft.resources/subscriptions')
    .filter((r) => plan.filters.every((f) => test(f, r)));
  if (plan.count === undefined) {
    rows.sort((a, b) => a.name.localeCompare(b.name));
    const out = rows.slice(0, top).map(({ id, name, type, resourceGroup, location, tags }) => ({ id, name, type, resourceGroup, location, tags }));
    return { rows: out, total: rows.length };
  }
  const by = plan.count;
  if (!by) return { rows: [{ count_: rows.length }], total: 1 };
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r[by], (counts.get(r[by]) ?? 0) + 1);
  const out = [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ [by]: k, count_: n }));
  return { rows: out.slice(0, top), total: out.length };
}

export const queryMock: Mock = {
  arg(ctx, query, _subs, top = 100) {
    const plan = planOfQuery(query);
    return plan ? run(ctx, plan, top) : undefined;
  },
  arm(ctx, method, path, _api, body) {
    const m = /^(.+)\/providers\/Microsoft\.Resources\/tags\/default$/i.exec(path);
    if (method !== 'PATCH' || !m) return undefined;
    const id = m[1]!;
    // One resource fails, to show a per-row error.
    if (/legacy/i.test(id)) throw new Error('ARM 403: The client does not have authorization to perform action Microsoft.Resources/tags/write');
    const tags = (body as { properties?: { tags?: Record<string, string> } }).properties?.tags ?? {};
    written.set(id.toLowerCase(), { ...(written.get(id.toLowerCase()) ?? {}), ...tags });
    ctx.log(`tags merged on ${id.split('/').pop()}: ${JSON.stringify(tags)}`);
    return { status: 200, body: { properties: { tags } } };
  },
};
