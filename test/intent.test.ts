import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseIntent } from '../src/palette/intent.ts';
import { logQuery, logRows } from '../src/shared/logs.ts';

test('verb and resource words, in any order', () => {
  assert.deepEqual(parseIntent('logs payments api'), {
    verb: 'logs', errors: false, timespan: 'PT1H', timeLabel: 'last 1 h', timeGiven: false, rest: 'payments api',
  });
  const a = parseIntent('payments api prod errors');
  assert.equal(a?.verb, 'logs');
  assert.equal(a?.errors, true);
  assert.equal(a?.rest, 'payments api prod');
});

test('times', () => {
  const t = (q: string) => {
    const i = parseIntent(q);
    return i && [i.timespan, i.timeLabel];
  };
  assert.deepEqual(t('errors orders 24h'), ['PT24H', 'last 24 h']);
  assert.deepEqual(t('errors orders 48h'), ['P2D', 'last 2 days']);
  assert.deepEqual(t('errors orders last 30 minutes'), ['PT30M', 'last 30 min']);
  assert.deepEqual(t('errors orders 90m'), ['PT90M', 'last 90 min']);
  assert.deepEqual(t('errors orders 120m'), ['PT2H', 'last 2 h']);
  assert.deepEqual(t('activity rg-orders 7d'), ['P7D', 'last 7 days']);
  assert.deepEqual(t('activity rg-orders last week'), ['P7D', 'last 7 days']);
  assert.deepEqual(t('logs orders today'), ['P1D', 'last 24 h']);
});

test('two-word verbs and small words', () => {
  assert.equal(parseIntent('who has access to orders prod')?.verb, 'iam');
  assert.equal(parseIntent('who has access to orders prod')?.rest, 'orders prod');
  assert.equal(parseIntent('copy id kv-orders-prod')?.verb, 'copy-id');
  assert.equal(parseIntent('copy id kv-orders-prod')?.rest, 'kv-orders-prod');
  assert.equal(parseIntent('show me the activity log for rg-orders')?.verb, 'activity');
  assert.equal(parseIntent('show me the activity log for rg-orders')?.rest, 'rg-orders');
});

test('no intent without a verb or without resource words', () => {
  assert.equal(parseIntent('payments api prod'), null);
  assert.equal(parseIntent('logs'), null);
  assert.equal(parseIntent('errors last 24h'), null);
  // A name that contains a verb is one word: no intent.
  assert.equal(parseIntent('kv-logs-prod'), null);
});

test('search filters stay in the resource words', () => {
  const i = parseIntent('logs t:containerapp !test payments');
  assert.equal(i?.rest, 't:containerapp !test payments');
});

test('log queries by type and shape', () => {
  const ca = logQuery('Microsoft.App/containerApps', false);
  assert.equal(ca.shape, 'lines');
  assert.match(ca.kql, /ContainerAppConsoleLogs_CL/);
  assert.match(ca.kql, /top 20 by TimeGenerated desc/);
  const err = logQuery('microsoft.insights/components', true);
  assert.equal(err.shape, 'counts');
  assert.match(err.kql, /exceptions/);
  assert.match(err.kql, /top 10 by count/);
  const other = logQuery('microsoft.keyvault/vaults', false);
  assert.equal(other.title, 'Tables with data');
  assert.match(logQuery('microsoft.keyvault/vaults', true).kql, /AzureDiagnostics/);
});

test('log rows from the query API', () => {
  const rows = logRows({ tables: [{ columns: [{ name: 'message' }, { name: 'count' }], rows: [['boom', 3]] }] }, 'counts');
  assert.deepEqual(rows, [{ message: 'boom', count: 3 }]);
  const lines = logRows({ tables: [{ columns: [{ name: 'TimeGenerated' }, { name: 'message' }], rows: [['2026-12-16T10:00:00Z', 'ok']] }] }, 'lines');
  assert.deepEqual(lines, [{ message: 'ok', time: '2026-12-16T10:00:00Z' }]);
  assert.deepEqual(logRows({}, 'lines'), []);
});
