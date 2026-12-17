/**
 * Search engine for the resource index.
 *
 * Query syntax (terms are separated by spaces, all terms must match):
 *   foo        fuzzy match (fzf style). Matches the name, or the type, resource
 *              group, subscription or location at word starts ("ca" -> "Container App").
 *   t:foo      filter on type          (also type:)
 *   rg:foo     filter on resource group (also resourcegroup:). group: is Entra groups.
 *   s:foo      filter on subscription  (also sub:)
 *   l:foo      filter on location      (also loc:)
 *   n:foo      filter on name only     (also name:)
 *   e:prod     filter on environment   (also env:). prd, production, -p ... are all prod.
 *   tag:k=v    filter on a tag: "tag:owner" (has the tag), "tag:owner=orders" (value contains)
 *
 * A free word also matches the environment of a resource ("prod" finds "orders-p"),
 * other words for its type ("database" finds SQL), and its tag values (lower weight).
 *   'foo       exact substring
 *   ^foo       starts with
 *   foo$       ends with
 *   ^foo$      equals
 *   !foo       must NOT contain foo (can combine with a field: !t:disk)
 */

import { TAG_SEP, envOfWord } from './enrich.ts';

export type Field = 'name' | 'type' | 'rg' | 'sub' | 'loc' | 'env' | 'tag';
export type MatchMode = 'fuzzy' | 'exact' | 'prefix' | 'suffix' | 'equal';

export interface Term {
  field?: Field;
  mode: MatchMode;
  /** Lower-case search text, operators removed. */
  text: string;
  negate: boolean;
}

export interface SearchItem {
  id: string;
  name: string;
  type: string;
  typeLabel: string;
  rg: string;
  sub: string;
  subName: string;
  loc: string;
  kind: string;
  idL: string;
  nameL: string;
  typeL: string;
  typeLabelL: string;
  rgL: string;
  subNameL: string;
  locL: string;
  /** Canonical environment (prod, stage, uat, test, qa, dev, sandbox, dr) or ''. */
  env: string;
  /** Packed tags, lower case ("key=value" pairs separated by \u0001). */
  tagsL: string;
  /** The tag values, lower case, separated by spaces. */
  tagValsL: string;
  /** Other words for the type ("database db sql"). */
  syn: string;
  /** Joined type, group, subscription and location: the key for the per-term score cache. */
  ctxKey: string;
}

export interface Highlights {
  name: number[];
  typeLabel: number[];
  rg: number[];
  subName: number[];
  loc: number[];
}

export interface SearchResult {
  item: SearchItem;
  index: number;
  score: number;
}

const FIELD_ALIASES: Record<string, Field> = {
  t: 'type', type: 'type',
  rg: 'rg', resourcegroup: 'rg',
  s: 'sub', sub: 'sub', subscription: 'sub',
  l: 'loc', loc: 'loc', location: 'loc',
  n: 'name', name: 'name',
  e: 'env', env: 'env', environment: 'env',
  tag: 'tag', tags: 'tag',
};

export function parseQuery(query: string): Term[] {
  const terms: Term[] = [];
  for (let tok of query.trim().split(/\s+/)) {
    if (!tok) continue;
    let negate = false;
    if (tok.startsWith('!')) {
      negate = true;
      tok = tok.slice(1);
    }
    let field: Field | undefined;
    const fm = tok.match(/^([a-zA-Z]+):(.*)$/);
    if (fm && FIELD_ALIASES[fm[1]!.toLowerCase()]) {
      field = FIELD_ALIASES[fm[1]!.toLowerCase()];
      tok = fm[2]!;
    }
    let mode: MatchMode = 'fuzzy';
    if (tok.startsWith("'")) {
      mode = 'exact';
      tok = tok.slice(1);
    } else {
      const pre = tok.startsWith('^');
      const suf = tok.length > 1 && tok.endsWith('$');
      if (pre) tok = tok.slice(1);
      if (suf) tok = tok.slice(0, -1);
      mode = pre && suf ? 'equal' : pre ? 'prefix' : suf ? 'suffix' : 'fuzzy';
    }
    if (!tok) continue;
    // fzf semantics: a negated fuzzy term is an inverse exact match.
    if (negate && mode === 'fuzzy') mode = 'exact';
    terms.push({ field, mode, text: tok.toLowerCase(), negate });
  }
  return terms;
}

