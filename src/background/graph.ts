/**
 * Microsoft Graph reads for the Entra lookups: a GUID, a name search, and the facts of one object.
 *
 * Read only. The results stay in the service worker memory for a few minutes; nothing goes to storage.
 * Secrets: the extension reads the name and the end date of a credential only, never a value or a hint.
 */
import { GRAPH_ORIGIN, KINDS_OF, type EntraDetails, type EntraFact, type EntraKind, type EntraObject, type GraphPerm, expiryText, grantedPerms, isGuid, searchText } from '../shared/entra.ts';
import { getSettings } from '../shared/settings.ts';
import { K } from '../shared/storage.ts';
import type { Capabilities } from '../shared/types.ts';
import { AuthError, authStatus, decodeJwt, getAccessToken } from './auth.ts';

const GRAPH = 'https://graph.microsoft.com/v1.0/';
const NONE: Record<GraphPerm, boolean> = { users: false, apps: false, groups: false };
const TTL = 6 * 3_600_000;

interface GraphCache {
  graph?: { perms: Record<GraphPerm, boolean>; at: number; account?: string };
}

/** The Graph permissions of the signed-in user: from the token's "scp" claim. */
export async function graphState(account: string | undefined, refresh: boolean): Promise<Capabilities['graph']> {
  if (!(await getSettings()).entra) return NONE;
  const allowed = await chrome.permissions.contains({ origins: [GRAPH_ORIGIN] }).catch(() => false);
  if (!allowed) return NONE;
  const cache = ((await chrome.storage.local.get(K.caps))[K.caps] as GraphCache | undefined) ?? {};
  const c = cache.graph;
  if (!refresh && c && c.account === account && Date.now() - c.at < TTL) return c.perms;
  let perms = NONE;
  try {
    const token = await getAccessToken(refresh, 'graph');
    perms = grantedPerms(String(decodeJwt(token).scp ?? ''));
  } catch (e) {
    // No consent for Graph: no Entra lookups. Other errors: try again next time.
    if (!(e instanceof AuthError && e.code === 'consent_required')) return perms;
  }
  const now = ((await chrome.storage.local.get(K.caps))[K.caps] as GraphCache | undefined) ?? {};
  await chrome.storage.local.set({ [K.caps]: { ...now, graph: { perms, at: Date.now(), account } } });
  return perms;
}

const canRead = (perms: Capabilities['graph'], kind: EntraKind) =>
  (Object.keys(KINDS_OF) as GraphPerm[]).some((p) => perms[p] && KINDS_OF[p].includes(kind));

async function perms(): Promise<Capabilities['graph']> {
  const cache = ((await chrome.storage.local.get(K.caps))[K.caps] as GraphCache | undefined) ?? {};
  return cache.graph?.perms ?? NONE;
}

type Json = Record<string, unknown>;

