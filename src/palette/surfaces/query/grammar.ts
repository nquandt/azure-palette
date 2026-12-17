/**
 * The query grammar: plain text to filters, filters to KQL (Azure Resource Graph).
 * Pure functions, no network: the palette calls planFor on each key.
 *
 *   "vms without owner tag in prod"   -> type = VM, env ~ prod, tag "owner" missing
 *   "count storage accounts by location", "unattached disks", "kv named orders"
 */
import { envOfWord, envWords } from '../../enrich.ts';

/** A resource type word. types: lower-case ARM types ([] = all resources). */
export interface TypeDef {
  label: string;
  plural: string;
  types: string[];
  /** Only kinds that contain this (functions), or that do not (web apps, with a leading "!"). */
  kind?: string;
  /** The rows are in the resourcecontainers table. */
  containers?: boolean;
}

export type Filter =
  | { k: 'type'; def: TypeDef }
  | { k: 'env'; env: string }
  | { k: 'tagMissing'; key: string }
  | { k: 'noTags' }
  | { k: 'tagSet'; key: string }
  | { k: 'tagEq'; key: string; value: string }
  | { k: 'loc'; loc: string }
  | { k: 'rg'; rg: string }
  | { k: 'name'; text: string }
  | { k: 'unattached' }
  | { k: 'power'; state: 'stopped' | 'running' };

/** Count instead of a list. by: the column to group by ('' = one total). */
export type CountBy = '' | 'location' | 'resourceGroup' | 'subscriptionId' | 'type';

export interface Plan {
  filters: Filter[];
  count?: CountBy;
}

export interface Parsed {
  plan: Plan;
  /** The palette should offer the row (a type word and a filter word, or "query ..."). */
  offer: boolean;
  /** A clear query: the row goes above the resources. */
  first: boolean;
  /** The words of the text, as typed. */
  words: string[];
  /** The place of each word in the text: [start, end) in characters. */
  offsets: Array<[number, number]>;
  /** The words (start, end) that made each filter. A filter that the grammar added by itself has none. */
  spans: Map<Filter, [number, number]>;
  /** The words that made the count ("count", "by location"). */
  countSpans: Array<[number, number]>;
}

// ---------------------------------------------------------------------------
// Words

