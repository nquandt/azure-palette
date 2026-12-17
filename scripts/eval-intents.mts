// Measures the local model on test/fixtures/intents.json (or the file in the second argument), against the grammar only.
// Usage: node scripts/eval-intents.mts <modelFolder> [fixtures.json] [--min=N]
// --min=N: exit with code 1 if fewer than N sentences are right, or if any sentence gives a wrong action (CI).
// <folder> contains the model files (config.json, tokenizer.json, tokenizer_config.json,
// onnx/model_quantized.onnx). Use it to tune VERB_EXAMPLES, MIN_SCORE and MIN_MARGIN.
import { env, pipeline } from '@huggingface/transformers';
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseIntent } from '../src/palette/intent.ts';
import { VerbClassifier, indexWords, semanticIntent, splitQuery } from '../src/palette/semantic.ts';

const dir = resolve(process.argv[2] ?? '');
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = `${dirname(dir)}/`;
const ext = await pipeline('feature-extraction', basename(dir), { dtype: 'q8' });
const c = new VerbClassifier(async (texts) => {
  const o = await ext(texts, { pooling: 'mean', normalize: true });
  const d = o.dims[1] as number;
  return texts.map((_, i) => (o.data as Float32Array).slice(i * d, (i + 1) * d));
});

// The index words of the sample sentences (a small fake index).
const vocab = new Set<string>();
indexWords(['payments-api', 'checkout', 'orders-worker', 'inventory-api', 'gateway', 'identity-api', 'billing', 'notify-worker', 'catalog', 'search-api', 'kv', 'rg', 'st', 'sql', 'reports', 'storage', 'westeurope', 'databases', 'key vault', 'container apps', 'service bus namespaces', 'app insights', 'subscription', 'group', 'server', 'managed identity', 'prod', 'dev', 'test'], vocab);
const args = process.argv.slice(3);
const minArg = args.find((a) => a.startsWith('--min='));
const fixtures = args.find((a) => !a.startsWith('--'));
const file = fixtures ? resolve(fixtures) : new URL('../test/fixtures/intents.json', import.meta.url);
const cases = JSON.parse(readFileSync(file, 'utf8')) as Array<[string, string]>;

let gram = 0, both = 0, wrong = 0;
for (const [q, want] of cases) {
  const g = parseIntent(q);
  const gv = g ? (g.errors ? 'errors' : g.verb) : 'search';
  if (gv === want) gram++;
  let got = gv;
  if (!g) {
    const { resource, rest } = splitQuery(q, (w) => vocab.has(w));
    const s = rest.trim() ? await c.classify(rest.toLowerCase()) : undefined;
    const i = s ? semanticIntent(q, resource, s) : null;
    got = i ? (i.errors ? 'errors' : i.verb) : 'search';
    if (got !== want) console.log(`miss  want ${want.padEnd(8)} got ${got.padEnd(8)} ${s ? `${s.verb} ${s.score.toFixed(2)}/${s.margin.toFixed(2)}` : ''}  ${q}`);
  }
  if (got === want) both++;
  else if (got !== 'search') wrong++;
}
console.log(`grammar only: ${gram}/${cases.length}   grammar + model: ${both}/${cases.length}   wrong actions: ${wrong}`);
if (minArg) {
  const min = Number(minArg.slice(6));
  if (both < min || wrong > 0) {
    console.error(`FAIL: need at least ${min} right and 0 wrong actions.`);
    process.exit(1);
  }
}