/** One Graph GET. The path is built here, from encoded values. 404 and 400: undefined. */
async function get(path: string, headers: Record<string, string> = {}): Promise<Json | undefined> {
  const token = await getAccessToken(false, 'graph');
  const res = await fetch(GRAPH + path, { headers: { Authorization: `Bearer ${token}`, ...headers } });
  if (res.status === 404 || res.status === 400) return undefined;
  if (res.status === 403) return undefined;
  if (!res.ok) throw new Error(`Microsoft Graph returned HTTP ${res.status}`);
  return (await res.json()) as Json;
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const AUDIENCE: Record<string, string> = {
  AzureADMyOrg: 'single tenant',
  AzureADMultipleOrgs: 'multitenant',
  AzureADandPersonalMicrosoftAccount: 'multitenant and personal accounts',
  PersonalMicrosoftAccount: 'personal accounts',
};

function toObject(kind: EntraKind, j: Json, matchedBy?: 'appId' | 'id'): EntraObject {
  const o: EntraObject = { kind, id: String(j.id), name: str(j.displayName) ?? String(j.id), ...(matchedBy ? { matchedBy } : {}) };
  if (str(j.appId)) o.appId = str(j.appId);
  if (kind === 'app') o.detail = AUDIENCE[str(j.signInAudience) ?? ''] ?? str(j.signInAudience);
  if (kind === 'sp') {
    const type = str(j.servicePrincipalType);
    const rid = (j.alternativeNames as unknown[] | undefined)?.map(String).find((n) => n.toLowerCase().startsWith('/subscriptions/'));
    o.detail = type === 'ManagedIdentity' ? (rid?.toLowerCase().includes('/userassignedidentities/') ? 'User-assigned managed identity' : 'Managed identity') : type === 'Application' ? 'Enterprise app' : type;
    if (rid) o.resourceId = rid;
  }
  if (kind === 'user') o.detail = str(j.userPrincipalName) ?? str(j.mail);
  if (kind === 'group') {
    const types = (j.groupTypes as string[] | undefined) ?? [];
    o.detail = types.includes('Unified') ? 'Microsoft 365 group' : j.securityEnabled ? 'Security group' : 'Group';
    if (types.includes('DynamicMembership')) o.detail += ' · dynamic';
  }
  return o;
}

const SELECT: Record<EntraKind, string> = {
  app: 'id,appId,displayName,signInAudience',
  sp: 'id,appId,displayName,servicePrincipalType,alternativeNames',
  user: 'id,displayName,userPrincipalName,mail',
  group: 'id,displayName,groupTypes,securityEnabled',
};
const SET: Record<EntraKind, string> = { app: 'applications', sp: 'servicePrincipals', user: 'users', group: 'groups' };

const memo = new Map<string, { at: number; value: unknown }>();
async function remember<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const m = memo.get(key);
  if (m && Date.now() - m.at < 5 * 60_000) return m.value as T;
  const value = await fn();
  memo.set(key, { at: Date.now(), value });
  if (memo.size > 200) memo.delete(memo.keys().next().value!);
  return value;
}

/**
 * The objects with this GUID: as an object ID (each kind) or as an app ID (app registration,
 * service principal). Only the kinds that the permissions let the user read.
 */
export function lookupGuid(guid: string): Promise<{ objects: EntraObject[]; unread: EntraKind[] }> {
  if (!isGuid(guid)) throw new Error('Not a GUID.');
  const g = guid.toLowerCase();
  return remember(`guid:${g}`, async () => {
    const p = await perms();
    const kinds = (['app', 'sp', 'user', 'group'] as EntraKind[]).filter((k) => canRead(p, k));
    const calls: Array<Promise<EntraObject | undefined>> = [];
    for (const k of kinds) {
      calls.push(get(`${SET[k]}/${g}?$select=${SELECT[k]}`).then((j) => (j ? toObject(k, j, 'id') : undefined)));
      if (k === 'app' || k === 'sp') calls.push(get(`${SET[k]}(appId='${g}')?$select=${SELECT[k]}`).then((j) => (j ? toObject(k, j, 'appId') : undefined)));
    }
    const found = (await Promise.all(calls.map((c) => c.catch(() => undefined)))).filter((o): o is EntraObject => !!o);
    return { objects: found, unread: (['app', 'sp', 'user', 'group'] as EntraKind[]).filter((k) => !kinds.includes(k)) };
  });
}

/** Objects whose name has the words. At most 5 of each kind. */
export function searchEntra(q: string, only?: EntraKind[]): Promise<EntraObject[]> {
  const text = searchText(q);
  if (text.length < 3) return Promise.resolve([]);
  return remember(`search:${(only ?? []).join(',')}:${text.toLowerCase()}`, async () => {
    const p = await perms();
    const kinds = (only ?? (['app', 'sp', 'group', 'user'] as EntraKind[])).filter((k) => canRead(p, k));
    const term = (prop: string) => `"${prop}:${text}"`;
    const results = await Promise.all(
      kinds.map((k) => {
        const search = k === 'user' ? `${term('displayName')} OR ${term('userPrincipalName')} OR ${term('mail')}` : term('displayName');
        return get(`${SET[k]}?$search=${encodeURIComponent(search)}&$select=${SELECT[k]}&$top=5`, { ConsistencyLevel: 'eventual' })
          .then((j) => ((j?.value as Json[] | undefined) ?? []).map((v) => toObject(k, v)))
          .catch(() => []);
      }),
    );
    return results.flat();
  });
}