const T = (label: string, plural: string, types: string[], extra: Partial<TypeDef> = {}): TypeDef => ({ label, plural, types, ...extra });
const VM = T('Virtual machine', 'virtual machines', ['microsoft.compute/virtualmachines']);
const STORAGE = T('Storage account', 'storage accounts', ['microsoft.storage/storageaccounts']);
const KV = T('Key vault', 'key vaults', ['microsoft.keyvault/vaults']);
const CA = T('Container App', 'container apps', ['microsoft.app/containerapps']);
const SITES = T('App Service', 'app services', ['microsoft.web/sites']);
const WEBAPP = T('Web app', 'web apps', ['microsoft.web/sites'], { kind: '!functionapp' });
const FUNC = T('Function app', 'function apps', ['microsoft.web/sites'], { kind: 'functionapp' });
const SQLSRV = T('SQL server', 'sql servers', ['microsoft.sql/servers']);
const SQLDB = T('SQL database', 'sql databases', ['microsoft.sql/servers/databases']);
const DB = T('Database', 'databases', ['microsoft.sql/servers/databases', 'microsoft.documentdb/databaseaccounts', 'microsoft.dbforpostgresql/flexibleservers', 'microsoft.dbformysql/flexibleservers']);
const COSMOS = T('Cosmos DB account', 'cosmos db accounts', ['microsoft.documentdb/databaseaccounts']);
const PG = T('PostgreSQL server', 'postgresql servers', ['microsoft.dbforpostgresql/flexibleservers']);
const MYSQL = T('MySQL server', 'mysql servers', ['microsoft.dbformysql/flexibleservers']);
const AKS = T('Kubernetes service', 'aks clusters', ['microsoft.containerservice/managedclusters']);
const DISK = T('Disk', 'disks', ['microsoft.compute/disks']);
const PIP = T('Public IP address', 'public ips', ['microsoft.network/publicipaddresses']);
const NSG = T('Network security group', 'nsgs', ['microsoft.network/networksecuritygroups']);
const VNET = T('Virtual network', 'vnets', ['microsoft.network/virtualnetworks']);
const NIC = T('Network interface', 'nics', ['microsoft.network/networkinterfaces']);
const VMSS = T('VM scale set', 'scale sets', ['microsoft.compute/virtualmachinescalesets']);
const REDIS = T('Redis cache', 'redis caches', ['microsoft.cache/redis']);
const SB = T('Service Bus namespace', 'service bus namespaces', ['microsoft.servicebus/namespaces']);
const EH = T('Event Hubs namespace', 'event hubs', ['microsoft.eventhub/namespaces']);
const ACR = T('Container registry', 'registries', ['microsoft.containerregistry/registries']);
const APPI = T('Application Insights', 'app insights', ['microsoft.insights/components']);
const LAW = T('Log Analytics workspace', 'workspaces', ['microsoft.operationalinsights/workspaces']);
const MSI = T('Managed identity', 'identities', ['microsoft.managedidentity/userassignedidentities']);
const PLAN = T('App Service plan', 'app service plans', ['microsoft.web/serverfarms']);
const APIM = T('API Management', 'api management services', ['microsoft.apimanagement/service']);
const CAE = T('Container Apps Environment', 'container app environments', ['microsoft.app/managedenvironments']);
const ACI = T('Container instance', 'container instances', ['microsoft.containerinstance/containergroups']);
const JOB = T('Container App Job', 'container app jobs', ['microsoft.app/jobs']);
const LOGIC = T('Logic App', 'logic apps', ['microsoft.logic/workflows']);
const SWA = T('Static Web App', 'static web apps', ['microsoft.web/staticsites']);
const AGW = T('Application gateway', 'application gateways', ['microsoft.network/applicationgateways']);
const AFW = T('Firewall', 'firewalls', ['microsoft.network/azurefirewalls']);
const LB = T('Load balancer', 'load balancers', ['microsoft.network/loadbalancers']);
const PE = T('Private endpoint', 'private endpoints', ['microsoft.network/privateendpoints']);
const DNS = T('DNS zone', 'dns zones', ['microsoft.network/dnszones', 'microsoft.network/privatednszones']);
const AFD = T('Front Door / CDN profile', 'front door profiles', ['microsoft.cdn/profiles']);
const AI = T('AI services account', 'ai services accounts', ['microsoft.cognitiveservices/accounts']);
const OPENAI = T('Azure OpenAI', 'azure openai accounts', ['microsoft.cognitiveservices/accounts'], { kind: 'openai' });
const ADF = T('Data factory', 'data factories', ['microsoft.datafactory/factories']);
const DBW = T('Databricks workspace', 'databricks workspaces', ['microsoft.databricks/workspaces']);
const SYN = T('Synapse workspace', 'synapse workspaces', ['microsoft.synapse/workspaces']);
const RSV = T('Recovery Services vault', 'recovery services vaults', ['microsoft.recoveryservices/vaults']);
const EG = T('Event Grid topic', 'event grid topics', ['microsoft.eventgrid/topics', 'microsoft.eventgrid/systemtopics']);
const SRCH = T('AI Search', 'search services', ['microsoft.search/searchservices']);
const SQLMI = T('SQL managed instance', 'sql managed instances', ['microsoft.sql/managedinstances']);
const RG = T('Resource group', 'resource groups', ['microsoft.resources/subscriptions/resourcegroups'], { containers: true });
const ALL = T('Any', 'resources', []);

