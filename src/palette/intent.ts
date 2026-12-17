/**
 * Intent grammar: "<verb> <resource words> [time]" in any word order.
 *
 * It needs no AI. "logs payments api 1h", "errors orders prod", "iam kv-orders",
 * "who has access to orders prod" each give a verb and the words that find the
 * resource. The on-device model (if the user turns it on) only rewrites free text
 * into this form, so the same code runs the result.
 */

export type Verb = 'logs' | 'iam' | 'activity' | 'tags' | 'locks' | 'copy-id' | 'open';

export interface Intent {
  verb: Verb;
  /** "logs" only: show errors, not all lines. */
  errors: boolean;
  /** ISO 8601 duration, for example PT1H. */
  timespan: string;
  /** Human text for the time span, for example "last 1 h". */
  timeLabel: string;
  /** True if the user typed a time. */
  timeGiven: boolean;
  /** The words that find the resource (filters such as t: stay in). */
  rest: string;
}

/** Each word maps to a verb. A word can also set the errors flag. */
const VERB_WORDS: Record<string, { verb: Verb; errors?: boolean }> = {
  logs: { verb: 'logs' },
  log: { verb: 'logs' },
  traces: { verb: 'logs' },
  errors: { verb: 'logs', errors: true },
  error: { verb: 'logs', errors: true },
  exceptions: { verb: 'logs', errors: true },
  failures: { verb: 'logs', errors: true },
  failed: { verb: 'logs', errors: true },
  iam: { verb: 'iam' },
  rbac: { verb: 'iam' },
  access: { verb: 'iam' },
  roles: { verb: 'iam' },
  permissions: { verb: 'iam' },
  activity: { verb: 'activity' },
  events: { verb: 'activity' },
  audit: { verb: 'activity' },
  changes: { verb: 'activity' },
  tags: { verb: 'tags' },
  locks: { verb: 'locks' },
  lock: { verb: 'locks' },
  open: { verb: 'open' },
  goto: { verb: 'open' },
};

/** Two-word verbs. They are found before the one-word verbs. */
const VERB_PAIRS: Record<string, { verb: Verb; errors?: boolean }> = {
  'copy id': { verb: 'copy-id' },
  'resource id': { verb: 'copy-id' },
  'activity log': { verb: 'activity' },
  'go to': { verb: 'open' },
  'who has': { verb: 'iam' },
  'role assignments': { verb: 'iam' },
};

/** Small words that do not help to find a resource. */
const STOP = new Set(['the', 'for', 'of', 'in', 'on', 'to', 'from', 'me', 'my', 'show', 'find', 'get', 'see', 'with', 'what', 'are', 'is', 'any', 'all', 'last', 'past', 'recent', 'a', 'an', 'and']);

const UNIT: Record<string, ['M' | 'H' | 'D', string]> = {
  m: ['M', 'min'], min: ['M', 'min'], mins: ['M', 'min'], minute: ['M', 'min'], minutes: ['M', 'min'],
  h: ['H', 'h'], hr: ['H', 'h'], hrs: ['H', 'h'], hour: ['H', 'h'], hours: ['H', 'h'],
  d: ['D', 'days'], day: ['D', 'days'], days: ['D', 'days'],
  w: ['D', 'days'], wk: ['D', 'days'], week: ['D', 'days'], weeks: ['D', 'days'],
};

function iso(n: number, unit: 'M' | 'H' | 'D'): string {
  return unit === 'D' ? `P${n}D` : `PT${n}${unit}`;
}

/** Reads a time at tokens[i]. Returns the time and the number of tokens it used. */
function readTime(tokens: string[], i: number): { timespan: string; label: string; used: number } | null {
  const t = tokens[i]!;
  const next = tokens[i + 1];
  let m = /^(\d+)([a-z]+)$/.exec(t);
  let n: number | undefined;
  let unitWord: string | undefined;
  let used = 1;
  if (m) {
    n = Number(m[1]);
    unitWord = m[2];
  } else if (/^\d+$/.test(t) && next && UNIT[next]) {
    n = Number(t);
    unitWord = next;
    used = 2;
  } else if (UNIT[t] && t.length > 1) {
    // "hour", "day", "week" alone: one of it.
    n = 1;
    unitWord = t;
  } else if (t === 'today') {
    return { timespan: 'P1D', label: 'last 24 h', used: 1 };
  } else if (t === 'yesterday') {
    return { timespan: 'P2D', label: 'last 2 days', used: 1 };
  }
  if (n === undefined || !unitWord || !UNIT[unitWord] || n <= 0) return null;
  let [u, label] = UNIT[unitWord]!;
  if (unitWord.startsWith('w')) n *= 7;
  if (u === 'M' && n >= 60 && n % 60 === 0) {
    n /= 60;
    u = 'H';
    label = 'h';
  }
  if (u === 'H' && n >= 48 && n % 24 === 0) {
    n /= 24;
    u = 'D';
    label = 'days';
  }
  if (u === 'D' && n === 1) label = 'day';
  return { timespan: iso(n, u), label: `last ${n} ${label}`, used };
}

/** Finds the first time in a text ("since this morning" finds nothing; "24h", "last week" do). */
export function findTime(text: string): { timespan: string; label: string } | null {
  const t = text.toLowerCase().split(/\s+/).filter(Boolean);
  for (let i = 0; i < t.length; i++) {
    const r = readTime(t, i);
    if (r) return { timespan: r.timespan, label: r.label };
  }
  return null;
}

/**
 * Finds an intent in a query. Returns null if the query has no verb, or no words
 * are left to find a resource with. Filters (t:, rg:, s:, l:) and quoted or
 * negated terms are kept in `rest` for the normal search.
 */
export function parseIntent(q: string): Intent | null {
  const raw = q.trim().split(/\s+/).filter(Boolean);
  if (raw.length < 2) return null;
  const lower = raw.map((t) => t.toLowerCase());
  let verb: Verb | undefined;
  let errors = false;
  let time: ReturnType<typeof readTime> = null;
  const keep: string[] = [];

  for (let i = 0; i < raw.length; i++) {
    const t = lower[i]!;
    // Search syntax is always part of the resource words.
    if (/[:'!^$]/.test(t)) {
      keep.push(raw[i]!);
      continue;
    }
    const pair = i + 1 < raw.length ? VERB_PAIRS[`${t} ${lower[i + 1]}`] : undefined;
    if (pair && !verb) {
      verb = pair.verb;
      errors ||= !!pair.errors;
      i++;
      continue;
    }
    const w = VERB_WORDS[t];
    if (w && (!verb || verb === w.verb)) {
      verb = w.verb;
      errors ||= !!w.errors;
      continue;
    }
    if (!time) {
      const tm = readTime(lower, i);
      if (tm) {
        time = tm;
        i += tm.used - 1;
        continue;
      }
    }
    if (STOP.has(t) || t === 'has' || t === 'who') continue;
    keep.push(raw[i]!);
  }
  if (!verb || keep.length === 0) return null;
  return {
    verb,
    errors: verb === 'logs' && errors,
    timespan: time?.timespan ?? 'PT1H',
    timeLabel: time?.label ?? 'last 1 h',
    timeGiven: !!time,
    rest: keep.join(' '),
  };
}

/** The canonical text for an intent, for example "errors payments api 24h". */
export function intentText(verb: string, target: string, time?: string): string {
  return [verb, target, time].filter((s) => s && s.trim()).join(' ').trim();
}
