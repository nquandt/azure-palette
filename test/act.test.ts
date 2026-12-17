import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOG, findAction, hasPermission, parseAct, pollState, shortOperation } from '../src/palette/surfaces/act/catalog.ts';
import { parseIntent } from '../src/palette/intent.ts';

const CA_ID = '/subscriptions/s1/resourceGroups/rg-orders-prod/providers/Microsoft.App/containerApps/ca-orders-api-prod';

test('verb grammar', () => {
  assert.deepEqual(parseAct('restart orders api prod'), { verb: 'restart', rest: 'orders api prod' });
  assert.deepEqual(parseAct('orders api prod bounce'), { verb: 'restart', rest: 'orders api prod' });
  assert.equal(parseAct('reboot vm-web-01')?.verb, 'restart');
  assert.equal(parseAct('turn on vm-web-01')?.verb, 'start');
  assert.equal(parseAct('power on vm-web-01')?.verb, 'start');
  assert.equal(parseAct('start app-orders-web-dev')?.verb, 'start');
  assert.deepEqual(parseAct('shut down the vm-web-01'), { verb: 'stop', rest: 'vm-web-01' });
  assert.equal(parseAct('deallocate vm-web-01')?.verb, 'stop');
  assert.equal(parseAct('stop aks-prod')?.verb, 'stop');
  assert.equal(parseAct('disable logic-orders')?.verb, 'disable');
  // Search syntax stays in the resource words.
  assert.deepEqual(parseAct('restart orders t:ca'), { verb: 'restart', rest: 'orders t:ca' });
});

test('no verb, or no resource words', () => {
  assert.equal(parseAct('restart'), null);
  assert.equal(parseAct('restart the'), null);
  assert.equal(parseAct('orders api prod'), null);
  // "restarts" or "starter" are not verbs.
  assert.equal(parseAct('starter orders'), null);
});

test('no collision with the intent verbs', () => {
  for (const q of ['logs orders api', 'errors orders', 'iam kv-orders', 'activity rg-orders', 'tags orders', 'locks orders', 'open orders', 'copy id orders']) {
    assert.equal(parseAct(q), null, q);
  }
  for (const q of ['restart orders api prod', 'stop orders', 'start orders', 'shut down orders']) assert.equal(parseIntent(q), null, q);
});

test('catalog lookup', () => {
  assert.equal(findAction('restart', 'Microsoft.App/containerApps')?.permission, 'Microsoft.App/containerApps/revisions/restart/action');
  assert.equal(findAction('restart', 'microsoft.web/sites')?.path('/x/sites/a', {}), '/x/sites/a/restart');
  assert.equal(findAction('stop', 'microsoft.compute/virtualmachines')?.path('/x/vm', {}), '/x/vm/deallocate');
  assert.equal(findAction('stop', 'microsoft.compute/virtualmachines')?.danger, true);
  assert.equal(findAction('start', 'microsoft.containerservice/managedclusters')?.path('/x/aks', {}), '/x/aks/start');
  assert.equal(findAction('enable', 'microsoft.logic/workflows')?.path('/x/wf', {}), '/x/wf/enable');
  assert.equal(findAction('restart', 'microsoft.keyvault/vaults'), undefined);
  assert.equal(findAction('enable', 'microsoft.app/containerapps'), undefined);
  // One row per verb and type, all POST, all with a permission action.
  const keys = CATALOG.map((a) => `${a.verb} ${a.type}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const a of CATALOG) {
    assert.equal(a.method, 'POST');
    assert.match(a.permission, /^Microsoft\.\w+\/.+\/action$/);
    assert.match(a.apiVersion, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('container app restart: path, confirm and short operation', () => {
  const def = findAction('restart', 'microsoft.app/containerapps')!;
  const live = { revision: 'ca-orders-api-prod--v42', replicas: 3 };
  assert.equal(def.path(CA_ID, live), `${CA_ID}/revisions/ca-orders-api-prod--v42/restart`);
  assert.equal(def.confirm('ca-orders-api-prod', live), 'Restarts ca-orders-api-prod--v42 (3 replicas). Requests can fail for about 30 seconds.');
  assert.equal(shortOperation(def, CA_ID, live), 'POST …/revisions/v42/restart');
  const web = findAction('restart', 'microsoft.web/sites')!;
  assert.equal(shortOperation(web, '/subscriptions/s/resourceGroups/g/providers/Microsoft.Web/sites/app-a', {}), 'POST …/app-a/restart');
});

test('container app restart reads the revision with GET calls', async () => {
  const def = findAction('restart', 'microsoft.app/containerapps')!;
  const calls: string[] = [];
  const live = await def.load!(CA_ID, async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path === CA_ID) return { status: 200, body: { properties: { latestReadyRevisionName: 'ca-orders-api-prod--v42' } } };
    return { status: 200, body: { properties: { replicas: 3 } } };
  });
  assert.deepEqual(live, { revision: 'ca-orders-api-prod--v42', replicas: 3 });
  assert.deepEqual(calls, [`GET ${CA_ID}`, `GET ${CA_ID}/revisions/ca-orders-api-prod--v42`]);
});

test('permission matcher', () => {
  const action = 'Microsoft.App/containerApps/revisions/restart/action';
  assert.equal(hasPermission([{ actions: ['*'] }], action), true);
  assert.equal(hasPermission([{ actions: ['Microsoft.App/*'] }], action), true);
  assert.equal(hasPermission([{ actions: ['microsoft.app/containerapps/*'] }], action), true, 'case-insensitive');
  assert.equal(hasPermission([{ actions: ['Microsoft.App/*/read'] }], action), false);
  assert.equal(hasPermission([{ actions: ['*/read'] }], action), false);
  assert.equal(hasPermission([{ actions: ['Microsoft.Web/*'] }], action), false);
  assert.equal(hasPermission([], action), false);
  // notActions remove from the same permission only.
  assert.equal(hasPermission([{ actions: ['*'], notActions: ['Microsoft.App/*/action'] }], action), false);
  assert.equal(hasPermission([{ actions: ['*'], notActions: ['Microsoft.Authorization/*/Write'] }], action), true);
  assert.equal(hasPermission([{ actions: ['*'], notActions: ['Microsoft.App/*'] }, { actions: ['Microsoft.App/containerApps/*'] }], action), true);
  // A dot in a pattern is not a regex wildcard.
  assert.equal(hasPermission([{ actions: ['MicrosoftXApp/*'] }], action), false);
});

test('poll state', () => {
  assert.deepEqual(pollState({ status: 200, body: { status: 'InProgress' } }), { done: false });
  assert.deepEqual(pollState({ status: 200, body: { status: 'Succeeded' } }), { done: true });
  const failed = pollState({ status: 200, body: { status: 'Failed', error: { code: 'Conflict', message: 'Boom' } } });
  assert.equal(failed.done, true);
  assert.equal(failed.error, 'Boom');
  assert.equal(failed.info?.code, 'Conflict', 'the failure view gets the ARM code');
  assert.deepEqual(pollState({ status: 202, body: null }), { done: false });
  assert.deepEqual(pollState({ status: 204, body: null }), { done: true });
});
