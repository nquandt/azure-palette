/**
 * "Assume action": when the search has a clear best match, the palette shows its
 * actions under it while the user types (no Tab needed). This file decides how
 * clear the best match is. Pure, for tests.
 */
import type { SearchItem, SearchResult } from './search.ts';
import { TYPE_VOCAB, envOfWord } from './enrich.ts';

export type Confidence = 'high' | 'medium' | 'low';

const RANK: Record<Confidence, number> = { low: 1, medium: 2, high: 3 };
/** Medium: the best score is this much above the second. */
const AHEAD = 1.25;

/** The parts of a name. camelCase is split: "MobilePrdServer" gives mobile, prd, server. */
export const partsOf = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[-_./\s]+/).filter(Boolean);

/** true if every word is a whole part of the name ("orders api prod" in ca-orders-api-prod). */
export function nameHasAll(name: string, words: readonly string[]): boolean {
  const low = name.toLowerCase();
  const parts = new Set(partsOf(name));
  return words.length > 0 && words.every((w) => parts.has(w) || low === w);
}

/**
 * true if each word says something exact about the item: a part of its name or
 * group, a word of its type ("vault", "postgres"), its environment ("prd" for prod),
 * or a tag value. "payments vault prod" covers kv-payments-p.
 */
export function covers(it: SearchItem, words: readonly string[]): boolean {
  if (!words.length) return false;
  const parts = new Set([...partsOf(it.name), ...partsOf(it.rg)]);
  const typeWords = new Set(`${it.typeLabelL} ${it.syn}`.split(/[\s/()]+/).filter(Boolean));
  const tagWords = new Set(partsOf(it.tagValsL));
  return words.every((w) => {
    if (parts.has(w) || typeWords.has(w) || tagWords.has(w) || it.nameL === w) return true;
    const e = envOfWord(w);
    return !!e && e === it.env;
  });
}

/**
 * true if a word rules the item out for certain: its known environment is another
 * one, or the word names a type and the item is not of that type. A word that only
 * fails to match proves nothing ("contosonotifywebapp3" can be "notify web app").
 */
export function excludes(it: SearchItem, words: readonly string[]): boolean {
  const typeWords = new Set(`${it.typeLabelL} ${it.syn}`.split(/[\s/()]+/).filter(Boolean));
  return words.some((w) => {
    const e = envOfWord(w);
    if (e) return !!it.env && it.env !== e;
    // A type word that is also in the name, group or tags ("notify", "gateway") proves nothing.
    return TYPE_VOCAB.has(w) && !typeWords.has(w) && !it.nameL.includes(w) && !it.rgL.includes(w) && !it.tagValsL.includes(w);
  });
}

/** true if the name is exactly the words, in any order ("app portal prod" is app-portal-prod, not app-portal-prod/staging). */
export function nameIs(name: string, words: readonly string[]): boolean {
  const parts = partsOf(name);
  return nameHasAll(name, words) && (parts.every((p) => words.includes(p)) || words.includes(name.toLowerCase()));
}

/**
 * How clear the best result is:
 * - high: it is the only result, or the only one whose name has all the words;
 * - medium: its score is well above the second one;
 * - low: it is only the first result.
 * null: no result.
 */
export function confidence(results: readonly SearchResult[], words: readonly string[]): Confidence | null {
  const [a, b] = results;
  if (!a) return null;
  if (!b) return 'high';
  const ws = words.map((w) => w.toLowerCase()).filter((w) => w && !/[:'!^$]/.test(w));
  if (nameHasAll(a.item.name, ws) && !results.slice(1).some((r) => nameHasAll(r.item.name, ws))) return 'high';
  if (nameIs(a.item.name, ws) && !results.slice(1).some((r) => nameIs(r.item.name, ws))) return 'high';
  if (b.score <= 0 || a.score >= b.score * AHEAD) return 'medium';
  return 'low';
}

/** true if the confidence reaches the bar that the user set. */
export function reaches(c: Confidence | null, bar: Confidence): boolean {
  return c !== null && RANK[c] >= RANK[bar];
}

/**
 * The rule for a card on one resource (Act, Facts). Puts the one item whose
 * name is exactly the words first, and says if the first item is sure:
 * - its name is exactly the words, and no other name is;
 * - or only its name has all the words as parts;
 * - or all the words cover it, and each other item is ruled out for certain.
 */
export function pickSure<T>(found: T[], itemOf: (t: T) => SearchItem, words: readonly string[]): { found: T[]; sure: boolean } {
  const list = [...found];
  const exact = list.filter((f) => nameIs(itemOf(f).name, words));
  if (exact.length === 1) list.unshift(...list.splice(list.indexOf(exact[0]!), 1));
  const first = list[0];
  const sure =
    exact.length === 1 ||
    (!!first && nameHasAll(itemOf(first).name, words) && list.slice(1).every((f) => !nameHasAll(itemOf(f).name, words))) ||
    (!!first && covers(itemOf(first), words) && list.slice(1).every((f) => excludes(itemOf(f), words)));
  return { found: list, sure };
}