function credFacts(j: Json): EntraFact[] {
  const out: EntraFact[] = [];
  const creds = [
    ...((j.passwordCredentials as Json[] | undefined) ?? []).map((c) => ({ type: 'Secret', c })),
    ...((j.keyCredentials as Json[] | undefined) ?? []).map((c) => ({ type: 'Certificate', c })),
  ];
  // Only the name and the end date: never a value, a hint or a key ID.
  creds.sort((a, b) => String(a.c.endDateTime).localeCompare(String(b.c.endDateTime)));
  for (const { type, c } of creds.slice(0, 6)) {
    const end = str(c.endDateTime);
    const e = end ? expiryText(end) : { text: 'no end date', warn: false };
    out.push({ label: `${type}${str(c.displayName) ? ` "${str(c.displayName)}"` : ''}`, value: e.text, warn: e.warn });
  }
  if (!creds.length) out.push({ label: 'Secrets and certificates', value: 'none' });
  return out;
}

async function owners(kind: EntraKind, id: string): Promise<EntraFact | undefined> {
  const j = await get(`${SET[kind]}/${id}/owners?$select=displayName,userPrincipalName&$top=5`).catch(() => undefined);
  const v = (j?.value as Json[] | undefined) ?? [];
  if (!j) return undefined;
  return { label: 'Owners', value: v.length ? v.map((o) => str(o.displayName) ?? str(o.userPrincipalName) ?? '?').join(', ') : 'none', warn: !v.length };
}

