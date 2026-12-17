// Measures WaterSheep (samratduttaofficial/WaterSheep, ModernBERT-base + decision head) on our fixtures.
// It does not use their code: the input format is re-implemented here from their published description
//   [CLS] "<tag> <question>" [SEP] ([MASK] option)* [SEP] text [SEP]
// and the logit at each [MASK] position is the score of that option (softmax with the "choice"/"binary" temperature).
// Usage: node scripts/eval-watersheep.mts <modelFolder> [bench|intents|cards|fields|all]
// <modelFolder> contains watersheep.json, tokenizer/tokenizer.json, tokenizer/tokenizer_config.json,
// onnx/model_quantized.onnx (158 MB). Runs ONNX Runtime Web (WASM, 1 thread), like the extension.
import * as ort from 'onnxruntime-web';
import { AutoTokenizer, env } from '@huggingface/transformers';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseIntent } from '../src/palette/intent.ts';

const dir = resolve(process.argv[2] ?? '');
const mode = process.argv[3] ?? 'all';
const mb = () => Math.round(process.memoryUsage().rss / 1048576);

const meta = JSON.parse(readFileSync(`${dir}/watersheep.json`, 'utf8'));
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = `${dir}/`;
ort.env.wasm.numThreads = Number(process.env.THREADS ?? 1);
ort.env.wasm.proxy = false;

const rss0 = mb();
let t0 = performance.now();
const tok = await AutoTokenizer.from_pretrained('tokenizer');
const session = await ort.InferenceSession.create(readFileSync(`${dir}/onnx/model_quantized.onnx`), {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
});
const loadMs = performance.now() - t0;
const rss1 = mb();
console.log(`load ${loadMs.toFixed(0)} ms, RSS ${rss0} -> ${rss1} MB; inputs ${session.inputNames.join(',')} outputs ${session.outputNames.join(',')}`);

const id = (t: string) => tok.model.tokens_to_ids.get(t) as number;
const CLS = id('[CLS]'), SEP = id('[SEP]'), MASK = id('[MASK]');
const enc = (s: string): number[] => (s ? tok.encode(s, { add_special_tokens: false }) : []);
const TAG = { binary: '[yes/no]', choice: '[choose]' } as const;
type Kind = keyof typeof TAG;

async function decide(text: string, question: string, options: string[], kind: Kind = 'choice'): Promise<number[]> {
  if (options.length > meta.max_options) throw new Error('more than 10 options: not implemented here');
  const q = enc(`${TAG[kind]} ${question}`).slice(0, meta.max_question_tokens);
  const ids = [CLS, ...q, SEP], pos: number[] = [];
  for (const o of options) {
    pos.push(ids.length);
    ids.push(MASK, ...enc(o).slice(0, meta.max_option_tokens));
  }
  ids.push(SEP, ...enc(text).slice(0, meta.max_len - ids.length - 2), SEP);
  const i64 = (a: number[]) => BigInt64Array.from(a, (x) => BigInt(x));
  const out = await session.run({
    input_ids: new ort.Tensor('int64', i64(ids), [1, ids.length]),
    attention_mask: new ort.Tensor('int64', new BigInt64Array(ids.length).fill(1n), [1, ids.length]),
    option_positions: new ort.Tensor('int64', i64(pos), [1, pos.length]),
    option_mask: new ort.Tensor('int64', new BigInt64Array(pos.length).fill(1n), [1, pos.length]),
  });
  const z = Array.from(out.logits.data as Float32Array).map((v) => v / (meta.temperatures[kind] ?? 1));
  const m = Math.max(...z), e = z.map((v) => Math.exp(v - m)), s = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / s);
}
const top = (p: number[]) => p.reduce((b, v, i) => (v > p[b] ? i : b), 0);
const pct = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];

// ---------- speed ----------
async function bench() {
  const opts = ['look at errors', 'read logs', 'check access', 'see recent changes', 'tags', 'locks', 'copy the id', 'open it'];
  const texts = ['payments api returns 503', 'who can access kv billing prod', 'restart orders api prod', 'tags on st payments', 'what changed on kv identity this week'];
  for (const [name, fn] of [
    ['choice, 8 options', (t: string) => decide(t, 'What does the user want to do?', opts)],
    ['yes/no', (t: string) => decide(t, 'Does the user want to restart a resource?', ['yes', 'no'], 'binary')],
  ] as const) {
    for (let i = 0; i < 3; i++) await fn(texts[i]);
    const ms: number[] = [];
    for (let i = 0; i < 40; i++) {
      t0 = performance.now();
      await fn(texts[i % texts.length]);
      ms.push(performance.now() - t0);
    }
    console.log(`${name}: median ${pct(ms, 0.5).toFixed(0)} ms, p95 ${pct(ms, 0.95).toFixed(0)} ms, RSS ${mb()} MB`);
  }
}

