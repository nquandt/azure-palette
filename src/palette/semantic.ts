/**
 * Intent by meaning, with a tiny local embedding model (MiniLM, about 24 MB).
 *
 * The model does not write text. It turns sentences into vectors. A request is
 * compared with example sentences for each verb; the nearest verb wins if its
 * score is high enough. The resource words come from the index (a word stays
 * only if a resource has it), so the model cannot invent a name. The result is
 * a normal intent, and the normal code runs it.
 *
 * VerbClassifier runs where the model runs (an extension page). splitQuery and
 * semanticIntent run in the palette, which has the index.
 */
import { type Intent, type Verb, findTime } from './intent.ts';

/** Returns one unit-length vector for each text. */
export type EmbedFn = (texts: string[]) => Promise<Float32Array[]>;

/** Verb classes. 'search' means: no action, a normal search. */
export type SemanticVerb = 'logs' | 'errors' | 'iam' | 'activity' | 'tags' | 'locks' | 'copy-id' | 'open' | 'search';


/**
 * Example requests. The resource words are left out (the index finds them), so
 * the examples teach the model only the "what do you want" part.
 */
export const VERB_EXAMPLES: Record<SemanticVerb, string[]> = {
  logs: [
    'show me the logs',
    'what is it printing',
    'console output',
    'recent log lines',
    'what happened in the last hour',
    'tail the output',
    'stdout of the container',
    'diagnostic logs',
    'what is it doing right now',
  ],
  errors: [
    'why is it failing',
    'why is it crashing',
    'it keeps throwing exceptions',
    'what errors are there',
    'why does it return 500',
    'something is broken',
    'it is down',
    'requests are failing',
    'show the failures',
    'what went wrong',
    'stack traces',
    'is it healthy',
    'requests time out',
    'it is slow',
    'high latency',
    'bad gateway',
    'it stopped working',
  ],
  iam: [
    'who has access',
    'who can deploy to it',
    'give someone permission',
    'role assignments',
    'who is owner',
    'add a contributor',
    'why can someone not access it',
    'access denied',
    'grant reader role',
    'remove access for a user',
    'make someone a reader',
    'someone cannot deploy',
    'let a person read it',
    'revoke access',
  ],
  activity: [
    'who changed it',
    'what changed recently',
    'who deleted something',
    'who restarted it',
    'audit trail',
    'recent operations',
    'who modified the settings',
    'change history',
    'when was it deployed',
    'who scaled it',
    'who touched it',
    'who updated the configuration',
  ],
  tags: ['what tags does it have', 'add a tag', 'cost center tag', 'set the owner tag', 'labels on the resource', 'which team owns it'],
  locks: ['is it locked', 'prevent deletion', 'add a delete lock', 'make it read only', 'remove the lock'],
  'copy-id': ['give me the resource id', 'copy the arm id', 'full resource path', 'the id for terraform', 'resource identifier'],
  open: ['take me to it', 'go to the overview', 'open the resource', 'navigate to it', 'show me its page', 'bring up the page'],
  search: [
    'storage accounts',
    'key vaults in production',
    'all container apps',
    'the dev resource group',
    'find a database',
    'list the virtual machines',
    'things in west europe',
    'resources for the orders team',
  ],
};

/** The answer of the model for one text. */
export interface VerbScore {
  verb: SemanticVerb;
  score: number;
  /** Score difference to the second-best verb. */
  margin: number;
}

/** Limits from test/fixtures/intents.json (42 of 48 right with the grammar, 1 wrong action). */
export const MIN_SCORE = 0.45;
export const MIN_MARGIN = 0.01;

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** Compares a text with the examples. Runs where the model runs. */
export class VerbClassifier {
  private examples: Array<{ verb: SemanticVerb; v: Float32Array }> = [];
  private ready: Promise<void> | null = null;
  private embed: EmbedFn;

  constructor(embed: EmbedFn) {
    this.embed = embed;
  }

