// Eval for merge: the shared phrases must open the right live card (test/fixtures/cards.json).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/shared/settings.ts';
import { toSearchItem } from '../src/palette/model.ts';
import { Searcher, parseQuery } from '../src/palette/search.ts';
import { PROVIDERS } from '../src/palette/surfaces/index.ts';
import { type Candidate, pickPreview, routeText } from '../src/palette/surfaces/route.ts';
import type { SurfaceContext, SurfaceProvider } from '../src/palette/surfaces/types.ts';
import type { ResourceTuple } from '../src/shared/types.ts';

const P = '11111111-1111-1111-1111-111111111111';
const D = '22222222-2222-2222-2222-222222222222';
const subs = { [P]: 'Contoso Production', [D]: 'Contoso Dev/Test' };
const T: Record<string, string> = {
  ca: 'microsoft.app/containerapps',
  app: 'microsoft.web/sites',
  kv: 'microsoft.keyvault/vaults',
  st: 'microsoft.storage/storageaccounts',
  rg: 'microsoft.resources/subscriptions/resourcegroups',
};
const rows: ResourceTuple[] = [];
for (const app of ['orders', 'payments']) {
  for (const [env, sub] of [['prod', P], ['dev', D]] as const) {
    const rg = `rg-${app}-${env}`;
    const id = (prov: string, name: string) => `/subscriptions/${sub}/resourceGroups/${rg}/providers/${prov}/${name}`;
    rows.push([`/subscriptions/${sub}/resourceGroups/${rg}`, rg, T.rg!, rg, sub, 'westeurope', '']);
    rows.push([id('Microsoft.App/containerApps', `ca-${app}-api-${env}`), `ca-${app}-api-${env}`, T.ca!, rg, sub, 'westeurope', '']);
    rows.push([id('Microsoft.App/containerApps', `ca-${app}-worker-${env}`), `ca-${app}-worker-${env}`, T.ca!, rg, sub, 'westeurope', '']);
    rows.push([id('Microsoft.Web/sites', `app-${app}-web-${env}`), `app-${app}-web-${env}`, T.app!, rg, sub, 'westeurope', 'app']);
    rows.push([id('Microsoft.KeyVault/vaults', `kv-${app}-${env}`), `kv-${app}-${env}`, T.kv!, rg, sub, 'westeurope', '']);
    rows.push([id('Microsoft.Storage/storageAccounts', `st${app}${env}001`), `st${app}${env}001`, T.st!, rg, sub, 'westeurope', 'StorageV2']);
  }
}
const items = rows.map((r) => toSearchItem(r, subs));
const searcher = new Searcher();
searcher.setItems(items);
const noop = () => {};
const ctx = {
  data: {} as SurfaceContext['data'],
  env: { origin: 'https://portal.azure.com', tenantId: '', open: noop, copy: noop, setQuery: noop, findById: () => undefined } as unknown as SurfaceContext['env'],
  // Ask is on: it must still never open a live card.
  settings: { ...DEFAULT_SETTINGS, askEndpoint: 'https://example.openai.azure.com', askModel: 'm' },
  items,
  search: (q: string, limit = 20) => searcher.search(parseQuery(q), limit).results.map((r) => r.item),
  subscriptions: subs,
  refresh: noop,
  toast: noop,
  back: noop,
  close: noop,
  focusInput: noop,
  setInput: noop,
} satisfies SurfaceContext;

const { cards } = JSON.parse(readFileSync(new URL('./fixtures/cards.json', import.meta.url), 'utf8')) as { cards: Array<[string, string | null]> };

test('cards: each phrase opens its card, or none', () => {
  const wrong = cards.filter(([q, want]) => routeText(q, ctx, PROVIDERS) !== want).map(([q, want]) => `${q} → ${routeText(q, ctx, PROVIDERS)} (want ${want})`);
  assert.deepEqual(wrong, []);
});

test('cards: the bar and the margin decide', () => {
  const p = (id: string, previewAt?: number): SurfaceProvider => ({ id, section: id, previewAt, entries: () => [] });
  const a = p('a');
  const b = p('b');
  const c = (provider: SurfaceProvider, score: number): Candidate => ({ provider, score, entry: { title: provider.id, open: () => { throw new Error('no'); } } });
  assert.equal(pickPreview([c(a, 0.9)])?.provider.id, 'a');
  assert.equal(pickPreview([c(a, 0.8)]), null, 'below the bar');
  assert.equal(pickPreview([c(p('x', 0.7), 0.8)])?.provider.id, 'x', 'the owner sets the bar');
  assert.equal(pickPreview([c(p('ask', 2), 1)]), null, 'never');
  assert.equal(pickPreview([c(a, 0.9), c(b, 0.8)]), null, 'two cards are close: not sure');
  assert.equal(pickPreview([c(a, 0.9), c(a, 0.85)])?.provider.id, 'a', 'rows of the same card do not compete');
  assert.equal(pickPreview([c(a, 0.95), c(b, 0.5)])?.provider.id, 'a');
});

test('cards: the user level lowers the bar', () => {
  const p = (id: string, previewAt?: number): SurfaceProvider => ({ id, section: id, previewAt, entries: () => [] });
  const a = p('a');
  const b = p('b');
  const c = (provider: SurfaceProvider, score: number): Candidate => ({ provider, score, entry: { title: provider.id, open: () => { throw new Error('no'); } } });
  assert.equal(pickPreview([c(a, 0.75)], 'high'), null);
  assert.equal(pickPreview([c(a, 0.75)], 'medium')?.provider.id, 'a');
  assert.equal(pickPreview([c(a, 0.6)], 'medium'), null);
  assert.equal(pickPreview([c(a, 0.6)], 'low')?.provider.id, 'a');
  assert.equal(pickPreview([c(p('ask', 2), 1)], 'low'), null, 'never stays never');
  assert.equal(pickPreview([c(a, 0.9), c(b, 0.82)], 'low')?.provider.id, 'a', 'a smaller margin');
  // On the real providers: "restart orders" (6 targets) is a guess.
  assert.equal(routeText('restart orders', ctx, PROVIDERS, 'high'), null);
  assert.equal(routeText('restart orders', ctx, PROVIDERS, 'low'), 'act');
  assert.equal(routeText('orders api prod', ctx, PROVIDERS, 'low'), null, 'a plain search stays a search');
});
