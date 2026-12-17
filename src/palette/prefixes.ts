/**
 * The search prefixes, in one list: the help, the ":" list, the hint rows and the
 * placeholder tips all come from it.
 *
 * The rule: a short prefix filters the local index of Azure resources (filters can be
 * combined); a word prefix searches Entra ID live (one source for each query).
 */
import type { EntraKind } from '../shared/entra.ts';

export interface Prefix {
  /** What to type, with the colon. */
  prefix: string;
  /** Other spellings (without the colon). */
  also: string[];
  title: string;
  example: string;
  text: string;
  /** Entra: the kinds that the prefix reads. Without it: an Azure filter. */
  entra?: EntraKind[];
}

export const PREFIXES: Prefix[] = [
  { prefix: 't:', also: ['type'], title: 'Type', example: 't:containerapp', text: 'Filter on type: the label or the ARM type (Microsoft.App/containerApps)' },
  { prefix: 'rg:', also: ['resourcegroup'], title: 'Resource group', example: 'rg:orders', text: 'Filter on resource group' },
  { prefix: 's:', also: ['sub', 'subscription'], title: 'Subscription', example: 's:prod', text: 'Filter on subscription name or ID' },
  { prefix: 'l:', also: ['loc', 'location'], title: 'Location', example: 'l:westeurope', text: 'Filter on location' },
  { prefix: 'n:', also: ['name'], title: 'Name', example: 'n:api', text: 'Match the name only' },
  { prefix: 'e:', also: ['env', 'environment'], title: 'Environment', example: 'e:prod', text: 'Filter on environment: prod, stage, uat, test, qa, dev, sandbox, dr (prd and -p work too)' },
  { prefix: 'tag:', also: ['tags'], title: 'Tag', example: 'tag:owner=orders', text: 'Has the tag; with =value, the value contains it' },
  { prefix: 'user:', also: ['users'], title: 'Entra users', example: 'user: jane', text: 'Users by name or email. Text with @ searches users too', entra: ['user'] },
  { prefix: 'group:', also: ['groups'], title: 'Entra groups', example: 'group: sql admins', text: 'Groups by name', entra: ['group'] },
  { prefix: 'app:', also: ['apps'], title: 'Entra apps', example: 'app: payments', text: 'App registrations and enterprise apps by name', entra: ['app', 'sp'] },
  { prefix: 'sp:', also: [], title: 'Enterprise apps', example: 'sp: id-orders', text: 'Enterprise apps and managed identities by name', entra: ['sp'] },
  { prefix: 'entra:', also: ['aad'], title: 'All of Entra ID', example: 'entra: payments', text: 'Users, groups and apps by name', entra: ['user', 'group', 'app', 'sp'] },
];

/** The words of a prefix, without the colon. */
const words = (p: Prefix): string[] => [p.prefix.slice(0, -1), ...p.also];

/**
 * Prefixes that the typed word starts (or names): "gro" → group:, "rg" → rg:, "sub" → s:.
 * One word only, 2 letters or more, no colon. A one-letter prefix needs its full word ("type").
 */
export function prefixHints(q: string): Prefix[] {
  const w = q.trim().toLowerCase();
  if (!/^[a-z]{2,}$/.test(w)) return [];
  return PREFIXES.filter((p) => words(p).some((x) => x.length > 1 && x.startsWith(w) && (w.length >= 3 || x === w)));
}

/** Placeholder tips. One is picked each time the palette opens. */
export function tips(entra: boolean): string[] {
  const t = ['> commands', ': all prefixes', 'rg:orders', 't:keyvault s:prod', 'e:prod api', 'tag:owner'];
  if (entra) t.push('user: jane', 'group: sql admins', 'app: payments', 'paste an app ID', 'jane@contoso.com');
  return t;
}
