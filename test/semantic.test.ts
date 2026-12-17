import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VERB_EXAMPLES, type VerbScore, VerbClassifier, indexWords, isSure, missReport, semanticIntent, splitQuery } from '../src/palette/semantic.ts';

const vocab = new Set<string>();
indexWords(['ca-payments-api-prod', 'rg-payments-prod', 'Container App', 'westeurope'], vocab);
const inIndex = (w: string) => vocab.has(w);

test('indexWords adds names and their parts', () => {
  for (const w of ['ca-payments-api-prod', 'payments', 'api', 'prod', 'rg', 'container app', 'container', 'westeurope']) assert.ok(vocab.has(w), w);
  assert.ok(!vocab.has('c'));
});

test('splitQuery keeps index words for the search and the rest for the model', () => {
  const r = splitQuery('Why is the payments API in prod crashing?', inIndex);
  assert.deepEqual(r.resource, ['payments', 'api', 'prod']);
  assert.equal(r.rest, 'Why is the in crashing?');
  // Small words are never resource words, also if a name has them.
  assert.deepEqual(splitQuery('is it up', () => true).resource, ['up']);
});

test('semanticIntent needs a sure answer, an action and resource words', () => {
  const sure = { verb: 'errors' as const, score: 0.6, margin: 0.2 };
  const i = semanticIntent('why is payments prod crashing since 2h', ['payments', 'prod'], sure);
  assert.deepEqual(i, { verb: 'logs', errors: true, timespan: 'PT2H', timeLabel: 'last 2 h', timeGiven: true, rest: 'payments prod' });
  assert.equal(semanticIntent('x', ['payments'], { verb: 'iam', score: 0.3, margin: 0.2 }), null, 'low score');
  assert.equal(semanticIntent('x', ['payments'], { verb: 'iam', score: 0.6, margin: 0.001 }), null, 'two verbs are near');
  assert.equal(semanticIntent('x', ['payments'], { verb: 'search', score: 0.9, margin: 0.5 }), null, 'a search');
  assert.equal(semanticIntent('x', [], sure), null, 'no resource');
  assert.equal(semanticIntent('who has access to it', ['kv'], { verb: 'iam', score: 0.7, margin: 0.3 })?.verb, 'iam');
  assert.equal(semanticIntent('give me the id', ['kv'], { verb: 'copy-id', score: 0.7, margin: 0.3 })?.verb, 'copy-id');
});

test('VerbClassifier picks the nearest example', async () => {
  // A fake model: one dimension for each verb, from a key word.
  const verbs = Object.keys(VERB_EXAMPLES);
  const embed = async (texts: string[]) =>
    texts.map((t) => {
      const v = new Float32Array(verbs.length);
      const i = verbs.findIndex((verb) => VERB_EXAMPLES[verb as keyof typeof VERB_EXAMPLES].includes(t));
      v[i >= 0 ? i : t.includes('crash') ? verbs.indexOf('errors') : verbs.indexOf('search')] = 1;
      return v;
    });
  const c = new VerbClassifier(embed);
  const r = await c.classify('it keeps on crashing');
  assert.equal(r.verb, 'errors');
  assert.equal(r.score, 1);
  assert.equal(r.margin, 1);
});

test('missReport removes resource words', () => {
  const vocab = new Set(['payments', 'prod']);
  const r = missReport('who scaled down payments prod api-v2 yesterday', (w) => vocab.has(w), 'local');
  assert.match(r, /^### Phrase\nwho scaled down <name> <name> <name> yesterday\n/);
  assert.ok(isSure({ verb: 'iam', score: 0.7, margin: 0.1 } as VerbScore));
  assert.ok(!isSure({ verb: 'iam', score: 0.5, margin: 0.1 } as VerbScore));
});