/** Type phrases (singular; a plural "s" is removed before the lookup). Longest phrase wins. */
const TYPE_WORDS: Record<string, TypeDef> = {
  vm: VM, 'virtual machine': VM, machine: VM,
  vmss: VMSS, 'scale set': VMSS, 'vm scale set': VMSS,
  storage: STORAGE, 'storage account': STORAGE, st: STORAGE,
  kv: KV, 'key vault': KV, keyvault: KV, vault: KV,
  'container app': CA, containerapp: CA, ca: CA,
  'container app environment': CAE, 'container apps environment': CAE, cae: CAE,
  'app service': SITES, site: SITES, 'web app': WEBAPP, webapp: WEBAPP,
  function: FUNC, 'function app': FUNC, functionapp: FUNC, func: FUNC,
  'app service plan': PLAN, 'service plan': PLAN,
  'sql server': SQLSRV, 'sql database': SQLDB, 'sql db': SQLDB, sql: SQLSRV,
  database: DB, db: DB,
  cosmos: COSMOS, 'cosmos db': COSMOS, cosmosdb: COSMOS,
  postgres: PG, postgresql: PG, 'postgresql server': PG, 'postgres server': PG, mysql: MYSQL, 'mysql server': MYSQL,
  aks: AKS, cluster: AKS, 'aks cluster': AKS, kubernetes: AKS, 'kubernetes cluster': AKS, k8s: AKS,
  disk: DISK, 'managed disk': DISK,
  'public ip': PIP, pip: PIP, 'public ip address': PIP, ip: PIP,
  nsg: NSG, 'network security group': NSG,
  vnet: VNET, 'virtual network': VNET, network: VNET,
  nic: NIC, 'network interface': NIC,
  redis: REDIS, 'redis cache': REDIS, cache: REDIS,
  'service bus': SB, servicebus: SB, 'service bus namespace': SB, sb: SB,
  'event hub': EH, eventhub: EH, 'event hubs namespace': EH,
  acr: ACR, registry: ACR, registrie: ACR, 'container registry': ACR, 'container registrie': ACR,
  'app insight': APPI, 'app insights': APPI, appi: APPI, 'application insight': APPI, 'application insights': APPI,
  'log analytics workspace': LAW, 'log analytics': LAW, workspace: LAW,
  identity: MSI, identitie: MSI, 'managed identity': MSI, 'managed identitie': MSI, msi: MSI,
  apim: APIM, 'api management': APIM,
  aci: ACI, 'container instance': ACI, 'container group': ACI,
  job: JOB, 'container app job': JOB, 'container job': JOB,
  'logic app': LOGIC, logicapp: LOGIC, workflow: LOGIC,
  'static web app': SWA, 'static site': SWA, swa: SWA,
  'application gateway': AGW, 'app gateway': AGW, agw: AGW, waf: AGW,
  firewall: AFW, 'azure firewall': AFW,
  'load balancer': LB, lb: LB,
  'private endpoint': PE, pep: PE, 'private link': PE,
  'dns zone': DNS, dns: DNS,
  'front door': AFD, frontdoor: AFD, cdn: AFD, afd: AFD,
  'ai service': AI, 'cognitive service': AI, 'cognitive account': AI,
  openai: OPENAI, 'azure openai': OPENAI, aoai: OPENAI,
  'data factory': ADF, 'data factorie': ADF, adf: ADF,
  databrick: DBW, 'databricks workspace': DBW,
  synapse: SYN, 'synapse workspace': SYN,
  'recovery vault': RSV, 'recovery services vault': RSV, 'backup vault': RSV, rsv: RSV,
  'event grid': EG, 'event grid topic': EG,
  'search service': SRCH, 'ai search': SRCH, 'cognitive search': SRCH,
  'sql managed instance': SQLMI, 'managed instance': SQLMI, sqlmi: SQLMI,
  'resource group': RG, rg: RG, group: RG,
  resource: ALL, everything: ALL,
};

/** Azure regions without spaces ("west europe" is read as westeurope). */
const LOCATIONS = new Set(
  ('eastus eastus2 westus westus2 westus3 centralus northcentralus southcentralus westcentralus canadacentral canadaeast ' +
    'brazilsouth mexicocentral northeurope westeurope uksouth ukwest francecentral francesouth germanywestcentral germanynorth ' +
    'switzerlandnorth switzerlandwest norwayeast norwaywest swedencentral polandcentral italynorth spaincentral austriaeast ' +
    'uaenorth uaecentral qatarcentral israelcentral southafricanorth centralindia southindia westindia japaneast japanwest ' +
    'koreacentral koreasouth eastasia southeastasia australiaeast australiasoutheast australiacentral newzealandnorth global').split(' '),
);

/** Words that carry no meaning in a query. */
const STOP = new Set('a an the any all of that which who are is have has with show me list find get query give for and do i we there my our please'.split(' '));

