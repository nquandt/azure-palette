// Harness mock for the Entra lookups: a small directory, and the Resource Graph
// queries for role assignments and managed identities.
import type { EntraDetails, EntraKind, EntraObject } from '../../src/shared/entra.ts';
import type { ArgResult } from '../../src/shared/types.ts';
import type { Mock, MockCtx } from './types.ts';

/** The directory. App registrations and their service principals share the appId. */
export const DIRECTORY: EntraObject[] = [
  { kind: 'app', id: '0c1d2e3f-0000-4000-8000-00000000a001', appId: '6f2c9a1e-4b7d-4c3e-9a8f-1d2e3f4a5b6c', name: 'orders-api', detail: 'single tenant' },
  { kind: 'sp', id: '5a6b7c8d-0000-4000-8000-00000000b001', appId: '6f2c9a1e-4b7d-4c3e-9a8f-1d2e3f4a5b6c', name: 'orders-api', detail: 'Enterprise app' },
  { kind: 'app', id: '0c1d2e3f-0000-4000-8000-00000000a002', appId: '9b8a7c6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d', name: 'payments-gateway', detail: 'multitenant' },
  { kind: 'sp', id: '5a6b7c8d-0000-4000-8000-00000000b002', appId: '9b8a7c6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d', name: 'payments-gateway', detail: 'Enterprise app' },
  { kind: 'sp', id: '5a6b7c8d-0000-4000-8000-00000000b003', appId: 'a1b2c3d4-0000-4000-8000-0000000000c3', name: 'id-orders-prod', detail: 'User-assigned managed identity', resourceId: '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/rg-orders-prod/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-orders-prod' },
  { kind: 'group', id: '7e8f9a0b-0000-4000-8000-0000000000d1', name: 'sg-orders-admins', detail: 'Security group' },
  { kind: 'group', id: '7e8f9a0b-0000-4000-8000-0000000000d2', name: 'SQL Admins (prod)', detail: 'Security group' },
  { kind: 'user', id: '3c4d5e6f-0000-4000-8000-0000000000e1', name: 'Jane Doe', detail: 'jane@contoso.com' },
];

const FACTS: Record<string, EntraDetails> = {
  'app:orders-api': {
    facts: [
      { label: 'Application (client) ID', value: '6f2c9a1e-4b7d-4c3e-9a8f-1d2e3f4a5b6c' },
      { label: 'Object ID', value: '0c1d2e3f-0000-4000-8000-00000000a001' },
      { label: 'Audience', value: 'single tenant' },
      { label: 'Secret "ci-deploy"', value: 'expires in 12 days', warn: true },
      { label: 'Certificate "orders-signing"', value: 'expires in 210 days' },
      { label: 'Redirect URIs', value: '2: https://orders.contoso.com/signin-oidc, http://localhost:5000/signin-oidc' },
      { label: 'API permissions', value: '3 for 2 APIs' },
      { label: 'Owners', value: 'Jane Doe' },
    ],
  },
};

const by = (kind: EntraKind, name: string) => DIRECTORY.find((o) => o.kind === kind && o.name === name)!;
FACTS['app:orders-api']!.pair = by('sp', 'orders-api');

export async function mockEntraLookup(ctx: MockCtx, guid: string, readable: EntraKind[]): Promise<{ objects: EntraObject[]; unread: EntraKind[] }> {
  ctx.log(`GRAPH lookup ${guid}`);
  await new Promise((r) => setTimeout(r, 350));
  const objects: EntraObject[] = [];
  for (const o of DIRECTORY) {
    if (!readable.includes(o.kind)) continue;
    if (o.id === guid) objects.push({ ...o, matchedBy: 'id' });
    else if (o.appId === guid) objects.push({ ...o, matchedBy: 'appId' });
  }
  return { objects, unread: (['app', 'sp', 'user', 'group'] as EntraKind[]).filter((k) => !readable.includes(k)) };
}

export async function mockEntraSearch(ctx: MockCtx, q: string, kinds: EntraKind[]): Promise<EntraObject[]> {
  ctx.log(`GRAPH search "${q}" in ${kinds.join(',')}`);
  await new Promise((r) => setTimeout(r, 350));
  const words = q.toLowerCase().split(/\s+/);
  return DIRECTORY.filter((o) => kinds.includes(o.kind) && words.every((w) => `${o.name} ${o.kind === 'user' ? o.detail ?? '' : ''}`.toLowerCase().includes(w)));
}

