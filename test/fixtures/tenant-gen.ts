/**
 * Fake enterprise tenants: many workloads, teams, subscriptions and naming styles,
 * from good standards (CAF) to none (portal defaults, random names). The same seed
 * always gives the same tenant.
 *
 * Each resource keeps its truth (workload, environment, type), so an eval can ask
 * questions the way a user asks them ("payments vault prod") without the real name,
 * and check what the palette finds. See scripts/eval-tenants.mts.
 */
import type { ResourceTuple } from '../../src/shared/types.ts';
import { envOfWord, packTags } from '../../src/palette/enrich.ts';
import { ESTATE, type EstateType } from './estate.ts';

export type NamingStyle = 'caf' | 'reverse' | 'team' | 'camel' | 'legacy' | 'random';
export const STYLES: NamingStyle[] = ['caf', 'reverse', 'team', 'camel', 'legacy', 'random'];

export interface TenantOptions {
  seed: number;
  /** One style for all, or 'mixed': each team has its own style. */
  style: NamingStyle | 'mixed';
  /** Number of workloads. About 8 resources each, in each environment. */
  workloads?: number;
  /** 0–1: the part of the resources with env and owner tags. */
  tagged?: number;
}

export interface Truth {
  id: string;
  workload: string;
  /** prod, dev or test: the environment in the tenant's plan. */
  env: 'prod' | 'dev' | 'test';
  /** The word the team uses for it, as a user of that team types it (prod, dev, uat, qa, ...). */
  envWord: string;
  type: EstateType;
  style: NamingStyle;
}

export interface Tenant {
  rows: ResourceTuple[];
  subs: Record<string, string>;
  truth: Truth[];
}

/** mulberry32: a small seeded random number generator. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORKLOADS = ('orders payments billing catalog identity search notify reports ledger invoices claims crm payroll analytics inventory ' +
  'shipping pricing loyalty checkout gateway auth profile media chat forecast fraud risk audit docs wiki portal mobile partner booking ' +
  'telemetry ingest scheduler quotes rewards tickets').split(' ');
const TEAMS = ['fin', 'ops', 'web', 'data', 'plat', 'sec', 'mkt'];
const LOCS: Array<[string, string]> = [['westeurope', 'weu'], ['northeurope', 'neu'], ['eastus', 'eus'], ['eastus2', 'eus2'], ['uksouth', 'uks']];
/** The words teams write for an environment in names. */
const ENV_SPELL: Record<Truth['env'], string[]> = {
  prod: ['prod', 'prd', 'p', 'production', 'live', 'prd01'],
  dev: ['dev', 'd', 'development', 'dv', 'dev01'],
  test: ['test', 'tst', 't', 'qa', 'uat', 'stg'],
};
/** Long type words that the "team" style writes. */
const LONG: Record<string, string> = {
  kv: 'keyvault', st: 'storage', vm: 'server', psql: 'postgres', mysql: 'mysql', sql: 'sqlserver', cosmos: 'cosmosdb', redis: 'cache',
  func: 'functions', app: 'webapp', ca: 'containerapp', aks: 'k8s', sbns: 'servicebus', evhns: 'eventhub', apim: 'apim', agw: 'appgw',
  vnet: 'network', nsg: 'nsg', oai: 'openai', adf: 'datafactory', log: 'logs', appi: 'insights', id: 'identity', cr: 'registry',
};