const COUNT_BY: Record<string, CountBy> = {
  location: 'location', region: 'location', loc: 'location',
  rg: 'resourceGroup', group: 'resourceGroup', 'resource group': 'resourceGroup', resourcegroup: 'resourceGroup',
  subscription: 'subscriptionId', sub: 'subscriptionId',
  type: 'type', kind: 'type',
};

// ---------------------------------------------------------------------------
// Parse

/** The words of a text with their places: commas, semicolons and question marks split words too. */
function words(text: string): Array<[string, number, number]> {
  return [...text.matchAll(/[^\s,;?]+/g)].map((m) => [m[0], m.index, m.index + m[0].length]);
}

/** The singular form of a word, for the type lookup. */
function singular(w: string): string {
  return w.length >= 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
}

/** A type phrase at position i: [def, words used]. */
function typeAt(t: string[], i: number): [TypeDef, number] | undefined {
  for (let n = 4; n >= 1; n--) {
    if (i + n > t.length) continue;
    const words = t.slice(i, i + n);
    const exact = words.join(' ');
    const last = words.length > 1 ? [...words.slice(0, -1), singular(words.at(-1)!)].join(' ') : singular(exact);
    const d = TYPE_WORDS[exact] ?? TYPE_WORDS[last];
    if (d) return [d, n];
  }
  return undefined;
}

/** A region at position i ("west europe", "east us 2"): [loc, words used]. */
function locAt(t: string[], i: number): [string, number] | undefined {
  for (let n = 3; n >= 1; n--) {
    if (i + n > t.length) continue;
    const s = t.slice(i, i + n).join('');
    if (LOCATIONS.has(s)) return [s, n];
  }
  return undefined;
}

function isRgName(w: string): boolean {
  return /^rg[-_.]/.test(w) || /[-_.]rg$/.test(w);
}

/** "env=prod" or "env:prod": [key, value]. */
function keyValue(w: string): [string, string] | undefined {
  const m = /^([^=:]+)[=:](.+)$/.exec(w);
  return m ? [m[1]!, m[2]!] : undefined;
}