// ---------------------------------------------------------------------------
// Scoring (constants follow fzf)

const SCORE_MATCH = 16;
const GAP_START = -3;
const GAP_EXT = -1;
const BONUS_BOUNDARY = 8;
const BONUS_START = 10;
const BONUS_CAMEL = 7;
const BONUS_CONSECUTIVE = 4;
const FIRST_CHAR_MULT = 2;
const NO_MATCH = -1;
const MAX_PATTERN = 64;

const C_LOWER = 0;
const C_UPPER = 1;
const C_DIGIT = 2;
const C_DELIM = 3;

function charClass(c: number): number {
  if (c >= 97 && c <= 122) return C_LOWER;
  if (c >= 65 && c <= 90) return C_UPPER;
  if (c >= 48 && c <= 57) return C_DIGIT;
  if (c > 127) return C_LOWER;
  return C_DELIM;
}

function bonusAt(orig: string, j: number): number {
  if (j === 0) return BONUS_START;
  const prev = charClass(orig.charCodeAt(j - 1));
  const cur = charClass(orig.charCodeAt(j));
  if (cur === C_DELIM) return BONUS_BOUNDARY;
  if (prev === C_DELIM) return BONUS_BOUNDARY;
  if (prev === C_LOWER && cur === C_UPPER) return BONUS_CAMEL;
  if (prev !== C_DIGIT && cur === C_DIGIT) return BONUS_CAMEL;
  return 0;
}

const posA = new Int32Array(MAX_PATTERN);
const posB = new Int32Array(MAX_PATTERN);
const posC = new Int32Array(MAX_PATTERN);

/** Scores one alignment. In strict mode each match must be at a word start or follow the last match. */
function scorePositions(orig: string, pos: Int32Array, m: number, strict: boolean): number {
  let score = 0;
  let consecutive = 0;
  let firstBonus = 0;
  let prev = -2;
  for (let k = 0; k < m; k++) {
    const j = pos[k]!;
    let b = bonusAt(orig, j);
    if (k > 0 && j !== prev + 1) {
      if (strict && b < BONUS_CAMEL) return NO_MATCH;
      score += GAP_START + GAP_EXT * (j - prev - 2);
      consecutive = 0;
      firstBonus = 0;
    } else if (k === 0 && strict && b < BONUS_CAMEL) {
      return NO_MATCH;
    }
    if (consecutive === 0) {
      firstBonus = b;
    } else {
      if (b >= BONUS_BOUNDARY && b > firstBonus) firstBonus = b;
      b = Math.max(b, firstBonus, BONUS_CONSECUTIVE);
    }
    score += SCORE_MATCH + (k === 0 ? b * FIRST_CHAR_MULT : b);
    consecutive++;
    prev = j;
  }
  return score;
}

function isBoundary(orig: string, j: number): boolean {
  return bonusAt(orig, j) >= BONUS_CAMEL;
}

/** Aligns each char at the next word start if it can, else at the next match. */
function alignBoundary(orig: string, low: string, pat: string, out: Int32Array): boolean {
  const n = low.length;
  let cur = 0;
  for (let k = 0; k < pat.length; k++) {
    const c = pat.charCodeAt(k);
    if (k > 0 && cur < n && low.charCodeAt(cur) === c) {
      out[k] = cur++;
      continue;
    }
    let any = -1;
    let found = -1;
    for (let j = cur; j < n; j++) {
      if (low.charCodeAt(j) !== c) continue;
      if (any < 0) any = j;
      if (isBoundary(orig, j)) {
        found = j;
        break;
      }
    }
    if (found < 0) found = any;
    if (found < 0) return false;
    out[k] = found;
    cur = found + 1;
  }
  return true;
}