// ---------- intents ----------
type Wording = { q: string; labels: Record<string, string> };
const VERBS: Wording[] = [
  {
    q: 'What does the user want to do with the Azure resource?',
    labels: {
      errors: 'find errors or failures', logs: 'read the log output', iam: 'check or change who has access',
      activity: 'see who changed what', tags: 'see or set tags', locks: 'lock it against deletion',
      'copy-id': 'copy the resource id', open: 'open the resource', search: 'just search for a resource',
    },
  },
  {
    q: 'Which action fits the request?',
    labels: {
      errors: 'errors, failures, exceptions, health', logs: 'logs, console output', iam: 'access, permissions, roles',
      activity: 'activity log, recent changes, who did it', tags: 'tags, owner, cost center', locks: 'locks, protect from deletion',
      'copy-id': 'resource id', open: 'open, go to', search: 'none, just a resource name',
    },
  },
  {
    q: 'Which Azure portal page does the user need?',
    labels: {
      errors: 'Failures and exceptions', logs: 'Log stream', iam: 'Access control (IAM)', activity: 'Activity log',
      tags: 'Tags', locks: 'Locks', 'copy-id': 'Properties: resource ID', open: 'Overview', search: 'Search results',
    },
  },
];

async function intents(bar: number[]) {
  const sets = { main: 'test/fixtures/intents.json', holdout: 'test/fixtures/intents-holdout.json' };
  const cal: Array<{ p: number; ok: boolean; set: string; w: number }> = [];
  for (const [wi, w] of VERBS.entries()) {
    const keys = Object.keys(w.labels), opts = keys.map((k) => w.labels[k]);
    for (const [set, file] of Object.entries(sets)) {
      const cases = JSON.parse(readFileSync(file, 'utf8')) as Array<[string, string]>;
      const res = cases.map(() => ({ verb: '', p: 0 }));
      for (const [i, [text]] of cases.entries()) {
        const p = await decide(text, w.q, opts);
        const k = top(p);
        res[i] = { verb: keys[k], p: p[k] };
        cal.push({ p: p[k], ok: keys[k] === cases[i][1], set, w: wi });
      }
      for (const b of bar) {
        // alone: the model on every phrase. +grammar: the model only where the grammar finds nothing (like today).
        for (const withGrammar of [false, true]) {
          let right = 0, wrong = 0, unsure = 0;
          const misses: string[] = [];
          for (const [i, [text, want]] of cases.entries()) {
            const g = withGrammar ? parseIntent(text) : null;
            let got = g ? (g.errors ? 'errors' : g.verb) : res[i].p >= b ? res[i].verb : 'search';
            if (got === want) right++;
            else if (got === 'search') { unsure++; misses.push(`  unsure want ${want} (${res[i].verb} ${res[i].p.toFixed(2)}): ${text}`); }
            else { wrong++; misses.push(`  WRONG  want ${want} got ${got} ${res[i].p.toFixed(2)}: ${text}`); }
          }
          console.log(`intents w${wi} ${set.padEnd(7)} bar ${b} ${withGrammar ? '+grammar' : 'alone   '}: right ${right}/${cases.length} wrong ${wrong} unsure ${unsure}`);
          if (process.env.VERBOSE && b === bar[0] && !withGrammar) console.log(misses.join('\n'));
        }
      }
    }
  }
  return cal;
}

// ---------- cards ----------
const CARDS: Wording[] = [
  {
    q: 'What does the user want to do in the Azure portal?',
    labels: {
      act: 'restart, start or stop a resource', form: 'create a new resource', query: 'find or count resources with filters',
      logs: 'look at logs or errors', iam: 'check who has access', null: 'just search for a resource by name',
    },
  },
  {
    q: 'Which card should open?',
    labels: {
      act: 'run an action: restart, start, stop', form: 'a form to create a new resource', query: 'a query: list, count or filter resources',
      logs: 'logs and errors', iam: 'access and roles', null: 'no card, just chat or search',
    },
  },
];

