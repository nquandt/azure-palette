/** The subscription IDs of the syncSubscriptions setting (lower case, no duplicates). Empty: all. */
export function parseSubs(v: string): string[] {
  return [...new Set(v.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => /^[0-9a-f-]{36}$/.test(s)))];
}
