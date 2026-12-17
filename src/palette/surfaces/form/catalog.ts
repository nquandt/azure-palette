/**
 * The Form surface without DOM: the types it can create, the grammar
 * ("new storage account in orders prod westeurope"), the guesses (group, name,
 * region) and the texts (PUT body, az command, Bicep). All of it is pure, so
 * the tests run it in Node.
 *
 * The api-versions are current ones from the Azure REST docs.
 */
import { envOfWord } from '../../enrich.ts';
import type { SearchItem } from '../../search.ts';

export const RG_TYPE = 'microsoft.resources/subscriptions/resourcegroups';

export type KindId = 'storage' | 'keyvault' | 'rg';

export interface Kind {
  id: KindId;
  /** "Storage account". */
  label: string;
  /** "accounts", for the name hint ("the pattern of 2 accounts"). */
  plural: string;
  /** The ARM type, lower case, as in the index. */
  type: string;
  /** Words in the query that mean this kind. A plural with "s" also matches. */
  words: string[];
  apiVersion: string;
  /** Name start and separator when no existing name gives a pattern. */
  prefix: string;
  sep: string;
  maxLen: number;
  /** The SKU field: label, options [value, text], default. Empty: no SKU field. */
  skuLabel: string;
  skus: Array<[string, string]>;
  defaultSku: string;
  /** Portal create page (hash). It cannot take values. */
  portalCreate: string;
}

export const KINDS: Record<KindId, Kind> = {
  storage: {
    id: 'storage',
    label: 'Storage account',
    plural: 'accounts',
    type: 'microsoft.storage/storageaccounts',
    words: ['storage account', 'storageaccount', 'storage', 'sa'],
    apiVersion: '2023-05-01',
    prefix: 'st',
    sep: '',
    maxLen: 24,
    skuLabel: 'Redundancy',
    skus: [
      ['Standard_LRS', 'Locally redundant (LRS)'],
      ['Standard_ZRS', 'Zone-redundant (ZRS)'],
      ['Standard_GRS', 'Geo-redundant (GRS)'],
      ['Standard_RAGRS', 'Read-access geo-redundant (RA-GRS)'],
      ['Standard_GZRS', 'Geo-zone-redundant (GZRS)'],
      ['Standard_RAGZRS', 'Read-access geo-zone-redundant (RA-GZRS)'],
    ],
    defaultSku: 'Standard_LRS',
    portalCreate: '#create/Microsoft.StorageAccount-ARM',
  },
  keyvault: {
    id: 'keyvault',
    label: 'Key vault',
    plural: 'vaults',
    type: 'microsoft.keyvault/vaults',
    words: ['key vault', 'keyvault', 'kv', 'vault'],
    apiVersion: '2023-07-01',
    prefix: 'kv',
    sep: '-',
    maxLen: 24,
    skuLabel: 'Pricing tier',
    skus: [
      ['standard', 'Standard'],
      ['premium', 'Premium (HSM-protected keys)'],
    ],
    defaultSku: 'standard',
    portalCreate: '#create/Microsoft.KeyVault',
  },
  rg: {
    id: 'rg',
    label: 'Resource group',
    plural: 'groups',
    type: RG_TYPE,
    words: ['resource group', 'resourcegroup', 'rg'],
    apiVersion: '2021-04-01',
    prefix: 'rg',
    sep: '-',
    maxLen: 90,
    skuLabel: '',
    skus: [],
    defaultSku: '',
    portalCreate: '#create/Microsoft.ResourceGroup',
  },
};

// ---------------------------------------------------------------------------
// Regions