async function cards(bar: number[]) {
  const cases = (JSON.parse(readFileSync('test/fixtures/cards.json', 'utf8')) as { cards: Array<[string, string | null]> }).cards;
  const cal: Array<{ p: number; ok: boolean; w: number }> = [];
  for (const [wi, w] of CARDS.entries()) {
    const keys = Object.keys(w.labels), opts = keys.map((k) => w.labels[k]);
    const res: Array<{ k: string; p: number }> = [];
    for (const [text] of cases) {
      const p = await decide(text, w.q, opts);
      res.push({ k: keys[top(p)], p: p[top(p)] });
    }
    for (const b of bar) {
      // strict: logs/iam count as "no card" (they are not cards today); intent: logs/iam right when the text is about them.
      let right = 0, wrong = 0, unsure = 0;
      const lines: string[] = [];
      for (const [i, [text, want]] of cases.entries()) {
        const r = res[i];
        const got = r.p >= b && ['act', 'form', 'query'].includes(r.k) ? r.k : null;
        if (got === want) right++;
        else if (got === null) unsure++;
        else wrong++;
        if (b === bar[0]) cal.push({ p: r.p, ok: got === want, w: wi });
        lines.push(`  ${got === want ? 'ok   ' : got === null ? 'unsure' : 'WRONG '} want ${String(want).padEnd(5)} top ${r.k.padEnd(5)} ${r.p.toFixed(2)}  ${text}`);
      }
      console.log(`cards w${wi} bar ${b}: right ${right}/${cases.length} wrong ${wrong} unsure ${unsure}`);
      if (process.env.VERBOSE && b === bar[0]) console.log(lines.join('\n'));
    }
  }
  return cal;
}

// ---------- field filling ----------
async function fields() {
  const qs: Array<[string, string, string[], string]> = [
    ['restart orders api prod', 'Which environment?', ['prod', 'dev', 'test', 'not said'], 'prod'],
    ['restart orders api prod', 'Which action?', ['restart', 'start', 'stop', 'delete'], 'restart'],
    ['bounce the payments api in dev', 'Which environment?', ['prod', 'dev', 'test', 'not said'], 'dev'],
    ['bounce the payments api in dev', 'Which action?', ['restart', 'start', 'stop', 'delete'], 'restart'],
    ['stop app orders web prod', 'Which action?', ['restart', 'start', 'stop', 'delete'], 'stop'],
    ['stop app orders web prod', 'Which environment?', ['prod', 'dev', 'test', 'not said'], 'prod'],
    ['new storage account in orders prod westeurope', 'Which region?', ['westeurope', 'northeurope', 'eastus', 'westus2', 'not said'], 'westeurope'],
    ['new storage account in orders prod westeurope', 'Which resource type?', ['storage account', 'key vault', 'container app', 'sql database', 'not said'], 'storage account'],
    ['new storage account in orders prod westeurope', 'Which environment?', ['prod', 'dev', 'test', 'not said'], 'prod'],
    ['create a key vault for payments prod', 'Which resource type?', ['storage account', 'key vault', 'container app', 'sql database', 'not said'], 'key vault'],
    ['create a key vault for payments prod', 'Which region?', ['westeurope', 'northeurope', 'eastus', 'westus2', 'not said'], 'not said'],
    ['create a key vault for payments prod', 'Which team or app?', ['orders', 'payments', 'billing', 'catalog', 'not said'], 'payments'],
    ['new storage account in orders prod westeurope', 'Which team or app?', ['orders', 'payments', 'billing', 'catalog', 'not said'], 'orders'],
    ['start ca-orders-worker-prod', 'Which action?', ['restart', 'start', 'stop', 'delete'], 'start'],
    ['start ca-orders-worker-prod', 'Which environment?', ['prod', 'dev', 'test', 'not said'], 'prod'],
  ];
  let ok = 0;
  for (const [text, q, opts, want] of qs) {
    const p = await decide(text, q, opts);
    const k = top(p);
    if (opts[k] === want) ok++;
    console.log(`  ${opts[k] === want ? 'ok   ' : 'WRONG'} ${q.padEnd(22)} ${opts[k].padEnd(16)} ${p[k].toFixed(2)} (want ${want})  ${text}`);
  }
  console.log(`fields: ${ok}/${qs.length}`);
}

function calibration(name: string, cal: Array<{ p: number; ok: boolean }>) {
  const edges = [0, 0.3, 0.5, 0.7, 0.85, 0.95, 1.01];
  const rows: string[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const b = cal.filter((c) => c.p >= edges[i] && c.p < edges[i + 1]);
    rows.push(`${edges[i].toFixed(2)}-${Math.min(1, edges[i + 1]).toFixed(2)}: right ${b.filter((c) => c.ok).length} wrong ${b.filter((c) => !c.ok).length}`);
  }
  console.log(`calibration ${name}\n  ${rows.join('\n  ')}`);
}

if (mode === 'bench' || mode === 'all') await bench();
if (mode === 'intents' || mode === 'all') {
  const cal = await intents([0, 0.5, 0.7, 0.85]);
  for (const w of VERBS.keys()) calibration(`intents w${w} main`, cal.filter((c) => c.w === w && c.set === 'main'));
}
if (mode === 'cards' || mode === 'all') {
  const cal = await cards([0, 0.5, 0.7, 0.85]);
  for (const w of CARDS.keys()) calibration(`cards w${w}`, cal.filter((c) => c.w === w));
}
if (mode === 'fields' || mode === 'all') await fields();
console.log(`RSS at end ${mb()} MB`);