/**
 * fzf-style fuzzy score of `pat` (lower case) in `orig`/`low`, or -1 for no match.
 * Tries three alignments and keeps the best. Writes the positions to `out` if given.
 */
export function fuzzyScore(orig: string, low: string, pat: string, strict = false, out?: number[]): number {
  const n = low.length;
  const m = pat.length;
  if (m === 0) return 0;
  if (m > n || m > MAX_PATTERN) return NO_MATCH;

  // A: greedy forward scan, then shrink the window from the back (fzf v1).
  let j = 0;
  for (let k = 0; k < m; k++) {
    j = low.indexOf(pat[k]!, j);
    if (j < 0) return NO_MATCH;
    j++;
  }
  const end = j - 1;
  let k2 = m - 1;
  let start = 0;
  for (let i = end; i >= 0; i--) {
    if (low.charCodeAt(i) === pat.charCodeAt(k2) && --k2 < 0) {
      start = i;
      break;
    }
  }
  j = start;
  for (let k = 0; k < m; k++) {
    const c = pat.charCodeAt(k);
    while (low.charCodeAt(j) !== c) j++;
    posA[k] = j++;
  }
  let best = scorePositions(orig, posA, m, strict);
  let bestPos: Int32Array = posA;

  // B: prefer word starts (acronyms such as "fdp" -> "front-door-prod").
  if (alignBoundary(orig, low, pat, posB)) {
    const s = scorePositions(orig, posB, m, strict);
    if (s > best) {
      best = s;
      bestPos = posB;
    }
  }

  // C: contiguous substring, at a word start if there is one.
  let idx = low.indexOf(pat);
  if (idx >= 0) {
    const first = idx;
    while (idx >= 0 && !isBoundary(orig, idx)) idx = low.indexOf(pat, idx + 1);
    if (idx < 0) idx = first;
    for (let k = 0; k < m; k++) posC[k] = idx + k;
    const s = scorePositions(orig, posC, m, strict) + (m === n ? SCORE_MATCH : 0);
    if (s > best) {
      best = s;
      bestPos = posC;
    }
  }

  if (out && best >= 0) {
    out.length = 0;
    for (let k = 0; k < m; k++) out.push(bestPos[k]!);
  }
  return best;
}

function modeScore(orig: string, low: string, t: Term, strict: boolean, out?: number[]): number {
  const p = t.text;
  let idx = -1;
  switch (t.mode) {
    case 'fuzzy':
      return fuzzyScore(orig, low, p, strict, out);
    case 'exact':
      idx = low.indexOf(p);
      break;
    case 'prefix':
      idx = low.startsWith(p) ? 0 : -1;
      break;
    case 'suffix':
      idx = low.endsWith(p) ? low.length - p.length : -1;
      break;
    case 'equal':
      idx = low === p ? 0 : -1;
      break;
  }
  if (idx < 0) return NO_MATCH;
  if (out) {
    out.length = 0;
    for (let k = 0; k < p.length; k++) out.push(idx + k);
  }
  return SCORE_MATCH * p.length + (isBoundary(orig, idx) ? BONUS_BOUNDARY * 2 : 0);
}

const RG_TYPE = 'microsoft.resources/subscriptions/resourcegroups';
const SUB_TYPE = 'microsoft.resources/subscriptions';

// Weights of a free term per field: the name is the main target.
const W_NAME = 1;
const W_TYPE_LABEL = 0.75;
const W_TYPE = 0.6;
const W_RG = 0.6;
const W_SUB = 0.5;
const W_LOC = 0.5;
const W_SYN = 0.6;
const W_TAG = 0.45;
/** Field filters only narrow the list: they add a small part to the rank. */
const W_FILTER = 0.25;

type HKey = keyof Highlights;

