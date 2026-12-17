import assert from 'node:assert/strict';
import { test } from 'node:test';
import { durationMs, kqlSpan, logStats, mentionedName, statsQuery, trendText } from '../src/shared/logs.ts';

test('ISO durations and KQL spans', () => {
  assert.equal(durationMs('PT1H'), 3_600_000);
  assert.equal(durationMs('PT30M'), 1_800_000);
  assert.equal(durationMs('P1D'), 86_400_000);
  assert.equal(durationMs('P2DT3H'), 2 * 86_400_000 + 3 * 3_600_000);
  assert.equal(durationMs('1h'), 0);
  assert.equal(kqlSpan(7_200_000), '2h');
  assert.equal(kqlSpan(120_000), '2m');
  assert.equal(kqlSpan(86_400_000), '1d');
  assert.equal(kqlSpan(1500), '1500ms');
});

test('count query: two spans of bins', () => {
  const q = statsQuery('microsoft.app/containerapps', true, 'ca-payments-api-prod', 'PT1H')!;
  assert.equal(q.bins, 30);
  assert.equal(q.timespan, 'PT7200S');
  assert.equal(q.spanMs, 3_600_000);
  assert.match(q.kql, /let size = 2m;/);
  assert.match(q.kql, /ContainerAppName_s == 'ca-payments-api-prod'/);
  assert.match(q.kql, /has_any \('error'/);
  assert.match(q.kql, /where TimeGenerated > end - 2h/);
  assert.match(q.kql, /slot < 60$/);
  // A day: 24 bins of one hour.
  const d = statsQuery('microsoft.web/sites', false, 'app-x', 'P1D')!;
  assert.equal(d.bins, 24);
  assert.match(d.kql, /let size = 1h;/);
  // No line source for logs of an unknown type; errors use the generic query.
  assert.equal(statsQuery('microsoft.keyvault/vaults', false, 'kv', 'PT1H'), undefined);
  assert.match(statsQuery('microsoft.keyvault/vaults', true, 'kv', 'PT1H')!.kql, /AzureDiagnostics/);
  assert.equal(statsQuery('microsoft.web/sites', true, 'x', 'bad'), undefined);
});

test('count answer: bins oldest first, the two totals', () => {
  const res = { tables: [{ columns: [{ name: 'slot' }, { name: 'count' }], rows: [[0, 5], [2, 1], [3, 4], [4, 7], [7, 2], [9, 99]] }] };
  const s = logStats(res, 4);
  assert.deepEqual(s.bins, [4, 1, 0, 5]);
  assert.equal(s.current, 10);
  assert.equal(s.previous, 9);
  assert.deepEqual(logStats({}, 3), { bins: [0, 0, 0], current: 0, previous: 0 });
});

test('trend text', () => {
  assert.equal(trendText(212, 35, 'last 1 h'), 'up 6× from the hour before');
  assert.equal(trendText(50, 20, 'last 1 h'), 'up 2.5× from the hour before');
  assert.equal(trendText(13, 10, 'last 24 h'), 'up 30% from the day before');
  assert.equal(trendText(6, 10, 'last 12 h'), 'down 40% from the 12 h before');
  assert.equal(trendText(102, 100, 'last 1 h'), 'same as the hour before');
  assert.equal(trendText(0, 0, 'last 1 h'), 'same as the hour before');
  assert.equal(trendText(4, 0, 'last 30 min'), 'up from 0 in the 30 min before');
  assert.equal(trendText(0, 8, 'last 1 h'), 'down 100% from the hour before');
});

test('resource names in messages', () => {
  const names = new Set(['sql-orders-prod', 'kv-orders-prod']);
  const has = (n: string) => names.has(n);
  assert.equal(mentionedName("SqlException: Cannot open server 'sql-orders-prod' requested", has), 'sql-orders-prod');
  assert.equal(mentionedName('connect to SQL-ORDERS-PROD.database.windows.net failed', has), 'sql-orders-prod');
  assert.equal(mentionedName('Forbidden: kv-orders-prod/secrets/x', has), 'kv-orders-prod');
  assert.equal(mentionedName('500 POST /api/charge', has), undefined);
});