/** Azure regions: [name, display name]. Locations from the index are added at run time. */
export const REGIONS: Array<[string, string]> = [
  ['eastus', 'East US'], ['eastus2', 'East US 2'], ['centralus', 'Central US'], ['northcentralus', 'North Central US'],
  ['southcentralus', 'South Central US'], ['westcentralus', 'West Central US'], ['westus', 'West US'], ['westus2', 'West US 2'],
  ['westus3', 'West US 3'], ['canadacentral', 'Canada Central'], ['canadaeast', 'Canada East'], ['brazilsouth', 'Brazil South'],
  ['mexicocentral', 'Mexico Central'], ['northeurope', 'North Europe'], ['westeurope', 'West Europe'], ['uksouth', 'UK South'],
  ['ukwest', 'UK West'], ['francecentral', 'France Central'], ['germanywestcentral', 'Germany West Central'],
  ['switzerlandnorth', 'Switzerland North'], ['norwayeast', 'Norway East'], ['swedencentral', 'Sweden Central'],
  ['polandcentral', 'Poland Central'], ['italynorth', 'Italy North'], ['spaincentral', 'Spain Central'],
  ['eastasia', 'East Asia'], ['southeastasia', 'Southeast Asia'], ['japaneast', 'Japan East'], ['japanwest', 'Japan West'],
  ['koreacentral', 'Korea Central'], ['australiaeast', 'Australia East'], ['australiasoutheast', 'Australia Southeast'],
  ['centralindia', 'Central India'], ['southindia', 'South India'], ['uaenorth', 'UAE North'],
  ['southafricanorth', 'South Africa North'], ['qatarcentral', 'Qatar Central'], ['israelcentral', 'Israel Central'],
];
const REGION_NAMES = new Set(REGIONS.map(([n]) => n));
/** Short forms that teams use. */
const REGION_SHORT: Record<string, string> = {
  weu: 'westeurope', neu: 'northeurope', eus: 'eastus', eus2: 'eastus2', wus: 'westus', wus2: 'westus2', wus3: 'westus3',
  cus: 'centralus', uks: 'uksouth', sea: 'southeastasia', gwc: 'germanywestcentral', sdc: 'swedencentral',
};

/** The region of 1–3 words ("west europe", "eastus2", "east us 2"), or undefined. */
function regionAt(words: string[], i: number): { region: string; used: number } | undefined {
  for (let n = 3; n >= 1; n--) {
    if (i + n > words.length) continue;
    const s = words.slice(i, i + n).join('');
    if (REGION_NAMES.has(s)) return { region: s, used: n };
    if (n === 1 && REGION_SHORT[s]) return { region: REGION_SHORT[s]!, used: 1 };
  }
  return undefined;
}

export function regionLabel(name: string): string {
  return REGIONS.find(([n]) => n === name)?.[1] ?? name;
}

// ---------------------------------------------------------------------------
// Grammar

const VERBS = new Set(['new', 'create', 'add', 'make']);
/** Words that do not change the meaning. */
const FILLER = new Set(['a', 'an', 'the', 'new', 'in', 'into', 'to', 'for', 'at', 'on', 'under', 'group', 'groups', 'region', 'location', 'named', 'called']);

export interface CreateQuery {
  kind: Kind;
  /** The group words ("orders prod"), or for a resource group: its name words. */
  words: string[];
  /** The region in the text (ARM name), if any. */
  region?: string;
}

function wordIs(token: string, word: string): boolean {
  return token === word || token === `${word}s`;
}

/** The kind whose words start at tokens[i] (the longest phrase wins). */
function kindAt(tokens: string[], i: number): { kind: Kind; used: number } | undefined {
  let best: { kind: Kind; used: number } | undefined;
  for (const kind of Object.values(KINDS)) {
    for (const phrase of kind.words) {
      const p = phrase.split(' ');
      if (i + p.length > tokens.length) continue;
      if (p.every((w, j) => wordIs(tokens[i + j]!, w)) && (!best || p.length > best.used)) best = { kind, used: p.length };
    }
  }
  return best;
}

/**
 * "new|create|add|make [a] <type words> [in <group words>] [<region>]".
 * Returns null for anything else, so a normal search ("orders storage prod")
 * and the tags intent ("add tag ...") never get a Create row.
 */