/** Types that a workload often has: picked first. The rest are picked less often. */
const COMMON = new Set(['kv', 'st', 'app', 'func', 'ca', 'sql', 'psql', 'cosmos', 'redis', 'sbns', 'appi', 'id', 'vm']);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function generateTenant(opt: TenantOptions): Tenant {
  const r = rng(opt.seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  // Fisher-Yates: the same order in every engine (sort with a random comparer is not).
  const shuffle = <T>(xs: readonly T[]): T[] => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const hex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(r() * 16)]).join('');
  const nWork = opt.workloads ?? 20;
  const tagged = opt.tagged ?? 0.5;
  const types = ESTATE.filter((t) => !t.shared && !t.child && t.prefix);
  const common = types.filter((t) => COMMON.has(t.prefix));
  const rare = types.filter((t) => !COMMON.has(t.prefix));

  // Subscriptions: one per environment (good), per team, or one for all (bad).
  const subLayout = opt.style === 'random' || opt.style === 'legacy' ? pick(['one', 'team'] as const) : pick(['env', 'env', 'team'] as const);
  const subs: Record<string, string> = {};
  const subId = (key: string, name: string) => {
    const id = `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
    subs[id] = name;
    return id;
  };
  const subByKey = new Map<string, string>();
  const subFor = (team: string, env: Truth['env']) => {
    const key = subLayout === 'env' ? (env === 'prod' ? 'prod' : 'nonprod') : subLayout === 'team' ? team : 'one';
    let id = subByKey.get(key);
    if (!id) {
      const name = key === 'prod' ? 'Contoso Production' : key === 'nonprod' ? 'Contoso Non-Production' : key === 'one' ? 'Pay-As-You-Go' : `Contoso ${key.toUpperCase()}`;
      id = subId(key, name);
      subByKey.set(key, id);
    }
    return id;
  };

  const teamStyle = new Map<string, NamingStyle>();
  const styleOf = (team: string): NamingStyle => {
    if (opt.style !== 'mixed') return opt.style;
    let s = teamStyle.get(team);
    if (!s) teamStyle.set(team, (s = pick(STYLES)));
    return s;
  };

  const rows: ResourceTuple[] = [];
  const truth: Truth[] = [];
  const groups = new Set<string>();
  const usedNames = new Set<string>();
  const workloads = shuffle(WORKLOADS).slice(0, Math.min(nWork, WORKLOADS.length));
  const extra = Math.max(0, nWork - WORKLOADS.length);
  for (let i = 0; i < extra; i++) workloads.push(`${pick(WORKLOADS)}${i + 2}`);

  for (const w of workloads) {
    const team = pick(TEAMS);
    const style = styleOf(team);
    const [loc, locShort] = pick(LOCS);
    const envs: Array<Truth['env']> = r() < 0.6 ? ['prod', 'dev'] : ['prod', 'dev', 'test'];
    // A team writes each environment one way.
    const spell = Object.fromEntries(envs.map((e) => [e, style === 'caf' ? e : pick(ENV_SPELL[e])])) as Record<Truth['env'], string>;
    const wtypes = shuffle(common).slice(0, 4 + Math.floor(r() * 4));
    for (const t of rare) if (r() < 0.12) wtypes.push(t);
    const short = w.slice(0, 3).toUpperCase();

    for (const env of envs) {
      const sub = subFor(team, env);
      const e = spell[env];
      const rg =
        style === 'caf' ? `rg-${w}-${env}-${locShort}` :
        style === 'reverse' ? `${w}-${e}-rg` :
        style === 'team' ? `${team}-${w}-${e}` :
        style === 'camel' ? `${cap(w)}${cap(e)}` :
        style === 'legacy' ? `${cap(team)}-${cap(w)}` + (env === 'prod' ? '' : `-${e.toUpperCase()}`) :
        pick([`${w}_group`, `${w}-${e}`, `DefaultResourceGroup-${locShort.toUpperCase()}`, `rg${Math.floor(r() * 90 + 10)}`]);
      let n = 0;
      for (const t of wtypes) {
        n++;
        const p = t.prefix;
        const L = LONG[p] ?? p;
        let name =
          style === 'caf' ? `${p}-${w}-${env}-${locShort}-001` :
          style === 'reverse' ? `${w}-${e}-${p}` :
          style === 'team' ? `${team}-${w}-${L}-${e}` :
          style === 'camel' ? `${cap(w)}${cap(e)}${cap(L)}` :
          style === 'legacy' ? pick([`${p.toUpperCase()}-${short}-${String(n).padStart(2, '0')}`, `contoso${w}${L}${n}`, `${short}${L.toUpperCase()}${env === 'prod' ? '' : e.toUpperCase()}`]) :
          pick([`${p}-${hex(6)}`, `${w}-${p}-${hex(6)}`, `${L}${hex(8)}`, p === 'vm' ? 'myVM' : `${w}${L}`, `${w}${n}`]);
        if (p === 'st' || p === 'cr') name = alnum(name).slice(0, 24);
        // Names are unique in a group; random styles can repeat ("myVM").
        let unique = name;
        for (let k = 2; usedNames.has(`${sub}/${rg}/${unique}`.toLowerCase()); k++) unique = `${name}${k}`;
        name = unique;
        usedNames.add(`${sub}/${rg}/${name}`.toLowerCase());
        const gKey = `${sub}/${rg}`.toLowerCase();
        if (!groups.has(gKey)) {
          groups.add(gKey);
          rows.push([`/subscriptions/${sub}/resourceGroups/${rg}`, rg, 'microsoft.resources/subscriptions/resourcegroups', rg, sub, loc, '']);
        }
        const [ns, ...segs] = t.type.split('/');
        const id = `/subscriptions/${sub}/resourceGroups/${rg}/providers/${ns}/${segs[0]}/${name}`;
        const tags = r() < tagged ? packTags({ env: e, owner: `team-${team}`, app: w }) : '';
        rows.push([id, name, t.type.toLowerCase(), rg, sub, loc, t.kind ?? '', tags]);
        truth.push({ id, workload: w, env, envWord: envOfWord(e) ?? env, type: t, style });
      }
    }
  }
  // Noise that every real tenant has.
  const any = Object.keys(subs)[0]!;
  for (const [n, type] of [
    ['NetworkWatcher_westeurope', 'microsoft.network/networkwatchers'],
    [`cs${hex(16)}`, 'microsoft.storage/storageaccounts'],
    ['Application Insights Smart Detection', 'microsoft.insights/actiongroups'],
  ] as const) {
    const rg = n.startsWith('Network') ? 'NetworkWatcherRG' : 'cloud-shell-storage-westeurope';
    rows.push([`/subscriptions/${any}/resourceGroups/${rg}/providers/${type}/${n}`, n, type, rg, any, 'westeurope', '']);
  }
  return { rows, subs, truth };
}

/** The word a user types for a type: the synonym, else the last word of the label. */
const USER_WORD: Record<string, string> = { logic: 'logic', mysql: 'mysql', ca: 'container app', sql: 'sql', redis: 'redis', appi: 'insights', id: 'identity', app: 'web app', psql: 'postgres', cosmos: 'cosmos' };
export function userTypeWord(t: EstateType): string {
  if (USER_WORD[t.prefix]) return USER_WORD[t.prefix]!;
  if (t.say) return t.say;
  const words = t.label.toLowerCase().replace(/[()]/g, '').split(/\s+/);
  return words[words.length - 1]!;
}