function fieldScore(item: SearchItem, t: Term, hl?: Highlights): number {
  const out: number[] | undefined = hl ? [] : undefined;
  let s = NO_MATCH;
  let key: HKey | undefined;
  // Short filter text matches only at word starts: "g:ab" must not match any group with an a and a b.
  const strict = t.text.length < 4;
  switch (t.field) {
    case 'name':
      s = modeScore(item.name, item.nameL, t, false, out);
      key = 'name';
      break;
    case 'type': {
      // Type filters always match at word starts: "t:ca" is Container App, not Key vault.
      s = modeScore(item.typeLabel, item.typeLabelL, t, true, out);
      key = 'typeLabel';
      const s2 = modeScore(item.type, item.typeL, t, true) * 0.95;
      if (s2 > s) {
        s = s2;
        key = undefined;
      }
      break;
    }
    case 'rg':
      s = modeScore(item.rg, item.rgL, t, strict, out);
      key = 'rg';
      break;
    case 'sub': {
      s = modeScore(item.subName, item.subNameL, t, strict, out);
      key = 'subName';
      if (s < 0 && item.sub.toLowerCase().includes(t.text)) {
        s = SCORE_MATCH * t.text.length;
        key = undefined;
      }
      break;
    }
    case 'loc':
      s = modeScore(item.loc, item.locL, t, strict, out);
      key = 'loc';
      break;
    case 'env':
      s = item.env && item.env === (envOfWord(t.text) ?? t.text) ? SCORE_MATCH * 4 : NO_MATCH;
      break;
    case 'tag':
      s = tagFilterScore(item, t.text);
      break;
  }
  if (s < 0) return NO_MATCH;
  if (hl && key && out) hl[key].push(...out);
  // A tighter match ranks higher: "t:containerapp" puts "Container App" before "Container Apps Environment".
  if (key) {
    const len = key === 'name' ? item.name.length : key === 'typeLabel' ? item.typeLabel.length : key === 'rg' ? item.rg.length : key === 'subName' ? item.subName.length : item.loc.length;
    s = Math.max(1, s - (len - t.text.length) * 0.5);
  }
  return s;
}

/**
 * Per-term caches. Type, group, subscription and location values repeat across
 * many items, so each distinct value is scored once per term.
 */
interface TermCache {
  /** Best weighted score over the non-name fields, keyed by the joined field values. */
  other: Map<string, number>;
  /** Field filter score, keyed by the field value. */
  field: Map<string, number>;
}
const termCaches = new WeakMap<Term, TermCache>();
function cacheFor(t: Term): TermCache {
  let c = termCaches.get(t);
  if (!c) {
    c = { other: new Map(), field: new Map() };
    termCaches.set(t, c);
  }
  return c;
}

function otherScore(item: SearchItem, t: Term): number {
  const cache = cacheFor(t).other;
  const key = item.ctxKey;
  let best = cache.get(key);
  if (best !== undefined) return best;
  best = NO_MATCH;
  const consider = (score: number, w: number) => {
    if (score >= 0 && score * w > best!) best = score * w;
  };
  consider(modeScore(item.typeLabel, item.typeLabelL, t, true), W_TYPE_LABEL);
  consider(modeScore(item.type, item.typeL, t, true), W_TYPE);
  consider(modeScore(item.rg, item.rgL, t, true), W_RG);
  consider(modeScore(item.subName, item.subNameL, t, true), W_SUB);
  consider(modeScore(item.loc, item.locL, t, true), W_LOC);
  if (item.syn) consider(modeScore(item.syn, item.syn, t, true), W_SYN);
  cache.set(key, best);
  return best;
}

function cachedFieldScore(item: SearchItem, t: Term): number {
  // Name, environment and tags differ for each item: no cache.
  if (t.field === 'name' || t.field === 'env' || t.field === 'tag') return fieldScore(item, t);
  const cache = cacheFor(t).field;
  const key = t.field === 'type' ? item.typeL : t.field === 'rg' ? item.rgL : t.field === 'sub' ? `${item.subNameL}\u0001${item.sub}` : item.locL;
  let s = cache.get(key);
  if (s === undefined) {
    s = fieldScore(item, t);
    cache.set(key, s);
  }
  return s;
}

