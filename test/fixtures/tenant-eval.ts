/**
 * The tenant eval: questions a user asks, without the real names, on a generated
 * tenant (tenant-gen.ts). Used by scripts/eval-tenants.mts and test/tenants.test.ts.
 */
import { DEFAULT_SETTINGS } from '../../src/shared/settings.ts';
import { toSearchItem } from '../../src/palette/model.ts';
import { Searcher, parseQuery } from '../../src/palette/search.ts';
import { PROVIDERS } from '../../src/palette/surfaces/index.ts';
import { candidates, pickPreview } from '../../src/palette/surfaces/route.ts';
import type { SurfaceContext } from '../../src/palette/surfaces/types.ts';
import { userTypeWord, type NamingStyle, type Tenant } from './tenant-gen.ts';

export interface StyleScore {
  find: number;
  hit1: number;
  hit5: number;
  act: number;
  actRight: number;
  actNone: number;
  actWrong: number;
  /** The right target is in the Act rows (Tab mode can still reach it). */
  actInRows: number;
  wrongSamples: string[];
  missSamples: string[];
}

export function evalTenant(t: Tenant, sample = 1): Map<NamingStyle, StyleScore> {
  const items = t.rows.map((r) => toSearchItem(r, t.subs));
  const searcher = new Searcher();
  searcher.setItems(items);
  const search = (q: string, limit = 20) => searcher.search(parseQuery(q), limit).results.map((r) => r.item);
  const noop = () => {};
  const ctx = {
    data: {} as SurfaceContext['data'],
    env: { origin: 'https://portal.azure.com', tenantId: '', open: noop, copy: noop, setQuery: noop, findById: () => undefined } as unknown as SurfaceContext['env'],
    settings: DEFAULT_SETTINGS,
    items,
    search,
    subscriptions: t.subs,
    refresh: noop, toast: noop, back: noop, close: noop, focusInput: noop, setInput: noop,
  } satisfies SurfaceContext;

  const out = new Map<NamingStyle, StyleScore>();
  const score = (s: NamingStyle) => {
    let v = out.get(s);
    if (!v) out.set(s, (v = { find: 0, hit1: 0, hit5: 0, act: 0, actRight: 0, actNone: 0, actWrong: 0, actInRows: 0, wrongSamples: [], missSamples: [] }));
    return v;
  };
  t.truth.forEach((tr, i) => {
    if (i % sample) return;
    const s = score(tr.style);
    const word = userTypeWord(tr.type);
    const q = `${tr.workload} ${word} ${tr.envWord}`;
    const res = search(q, 20);
    const rank = res.findIndex((it) => it.id === tr.id);
    s.find++;
    if (rank === 0) s.hit1++;
    if (rank >= 0 && rank < 5) s.hit5++;
    else if (s.missSamples.length < 4) s.missSamples.push(`${q} → ${res[0]?.name ?? '(none)'} (want ${tr.id.split('/').pop()})`);

    const verb = tr.type.acts?.find((v) => v === 'restart' || v === 'stop' || v === 'start');
    if (!verb) return;
    const aq = `${verb} ${q}`;
    const cands = candidates(aq, ctx, PROVIDERS);
    const card = pickPreview(cands);
    s.act++;
    if (cands.some((c) => c.provider.id === 'act' && c.entry.target?.id === tr.id)) s.actInRows++;
    if (!card) s.actNone++;
    else if (card.provider.id === 'act' && card.entry.target?.id === tr.id) s.actRight++;
    else {
      s.actWrong++;
      if (s.wrongSamples.length < 4) s.wrongSamples.push(`${aq} → ${card.provider.id}: ${card.entry.target?.name ?? card.entry.title} (want ${tr.id.split('/').pop()})`);
    }
  });
  return out;
}

