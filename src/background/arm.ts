/** Generic ARM and Resource Graph calls for the surfaces (src/palette/surfaces). */
import type { ArgResult, ArmMethod, ArmResult, PimRole } from '../shared/types.ts';
import { ArmError, armErrorInfo } from '../shared/armError.ts';
import { getAccessToken } from './auth.ts';
import { argRequest } from './sync.ts';

const ARM = 'https://management.azure.com';
const PATH = /^\/(subscriptions|providers|tenants)\/[^?#\s]*$/i;
const API_VERSION = /^\d{4}-\d{2}-\d{2}(-preview)?$/;

/** An ARM path: under /subscriptions, /providers or /tenants, with no query, no '..' and no encoded dot or slash. */
export function isArmPath(path: string): boolean {
  return PATH.test(path) && !path.includes('..') && !/%2e|%2f|%5c|\\/i.test(path);
}

/**
 * One ARM call with the user's token. Only paths under /subscriptions,
 * /providers or /tenants, and only management.azure.com. The palette sends a
 * write (POST, PUT, PATCH, DELETE) only after the user confirms it.
 * An absolute https://management.azure.com/... URL (from asyncUrl) is also allowed with GET.
 */
export async function armRequest(method: ArmMethod, path: string, apiVersion: string, body?: unknown): Promise<ArmResult> {
  let url: string;
  if (method === 'GET' && path.startsWith(`${ARM}/`)) {
    url = path; // a poll URL from an earlier answer: it has its own api-version
  } else {
    if (!isArmPath(path)) throw new Error(`Not an ARM path: ${path}`);
    if (!API_VERSION.test(apiVersion)) throw new Error(`Not an api-version: ${apiVersion}`);
    url = `${ARM}${path}?api-version=${apiVersion}`;
  }
  let force = false;
  for (;;) {
    const token = await getAccessToken(force);
    const at = { method, path: url.replace(ARM, '').split('?')[0], apiVersion: /[?&]api-version=([^&]+)/.exec(url)?.[1] };
    let res: Response;
    try {
      res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new ArmError(armErrorInfo(0, null, { ...at, message: `The network call failed: ${(e as Error).message}` }));
    }
    if (res.status === 401 && !force) {
      force = true;
      continue;
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    if (!res.ok) {
      throw new ArmError(
        armErrorInfo(res.status, json, {
          ...at,
          requestId: res.headers.get('x-ms-request-id') ?? undefined,
          correlationId: res.headers.get('x-ms-correlation-request-id') ?? undefined,
        }),
      );
    }
    const asyncUrl = res.headers.get('azure-asyncoperation') ?? res.headers.get('location') ?? undefined;
    return { status: res.status, body: json, asyncUrl: asyncUrl?.startsWith(`${ARM}/`) ? asyncUrl : undefined };
  }
}

/**
 * The user's own PIM roles on Azure resources: eligible, and active now (activated).
 * Read only, with the ARM token (no extra permission). Fixed URLs: no input goes in them.
 */
export async function pimRoles(): Promise<PimRole[]> {
  const base = `${ARM}/providers/Microsoft.Authorization`;
  const q = '?api-version=2020-10-01&$filter=asTarget()';
  type Row = { properties?: { scope?: string; endDateTime?: string; assignmentType?: string; expandedProperties?: { scope?: { id?: string; displayName?: string }; roleDefinition?: { displayName?: string } } } };
  const read = async (path: string): Promise<Row[]> => {
    const r = await armRequest('GET', `${base}/${path}${q}`, '');
    return ((r.body as { value?: Row[] } | null)?.value ?? []);
  };
  const [eligible, active] = await Promise.all([read('roleEligibilityScheduleInstances'), read('roleAssignmentScheduleInstances')]);
  const row = (state: PimRole['state'], r: Row): PimRole => {
    const p = r.properties ?? {};
    const e = p.expandedProperties ?? {};
    return {
      state,
      role: e.roleDefinition?.displayName ?? 'Role',
      scope: e.scope?.id ?? p.scope ?? '',
      scopeName: e.scope?.displayName ?? '',
      ...(p.endDateTime ? { end: p.endDateTime } : {}),
    };
  };
  return [...active.filter((r) => r.properties?.assignmentType === 'Activated').map((r) => row('active', r)), ...eligible.map((r) => row('eligible', r))];
}

/** A read-only Resource Graph query. Returns at most `top` rows (default 100, max 1000). */
export async function argQuery(query: string, subscriptions?: string[], top = 100): Promise<ArgResult> {
  const res = await argRequest({
    query,
    ...(subscriptions?.length ? { subscriptions } : {}),
    options: { resultFormat: 'objectArray', $top: Math.max(1, Math.min(1000, top)) },
  });
  return { rows: res.data as unknown as Array<Record<string, unknown>>, total: res.totalRecords };
}
