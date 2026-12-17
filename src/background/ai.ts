/**
 * Optional on-device model (the Chrome and Edge built-in Prompt API).
 *
 * The model does not run commands. It only rewrites free text into the palette
 * grammar ("errors payments api prod 24h"); the grammar and the index do the rest.
 * The text stays on the computer. Other browsers report 'unavailable'.
 */
import type { Capabilities } from '../shared/types.ts';

interface LmSession {
  prompt(text: string, opts?: { responseConstraint?: unknown; signal?: AbortSignal }): Promise<string>;
  clone?(): Promise<LmSession>;
  destroy?(): void;
}
interface LmApi {
  availability(opts?: unknown): Promise<string>;
  create(opts?: unknown): Promise<LmSession>;
}

const LANG = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

function api(): LmApi | undefined {
  return (globalThis as unknown as { LanguageModel?: LmApi }).LanguageModel;
}

export async function aiAvailability(): Promise<Capabilities['ai']> {
  const lm = api();
  if (!lm?.availability) return 'unavailable';
  try {
    const a = await lm.availability(LANG);
    return a === 'available' || a === 'downloadable' || a === 'downloading' ? a : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

const SYSTEM = `You turn a request about Azure resources into a short command for a resource search palette.
Reply with JSON only.
verb: one of logs, errors, iam, activity, tags, locks, copy-id, open, search.
- logs: see log lines. errors: see errors, exceptions or failures.
- iam: who has access, role assignments, permissions. activity: who changed what, events, audit.
- copy-id: the resource ID. open: go to the resource. search: anything else.
target: the words that name the resource: app name, environment (prod, dev, test), resource type, resource group.
Use only words from the request. Do not invent names. Leave out the verb and the time words.
time: a duration such as 30m, 1h, 24h or 7d, or an empty string.`;

const EXAMPLES: Array<[string, { verb: string; target: string; time: string }]> = [
  ['why is the payments api in prod throwing so many exceptions since this morning', { verb: 'errors', target: 'payments api prod', time: '12h' }],
  ['who can deploy to the orders resource group in dev', { verb: 'iam', target: 'rg orders dev', time: '' }],
  ['what changed on kv-billing-test this week', { verb: 'activity', target: 'kv-billing-test', time: '7d' }],
  ['container app logs for inventory worker', { verb: 'logs', target: 'inventory worker container app', time: '' }],
];

const SCHEMA = {
  type: 'object',
  properties: {
    verb: { type: 'string', enum: ['logs', 'errors', 'iam', 'activity', 'tags', 'locks', 'copy-id', 'open', 'search'] },
    target: { type: 'string' },
    time: { type: 'string' },
  },
  required: ['verb', 'target', 'time'],
  additionalProperties: false,
};

let base: Promise<LmSession> | null = null;

function session(lm: LmApi): Promise<LmSession> {
  if (!base) {
    base = lm.create({
      ...LANG,
      initialPrompts: [
        { role: 'system', content: SYSTEM },
        ...EXAMPLES.flatMap(([q, a]) => [
          { role: 'user', content: q },
          { role: 'assistant', content: JSON.stringify(a) },
        ]),
      ],
    });
    base.catch(() => (base = null));
  }
  return base;
}

/** The grammar words for each verb the model can give. */
const VERB_TEXT: Record<string, string> = {
  logs: 'logs',
  errors: 'errors',
  iam: 'iam',
  activity: 'activity',
  tags: 'tags',
  locks: 'locks',
  'copy-id': 'copy id',
  open: 'open',
  search: '',
};

/** Rewrites free text into the palette grammar. */
export async function aiRewrite(text: string): Promise<string> {
  const lm = api();
  if (!lm) throw new Error('This browser has no on-device model.');
  const s = await session(lm);
  // Each request gets its own copy of the primed session, so requests do not mix.
  const one = s.clone ? await s.clone() : s;
  try {
    const out = await one.prompt(text, { responseConstraint: SCHEMA, signal: AbortSignal.timeout(20_000) });
    const r = JSON.parse(out) as { verb?: string; target?: string; time?: string };
    const target = String(r.target ?? '').replace(/["']/g, '').trim();
    const time = /^\d+\s*(m|h|d)$/i.test(String(r.time ?? '').trim()) ? String(r.time).replace(/\s+/g, '').toLowerCase() : '';
    if (!target) throw new Error('The model found no resource in the text.');
    return [VERB_TEXT[r.verb ?? 'search'] ?? '', target, time].filter(Boolean).join(' ');
  } finally {
    if (one !== s) one.destroy?.();
  }
}