/** Score of a term with no field: the best weighted score over all fields. */
function freeScore(item: SearchItem, t: Term, hl?: Highlights): number {
  if (!hl) {
    const name = modeScore(item.name, item.nameL, t, false);
    const other = otherScore(item, t);
    return Math.max(name, other, envScore(item, t), tagScore(item, t));
  }
  let best = NO_MATCH;
  let bestKey: HKey | undefined;
  const consider = (score: number, w: number, key?: HKey) => {
    if (score < 0) return;
    const s = score * w;
    if (s > best) {
      best = s;
      bestKey = key;
    }
  };
  consider(modeScore(item.name, item.nameL, t, false), W_NAME, 'name');
  consider(modeScore(item.typeLabel, item.typeLabelL, t, true), W_TYPE_LABEL, 'typeLabel');
  consider(modeScore(item.type, item.typeL, t, true), W_TYPE);
  consider(modeScore(item.rg, item.rgL, t, true), W_RG, 'rg');
  consider(modeScore(item.subName, item.subNameL, t, true), W_SUB, 'subName');
  consider(modeScore(item.loc, item.locL, t, true), W_LOC, 'loc');
  if (item.syn) consider(modeScore(item.syn, item.syn, t, true), W_SYN);
  consider(envScore(item, t), 1);
  consider(tagScore(item, t), 1);
  if (hl && bestKey) {
    const out: number[] = [];
    const src: Record<HKey, [string, string]> = {
      name: [item.name, item.nameL],
      typeLabel: [item.typeLabel, item.typeLabelL],
      rg: [item.rg, item.rgL],
      subName: [item.subName, item.subNameL],
      loc: [item.loc, item.locL],
    };
    const [o, l] = src[bestKey];
    modeScore(o, l, t, bestKey !== 'name', out);
    hl[bestKey].push(...out);
  }
  return best;
}

/** "owner" (has the tag), "owner=orders" (value contains "orders"), "=orders" (any value contains). */
function tagFilterScore(item: SearchItem, text: string): number {
  if (!item.tagsL) return NO_MATCH;
  const i = text.indexOf('=');
  const key = i < 0 ? text : text.slice(0, i);
  const val = i < 0 ? '' : text.slice(i + 1);
  for (const pair of item.tagsL.split(TAG_SEP)) {
    const j = pair.indexOf('=');
    const k = pair.slice(0, j);
    const v = pair.slice(j + 1);
    if (key && !(i < 0 ? k.startsWith(key) : k === key)) continue;
    if (val && !v.includes(val)) continue;
    return SCORE_MATCH * Math.max(1, text.length);
  }
  return NO_MATCH;
}

/**
 * A free word that is an environment ("prd") matches resources in that environment.
 * A resource with no known environment stays, with a low score: many tenants do not
 * write the environment in names. A resource in another environment drops out.
 */
function envScore(item: SearchItem, t: Term): number {
  if (t.mode === 'prefix' || t.mode === 'suffix') return NO_MATCH;
  const e = envOfWord(t.text);
  if (!e) return NO_MATCH;
  if (!item.env) return UNKNOWN_ENV;
  // The score of an exact word match, so a resource named "-p" ranks with "-prod".
  return e === item.env ? SCORE_MATCH * t.text.length + BONUS_BOUNDARY * 2 : NO_MATCH;
}
/** The score of an environment word on a resource with no known environment. */
const UNKNOWN_ENV = 1;

function tagScore(item: SearchItem, t: Term): number {
  if (!item.tagValsL) return NO_MATCH;
  const s = modeScore(item.tagValsL, item.tagValsL, t, true);
  return s < 0 ? NO_MATCH : s * W_TAG;
}

function negatedHit(item: SearchItem, t: Term): boolean {
  if (t.field) return fieldScore(item, { ...t, negate: false }) >= 0;
  const p = t.text;
  const test = (low: string) => {
    switch (t.mode) {
      case 'prefix': return low.startsWith(p);
      case 'suffix': return low.endsWith(p);
      case 'equal': return low === p;
      default: return low.includes(p);
    }
  };
  const env = envOfWord(p);
  return test(item.nameL) || test(item.typeLabelL) || test(item.typeL) || test(item.rgL) || test(item.subNameL) || (!!env && env === item.env);
}

