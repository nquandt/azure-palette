/**
 * Is the palette helpful in tenants that look different from ours? This script
 * generates fake tenants (test/fixtures/tenant-gen.ts) in each naming style and
 * asks the questions a user asks, without the real names:
 *
 *   find:  "payments vault prod"            → where is the right resource in the results?
 *   act:   "restart payments postgres prod" → right card, no card, or a WRONG resource?
 *
 * Usage: node scripts/eval-tenants.mts [seeds=3] [workloads=20]
 */
import { performance } from 'node:perf_hooks';
import { toSearchItem } from '../src/palette/model.ts';
import { Searcher, parseQuery } from '../src/palette/search.ts';
import { STYLES, generateTenant, userTypeWord, type NamingStyle } from '../test/fixtures/tenant-gen.ts';
import { evalTenant, type StyleScore } from '../test/fixtures/tenant-eval.ts';

function add(a: StyleScore, b: StyleScore): StyleScore {
  return {
    find: a.find + b.find, hit1: a.hit1 + b.hit1, hit5: a.hit5 + b.hit5, act: a.act + b.act, actRight: a.actRight + b.actRight,
    actNone: a.actNone + b.actNone, actWrong: a.actWrong + b.actWrong, actInRows: a.actInRows + b.actInRows,
    wrongSamples: [...a.wrongSamples, ...b.wrongSamples].slice(0, 4), missSamples: [...a.missSamples, ...b.missSamples].slice(0, 4),
  };
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '-');

{
  const seeds = Number(process.argv[2] ?? 3);
  const workloads = Number(process.argv[3] ?? 20);
  const total = new Map<string, StyleScore>();
  for (const style of [...STYLES, 'mixed'] as const) {
    for (let seed = 1; seed <= seeds; seed++) {
      for (const tagged of [0, 0.8]) {
        const t = generateTenant({ seed: seed * 101 + STYLES.indexOf(style as NamingStyle), style, workloads, tagged });
        for (const [st, sc] of evalTenant(t)) {
          const key = `${style === 'mixed' ? `mixed:${st}` : st} ${tagged ? 'tagged' : 'untagged'}`;
          total.set(key, total.has(key) ? add(total.get(key)!, sc) : sc);
        }
      }
    }
  }
  const rowsOut = [...total.entries()].filter(([k]) => !k.startsWith('mixed:')).map(([k, s]) => ({
    tenant: k, finds: s.find, 'hit@1': pct(s.hit1, s.find), 'hit@5': pct(s.hit5, s.find),
    acts: s.act, 'card right': pct(s.actRight, s.act), 'no card': pct(s.actNone, s.act), 'card WRONG': pct(s.actWrong, s.act), 'in rows': pct(s.actInRows, s.act),
  }));
  console.table(rowsOut);
  for (const [k, s] of total) {
    if (k.startsWith('mixed:')) continue;
    if (s.missSamples.length) console.log(`\n${k} misses:\n  ` + s.missSamples.join('\n  '));
    if (s.wrongSamples.length) console.log(`${k} WRONG cards:\n  ` + s.wrongSamples.join('\n  '));
  }
  // Speed in a large mixed tenant.
  const big = generateTenant({ seed: 7, style: 'mixed', workloads: 1500, tagged: 0.5 });
  const items = big.rows.map((r) => toSearchItem(r, big.subs));
  const s = new Searcher();
  s.setItems(items);
  const qs = big.truth.slice(0, 300).map((tr) => `${tr.workload} ${userTypeWord(tr.type)} ${tr.envWord}`);
  const times = qs.map((q) => { const t0 = performance.now(); s.search(parseQuery(q), 50); return performance.now() - t0; }).sort((a, b) => a - b);
  console.log(`\nLarge mixed tenant: ${items.length} resources. Search median ${times[150]!.toFixed(1)} ms, p95 ${times[285]!.toFixed(1)} ms.`);
}
