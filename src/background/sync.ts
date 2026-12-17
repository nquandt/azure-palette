/** Downloads every resource, resource group and subscription from Azure Resource Graph. */
import { K, getMeta, writeIndex } from '../shared/storage.ts';
import type { ResourceTuple, SyncStatus } from '../shared/types.ts';
import { getAccessToken } from './auth.ts';
import { packTags } from '../palette/enrich.ts';
import { getSettings } from '../shared/settings.ts';
import { parseSubs } from '../shared/subs.ts';

const COUNTS_QUERY = `resources
| summarize n = count() by subscriptionId`;

const ARG_URL = 'https://management.azure.com/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01';
const PAGE_SIZE = 1000;

const CONTAINERS_QUERY = `resourcecontainers
| where type in~ ('microsoft.resources/subscriptions', 'microsoft.resources/subscriptions/resourcegroups')
| project id, name, type, subscriptionId, resourceGroup, location, tenantId, tags`;

const RESOURCES_QUERY = `resources
| project id, name, type, subscriptionId, resourceGroup, location, kind, tags`;

interface ArgRow {
  id: string;
  name: string;
  type: string;
  subscriptionId?: string;
  resourceGroup?: string;
  location?: string;
  kind?: string;
  tenantId?: string;
  tags?: Record<string, string> | null;
}

export interface ArgResponse {
  totalRecords: number;
  count: number;
  data: ArgRow[];
  $skipToken?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "hh:mm:ss" -> ms */
function parseTimespan(v: string | null): number {
  if (!v) return 0;
  const p = v.split(':').map(Number);
  if (p.length !== 3 || p.some(Number.isNaN)) return 0;
  return ((p[0]! * 60 + p[1]!) * 60 + p[2]!) * 1000;
}

export async function argRequest(body: unknown): Promise<ArgResponse> {
  let forceToken = false;
  for (let attempt = 0; ; attempt++) {
    const token = await getAccessToken(forceToken);
    const res = await fetch(ARG_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      // Resource Graph allows 15 requests per 5 s per user. Wait if the quota is used up.
      const remaining = Number(res.headers.get('x-ms-user-quota-remaining') ?? '99');
      if (remaining <= 1) await sleep(parseTimespan(res.headers.get('x-ms-user-quota-resets-after')) || 5000);
      return (await res.json()) as ArgResponse;
    }
    if (res.status === 401 && !forceToken) {
      forceToken = true;
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const wait =
        parseTimespan(res.headers.get('x-ms-user-quota-resets-after')) ||
        Number(res.headers.get('retry-after') ?? 0) * 1000 ||
        1000 * 2 ** attempt;
      await sleep(Math.min(wait, 30_000));
      continue;
    }
    const err = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string } };
    throw new Error(`Resource Graph ${res.status}: ${err.error?.message ?? err.error?.code ?? res.statusText}`);
  }
}

async function* argPages(query: string, subscriptions?: string[]): AsyncGenerator<ArgResponse> {
  let skipToken: string | undefined;
  do {
    const page = await argRequest({
      query,
      ...(subscriptions?.length ? { subscriptions } : {}),
      options: { resultFormat: 'objectArray', $top: PAGE_SIZE, ...(skipToken ? { $skipToken: skipToken } : {}) },
    });
    yield page;
    skipToken = page.$skipToken;
  } while (skipToken);
}

async function setStatus(s: Omit<SyncStatus, 'at'>): Promise<void> {
  await chrome.storage.local.set({ [K.sync]: { ...s, at: Date.now() } satisfies SyncStatus });
}

function tuple(r: ArgRow): ResourceTuple {
  const tags = packTags(r.tags);
  const t: ResourceTuple = [r.id, r.name, (r.type ?? '').toLowerCase(), r.resourceGroup ?? '', r.subscriptionId ?? '', r.location ?? '', r.kind ?? ''];
  if (tags) t.push(tags);
  return t;
}

let running: Promise<void> | null = null;

export function isSyncing(): boolean {
  return running !== null;
}

export function startSync(): Promise<void> {
  if (!running) {
    running = runSync().finally(() => {
      running = null;
    });
  }
  return running;
}

/** The default domain of the tenant, from ARM. The portal puts it in its URLs. */
async function fetchTenantDomain(tenantId: string): Promise<string | undefined> {
  try {
    const token = await getAccessToken(false);
    const res = await fetch('https://management.azure.com/tenants?api-version=2022-12-01', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return (await getMeta())?.tenantDomain;
    const json = (await res.json()) as { value?: Array<{ tenantId?: string; defaultDomain?: string }> };
    const t = json.value?.find((v) => v.tenantId?.toLowerCase() === tenantId.toLowerCase()) ?? json.value?.[0];
    return t?.defaultDomain;
  } catch {
    return (await getMeta())?.tenantDomain;
  }
}

async function runSync(): Promise<void> {
  const rows: ResourceTuple[] = [];
  const subscriptions: Record<string, string> = {};
  const allSubscriptions: Record<string, string> = {};
  const subCounts: Record<string, number> = {};
  let tenantId = '';
  let total = 0;
  try {
    await setStatus({ state: 'running', fetched: 0, phase: 'subscriptions and resource groups' });
    const want = parseSubs((await getSettings()).syncSubscriptions);
    const containers: ArgRow[] = [];
    for await (const page of argPages(CONTAINERS_QUERY)) {
      containers.push(...page.data);
      await setStatus({ state: 'running', fetched: containers.length, total: page.totalRecords, phase: 'subscriptions and resource groups' });
    }
    for (const r of containers) {
      if (r.type.toLowerCase() === 'microsoft.resources/subscriptions' && r.subscriptionId) {
        allSubscriptions[r.subscriptionId] = r.name;
        tenantId ||= r.tenantId ?? '';
      }
    }
    // Selected subscriptions that the account can still read. None left: all of them.
    const known = new Set(Object.keys(allSubscriptions).map((s) => s.toLowerCase()));
    const only = want.filter((s) => known.has(s));
    const keep = (sub?: string) => !only.length || only.includes((sub ?? '').toLowerCase());
    for (const r of containers) {
      if (!keep(r.subscriptionId)) continue;
      if (r.type.toLowerCase() === 'microsoft.resources/subscriptions' && r.subscriptionId) subscriptions[r.subscriptionId] = r.name;
      rows.push(tuple(r));
    }
    try {
      const counts = await argRequest({ query: COUNTS_QUERY, options: { resultFormat: 'objectArray', $top: 1000 } });
      for (const c of counts.data as unknown as Array<{ subscriptionId: string; n: number }>) subCounts[c.subscriptionId] = c.n;
    } catch {
      // The counts only help the settings page.
    }
    const base = rows.length;
    for await (const page of argPages(RESOURCES_QUERY, only)) {
      total = base + page.totalRecords;
      for (const r of page.data) rows.push(tuple(r));
      await setStatus({ state: 'running', fetched: rows.length, total, phase: 'resources' });
    }
    if (!tenantId) tenantId = (await getMeta())?.tenantId ?? '';
    const auth = (await chrome.storage.local.get(K.auth))[K.auth] as { tenantId?: string } | undefined;
    tenantId ||= auth?.tenantId ?? '';
    const tenantDomain = await fetchTenantDomain(tenantId);
    const meta = await writeIndex(rows, { syncedAt: Date.now(), tenantId, tenantDomain, subscriptions, allSubscriptions, subCounts });
    await setStatus({ state: 'idle', fetched: meta.count, total: meta.count });
  } catch (e) {
    await setStatus({ state: 'error', fetched: rows.length, message: (e as Error).message });
    throw e;
  }
}
