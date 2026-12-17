// Generated tenants in many naming styles (test/fixtures/tenant-gen.ts). Floors that
// must hold: a change that makes search or cards worse in some tenant shape fails here.
// The full table: node scripts/eval-tenants.mts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STYLES, generateTenant, type NamingStyle } from './fixtures/tenant-gen.ts';
import { evalTenant, type StyleScore } from './fixtures/tenant-eval.ts';

const scores = new Map<NamingStyle, StyleScore>();
for (const style of STYLES) {
  for (const tagged of [0, 0.8]) {
    const t = generateTenant({ seed: 11 + STYLES.indexOf(style), style, workloads: 12, tagged });
    for (const [st, s] of evalTenant(t)) {
      const prev = scores.get(st);
      scores.set(st, prev ? { ...s, find: prev.find + s.find, hit1: prev.hit1 + s.hit1, hit5: prev.hit5 + s.hit5, act: prev.act + s.act, actRight: prev.actRight + s.actRight, actNone: prev.actNone + s.actNone, actWrong: prev.actWrong + s.actWrong, actInRows: prev.actInRows + s.actInRows, wrongSamples: [...prev.wrongSamples, ...s.wrongSamples] } : s);
    }
  }
}
const rate = (n: number, d: number) => (d ? n / d : 1);

test('tenants: no Act card for a wrong resource, in any naming style', () => {
  const wrong = [...scores.values()].flatMap((s) => s.wrongSamples);
  assert.deepEqual(wrong, []);
});

test('tenants: a user finds the resource in the top 5', () => {
  // Floors a little under the measured values (100% for all styles with a name pattern).
  const floor: Record<NamingStyle, number> = { caf: 0.98, reverse: 0.98, team: 0.98, camel: 0.98, legacy: 0.97, random: 0.75 };
  for (const [style, s] of scores) assert.ok(rate(s.hit5, s.find) >= floor[style], `${style}: hit@5 ${rate(s.hit5, s.find).toFixed(2)}`);
});

test('tenants: the Act card opens for clear names', () => {
  const floor: Partial<Record<NamingStyle, number>> = { caf: 0.9, reverse: 0.85, team: 0.85, camel: 0.85 };
  for (const [style, s] of scores) {
    const f = floor[style];
    if (f !== undefined) assert.ok(rate(s.actRight, s.act) >= f, `${style}: card right ${rate(s.actRight, s.act).toFixed(2)}`);
  }
});