/** Total score of an item for all terms, or -1 if a term does not match. */
export function scoreItem(item: SearchItem, terms: Term[], hl?: Highlights): number {
  let total = 0;
  // Only filters (no free words): the group or subscription that a filter names is the
  // likely target, so "rg:orders" shows the resource group before the resources in it.
  const filtersOnly = !terms.some((t) => !t.negate && (!t.field || t.field === 'name'));
  for (const t of terms) {
    if (t.negate) {
      if (negatedHit(item, t)) return NO_MATCH;
      continue;
    }
    if (t.field) {
      const s = hl ? fieldScore(item, t, hl) : cachedFieldScore(item, t);
      if (s < 0) return NO_MATCH;
      const container = filtersOnly && ((t.field === 'rg' && item.type === RG_TYPE) || (t.field === 'sub' && item.type === SUB_TYPE));
      total += s * (t.field === 'name' || container ? W_NAME + W_FILTER : W_FILTER);
    } else {
      const s = freeScore(item, t, hl);
      if (s < 0) return NO_MATCH;
      total += s;
    }
  }
  return total;
}

export function highlights(item: SearchItem, terms: Term[]): Highlights {
  const hl: Highlights = { name: [], typeLabel: [], rg: [], subName: [], loc: [] };
  scoreItem(item, terms, hl);
  return hl;
}

/** True if every result of `next` must also be a result of `prev` (so we can search fewer items). */
export function isRefinement(prev: Term[], next: Term[]): boolean {
  if (next.length < prev.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (a.field !== b.field || a.mode !== b.mode || a.negate !== b.negate) return false;
    if (a.negate || a.mode === 'suffix' || a.mode === 'equal') {
      if (a.text !== b.text) return false;
    } else if (!b.text.startsWith(a.text)) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------

export class Searcher {
  private items: SearchItem[] = [];
  private boost = new Float32Array(0);
  private prevTerms: Term[] | null = null;
  private prevMatches: Int32Array | null = null;

  setItems(items: SearchItem[]): void {
    this.items = items;
    this.boost = new Float32Array(items.length);
    this.reset();
  }

  getItems(): SearchItem[] {
    return this.items;
  }

  /** Extra rank per item, for example from recent use. */
  setBoost(fn: (item: SearchItem) => number): void {
    for (let i = 0; i < this.items.length; i++) this.boost[i] = fn(this.items[i]!);
    this.reset();
  }

  reset(): void {
    this.prevTerms = null;
    this.prevMatches = null;
  }

  search(terms: Term[], limit: number): { results: SearchResult[]; total: number } {
    const positive = terms.some((t) => !t.negate);
    if (!positive) {
      this.reset();
      return { results: [], total: 0 };
    }
    const items = this.items;
    const useSubset = this.prevTerms && this.prevMatches && isRefinement(this.prevTerms, terms);
    const subset = useSubset ? this.prevMatches! : null;
    const count = subset ? subset.length : items.length;

    const matches = new Int32Array(count);
    let total = 0;
    const top: SearchResult[] = [];
    let worst = -Infinity;

    for (let c = 0; c < count; c++) {
      const i = subset ? subset[c]! : c;
      const item = items[i]!;
      let s = scoreItem(item, terms);
      if (s < 0) continue;
      matches[total++] = i;
      s += this.boost[i]!;
      if (top.length < limit || s > worst || (s === worst && item.name.length < top[top.length - 1]!.item.name.length)) {
        insertSorted(top, { item, index: i, score: s }, limit);
        worst = top[top.length - 1]!.score;
      }
    }

    this.prevTerms = terms;
    this.prevMatches = matches.subarray(0, total);
    return { results: top, total };
  }
}

function better(a: SearchResult, b: SearchResult): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.item.name.length !== b.item.name.length) return a.item.name.length < b.item.name.length;
  return a.item.nameL < b.item.nameL;
}

function insertSorted(list: SearchResult[], r: SearchResult, limit: number): void {
  let i = list.length;
  while (i > 0 && better(r, list[i - 1]!)) i--;
  if (i >= limit) return;
  list.splice(i, 0, r);
  if (list.length > limit) list.pop();
}