export function parseCreate(q: string): CreateQuery | null {
  const tokens = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || !VERBS.has(tokens[0]!)) return null;
  // Search syntax means the user is searching, not creating.
  if (tokens.some((t) => /[:'!^$>]/.test(t))) return null;
  let i = 1;
  while (i < tokens.length && (tokens[i] === 'a' || tokens[i] === 'an' || tokens[i] === 'new')) i++;
  const k = kindAt(tokens, i);
  if (!k) return null;
  const rest = tokens.slice(i + k.used);
  const words: string[] = [];
  let region: string | undefined;
  for (let j = 0; j < rest.length; j++) {
    const r = region ? undefined : regionAt(rest, j);
    if (r) {
      region = r.region;
      j += r.used - 1;
      continue;
    }
    const w = rest[j]!;
    // "group" is a name word for a resource group only if it is not filler.
    if (FILLER.has(w)) continue;
    words.push(w);
  }
  return { kind: k.kind, words, region };
}

// ---------------------------------------------------------------------------
// Resource group match

/** Does a word match a group: in its name, its environment or its subscription name. */
function wordMatches(w: string, g: SearchItem): number {
  if (g.nameL.split(/[^a-z0-9]+/).includes(w)) return 3;
  const env = envOfWord(w);
  if (env && g.env === env) return 2;
  if (g.nameL.includes(w)) return 1;
  if (g.subNameL.includes(w)) return 1;
  return 0;
}

/** Groups that match all words, best first. No words: no groups. */
export function matchGroups(words: string[], groups: readonly SearchItem[]): SearchItem[] {
  if (!words.length) return [];
  const scored: Array<[SearchItem, number]> = [];
  for (const g of groups) {
    let s = 0;
    for (const w of words) {
      const m = wordMatches(w, g);
      if (!m) {
        s = -1;
        break;
      }
      s += m;
    }
    if (s > 0) scored.push([g, s]);
  }
  return scored.sort((a, b) => b[1] - a[1] || a[0].name.length - b[0].name.length || a[0].name.localeCompare(b[0].name)).map(([g]) => g);
}

// ---------------------------------------------------------------------------
// Name guess

/** The words of a group name: "rg-orders-prod" → ["orders", "prod"]. */
export function groupTokens(rg: string): string[] {
  return rg.toLowerCase().replace(/^rg(?=[-_.])|(?<=[-_.])rg$/g, '').split(/[^a-z0-9]+/).filter(Boolean);
}

interface Template {
  /** "st{0}{1}": {i} is word i of the group name. */
  text: string;
  /** Digits at the end (0: none). */
  width: number;
}

/** The pattern of a name in its group, or null if the name has no group word in it. */
export function nameTemplate(name: string, rg: string): Template | null {
  let s = name.toLowerCase();
  const m = /\d+$/.exec(s);
  const width = m ? m[0].length : 0;
  if (m) s = s.slice(0, -width);
  const toks = groupTokens(rg)
    .map((t, i) => [t, i] as const)
    .sort((a, b) => b[0].length - a[0].length);
  let used = 0;
  for (const [t, i] of toks) {
    const at = s.indexOf(t);
    if (at < 0) continue;
    s = `${s.slice(0, at)}{${i}}${s.slice(at + t.length)}`;
    used++;
  }
  return used ? { text: s, width } : null;
}

function fill(t: Template, toks: string[]): string | null {
  let ok = true;
  const s = t.text.replace(/\{(\d+)\}/g, (_, i) => {
    const v = toks[Number(i)];
    if (v === undefined) ok = false;
    return v ?? '';
  });
  return ok ? s : null;
}

/** Makes a name fit the rules of the kind (storage: only lower-case letters and digits). */
function clean(kind: Kind, s: string): string {
  if (kind.id === 'storage') return s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (kind.id === 'keyvault') return s.replace(/[^a-zA-Z0-9-]/g, '-').replace(/-+/g, '-');
  return s;
}

export interface NameGuess {
  name: string;
  hint: string;
}

/**
 * A name for a new resource of `kind` in group `rg`, from the pattern of the
 * names of that kind: first in the same group, else in other groups (with the
 * words of their group swapped for the words of this one). The number goes up
 * from the highest one in the group. A name in `taken` is never returned.
 */
export function guessName(kind: Kind, rg: string, sameType: ReadonlyArray<{ name: string; rg: string }>, taken: ReadonlySet<string>): NameGuess {
  const toks = groupTokens(rg).map((t) => clean(kind, t)).filter(Boolean);
  const inGroup = sameType.filter((r) => r.rg.toLowerCase() === rg.toLowerCase());
  const pick = (list: typeof sameType): { t: Template; n: number } | null => {
    const counts = new Map<string, { t: Template; n: number }>();
    for (const r of list) {
      const t = nameTemplate(r.name, r.rg);
      if (!t || fill(t, toks) === null) continue;
      const key = `${t.text}#${t.width}`;
      const c = counts.get(key) ?? { t, n: 0 };
      c.n++;
      counts.set(key, c);
    }
    return [...counts.values()].sort((a, b) => b.n - a.n)[0] ?? null;
  };
  let p = pick(inGroup);
  let hint: string;
  if (p) hint = `From the pattern of ${p.n} ${p.n === 1 ? kind.plural.replace(/s$/, '') : kind.plural} in this group`;
  else if ((p = pick(sameType))) hint = `From the pattern of ${p.n} ${p.n === 1 ? kind.plural.replace(/s$/, '') : kind.plural} in other groups`;
  else hint = 'From the group name: no existing names to copy';

  const base = clean(kind, p ? fill(p.t, toks)! : [kind.prefix, ...toks].join(kind.sep));
  const width = p?.t.width ?? 0;
  // The next number after the highest one in the group with this base.
  let next = 1;
  for (const r of inGroup) {
    const n = r.name.toLowerCase();
    if (width && n.startsWith(base) && /^\d+$/.test(n.slice(base.length))) next = Math.max(next, Number(n.slice(base.length)) + 1);
  }
  const make = (n: number): string => {
    const tail = width ? String(n).padStart(width, '0') : n === 1 ? '' : `${kind.sep}${n}`;
    return base.slice(0, kind.maxLen - tail.length) + tail;
  };
  let name = make(next);
  for (let n = next + 1; taken.has(name.toLowerCase()) && n < next + 1000; n++) name = make(n);
  return { name, hint };
}

/** A resource group name from words: the common prefix of existing groups ("rg-") and the words. */
export function guessGroupName(words: string[], groups: readonly SearchItem[]): NameGuess {
  const withRg = groups.filter((g) => /^rg-/i.test(g.name)).length;
  const prefix = groups.length && withRg * 2 >= groups.length ? 'rg-' : '';
  if (!words.length) return { name: '', hint: 'Type a name' };
  const name = `${prefix}${words.join('-')}`;
  return { name, hint: prefix ? `From your text and the pattern of ${withRg} groups` : 'From your text' };
}

// ---------------------------------------------------------------------------
// Validation

/** The error in a name, or '' if the name is valid. */
export function validateName(kind: KindId, name: string): string {
  if (!name) return 'Type a name';
  if (kind === 'storage') {
    if (name.length < 3 || name.length > 24) return '3–24 characters';
    if (!/^[a-z0-9]+$/.test(name)) return 'Only lower-case letters and digits';
    return '';
  }
  if (kind === 'keyvault') {
    if (name.length < 3 || name.length > 24) return '3–24 characters';
    if (!/^[a-zA-Z0-9-]+$/.test(name)) return 'Only letters, digits and dashes';
    if (!/^[a-zA-Z]/.test(name)) return 'Must start with a letter';
    if (/-$/.test(name)) return 'Must end with a letter or digit';
    if (name.includes('--')) return 'No two dashes in a row';
    return '';
  }
  if (name.length > 90) return 'At most 90 characters';
  if (!/^[-\w.()]+$/u.test(name)) return 'Only letters, digits, - _ . ( )';
  if (name.endsWith('.')) return 'Must not end with a period';
  return '';
}

// ---------------------------------------------------------------------------
// Requests and texts

export interface FormValues {
  kind: KindId;
  name: string;
  /** Subscription ID. */
  sub: string;
  /** Resource group (not used for kind 'rg'). */
  rg: string;
  location: string;
  sku: string;
  tags: Record<string, string>;
}

export function resourceId(v: FormValues): string {
  if (v.kind === 'rg') return `/subscriptions/${v.sub}/resourceGroups/${v.name}`;
  const t = v.kind === 'storage' ? 'Microsoft.Storage/storageAccounts' : 'Microsoft.KeyVault/vaults';
  return `/subscriptions/${v.sub}/resourceGroups/${v.rg}/providers/${t}/${v.name}`;
}

/** The ARM PUT that creates the resource. A key vault needs the tenant ID (a GUID). */
export function putRequest(v: FormValues, tenantId = ''): { path: string; apiVersion: string; body: Record<string, unknown> } {
  const k = KINDS[v.kind];
  const tags = Object.keys(v.tags).length ? { tags: v.tags } : {};
  if (v.kind === 'rg') {
    return { path: `/subscriptions/${v.sub}/resourcegroups/${v.name}`, apiVersion: k.apiVersion, body: { location: v.location, ...tags } };
  }
  if (v.kind === 'storage') {
    return {
      path: resourceId(v),
      apiVersion: k.apiVersion,
      body: {
        location: v.location,
        sku: { name: v.sku },
        kind: 'StorageV2',
        ...tags,
        properties: { minimumTlsVersion: 'TLS1_2', allowBlobPublicAccess: false, supportsHttpsTrafficOnly: true },
      },
    };
  }
  return {
    path: resourceId(v),
    apiVersion: k.apiVersion,
    body: {
      location: v.location,
      ...tags,
      properties: { tenantId, sku: { family: 'A', name: v.sku }, enableRbacAuthorization: true, enableSoftDelete: true, softDeleteRetentionInDays: 90 },
    },
  };
}

/** Quotes a value for a POSIX shell (az runs in bash and in Cloud Shell). */
export function shq(s: string): string {
  return /^[\w.,=/:@%+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

function azTags(tags: Record<string, string>): string[] {
  const t = Object.entries(tags);
  return t.length ? ['--tags', ...t.map(([k, val]) => shq(`${k}=${val}`))] : [];
}

/** The az CLI command that does the same. */
export function azCommand(v: FormValues): string {
  const parts =
    v.kind === 'storage'
      ? ['az storage account create', '--name', v.name, '--resource-group', v.rg, '--location', v.location, '--sku', v.sku, '--kind StorageV2', '--min-tls-version TLS1_2', '--allow-blob-public-access false']
      : v.kind === 'keyvault'
        ? ['az keyvault create', '--name', v.name, '--resource-group', v.rg, '--location', v.location, '--sku', v.sku, '--enable-rbac-authorization true']
        : ['az group create', '--name', v.name, '--location', v.location];
  return [...parts.map((p) => (p.includes(' ') ? p : shq(p))), ...azTags(v.tags), '--subscription', v.sub].join(' ');
}

/** A Bicep expression, not a string (for example subscription().tenantId). */
class Raw {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

function bicepKey(k: string): string {
  return /^[A-Za-z_]\w*$/.test(k) ? k : `'${k.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function bicepValue(v: unknown, indent: string): string {
  if (v instanceof Raw) return v.text;
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v && typeof v === 'object') {
    const inner = `${indent}  `;
    const lines = Object.entries(v as Record<string, unknown>).map(([k, x]) => `${inner}${bicepKey(k)}: ${bicepValue(x, inner)}`);
    return `{\n${lines.join('\n')}\n${indent}}`;
  }
  return 'null';
}

/** A small Bicep resource block with the same values as the PUT. */
export function bicep(v: FormValues): string {
  const k = KINDS[v.kind];
  const { body } = putRequest(v);
  const armType = v.kind === 'rg' ? 'Microsoft.Resources/resourceGroups' : v.kind === 'storage' ? 'Microsoft.Storage/storageAccounts' : 'Microsoft.KeyVault/vaults';
  if (v.kind === 'keyvault') (body.properties as Record<string, unknown>).tenantId = new Raw('subscription().tenantId');
  const sym = v.kind === 'rg' ? 'rg' : v.kind === 'storage' ? 'st' : 'kv';
  const head = v.kind === 'rg' ? "targetScope = 'subscription'\n\n" : '';
  return `${head}resource ${sym} '${armType}@${k.apiVersion}' = ${bicepValue({ name: v.name, ...body }, '')}\n`;
}

/**
 * The state of an async operation from one poll answer: Succeeded, Failed,
 * Canceled, or '' (still running). A 200/201 without a status is done.
 */
export function pollState(status: number, body: unknown): string {
  const b = body as { status?: string; properties?: { provisioningState?: string } } | null;
  const s = b?.status ?? b?.properties?.provisioningState;
  if (s && /^(succeeded|failed|canceled|cancelled)$/i.test(s)) return s[0]!.toUpperCase() + s.slice(1).toLowerCase();
  if (s) return '';
  return status === 202 ? '' : status < 300 ? 'Succeeded' : 'Failed';
}
