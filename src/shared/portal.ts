/** URL helpers for the Azure portal (public cloud). */

export const DEFAULT_PORTAL_ORIGIN = 'https://portal.azure.com';

/** The Azure portal, or the Microsoft Entra admin center (the same blades). */
export function isPortalUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'portal.azure.com' || u.hostname.endsWith('.portal.azure.com') || u.hostname === 'entra.microsoft.com');
  } catch {
    return false;
  }
}

/**
 * Link to a resource, resource group or subscription, in the exact form the
 * portal uses itself: `#@<tenant domain>/resource<id>/<blade>`. The portal
 * rewrites any other form (a tenant GUID, no tenant, no blade) with a second
 * history entry, so then "Back" goes nowhere. `tenant` must be the domain
 * (see tenantDomainFromUrl); a GUID still works, with the extra entry.
 */
export function resourceUrl(origin: string, tenant: string, resourceId: string, blade = 'overview'): string {
  const t = tenant ? `@${tenant}` : '';
  return `${origin}/#${t}/resource${resourceId}/${blade.replace(/^\//, '')}`;
}

/**
 * Link to the IAM page. A subscription or resource group: its "users" blade. A resource: the
 * Access Control blade with the resource as the scope. Types with a custom page (Container Apps
 * sandbox groups and other React views) send `#resource/<id>/iamAccessControl` to their overview.
 */
export function iamUrl(origin: string, tenant: string, resourceId: string): string {
  if (!/\/providers\//i.test(resourceId)) return resourceUrl(origin, tenant, resourceId, 'users');
  // No tenant: the portal removes it from a #view link with a second history entry.
  return `${origin}/#view/Microsoft_Azure_AD/AccessControlBlade/scope/${encodeURIComponent(resourceId)}`;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The tenant domain in a portal URL ("#@contoso.onmicrosoft.com/..."), if there is one. */
export function tenantDomainFromUrl(url: string): string | undefined {
  let hash: string;
  try {
    hash = decodeURIComponent(new URL(url).hash);
  } catch {
    return undefined;
  }
  const m = hash.match(/^#@([^/]+)\//);
  return m && !GUID.test(m[1]!) ? m[1] : undefined;
}

/** Link to the portal list ("browse") view of one resource type. */
export function browseTypeUrl(origin: string, type: string): string {
  return `${origin}/#browse/${encodeURIComponent(type)}`;
}

export function hashUrl(origin: string, hash: string): string {
  return `${origin}/${hash.startsWith('#') ? hash : `#${hash}`}`;
}

/**
 * Candidate resource IDs in a portal URL, longest first. The portal puts the
 * blade name after the resource ID, so the caller must check each candidate
 * against the index to find the real resource.
 */
export function resourceIdCandidates(url: string): string[] {
  let hash: string;
  try {
    hash = decodeURIComponent(new URL(url).hash);
  } catch {
    return [];
  }
  const m = hash.match(/(\/subscriptions\/[0-9a-f-]{36}(?:\/[^/?#]+)*)/i);
  if (!m) return [];
  const segs = m[1]!.split('/').filter(Boolean);
  const out: string[] = [];
  for (let n = segs.length; n >= 2; n--) out.push('/' + segs.slice(0, n).join('/'));
  return out;
}

/** Parts of an ARM resource ID. */
export function parseResourceId(id: string): { subscriptionId?: string; resourceGroup?: string } {
  const m = id.match(/^\/subscriptions\/([^/]+)(?:\/resourceGroups\/([^/]+))?/i);
  return { subscriptionId: m?.[1], resourceGroup: m?.[2] };
}

export function resourceGroupId(id: string): string | undefined {
  return id.match(/^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+/i)?.[0];
}

export function subscriptionIdOf(id: string): string | undefined {
  return id.match(/^\/subscriptions\/[^/]+/i)?.[0];
}
