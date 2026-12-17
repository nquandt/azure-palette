/**
 * Microsoft Entra ID objects: kinds, portal links and the Graph permissions.
 *
 * The palette reads Entra only (no writes). The links work on portal.azure.com and on
 * entra.microsoft.com, which use the same blade routes.
 */

export type EntraKind = 'app' | 'sp' | 'user' | 'group';

/** One Entra object, as the palette shows it. The background fills it from Microsoft Graph. */
export interface EntraObject {
  kind: EntraKind;
  /** The object ID. */
  id: string;
  /** The app (client) ID of an app registration or a service principal. */
  appId?: string;
  name: string;
  /** A short line under the name: "single tenant", "Managed identity", "jane@contoso.com". */
  detail?: string;
  /** How the GUID matched: 'appId' or 'id'. Only for a GUID lookup. */
  matchedBy?: 'appId' | 'id';
  /** A service principal of a managed identity: the Azure resource (from alternativeNames). */
  resourceId?: string;
}

/** Facts for the Tab menu. Only metadata: names and dates, never a secret value. */
export interface EntraFact {
  label: string;
  value: string;
  /** A date that is soon (30 days) or past. */
  warn?: boolean;
}

export interface EntraDetails {
  facts: EntraFact[];
  /** The other half of an app: the service principal of an app registration, or the reverse. */
  pair?: EntraObject;
}

/** Microsoft Graph permissions that the user can turn on, one at a time. */
export type GraphPerm = 'users' | 'apps' | 'groups';
export const GRAPH_SCOPE: Record<GraphPerm, string> = {
  users: 'User.ReadBasic.All',
  apps: 'Application.Read.All',
  groups: 'GroupMember.Read.All',
};
/** Scopes that also give the permission (an admin can grant one of these). */
const ALSO: Record<GraphPerm, string[]> = {
  users: ['User.Read.All', 'User.ReadWrite.All', 'Directory.Read.All', 'Directory.ReadWrite.All'],
  apps: ['Application.ReadWrite.All', 'Directory.Read.All', 'Directory.ReadWrite.All'],
  groups: ['Group.Read.All', 'Group.ReadWrite.All', 'Directory.Read.All', 'Directory.ReadWrite.All'],
};
/** Only an admin can grant these. */
export const ADMIN_PERMS: readonly GraphPerm[] = ['apps', 'groups'];
export const GRAPH_ORIGIN = 'https://graph.microsoft.com/*';

/** The permissions that a Graph token gives, from its "scp" claim. */
export function grantedPerms(scp: string): Record<GraphPerm, boolean> {
  const have = new Set(scp.split(/\s+/).map((s) => s.toLowerCase()));
  const has = (p: GraphPerm) => [GRAPH_SCOPE[p], ...ALSO[p]].some((s) => have.has(s.toLowerCase()));
  return { users: has('users'), apps: has('apps'), groups: has('groups') };
}

/** The kinds of objects that a permission lets the palette read. */
export const KINDS_OF: Record<GraphPerm, EntraKind[]> = { users: ['user'], apps: ['app', 'sp'], groups: ['group'] };

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuid = (s: string): boolean => GUID.test(s.trim());

