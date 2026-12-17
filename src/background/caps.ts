/**
 * Capability checks. The palette asks for them when it opens, and shows each
 * feature only when it can work (or shows a smaller form of it).
 */
import { getSettings } from '../shared/settings.ts';
import { K } from '../shared/storage.ts';
import { logsInWorkspace } from '../shared/logs.ts';
import type { Capabilities, LogQueryResult, LogScope } from '../shared/types.ts';
import { modelReady } from '../model/files.ts';
import { aiAvailability } from './ai.ts';
import { AuthError, authStatus, getAccessToken } from './auth.ts';
import { isArmPath } from './arm.ts';
import { argRequest } from './sync.ts';
import { graphState } from './graph.ts';

export const LOGS_ORIGIN = 'https://api.loganalytics.azure.com/*';
const LOGS_API = 'https://api.loganalytics.azure.com/v1';
/** How long a "consent given" or "consent missing" result stays valid. */
const LOGS_TTL = 6 * 3_600_000;

interface CapsCache {
  logs?: { state: Capabilities['logs']; at: number; account?: string };
}

async function loadCache(): Promise<CapsCache> {
  return ((await chrome.storage.local.get(K.caps))[K.caps] as CapsCache | undefined) ?? {};
}

export async function clearCapabilities(): Promise<void> {
  await chrome.storage.local.remove(K.caps);
}

async function logsState(account: string | undefined, refresh: boolean): Promise<Capabilities['logs']> {
  const allowed = await chrome.permissions.contains({ origins: [LOGS_ORIGIN] }).catch(() => false);
  if (!allowed) return 'needs-permission';
  const cache = await loadCache();
  const c = cache.logs;
  if (!refresh && c && c.account === account && Date.now() - c.at < LOGS_TTL) return c.state;
  let state: Capabilities['logs'];
  try {
    await getAccessToken(false, 'logs');
    state = 'granted';
  } catch (e) {
    state = e instanceof AuthError && e.code === 'consent_required' ? 'needs-consent' : 'unknown';
  }
  if (state !== 'unknown') await chrome.storage.local.set({ [K.caps]: { ...cache, logs: { state, at: Date.now(), account } } });
  return state;
}

/** The 'local' model: 'available' if its verified files are in the cache. */
async function localAvailability(): Promise<Capabilities['ai']> {
  const canRun = !!(chrome as unknown as Record<string, unknown>)['offscreen'] || !!(globalThis as { apModel?: unknown }).apModel;
  if (!canRun) return 'unavailable';
  return (await modelReady()) ? 'available' : 'downloadable';
}

export async function getCapabilities(refresh = false): Promise<Capabilities> {
  const [auth, settings] = await Promise.all([authStatus(), getSettings()]);
  const [logs, ai, graph] = await Promise.all([
    auth.signedIn ? logsState(auth.account, refresh) : Promise.resolve<Capabilities['logs']>('unknown'),
    settings.ai === 'off' ? Promise.resolve<Capabilities['ai']>('off') : settings.ai === 'local' ? localAvailability() : aiAvailability(),
    auth.signedIn ? graphState(auth.account, refresh) : Promise.resolve({ users: false, apps: false, groups: false }),
  ]);
  return { signedIn: auth.signedIn, logs, ai, graph };
}

async function armGet(id: string, apiVersion: string): Promise<Record<string, unknown>> {
  // The token goes only to management.azure.com: the ID must be an ARM path.
  if (!isArmPath(id)) throw new Error(`Not an ARM path: ${id}`);
  const token = await getAccessToken();
  const res = await fetch(`https://management.azure.com${id}?api-version=${apiVersion}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Azure returned HTTP ${res.status} for ${id.split('/').pop()}`);
  return (await res.json()) as Record<string, unknown>;
}

const scopes = new Map<string, LogScope>();

/**
 * Finds where the logs of a resource are. Most resources: the resource itself.
 * A container app: the Log Analytics workspace of its environment (ARM only,
 * so this works without Log Analytics access too, for the portal link).
 */
export async function logScope(resourceId: string): Promise<LogScope> {
  const key = resourceId.toLowerCase();
  const hit = scopes.get(key);
  if (hit) return hit;
  let scope: LogScope = { path: resourceId, portalId: resourceId };
  const type = /\/providers\/([^/]+\/[^/]+)\/[^/]+$/i.exec(resourceId)?.[1] ?? '';
  if (logsInWorkspace(type)) {
    const app = await armGet(resourceId, '2024-03-01');
    const props = (app.properties ?? {}) as Record<string, unknown>;
    const envId = String(props.environmentId ?? props.managedEnvironmentId ?? '');
    if (!envId) throw new Error('The container app has no environment.');
    const env = await armGet(envId, '2024-03-01');
    const cfg = ((env.properties as Record<string, unknown> | undefined)?.appLogsConfiguration ?? {}) as {
      logAnalyticsConfiguration?: { customerId?: string };
    };
    const customerId = cfg.logAnalyticsConfiguration?.customerId;
    if (!customerId) throw new Error('The Container Apps environment does not send logs to Log Analytics.');
    const ws = await argRequest({
      query: `resources | where type =~ 'microsoft.operationalinsights/workspaces' and properties.customerId =~ '${customerId.replace(/[^0-9a-f-]/gi, '')}' | project id`,
      options: { resultFormat: 'objectArray' },
    }).catch(() => undefined);
    scope = { path: `/workspaces/${customerId}`, portalId: ws?.data?.[0]?.id ?? envId };
  }
  scopes.set(key, scope);
  return scope;
}

/** Runs a Log Analytics query on a resource (resource-centric) or on a workspace. */
export async function queryLogs(path: string, query: string, timespan: string): Promise<LogQueryResult> {
  if (!/^\/workspaces\/[0-9a-f-]{36}$/i.test(path) && !isArmPath(path)) throw new Error(`Not a log scope: ${path}`);
  const token = await getAccessToken(false, 'logs');
  const res = await fetch(`${LOGS_API}${path}/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, timespan }),
  });
  const json = (await res.json().catch(() => ({}))) as LogQueryResult & { error?: { message?: string; innererror?: { message?: string } } };
  if (!res.ok) {
    const msg = json.error?.innererror?.message ?? json.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Log query failed: ${msg}`);
  }
  return json;
}
