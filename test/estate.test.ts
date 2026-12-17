// Breadth: the palette must work for the common resource types, not only for a few.
// The estate is in test/fixtures/estate.ts. Add a type there to cover it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import { toSearchItem } from '../src/palette/model.ts';
import { Searcher, parseQuery } from '../src/palette/search.ts';
import { PROVIDERS } from '../src/palette/surfaces/index.ts';
import { routeText } from '../src/palette/surfaces/route.ts';
import { CATALOG } from '../src/palette/surfaces/act/catalog.ts';
import type { SurfaceContext } from '../src/palette/surfaces/types.ts';
import { ESTATE, estateName, estateRows } from './fixtures/estate.ts';

const P = '11111111-1111-1111-1111-111111111111';
const D = '22222222-2222-2222-2222-222222222222';
const subs = { [P]: 'Contoso Production', [D]: 'Contoso Dev/Test' };
const rows = estateRows({ prod: P, dev: D });
const items = rows.map((r) => toSearchItem(r, subs));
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
  subscriptions: subs,
  refresh: noop,
  toast: noop,
  back: noop,
  close: noop,
  focusInput: noop,
  setInput: noop,
} satisfies SurfaceContext;

const prodName = (t: (typeof ESTATE)[number]) => estateName(t, 'prod');
const words = (name: string) => name.replace(/[-_./]+/g, ' ').trim();

test('estate: each type has its own label', () => {
  const wrong = ESTATE.map((t) => {
    const it = items.find((i) => i.name === prodName(t) && i.typeL === t.type.toLowerCase());
    return it?.typeLabel === t.label ? null : `${t.type} (${t.kind ?? ''}): ${it?.typeLabel} (want ${t.label})`;
  }).filter(Boolean);
  assert.deepEqual(wrong, []);
});

test('estate: the name words find each resource first', () => {
  const wrong = ESTATE.map((t) => {
    const q = t.shared ? words(t.shared) : t.child ? words(prodName(t)) : `${t.prefix} ${t.workload.replace(/-/g, ' ')} prod`;
    const got = search(q)[0];
    return got?.name === prodName(t) && got.typeL === t.type.toLowerCase() ? null : `${q} → ${got?.name} (${got?.typeLabel})`;
  }).filter(Boolean);
  assert.deepEqual(wrong, []);
});

test('estate: a word for the type finds it first ("postgres ledger prod")', () => {
  const wrong = ESTATE.filter((t) => t.say && !t.shared && !t.child).map((t) => {
    const q = `${t.say} ${t.workload.replace(/-/g, ' ')} prod`;
    const got = search(q)[0];
    return got?.typeL === t.type.toLowerCase() && got.name === prodName(t) ? null : `${q} → ${got?.name} (${got?.typeLabel})`;
  }).filter(Boolean);
  assert.deepEqual(wrong, []);
});

test('estate: each type with actions opens the Act card', () => {
  const wrong: string[] = [];
  for (const t of ESTATE) {
    for (const verb of t.acts ?? []) {
      const q = `${verb} ${words(prodName(t))}`;
      const got = routeText(q, ctx, PROVIDERS);
      if (got !== 'act') wrong.push(`${q} → ${got}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('estate: a type without the action never opens an Act card for another resource', () => {
  const wrong: string[] = [];
  for (const t of ESTATE) {
    for (const verb of ['restart', 'stop'] as const) {
      if (t.acts?.includes(verb)) continue;
      const q = `${verb} ${words(prodName(t))}`;
      const got = routeText(q, ctx, PROVIDERS);
      if (got === 'act') wrong.push(q);
    }
  }
  assert.deepEqual(wrong, []);
});

test('estate: the catalog is consistent', () => {
  const seen = new Set<string>();
  for (const a of CATALOG) {
    const key = `${a.type} ${a.verb}`;
    assert.ok(!seen.has(key), `two rows for ${key}`);
    seen.add(key);
    assert.match(a.apiVersion, /^\d{4}-\d{2}-\d{2}(-preview)?$/, key);
    assert.ok(a.permission.toLowerCase().startsWith(a.type + '/'), `${key}: permission ${a.permission}`);
    assert.ok(a.permission.endsWith('/action'), key);
    assert.equal(a.type, a.type.toLowerCase(), key);
  }
  // Each type in the estate that says it has an action has a catalog row.
  for (const t of ESTATE) for (const v of t.acts ?? []) assert.ok(seen.has(`${t.type.toLowerCase()} ${v}`), `${t.type} ${v}`);
});