/** The GUID in a query: the query is one GUID, maybe in quotes or braces. */
export function guidOf(q: string): string | undefined {
  const t = q.trim().replace(/^["'{(]+|["'})]+$/g, '');
  return isGuid(t) ? t.toLowerCase() : undefined;
}

export const ENTRA_ORIGIN = 'https://entra.microsoft.com';
export const isEntraHost = (origin: string): boolean => /^https:\/\/entra\.microsoft\.com$/i.test(origin);

export const KIND_LABEL: Record<EntraKind, string> = {
  app: 'App registration',
  sp: 'Enterprise app',
  user: 'User',
  group: 'Group',
};
export const KIND_BADGE: Record<EntraKind, string> = { app: 'AP', sp: 'EA', user: 'US', group: 'GR' };

const enc = encodeURIComponent;

/**
 * Pages of an Entra object, as [id, title, hash]. The first one is the overview.
 * An app registration needs its appId; an enterprise app needs its object ID and appId.
 */
export function entraPages(o: Pick<EntraObject, 'kind' | 'id' | 'appId'>): Array<[string, string, string]> {
  switch (o.kind) {
    case 'app': {
      const p = (blade: string) => `#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/${blade}/appId/${enc(o.appId ?? '')}`;
      return [
        ['overview', 'Overview', p('Overview')],
        ['secrets', 'Certificates & secrets', p('Credentials')],
        ['api', 'API permissions', p('CallAnAPI')],
        ['auth', 'Authentication (redirect URIs)', p('Authentication')],
        ['owners', 'Owners', p('Owners')],
        ['manifest', 'Manifest', p('Manifest')],
      ];
    }
    case 'sp': {
      const p = (blade: string) => `#view/Microsoft_AAD_IAM/ManagedAppMenuBlade/~/${blade}/objectId/${enc(o.id)}/appId/${enc(o.appId ?? '')}`;
      return [
        ['overview', 'Overview', p('Overview')],
        ['users', 'Users and groups', p('Users')],
        ['signins', 'Sign-in logs', p('SignIns')],
        ['permissions', 'Permissions', p('Permissions')],
        ['owners', 'Owners', p('Owners')],
      ];
    }
    case 'user': {
      const p = (blade: string) => `#view/Microsoft_AAD_UsersAndTenants/UserProfileMenuBlade/~/${blade}/userId/${enc(o.id)}`;
      return [
        ['overview', 'Overview', p('overview')],
        ['groups', 'Groups', p('Groups')],
        ['roles', 'Assigned roles', p('AdministrativeRole')],
      ];
    }
    case 'group': {
      const p = (blade: string) => `#view/Microsoft_AAD_IAM/GroupDetailsMenuBlade/~/${blade}/groupId/${enc(o.id)}`;
      return [
        ['overview', 'Overview', p('Overview')],
        ['members', 'Members', p('Members')],
        ['owners', 'Owners', p('Owners')],
      ];
    }
  }
}

export function entraUrl(origin: string, o: Pick<EntraObject, 'kind' | 'id' | 'appId'>, page = 'overview'): string {
  const pages = entraPages(o);
  const hash = (pages.find(([id]) => id === page) ?? pages[0]!)[2];
  return `${origin}/${hash}`;
}

/**
 * Portal links for a GUID when the palette cannot ask Graph: one for each kind.
 * The portal does the lookup itself.
 */
export function guidLinks(guid: string): Array<{ kind: EntraKind; by: 'appId' | 'id'; hash: string }> {
  const g = enc(guid);
  return [
    { kind: 'app', by: 'appId', hash: `#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/${g}` },
    { kind: 'sp', by: 'appId', hash: `#view/Microsoft_AAD_IAM/ManagedAppMenuBlade/~/Overview/objectId//appId/${g}` },
    { kind: 'user', by: 'id', hash: `#view/Microsoft_AAD_UsersAndTenants/UserProfileMenuBlade/~/overview/userId/${g}` },
    { kind: 'group', by: 'id', hash: `#view/Microsoft_AAD_IAM/GroupDetailsMenuBlade/~/Overview/groupId/${g}` },
  ];
}

/** The Entra object of a portal or Entra admin center URL, if the page shows one. */
export function entraFromUrl(url: string): Pick<EntraObject, 'kind' | 'id' | 'appId'> | undefined {
  let hash: string;
  try {
    hash = decodeURIComponent(new URL(url).hash);
  } catch {
    return undefined;
  }
  const g = (name: string) => new RegExp(`/${name}/([0-9a-f-]{36})(?:/|$)`, 'i').exec(hash)?.[1]?.toLowerCase();
  if (/Microsoft_AAD_RegisteredApps\/ApplicationMenuBlade/i.test(hash)) {
    const appId = g('appId');
    return appId ? { kind: 'app', id: g('objectId') ?? '', appId } : undefined;
  }
  if (/Microsoft_AAD_IAM\/ManagedAppMenuBlade/i.test(hash)) {
    const id = g('objectId');
    return id ? { kind: 'sp', id, appId: g('appId') } : undefined;
  }
  if (/UserProfileMenuBlade/i.test(hash)) {
    const id = g('userId');
    return id ? { kind: 'user', id } : undefined;
  }
  if (/GroupDetailsMenuBlade/i.test(hash)) {
    const id = g('groupId');
    return id ? { kind: 'group', id } : undefined;
  }
  return undefined;
}

/** The text of a Graph search: letters, digits, spaces and . _ @ - only (it goes in a quoted $search). */
export function searchText(q: string): string {
  return q.replace(/[^\p{L}\p{N} ._@-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 64);
}

/**
 * "entra:", "app:", "sp:", "user:", "group:" at the start of a query: search Entra by name.
 * (rg: is the resource group filter.) One word with an @ is an email: search users.
 */
export function entraPrefix(q: string): { kinds?: EntraKind[]; text: string } | undefined {
  const mail = /^\s*([^\s:'!^$]*@[^\s:]*)\s*$/.exec(q);
  if (mail && mail[1]!.replace('@', '').length) return { kinds: ['user'], text: mail[1]! };
  const m = /^\s*(entra|aad|app|apps|sp|user|users|group|groups)\s*:\s*(.*)$/i.exec(q);
  if (!m) return undefined;
  const k = m[1]!.toLowerCase();
  const kinds: EntraKind[] | undefined = k.startsWith('app') ? ['app', 'sp'] : k === 'sp' ? ['sp'] : k.startsWith('user') ? ['user'] : k.startsWith('group') ? ['group'] : undefined;
  return { ...(kinds ? { kinds } : {}), text: m[2]!.trim() };
}

/**
 * The scopes whose role assignments apply to a resource: the resource, its parent
 * resources, its resource group, its subscription and the root. Lower case.
 */
export function ancestorScopes(resourceId: string): string[] {
  const segs = resourceId.toLowerCase().replace(/\/+$/, '').split('/');
  const out = ['/'];
  // ['', 'subscriptions', S, 'resourcegroups', R, 'providers', NS, type, name, type, name...]
  if (segs[1] !== 'subscriptions' || !segs[2]) return out;
  out.push(segs.slice(0, 3).join('/'));
  if (segs[3] === 'resourcegroups' && segs[4]) out.push(segs.slice(0, 5).join('/'));
  const p = segs.indexOf('providers');
  if (p > 0) for (let n = p + 4; n <= segs.length; n += 2) out.push(segs.slice(0, n).join('/'));
  return [...new Set(out)];
}

/** A Resource Graph query: the role assignments that apply to a resource, with the role names. */
export function accessQuery(resourceId: string, names = true): string {
  const scopes = ancestorScopes(resourceId).map((s) => `'${s.replace(/['\\\s]/g, '')}'`).join(', ');
  return `authorizationresources
| where type =~ 'microsoft.authorization/roleassignments'
| extend scope = tolower(tostring(properties.scope))
| where scope in (${scopes})
| extend roleId = tolower(tostring(split(tostring(properties.roleDefinitionId), '/')[-1])), principalId = tostring(properties.principalId), principalType = tostring(properties.principalType)
${
  names
    ? `| join kind=leftouter (authorizationresources | where type =~ 'microsoft.authorization/roledefinitions' | extend roleId = tolower(name), roleName = tostring(properties.roleName) | summarize roleName = any(roleName) by roleId) on roleId
| project scope, roleName, roleId, principalId, principalType`
    : '| project scope, roleId, principalId, principalType'
}`;
}

/**
 * A Resource Graph query: the Azure role assignments of one principal, with the role names.
 * guid must be a GUID (the caller checks it).
 */
export function roleAssignmentsQuery(guid: string, names = true): string {
  return `authorizationresources
| where type =~ 'microsoft.authorization/roleassignments' and tostring(properties.principalId) =~ '${guid.replace(/[^0-9a-f-]/gi, '')}'
| extend roleId = tolower(tostring(split(tostring(properties.roleDefinitionId), '/')[-1])), scope = tostring(properties.scope), principalType = tostring(properties.principalType)
${
  names
    ? `| join kind=leftouter (authorizationresources | where type =~ 'microsoft.authorization/roledefinitions' | extend roleId = tolower(name), roleName = tostring(properties.roleName) | summarize roleName = any(roleName) by roleId) on roleId
| project scope, roleName, principalType, roleId
| order by roleName asc`
    : '| project scope, principalType, roleId'
}`;
}

/** Names of the common Azure built-in roles, for when the role definitions are not in Resource Graph. */
export const BUILTIN_ROLES: Record<string, string> = {
  '8e3af657-a8ff-443c-a75c-2fe8c4bcb635': 'Owner',
  'b24988ac-6180-42a0-ab88-20f7382dd24c': 'Contributor',
  'acdd72a7-3385-48ef-bd42-f606fba81ae7': 'Reader',
  '18d7d88d-d35e-4fb5-a5c3-7773c20a72d9': 'User Access Administrator',
  'f58310d9-a9f6-439a-9e8d-f62e7b41a168': 'Role Based Access Control Administrator',
  '4633458b-17de-408a-b874-0445c86b69e6': 'Key Vault Secrets User',
  '00482a5a-887f-4fb3-b363-3b7fe8e74483': 'Key Vault Administrator',
  'ba92f5b4-2d11-453d-a403-e96b0029c9fe': 'Storage Blob Data Contributor',
  '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1': 'Storage Blob Data Reader',
  '7f951dda-4ed3-4680-a7ca-43fe172d538d': 'AcrPull',
  '8311e382-0749-4cb8-b61a-304f252e45ec': 'AcrPush',
};

/** Days from now to an ISO date (negative: past). */
export function daysUntil(iso: string, now = Date.now()): number {
  return Math.floor((Date.parse(iso) - now) / 86_400_000);
}

export function expiryText(iso: string, now = Date.now()): { text: string; warn: boolean } {
  const d = daysUntil(iso, now);
  if (Number.isNaN(d)) return { text: 'no end date', warn: false };
  if (d < 0) return { text: `expired ${-d} day${d === -1 ? '' : 's'} ago`, warn: true };
  if (d === 0) return { text: 'expires today', warn: true };
  return { text: `expires in ${d} day${d === 1 ? '' : 's'}`, warn: d <= 30 };
}