/** The facts of one object, and its pair (app registration ↔ service principal). */
export function entraDetails(o: Pick<EntraObject, 'kind' | 'id' | 'appId'>): Promise<EntraDetails> {
  if ((o.id && !isGuid(o.id)) || (o.appId && !isGuid(o.appId))) throw new Error('Not a GUID.');
  return remember(`details:${o.kind}:${o.id}:${o.appId ?? ''}`, async () => {
    const facts: EntraFact[] = [];
    let pair: EntraObject | undefined;
    if (o.kind === 'app') {
      const path = o.id ? `applications/${o.id}` : `applications(appId='${o.appId}')`;
      const j = await get(`${path}?$select=id,appId,displayName,signInAudience,createdDateTime,passwordCredentials,keyCredentials,web,spa,publicClient,requiredResourceAccess`);
      if (!j) throw new Error('The app registration is not in this tenant, or you cannot read it.');
      facts.push({ label: 'Application (client) ID', value: String(j.appId) }, { label: 'Object ID', value: String(j.id) });
      facts.push({ label: 'Audience', value: AUDIENCE[str(j.signInAudience) ?? ''] ?? String(j.signInAudience) });
      facts.push(...credFacts(j));
      const uris = [
        ...(((j.web as Json | undefined)?.redirectUris as string[] | undefined) ?? []),
        ...(((j.spa as Json | undefined)?.redirectUris as string[] | undefined) ?? []),
        ...(((j.publicClient as Json | undefined)?.redirectUris as string[] | undefined) ?? []),
      ];
      facts.push({ label: 'Redirect URIs', value: uris.length ? `${uris.length}: ${uris.slice(0, 2).join(', ')}${uris.length > 2 ? ', …' : ''}` : 'none' });
      const apis = (j.requiredResourceAccess as Json[] | undefined) ?? [];
      facts.push({ label: 'API permissions', value: `${apis.reduce((n, a) => n + ((a.resourceAccess as unknown[] | undefined)?.length ?? 0), 0)} for ${apis.length} API${apis.length === 1 ? '' : 's'}` });
      const own = await owners('app', String(j.id));
      if (own) facts.push(own);
      const sp = await get(`servicePrincipals(appId='${j.appId}')?$select=${SELECT.sp}`).catch(() => undefined);
      if (sp) pair = toObject('sp', sp);
    } else if (o.kind === 'sp') {
      const j = await get(`servicePrincipals/${o.id}?$select=id,appId,displayName,servicePrincipalType,accountEnabled,appOwnerOrganizationId,alternativeNames,appRoleAssignmentRequired,passwordCredentials,keyCredentials`);
      if (!j) throw new Error('The service principal is not in this tenant, or you cannot read it.');
      const obj = toObject('sp', j);
      facts.push({ label: 'Application (client) ID', value: String(j.appId) }, { label: 'Object ID', value: String(j.id) });
      facts.push({ label: 'Type', value: obj.detail ?? String(j.servicePrincipalType) });
      facts.push({ label: 'Enabled for sign-in', value: j.accountEnabled === false ? 'no' : 'yes', warn: j.accountEnabled === false });
      if (j.servicePrincipalType === 'Application') facts.push({ label: 'Assignment required', value: j.appRoleAssignmentRequired ? 'yes' : 'no' });
      if (obj.resourceId) facts.push({ label: 'Azure resource', value: obj.resourceId.split('/').pop() ?? obj.resourceId });
      const creds = [...((j.passwordCredentials as unknown[]) ?? []), ...((j.keyCredentials as unknown[]) ?? [])];
      if (creds.length) facts.push(...credFacts(j));
      const tid = await authStatus();
      const home = str(j.appOwnerOrganizationId);
      if (home && j.servicePrincipalType === 'Application') facts.push({ label: 'Home tenant', value: home === tid?.tenantId ? 'this tenant' : `other tenant (${home})` });
      if (j.servicePrincipalType === 'Application') {
        const app = await get(`applications(appId='${j.appId}')?$select=${SELECT.app}`).catch(() => undefined);
        if (app) pair = toObject('app', app);
      }
    } else if (o.kind === 'group') {
      const j = await get(`groups/${o.id}?$select=id,displayName,description,mail,groupTypes,securityEnabled,membershipRule,createdDateTime`);
      if (!j) throw new Error('The group is not in this tenant, or you cannot read it.');
      facts.push({ label: 'Object ID', value: String(j.id) }, { label: 'Type', value: toObject('group', j).detail ?? 'Group' });
      if (str(j.description)) facts.push({ label: 'Description', value: str(j.description)! });
      if (str(j.membershipRule)) facts.push({ label: 'Membership rule', value: str(j.membershipRule)! });
      const count = await fetchCount(`groups/${o.id}/members/$count`);
      if (count !== undefined) facts.push({ label: 'Members', value: String(count) });
      const own = await owners('group', o.id);
      if (own) facts.push(own);
    } else {
      const j = await get(`users/${o.id}?$select=id,displayName,userPrincipalName,mail`);
      if (!j) throw new Error('The user is not in this tenant, or you cannot read them.');
      facts.push({ label: 'Object ID', value: String(j.id) }, { label: 'User principal name', value: String(j.userPrincipalName) });
      if (str(j.mail) && j.mail !== j.userPrincipalName) facts.push({ label: 'Email', value: str(j.mail)! });
    }
    return { facts, ...(pair ? { pair } : {}) };
  });
}

/** A $count request: the body is a number as text. */
async function fetchCount(path: string): Promise<number | undefined> {
  try {
    const token = await getAccessToken(false, 'graph');
    const res = await fetch(GRAPH + path, { headers: { Authorization: `Bearer ${token}`, ConsistencyLevel: 'eventual' } });
    if (!res.ok) return undefined;
    const n = Number(await res.text());
    return Number.isFinite(n) ? n : undefined;
  } catch {
    return undefined;
  }
}

export function clearGraphMemo(): void {
  memo.clear();
}
