// Harness mock for the act surface: live details, permissions, the write and its poll.
// Not allowed: resources in rg-payments-prod (the user is Reader there). Everything else: Contributor.
import type { Mock } from './types.ts';

const ARM = 'https://management.azure.com';
const CA = /^\/subscriptions\/[^/]+\/resourceGroups\/([^/]+)\/providers\/Microsoft\.App\/containerApps\/([^/]+)$/i;
const SITE = /^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.Web\/sites\/[^/]+$/i;
const ACTION = /^(\/subscriptions\/.+\/providers\/[^/]+\/[^/]+\/[^/]+)(\/revisions\/[^/]+)?\/(restart|start|stop|deallocate|enable|disable)$/i;
const PERMS = /^\/subscriptions\/[^/]+\/resourceGroups\/([^/]+)\/.+\/providers\/Microsoft\.Authorization\/permissions$/i;

/** Poll count per operation: the first poll is InProgress, the second Succeeded. */
const ops = new Map<string, number>();
let nextOp = 1;

const READER = { actions: ['*/read'], notActions: [] };
const CONTRIBUTOR = {
  actions: ['*'],
  notActions: ['Microsoft.Authorization/*/Delete', 'Microsoft.Authorization/*/Write', 'Microsoft.Authorization/elevateAccess/Action'],
};

export const actMock: Mock = {
  arm(ctx, method, path) {
    if (method === 'GET') {
      const p = PERMS.exec(path);
      if (p) return { status: 200, body: { value: /^rg-payments-prod$/i.test(p[1]!) ? [READER] : [CONTRIBUTOR] } };
      if (path.startsWith(`${ARM}/`) && path.includes('/actoperations/')) {
        const n = (ops.get(path) ?? 0) + 1;
        ops.set(path, n);
        return { status: 200, body: { status: n < 2 ? 'InProgress' : 'Succeeded' } };
      }
      const rev = /\/containerApps\/([^/]+)\/revisions\/([^/]+)$/i.exec(path);
      if (rev) return { status: 200, body: { name: rev[2], properties: { active: true, replicas: 3, runningState: 'Running', trafficWeight: 100 } } };
      const ca = CA.exec(path);
      if (ca) {
        const name = ca[2]!;
        return {
          status: 200,
          body: {
            id: path,
            name,
            type: 'Microsoft.App/containerApps',
            properties: {
              provisioningState: 'Succeeded',
              runningStatus: 'Running',
              latestRevisionName: `${name}--v42`,
              latestReadyRevisionName: `${name}--v42`,
              configuration: { activeRevisionsMode: 'Single', ingress: { external: true, targetPort: 8080, fqdn: `${name}.contoso.eastus.azurecontainerapps.io` } },
              template: { containers: [{ name, image: `crcontososhared.azurecr.io/${name}:1.42.0`, resources: { cpu: 0.5, memory: '1Gi' } }], scale: { minReplicas: 1, maxReplicas: 10 } },
            },
          },
        };
      }
      if (SITE.test(path)) return { status: 200, body: { id: path, name: path.split('/').pop(), type: 'Microsoft.Web/sites', kind: 'app,linux', properties: { state: 'Running' } } };
      // Any other type of the catalog (VM, scale set, AKS, PostgreSQL, gateway, ...): a running resource.
      if (/\/instanceView$/i.test(path)) return { status: 200, body: { statuses: [{ code: 'PowerState/running', displayStatus: 'VM running' }] } };
      if (/^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/[^/]+\/[^/]+\/[^/]+$/i.test(path)) {
        return { status: 200, body: { id: path, name: path.split('/').pop(), sku: { capacity: 3 }, properties: { state: 'Ready', operationalState: 'Running', powerState: { code: 'Running' }, agentPoolProfiles: [{ count: 3 }] } } };
      }
      return undefined;
    }
    // The inventory apps have a lock: a write fails with 409 ScopeLocked (to see the failure view).
    if (method === 'POST' && /inventory/i.test(path)) {
      return {
        status: 409,
        body: {
          error: {
            code: 'ScopeLocked',
            message: `The scope '${path.split('/').slice(0, 5).join('/')}' cannot perform write operation because following scope(s) are locked: '${path.split('/').slice(0, 5).join('/')}'. Please remove the lock and try again.`,
            details: [{ code: 'LockName', message: 'do-not-touch-prod (CanNotDelete, ReadOnly)', target: path.split('/').slice(0, 5).join('/') }],
          },
        },
      };
    }
    if (method === 'POST') {
      const a = ACTION.exec(path) ?? /^(\/subscriptions\/[^/]+)\/(.+)\/(restart|start|stop|deallocate|enable|disable)$/i.exec(path);
      if (!a) return undefined;
      const sub = path.split('/')[2];
      const url = `${ARM}/subscriptions/${sub}/providers/Microsoft.App/locations/eastus/actoperations/op-${nextOp++}?api-version=2024-03-01`;
      ctx.log(`act: ${a[3]} accepted, poll ${url}`);
      return { status: 202, body: null, asyncUrl: url };
    }
    return undefined;
  },
};