export async function mockEntraDetails(ctx: MockCtx, o: Pick<EntraObject, 'kind' | 'id' | 'appId'>): Promise<EntraDetails> {
  ctx.log(`GRAPH details ${o.kind} ${o.id || o.appId}`);
  await new Promise((r) => setTimeout(r, 400));
  const obj = DIRECTORY.find((d) => d.kind === o.kind && (d.id === o.id || (o.kind === 'app' && d.appId === o.appId)));
  if (!obj) throw new Error('Not in this tenant.');
  const known = FACTS[`${obj.kind}:${obj.name}`];
  if (known) return known;
  const pair = obj.appId ? DIRECTORY.find((d) => d.appId === obj.appId && d.kind !== obj.kind) : undefined;
  return {
    facts: [
      { label: 'Object ID', value: obj.id },
      ...(obj.appId ? [{ label: 'Application (client) ID', value: obj.appId }] : []),
      { label: 'Type', value: obj.detail ?? '' },
      ...(obj.kind === 'group' ? [{ label: 'Members', value: '14' }, { label: 'Owners', value: 'Jane Doe' }] : []),
      ...(obj.kind === 'sp' && obj.detail === 'Enterprise app' ? [{ label: 'Enabled for sign-in', value: 'yes' }, { label: 'Home tenant', value: 'this tenant' }] : []),
    ],
    ...(pair ? { pair } : {}),
  };
}

export const entraMock: Mock = {
  arg(ctx: MockCtx, query: string): ArgResult | undefined {
    if (/roleassignments/i.test(query) && /scope in \(/.test(query)) {
      // Access here: assignments on the resource and above it.
      const scopes = [...(/scope in \(([^)]*)\)/.exec(query)?.[1] ?? '').matchAll(/'([^']*)'/g)].map((m) => m[1]!);
      const sub = scopes[1] ?? '/';
      const rows = [
        { scope: scopes[scopes.length - 1], roleName: 'Key Vault Secrets User', principalType: 'ServicePrincipal', roleId: '4633458b-17de-408a-b874-0445c86b69e6', principalId: '5a6b7c8d-0000-4000-8000-00000000b003' },
        { scope: scopes[2] ?? sub, roleName: 'Contributor', principalType: 'Group', roleId: 'b24988ac-6180-42a0-ab88-20f7382dd24c', principalId: DIRECTORY.find((o) => o.kind === 'group')!.id },
        { scope: sub, roleName: 'Owner', principalType: 'User', roleId: '8e3af657-a8ff-443c-a75c-2fe8c4bcb635', principalId: DIRECTORY.find((o) => o.kind === 'user')!.id },
        { scope: sub, roleName: 'Reader', principalType: 'User', roleId: 'acdd72a7-3385-48ef-bd42-f606fba81ae7', principalId: '00000000-1111-4222-8333-444444444444' },
      ];
      return { rows, total: rows.length };
    }
    if (/roleassignments/i.test(query)) {
      const principal = /principalId\) =~ '([0-9a-f-]+)'/.exec(query)?.[1] ?? '';
      const prod = Object.keys(ctx.subs)[0]!;
      const rows = principal.startsWith('5a6b7c8d') || principal.startsWith('7e8f9a0b')
        ? [
            { scope: `/subscriptions/${prod}/resourceGroups/rg-orders-prod/providers/Microsoft.KeyVault/vaults/kv-orders-prod`, roleName: 'Key Vault Secrets User', principalType: 'ServicePrincipal', roleId: '4633458b-17de-408a-b874-0445c86b69e6' },
            { scope: `/subscriptions/${prod}/resourceGroups/rg-orders-prod`, roleName: 'Contributor', principalType: 'ServicePrincipal', roleId: 'b24988ac-6180-42a0-ab88-20f7382dd24c' },
            { scope: `/subscriptions/${prod}`, roleName: 'Reader', principalType: 'ServicePrincipal', roleId: 'acdd72a7-3385-48ef-bd42-f606fba81ae7' },
          ]
        : [];
      return { rows, total: rows.length };
    }
    if (/project identity/.test(query)) {
      const id = /id =~ '([^']+)'/.exec(query)?.[1] ?? '';
      if (/userassignedidentities/i.test(id)) return { rows: [{ principalId: '5a6b7c8d-0000-4000-8000-00000000b003', clientId: 'a1b2c3d4-0000-4000-8000-0000000000c3' }], total: 1 };
      if (/containerapps/i.test(id)) {
        return {
          rows: [{ identity: { type: 'SystemAssigned, UserAssigned', principalId: '5a6b7c8d-0000-4000-8000-00000000b001', userAssignedIdentities: { [DIRECTORY[4]!.resourceId!]: { principalId: '5a6b7c8d-0000-4000-8000-00000000b003', clientId: 'a1b2c3d4-0000-4000-8000-0000000000c3' } } } }],
          total: 1,
        };
      }
      return { rows: [{}], total: 1 };
    }
    return undefined;
  },
};
