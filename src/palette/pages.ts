/**
 * Pages for typed words that name a resource type or a portal page:
 * "sql server" → Browse all: SQL server; "storage accounts" → Browse all: Storage account;
 * "pim" → the PIM pages. The normal search shows them next to the resources.
 */

/** Lower case words, with a plural "s" or "es" taken off. */
export function stems(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 4 && w.endsWith('ses') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

/**
 * How well the query names the target: 0 no match, 1 every query word starts a word of
 * the target, 2 the query also covers every word of the label (a full name).
 * Needs 3 or more letters, so one or two letters do not fill the list.
 */
export function nameMatch(q: string, label: string, keywords = ''): 0 | 1 | 2 {
  const qw = stems(q);
  if (!qw.length || qw.join('').length < 3) return 0;
  const lw = stems(label);
  const kw = stems(keywords);
  const words = [...lw, ...kw];
  if (!qw.every((w) => words.some((x) => x.startsWith(w)))) return 0;
  const full = lw.every((x) => qw.includes(x)) || (qw.length === 1 && kw.includes(qw[0]!) && qw[0]!.length >= 3);
  return full ? 2 : 1;
}
