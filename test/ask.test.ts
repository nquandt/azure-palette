import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkArgQuery, compactResult, looksLikeQuestion, parseAnswer, parseInline, planTool, resourceWords } from '../src/palette/surfaces/ask/logic.ts';

const SUB = '11111111-1111-1111-1111-111111111111';
const subs = { [SUB]: 'Contoso Production' };
const RG = `/subscriptions/${SUB}/resourceGroups/rg-orders-prod`;

test('question detector', () => {
  assert.equal(looksLikeQuestion("why can't sam deploy to orders prod?"), true);
  assert.equal(looksLikeQuestion("why can't sam deploy to orders prod"), true);
  assert.equal(looksLikeQuestion('who changed kv orders prod'), true);
  assert.equal(looksLikeQuestion('is orders prod healthy?'), true);
  assert.equal(looksLikeQuestion('orders prod?'), true);
  // Normal searches and the help view stay quiet.
  assert.equal(looksLikeQuestion('?'), false);
  assert.equal(looksLikeQuestion('? keys'), false);
  assert.equal(looksLikeQuestion('>restart'), false);
  assert.equal(looksLikeQuestion('orders prod'), false);
  assert.equal(looksLikeQuestion('ca orders api prod'), false);
  assert.equal(looksLikeQuestion('errors payments api'), false);
  assert.equal(looksLikeQuestion('why orders'), false);
  assert.equal(looksLikeQuestion('a?'), false);
  assert.equal(looksLikeQuestion('which'), false);
});

test('resource words drop question words', () => {
  assert.deepEqual(resourceWords("why can't sam deploy to orders prod?"), ['sam', 'orders', 'prod']);
});

test('tool arguments: scope must be in a subscription of the index', () => {
  const p = planTool('get_role_assignments', JSON.stringify({ scope: RG }), subs);
  assert.equal(p.kind, 'arm');
  assert.ok(p.kind === 'arm' && p.url.startsWith(`https://management.azure.com${RG}/providers/Microsoft.Authorization/roleAssignments?`));
  assert.equal(p.label, 'Role assignments · rg-orders-prod');
  assert.throws(() => planTool('get_role_assignments', { scope: '/subscriptions/99999999-1111-1111-1111-111111111111/resourceGroups/x' }, subs), /not in a subscription/);
  assert.throws(() => planTool('get_role_assignments', { scope: 'https://evil.example/x' }, subs), /Not an ARM ID/);
  assert.throws(() => planTool('get_role_assignments', { scope: `${RG}/../../x` }, subs), /Not an ARM ID/);
  assert.throws(() => planTool('get_role_assignments', { scope: `${RG}?api-version=1&x=y` }, subs), /Not an ARM ID/);
  assert.throws(() => planTool('get_role_assignments', "{'bad json", subs), /not JSON/);
});

test('tools: only reads, unknown tools fail', () => {
  assert.throws(() => planTool('delete_resource', { id: RG }, subs), /Unknown tool/);
  assert.throws(() => planTool('create_role_assignment', { scope: RG }, subs), /Unknown tool/);
  const a = planTool('get_activity_log', { scope: RG, hours: 1 }, subs, Date.UTC(2026, 0, 1, 12));
  assert.ok(a.kind === 'arm');
  assert.match(decodeURIComponent(a.url), /eventTimestamp ge '2026-01-01T11:00:00.000Z'.*resourceGroupName eq 'rg-orders-prod'/);
  assert.equal(a.label, 'Activity log · rg-orders-prod · 1 h');
  // Hours are clamped.
  assert.match(planTool('get_activity_log', { scope: RG, hours: 99999 }, subs).label, /168 h/);
  assert.throws(() => planTool('get_resource', { id: `${RG}/providers/Microsoft.KeyVault/vaults/kv-o'rders` }, subs));
  const r = planTool('get_resource', { id: `${RG}/providers/Microsoft.KeyVault/vaults/kv-orders` }, subs);
  assert.ok(r.kind === 'arg');
});

test('resource graph: plain read queries only', () => {
  assert.equal(checkArgQuery("resources | where name =~ 'x' | project id"), "resources | where name =~ 'x' | project id");
  assert.throws(() => checkArgQuery('.drop table resources'));
  assert.throws(() => checkArgQuery("resources | take 1; .set-or-append x <| resources"));
  assert.throws(() => checkArgQuery('print 1'));
  assert.throws(() => checkArgQuery(''));
});