  init(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        const items = Object.entries(VERB_EXAMPLES).flatMap(([verb, list]) => list.map((t) => ({ verb: verb as SemanticVerb, t })));
        const vecs = await this.embed(items.map((i) => i.t));
        this.examples = items.map((i, n) => ({ verb: i.verb, v: vecs[n]! }));
      })();
      this.ready.catch(() => (this.ready = null));
    }
    return this.ready;
  }

  async classify(text: string): Promise<VerbScore> {
    await this.init();
    const [q] = await this.embed([text]);
    const best = new Map<SemanticVerb, number>();
    for (const e of this.examples) {
      const s = dot(q!, e.v);
      if (s > (best.get(e.verb) ?? -1)) best.set(e.verb, s);
    }
    const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]);
    const [verb, score] = ranked[0]!;
    return { verb, score, margin: score - (ranked[1]?.[1] ?? 0) };
  }
}

const STOP = new Set(['the', 'a', 'an', 'is', 'it', 'its', 'are', 'was', 'why', 'what', 'who', 'how', 'can', 'cant', "can't", 'does', 'do', 'did', 'to', 'for', 'of', 'in', 'on', 'my', 'me', 'our', 'so', 'many', 'any', 'and', 'or', 'with', 'there', 'this', 'that', 'since']);

/**
 * Splits a request into resource words (they occur in the index) and the rest.
 * The model sees only the rest, so a resource name cannot change the verb.
 */
export function splitQuery(text: string, inIndex: (word: string) => boolean): { resource: string[]; rest: string } {
  const resource: string[] = [];
  const rest: string[] = [];
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    const c = w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (c.length >= 2 && !STOP.has(c) && inIndex(c)) resource.push(c);
    else rest.push(w);
  }
  return { resource, rest: rest.join(' ') };
}

/**
 * Makes an intent from the answer of the model. Returns null if the model is not
 * sure, if the text asks for a normal search, or if no word finds a resource.
 */
export function semanticIntent(text: string, resource: string[], s: VerbScore): Intent | null {
  if (s.verb === 'search' || !resource.length || s.score < MIN_SCORE || s.margin < MIN_MARGIN) return null;
  const errors = s.verb === 'errors';
  const verb = (errors ? 'logs' : s.verb) as Verb;
  const time = findTime(text);
  return {
    verb,
    errors,
    timespan: time?.timespan ?? 'PT1H',
    timeLabel: time?.label ?? 'last 1 h',
    timeGiven: !!time,
    rest: resource.join(' '),
  };
}

/** Above these values the suggestion goes before the resources. Below, the resources go first. */
export const SURE_SCORE = 0.6;
export const SURE_MARGIN = 0.05;

export function isSure(s: VerbScore): boolean {
  return s.score >= SURE_SCORE && s.margin >= SURE_MARGIN;
}

/**
 * Text for a GitHub issue about a query that found nothing. Words that occur in
 * the index (resource names, groups, tags) and words with digits, dashes or dots
 * become <name>, so no name leaves the computer by accident. The user reads the
 * text before they paste it.
 */
export function missReport(q: string, inIndex: (w: string) => boolean, ai: string): string {
  const redacted = q
    .trim()
    .split(/\s+/)
    .map((w) => {
      const l = w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      return l && (inIndex(l) || /[\d\-_.]/.test(l)) ? '<name>' : w;
    })
    .join(' ');
  return ['### Phrase', redacted, '', '### What I expected', '(For example: the activity log of the app, the access page, the error logs.)', '', `Text understanding: ${ai}`].join('\n');
}

/** The words of a resource that the user can type: the name and its parts, the group, the type. */
export function indexWords(fields: string[], out: Set<string>): void {
  for (const f of fields) {
    if (!f) continue;
    const l = f.toLowerCase();
    out.add(l);
    for (const p of l.split(/[^\p{L}\p{N}]+/u)) if (p.length >= 2) out.add(p);
  }
}