/** A tag key word: not empty, not a word of the grammar. */
function tagKey(w: string | undefined): string | undefined {
  if (!w || STOP.has(w) || w === 'tag' || w === 'tags' || w === 'in' || w === 'named') return undefined;
  return w.replace(/^["']|["']$/g, '');
}

/**
 * Reads text into a plan. Returns undefined when nothing in it is a query word.
 * Unknown words become "name contains" filters.
 */
export function parse(text: string): Parsed | undefined {
  const found = words(text);
  const raw = found.map((w) => w[0]);
  const t = raw.map((w) => w.toLowerCase());
  if (!t.length) return undefined;
  // A tag key or a name, in the case the user typed it.
  const R = (j: number) => raw[j]?.replace(/^["']|["']$/g, '') ?? '';
  const filters: Filter[] = [];
  let count: CountBy | undefined;
  let hasType = false;
  let trigger = false;
  let clear = false;
  const lead = t[0] === 'query' || ((t[0] === 'find' || t[0] === 'list' || t[0] === 'show') && t[1] === 'all');
  if (lead) {
    trigger = true;
    clear = t[0] === 'query';
  }
  const spans = new Map<Filter, [number, number]>();
  const countSpans: Array<[number, number]> = [];
  let fresh: Filter[] = [];
  let countWas: CountBy | undefined;
  // After each step: the words from s to i made the filters (and the count) that the step added.
  const mark = (s: number, i: number) => {
    for (const f of fresh) spans.set(f, [s, i]);
    fresh = [];
    if (count !== countWas) countSpans.push([s, i]);
    countWas = count;
  };
  const add = (f: Filter) => {
    fresh.push(f);
    // One filter of a kind that can only have one value: the last one wins.
    if (f.k === 'type' || f.k === 'env' || f.k === 'loc' || f.k === 'rg') {
      const i = filters.findIndex((x) => x.k === f.k);
      if (i >= 0) filters.splice(i, 1);
    }
    filters.push(f);
  };

  // The update step runs after each continue too, so each step is marked.
  for (let i = 0, s = 0; i < t.length; mark(s, i), s = i) {
    const w = t[i]!;
    const next = t[i + 1];

    // Counts: "count vms by location", "how many disks", "number of vms".
    if (w === 'count' || (w === 'how' && next === 'many') || (w === 'number' && next === 'of')) {
      count = count ?? '';
      trigger = clear = true;
      i += w === 'count' ? 1 : 2;
      continue;
    }
    if ((w === 'by' || w === 'per') && next) {
      const two = `${next} ${t[i + 2] ?? ''}`;
      const by = COUNT_BY[two] ?? COUNT_BY[next] ?? COUNT_BY[singular(next)];
      if (by !== undefined) {
        count = by;
        trigger = true;
        i += COUNT_BY[two] ? 3 : 2;
        continue;
      }
    }

    // Missing tags: "without owner tag", "missing tag owner", "no tags", "with no owner tag", "untagged".
    if (w === 'untagged') {
      add({ k: 'noTags' });
      trigger = clear = true;
      i++;
      continue;
    }
    if (w === 'without' || w === 'missing' || w === 'no' || w === 'lacking' || ((w === 'with' || w === 'has' || w === 'have') && next === 'no')) {
      let j = i + 1 + (t[i + 1] === 'no' ? 1 : 0);
      while (t[j] === 'a' || t[j] === 'an' || t[j] === 'the' || t[j] === 'any') j++;
      const a = t[j];
      if (a === 'tags' || (a === 'tag' && !tagKey(t[j + 1]))) {
        add({ k: 'noTags' });
        i = j + 1;
      } else if (a === 'tag' && tagKey(t[j + 1])) {
        add({ k: 'tagMissing', key: R(j + 1) });
        i = j + 2;
      } else if (tagKey(a) && !typeAt(t, j) && !locAt(t, j) && !envOfWord(a!)) {
        add({ k: 'tagMissing', key: R(j) });
        i = j + 1 + (t[j + 1] === 'tag' || t[j + 1] === 'tags' ? 1 : 0);
      } else {
        i = j;
        continue;
      }
      trigger = clear = true;
      continue;
    }

    // Tags that are set: "with tag env=prod", "with owner tag", "tagged costCenter", "tagged with env=prod".
    if (w === 'tagged' || ((w === 'with' || w === 'having') && (next === 'tag' || next === 'tags' || (next && keyValue(next)) || t[i + 2] === 'tag'))) {
      let j = i + 1;
      if (t[j] === 'with' || t[j] === 'tag' || t[j] === 'tags') j++;
      const a = t[j];
      const kv = a ? keyValue(R(j)) : undefined;
      if (kv) add({ k: 'tagEq', key: kv[0], value: kv[1] });
      else if (tagKey(a)) add({ k: 'tagSet', key: R(j) });
      else {
        i = j;
        continue;
      }
      i = j + 1 + (t[j + 1] === 'tag' ? 1 : 0);
      trigger = true;
      continue;
    }
    if (w === 'tag' && next) {
      // "tag env=prod" / "tag owner" (from the + filter input).
      const kv = keyValue(R(i + 1));
      add(kv ? { k: 'tagEq', key: kv[0], value: kv[1] } : { k: 'tagSet', key: R(i + 1) });
      trigger = true;
      i += 2;
      continue;
    }

    // "in westeurope", "in prod", "in rg-orders-prod", "in group rg-x", "in resource group x".
    if ((w === 'in' || w === 'at' || w === 'from' || w === 'on' || w === 'within') && next) {
      let j = i + 1;
      if (t[j] === 'the') j++;
      if (t[j] === 'group' || t[j] === 'rg' || (t[j] === 'resource' && t[j + 1] === 'group')) {
        j += t[j] === 'resource' ? 2 : 1;
        if (t[j]) {
          add({ k: 'rg', rg: t[j]! });
          trigger = true;
          i = j + 1;
          continue;
        }
      }
      const loc = locAt(t, j);
      if (loc) {
        add({ k: 'loc', loc: loc[0] });
        trigger = true;
        i = j + loc[1];
        continue;
      }
      if (t[j] && isRgName(t[j]!)) {
        add({ k: 'rg', rg: t[j]! });
        trigger = true;
        i = j + 1;
        continue;
      }
      i = j;
      continue;
    }
    if ((w === 'group' || w === 'rg') && next && isRgName(next)) {
      add({ k: 'rg', rg: next });
      trigger = true;
      i += 2;
      continue;
    }

    // Names: "named orders", "called payments", "name contains x".
    if ((w === 'named' || w === 'called' || w === 'name') && next) {
      let j = i + 1;
      if (t[j] === 'contains' || t[j] === 'like') j++;
      if (t[j]) {
        add({ k: 'name', text: R(j) });
        trigger = true;
        i = j + 1;
        continue;
      }
    }

    // States.
    if (w === 'unattached' || w === 'orphaned' || w === 'detached') {
      add({ k: 'unattached' });
      if (!filters.some((f) => f.k === 'type')) add({ k: 'type', def: DISK });
      hasType = true;
      trigger = clear = true;
      i++;
      continue;
    }
    if (w === 'stopped' || w === 'deallocated' || w === 'running') {
      add({ k: 'power', state: w === 'running' ? 'running' : 'stopped' });
      trigger = true;
      i++;
      continue;
    }

    // "location eastus" (any region name), and an ARM type ("microsoft.compute/virtualmachines").
    if ((w === 'location' || w === 'region') && next && /^[a-z0-9]+$/.test(next)) {
      add({ k: 'loc', loc: next });
      trigger = true;
      i += 2;
      continue;
    }
    if (ARM_TYPE.test(w)) {
      add({ k: 'type', def: armType(w) });
      hasType = true;
      i++;
      continue;
    }

    const kv = keyValue(R(i));
    if (kv && !w.includes('/')) {
      // "env=prod", and the palette syntax "tag:owner" / "tag:owner=x".
      const inner = kv[0].toLowerCase() === 'tag' ? keyValue(kv[1]) : undefined;
      if (kv[0].toLowerCase() !== 'tag') add({ k: 'tagEq', key: kv[0], value: kv[1] });
      else add(inner ? { k: 'tagEq', key: inner[0], value: inner[1] } : { k: 'tagSet', key: kv[1] });
      trigger = true;
      i++;
      continue;
    }
    const env = envOfWord(w);
    if (env) {
      add({ k: 'env', env });
      i++;
      continue;
    }
    const type = typeAt(t, i);
    if (type && !(type[0] === RG && w === 'group')) {
      if (type[0] !== ALL) add({ k: 'type', def: type[0] });
      hasType = true;
      i += type[1];
      continue;
    }
    const loc = locAt(t, i);
    if (loc) {
      add({ k: 'loc', loc: loc[0] });
      i += loc[1];
      continue;
    }
    if (STOP.has(w) || w === 'resources' || w === 'tag' || w === 'tags' || w === 'by' || w === 'in' || w === 'with') {
      i++;
      continue;
    }
    if (isRgName(w)) add({ k: 'rg', rg: w });
    else add({ k: 'name', text: R(i) });
    i++;
  }

  // "stopped vms" only makes sense for VMs.
  if (filters.some((f) => f.k === 'power') && !filters.some((f) => f.k === 'type')) add({ k: 'type', def: VM });
  if (!filters.length && count === undefined) return undefined;
  const plan: Plan = count === undefined ? { filters } : { filters, count };
  return { plan, offer: (hasType && trigger) || (lead && (hasType || filters.length > 0)), first: clear, words: raw, offsets: found.map((w) => [w[1], w[2]]), spans, countSpans };
}

const ARM_TYPE = /^[a-z0-9]+\.[a-z0-9.]+\/[a-z0-9/.-]+$/;

/** A type filter for a lower-case ARM type, with a label from its last part. */
function armType(type: string): TypeDef {
  const last = type.split('/').at(-1)!;
  const label = last.charAt(0).toUpperCase() + last.slice(1);
  return { label, plural: type, types: [type] };
}

/** A place in the text that made a filter (or the count): [start, end) in characters. */
export interface Mark {
  start: number;
  end: number;
  /** The filter kind, or 'count'. */
  kind: Filter['k'] | 'count';
}

/** The places in the text that the parser understood, for the underlines in the input. */
export function marksOf(p: Parsed): Mark[] {
  const at = ([s, e]: [number, number]) => ({ start: p.offsets[s]![0], end: p.offsets[e - 1]![1] });
  const out: Mark[] = [];
  for (const [f, span] of p.spans) if (span[1] > span[0] && p.plan.filters.includes(f)) out.push({ ...at(span), kind: f.k });
  for (const span of p.countSpans) if (span[1] > span[0]) out.push({ ...at(span), kind: 'count' });
  return out.sort((a, b) => a.start - b.start);
}

/** The text without the words of some filters, or of the count ('count'). */
export function textWithout(p: Parsed, what: Array<Filter | 'count'>): string {
  const cut = what.flatMap((w) => (w === 'count' ? p.countSpans : p.spans.has(w) ? [p.spans.get(w)!] : []));
  return p.words.filter((_, i) => !cut.some(([s, e]) => i >= s && i < e)).join(' ');
}

/** Words that the parser reads back as this filter (for a filter added by a click). */
export function filterText(f: Filter): string | undefined {
  if (f.k === 'loc') return `location ${f.loc}`;
  if (f.k === 'rg') return `in group ${f.rg}`;
  if (f.k === 'type' && f.def.types.length === 1) return f.def.types[0];
  return undefined;
}

/** Text for the input: the plan for the query, if the palette should offer it. */
export function planFor(text: string): Parsed | undefined {
  const p = parse(text);
  return p?.offer ? p : undefined;
}

/** Adds the filters of a second text ("+ filter") to a plan. */
export function mergePlan(plan: Plan, text: string): Plan {
  const p = parse(text);
  if (!p) return plan;
  const one = new Set(['type', 'env', 'loc', 'rg']);
  const kinds = new Set(p.plan.filters.map((f) => f.k));
  const filters = [...plan.filters.filter((f) => !(one.has(f.k) && kinds.has(f.k))), ...p.plan.filters];
  const count = p.plan.count ?? plan.count;
  return count === undefined ? { filters } : { filters, count };
}

// ---------------------------------------------------------------------------
// Text for people

/** Chip text for a filter. */
export function chipText(f: Filter): string {
  switch (f.k) {
    case 'type': return `type = ${f.def.label}`;
    case 'env': return `environment ~ ${f.env}`;
    case 'tagMissing': return `tag "${f.key}" is missing`;
    case 'noTags': return 'no tags';
    case 'tagSet': return `tag "${f.key}" is set`;
    case 'tagEq': return `tag ${f.key} = ${f.value}`;
    case 'loc': return `location = ${f.loc}`;
    case 'rg': return `resource group = ${f.rg}`;
    case 'name': return `name contains "${f.text}"`;
    case 'unattached': return 'not attached';
    case 'power': return `power = ${f.state}`;
  }
}

/** Longer help for a chip (its tooltip). */
export function chipHelp(f: Filter): string {
  if (f.k === 'env') return `Tag env is ${f.env}, or the name or resource group has an environment word (${envWordsOf(f.env).join(', ')})`;
  if (f.k === 'unattached') return 'managedBy is empty: no VM uses the disk';
  if (f.k === 'power') return 'Power state from the VM instance view';
  return chipText(f);
}

function countText(by: CountBy): string {
  return by ? `count by ${by === 'resourceGroup' ? 'resource group' : by === 'subscriptionId' ? 'subscription' : by}` : 'count';
}

export function countChipText(by: CountBy): string {
  return countText(by);
}

/** The row title: "virtual machines · no tag owner · prod". */
export function summary(plan: Plan): string {
  const parts: string[] = [];
  const type = plan.filters.find((f) => f.k === 'type');
  parts.push(type?.k === 'type' ? type.def.plural : 'resources');
  for (const f of plan.filters) {
    if (f.k === 'type') continue;
    if (f.k === 'env') parts.push(f.env);
    else if (f.k === 'tagMissing') parts.push(`no tag ${f.key}`);
    else if (f.k === 'loc') parts.push(`in ${f.loc}`);
    else if (f.k === 'rg') parts.push(`in ${f.rg}`);
    else if (f.k === 'name') parts.push(`named ${f.text}`);
    else if (f.k === 'tagSet') parts.push(`tag ${f.key}`);
    else if (f.k === 'tagEq') parts.push(`${f.key}=${f.value}`);
    else parts.push(chipText(f));
  }
  if (plan.count !== undefined) parts.push(countText(plan.count));
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// KQL

/** A KQL string literal: single quotes, with \ and ' escaped. */
export function kqlString(s: string): string {
  return `'${s.replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function list(values: string[]): string {
  return `(${values.map(kqlString).join(', ')})`;
}

/** The query words of an environment ("prod": prod, prd, production…), 3 letters or more. */
export function envWordsOf(env: string): string[] {
  return envWords().filter((w) => envOfWord(w) === env && w.length >= 3 && !/\d/.test(w));
}

/** A tag key as it appears in the JSON of the tags ("owner":), for a case-insensitive test. */
function tagJson(key: string, value?: string): string {
  const k = JSON.stringify(key);
  return value === undefined ? `${k}:` : `${k}:${JSON.stringify(value)}`;
}

function where(f: Filter): string {
  switch (f.k) {
    case 'type': {
      const d = f.def;
      const t = d.types.length === 1 ? `type =~ ${kqlString(d.types[0]!)}` : `type in~ ${list(d.types)}`;
      if (!d.kind) return t;
      return d.kind.startsWith('!') ? `${t} and kind !contains ${kqlString(d.kind.slice(1))}` : `${t} and kind contains ${kqlString(d.kind)}`;
    }
    case 'env': {
      const words = envWordsOf(f.env);
      // The env tag, or an environment word in the name or the group ("rg-orders-prod", "kv-x-prd01").
      const re = kqlString(`(?i)\\b(${words.join('|')})\\d*\\b`);
      return `tostring(tags.env) in~ ${list(words)} or strcat(name, ' ', resourceGroup) matches regex ${re}`;
    }
    // The JSON of the tags: a key test that ignores case ("Owner" and "owner").
    case 'tagMissing': return `tostring(tags) !contains ${kqlString(tagJson(f.key))}`;
    case 'tagSet': return `tostring(tags) contains ${kqlString(tagJson(f.key))}`;
    case 'tagEq': return `tostring(tags) contains ${kqlString(tagJson(f.key, f.value))}`;
    case 'noTags': return `isnull(tags) or tostring(tags) == '{}'`;
    case 'loc': return `location =~ ${kqlString(f.loc)}`;
    case 'rg': return `resourceGroup =~ ${kqlString(f.rg)}`;
    case 'name': return `name contains ${kqlString(f.text)}`;
    case 'unattached': return 'isempty(managedBy)';
    case 'power':
      return f.state === 'running'
        ? `tostring(properties.extended.instanceView.powerState.code) =~ 'PowerState/running'`
        : `tostring(properties.extended.instanceView.powerState.code) in~ ('PowerState/stopped', 'PowerState/deallocated')`;
  }
}

/** The KQL for a plan. */
export function toKql(plan: Plan): string {
  const type = plan.filters.find((f) => f.k === 'type');
  const table = type?.k === 'type' && type.def.containers ? 'resourcecontainers' : 'resources';
  const lines = [table];
  for (const f of plan.filters) {
    const w = where(f);
    lines.push(`| where ${w.includes(' or ') ? `(${w})` : w}`);
  }
  if (plan.count === undefined) {
    lines.push('| project id, name, type, resourceGroup, location, tags', '| order by name asc');
  } else if (plan.count) {
    lines.push(`| summarize count() by ${plan.count}`, '| order by count_ desc');
  } else {
    lines.push('| summarize count()');
  }
  return lines.join('\n');
}

/** First line of the query sent to ARG: the plan as JSON, so the dev harness can answer it. */
export const PLAN_TAG = '// palette-query ';

export function withPlanTag(plan: Plan, kql: string): string {
  return `${PLAN_TAG}${JSON.stringify(plan)}\n${kql}`;
}

export function planOfQuery(query: string): Plan | undefined {
  if (!query.startsWith(PLAN_TAG)) return undefined;
  try {
    return JSON.parse(query.slice(PLAN_TAG.length, query.indexOf('\n'))) as Plan;
  } catch {
    return undefined;
  }
}