test('results are made small', () => {
  const value = Array.from({ length: 100 }, (_, i) => ({ properties: { roleDefinitionId: '/x/roleDefinitions/acdd72a7-3385-48ef-bd42-f606fba81ae7', principalId: `p${i}`, principalType: 'User', scope: RG } }));
  const out = JSON.parse(compactResult({ value })) as { count: number; items: Array<{ role: string }>; note: string };
  assert.equal(out.count, 100);
  assert.ok(out.items.length >= 10 && out.items.length <= 40);
  assert.match(out.note, /Only the first/);
  assert.equal(out.items[0]!.role, 'Reader');
  assert.ok(compactResult({ big: 'x'.repeat(20000) }, 1000).length < 1100);
});

const known = (id: string) => (id.toLowerCase() === RG.toLowerCase() ? RG : undefined);

test('answer parser: JSON, fenced JSON, plain text', () => {
  const j = parseAnswer(
    JSON.stringify({
      answer: 'Sam has **Reader**.',
      steps: ['Give Contributor', ''],
      actions: [
        { type: 'open', id: RG, page: 'iam', label: 'IAM' },
        { type: 'open', id: '/subscriptions/x/resourceGroups/evil', label: 'evil' },
        { type: 'run', text: 'az group delete' },
        { type: 'copy', text: 'az role assignment create', label: 'Copy' },
        { type: 'open', id: RG, page: 'javascript:alert(1)' },
      ],
    }),
    known,
  );
  assert.equal(j.answer, 'Sam has **Reader**.');
  assert.deepEqual(j.steps, ['Give Contributor']);
  assert.deepEqual(j.actions, [
    { type: 'open', id: RG, page: 'iam', label: 'IAM' },
    { type: 'copy', text: 'az role assignment create', label: 'Copy' },
    { type: 'open', id: RG, page: 'overview', label: 'Open' },
  ]);
  const f = parseAnswer('Here it is:\n```json\n{"answer":"ok","steps":["a"]}\n```', known);
  assert.equal(f.answer, 'ok');
  assert.deepEqual(f.steps, ['a']);
  const p = parseAnswer('Sam lacks access.\n\nTo fix:\n1. Add Contributor.\n2. Deploy again.', known);
  assert.equal(p.answer, 'Sam lacks access.');
  assert.deepEqual(p.steps, ['Add Contributor.', 'Deploy again.']);
  assert.deepEqual(parseAnswer(null, known), { answer: '', steps: [], actions: [] });
});

test('markdown-lite: bold and code only, HTML stays text', () => {
  assert.deepEqual(parseInline('a **b** `c` d'), [{ text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', code: true }, { text: ' d' }]);
  const evil = 'Name `<img src=x onerror=alert(1)>` and <script>x</script> **<b>y</b>**';
  const parts = parseInline(evil);
  assert.equal(parts.map((p) => p.text).join(''), 'Name <img src=x onerror=alert(1)> and <script>x</script> <b>y</b>');
  assert.equal(parts[1]!.code, true);
  assert.equal(parts[1]!.text, '<img src=x onerror=alert(1)>');
});

test('inline renderer makes text nodes (no HTML parsing)', async () => {
  // A small fake DOM: it records what the renderer makes.
  type FakeNode = { tag?: string; text?: string; children: FakeNode[]; attrs: Record<string, string> };
  const doc = {
    createElement: (tag: string) => {
      const n: FakeNode & { setAttribute(k: string, v: string): void; append(c: unknown): void } = {
        tag,
        children: [],
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        append(c) {
          this.children.push(typeof c === 'string' ? { text: c, children: [], attrs: {} } : (c as FakeNode));
        },
      };
      Object.defineProperty(n, 'innerHTML', { set: () => assert.fail('innerHTML used') });
      return n;
    },
    createTextNode: (text: string) => ({ text, children: [], attrs: {} }),
  };
  (globalThis as { document?: unknown }).document = doc;
  const { inline } = await import('../src/palette/surfaces/ask.ts');
  const nodes = inline(parseInline('`<img src=x onerror=alert(1)>` ok')) as unknown as FakeNode[];
  assert.equal(nodes[0]!.tag, 'code');
  assert.equal(nodes[0]!.children[0]!.text, '<img src=x onerror=alert(1)>');
  assert.equal(nodes[1]!.text, ' ok');
  delete (globalThis as { document?: unknown }).document;
});
