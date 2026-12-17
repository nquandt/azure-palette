/**
 * Match data that is not in the name: the environment, type synonyms, tags and
 * the user's aliases. All of it adds matches; nothing here removes a match that
 * the plain search finds.
 */

/** Environment words. The key is the form a user or a name has; the value is the canonical environment. */
const ENV_WORDS: Record<string, string> = {
  prod: 'prod', prd: 'prod', production: 'prod', prod01: 'prod', live: 'prod', prdn: 'prod',
  stage: 'stage', stg: 'stage', staging: 'stage', preprod: 'stage', pprd: 'stage', ppe: 'stage', preprd: 'stage',
  uat: 'uat', acc: 'uat', acceptance: 'uat',
  test: 'test', tst: 'test', testing: 'test',
  qa: 'qa', qas: 'qa',
  dev: 'dev', development: 'dev', dv: 'dev', devl: 'dev',
  sandbox: 'sandbox', sbx: 'sandbox',
  dr: 'dr',
};
/** One letter at the end of a name or group ("orders-api-p"). Only there, because one letter is ambiguous. */
const ENV_LETTERS: Record<string, string> = { p: 'prod', d: 'dev', t: 'test', s: 'stage', q: 'qa', u: 'uat' };
/** Glued forms ("stbillingprod022"): an environment word at the end, before digits. */
// "test" and "qa" need digits after them: "kv-latest" is not a test resource.
const GLUED = /(?:(prod|prd|stg|uat|tst|dev|sbx)\d*|(test|qa)\d+)$/;

/** The canonical environment of a query word, or undefined. One letter is never an environment in a query. */
export function envOfWord(word: string): string | undefined {
  return ENV_WORDS[word.toLowerCase()];
}

/** All words that mean an environment, for the vocabulary of the local model. */
export function envWords(): string[] {
  return Object.keys(ENV_WORDS);
}

/** The words of a name. camelCase is split: "BookingPInsights" gives booking, p, insights. */
function tokens(s: string): string[] {
  const split = s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');
  return split.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function envOfText(s: string, allowLetter: boolean): string | undefined {
  const t = tokens(s);
  // The last word is the most likely place: "rg-orders-prod", "orders-api-p".
  for (let i = t.length - 1; i >= 0; i--) {
    const w = t[i]!.replace(/\d+$/, '') || t[i]!;
    const e = ENV_WORDS[w] ?? ENV_WORDS[t[i]!];
    if (e) return e;
    // One letter: at the end ("orders-api-p"), or inside a name of 3+ parts ("quotes-d-sql", "BookingPInsights").
    // The letter must stand alone: "d23719" is a random suffix, not dev.
    if (allowLetter && ENV_LETTERS[t[i]!] && ((i === t.length - 1 && t.length > 1) || (i > 0 && t.length >= 3))) return ENV_LETTERS[w];
  }
  const g = GLUED.exec(s.toLowerCase().replace(/[^a-z0-9]+$/, ''));
  return g ? ENV_WORDS[g[1] ?? g[2]!] : undefined;
}

/**
 * The environment of a resource. A tag (env, environment, stage) wins, then the
 * name, then the resource group, then the subscription name.
 */
export function detectEnv(name: string, rg: string, subName: string, tags: Map<string, string>): string {
  for (const k of ['env', 'environment', 'stage', 'tier']) {
    const v = tags.get(k);
    if (v) {
      const e = ENV_WORDS[v.toLowerCase()] ?? envOfText(v, false);
      if (e) return e;
    }
  }
  return envOfText(name, true) ?? envOfText(rg, true) ?? envOfText(subName, false) ?? '';
}

/**
 * Other words for a type. "database" finds SQL, Cosmos DB and PostgreSQL. Words
 * that occur in many names ("api", "service") are not here: they would add too
 * many matches.
 */
export const TYPE_SYNONYMS: Record<string, string> = {
  'microsoft.sql/servers': 'database db sql',
  'microsoft.sql/servers/databases': 'database db sql',
  'microsoft.sql/managedinstances': 'database db sql',
  'microsoft.documentdb/databaseaccounts': 'database db cosmos nosql mongo',
  'microsoft.dbforpostgresql/flexibleservers': 'database db postgres postgresql psql pg',
  'microsoft.dbformysql/flexibleservers': 'database db mysql',
  'microsoft.cache/redis': 'cache redis',
  'microsoft.keyvault/vaults': 'secrets secret keys certificates certs vault',
  'microsoft.containerservice/managedclusters': 'kubernetes k8s cluster',
  'microsoft.servicebus/namespaces': 'queue queues topic topics messaging bus',
  'microsoft.eventhub/namespaces': 'events stream streaming kafka',
  'microsoft.eventgrid/topics': 'events webhook',
  'microsoft.storage/storageaccounts': 'storage blob blobs bucket files',
  'microsoft.web/sites': 'web website webapp',
  'microsoft.web/sites/slots': 'slot staging web',
  'microsoft.web/staticsites': 'static swa website',
  'microsoft.app/containerapps': 'aca container',
  'microsoft.app/jobs': 'job container cron',
  'microsoft.app/managedenvironments': 'aca environment',
  'microsoft.containerinstance/containergroups': 'aci container',
  'microsoft.cache/redisenterprise': 'cache redis',
  'microsoft.sql/servers/elasticpools': 'database db sql pool',
  'microsoft.compute/disks': 'disk',
  'microsoft.network/bastionhosts': 'bastion jump',
  'microsoft.network/firewallpolicies': 'firewall policy',
  'microsoft.recoveryservices/vaults': 'backup recovery',
  'microsoft.databricks/workspaces': 'spark databricks',
  'microsoft.synapse/workspaces': 'synapse warehouse spark',
  'microsoft.machinelearningservices/workspaces': 'ml aml machine learning',
  'microsoft.signalrservice/signalr': 'websocket realtime',
  'microsoft.automation/automationaccounts': 'runbook automation',
  'microsoft.insights/actiongroups': 'alert oncall',
  'microsoft.insights/metricalerts': 'alert',
  'microsoft.insights/scheduledqueryrules': 'alert',
  'microsoft.web/serverfarms': 'plan hosting',
  'microsoft.compute/virtualmachines': 'vm server machine compute',
  'microsoft.compute/virtualmachinescalesets': 'vmss scale set machines',
  'microsoft.network/virtualnetworks': 'vnet network',
  'microsoft.network/networksecuritygroups': 'nsg firewall rules',
  'microsoft.network/azurefirewalls': 'firewall',
  'microsoft.network/applicationgateways': 'gateway waf',
  'microsoft.network/loadbalancers': 'load balancer lb',
  'microsoft.network/dnszones': 'dns domain',
  'microsoft.network/privatednszones': 'dns domain private',
  'microsoft.network/publicipaddresses': 'ip public',
  'microsoft.network/privateendpoints': 'private endpoint',
  'microsoft.insights/components': 'monitoring telemetry apm',
  'microsoft.operationalinsights/workspaces': 'logs workspace analytics',
  'microsoft.containerregistry/registries': 'registry docker images acr',
  'microsoft.managedidentity/userassignedidentities': 'identity msi',
  'microsoft.cognitiveservices/accounts': 'ai openai cognitive',
  'microsoft.apimanagement/service': 'apim gateway',
  'microsoft.logic/workflows': 'workflow logic',
  'microsoft.datafactory/factories': 'etl pipeline adf',
  'microsoft.cdn/profiles': 'cdn frontdoor',
};

/** Extra words for a kind: function apps, Logic Apps (Standard), Azure OpenAI. */
const KIND_SYNONYMS: Array<[RegExp, string]> = [
  // Logic Apps (Standard) are "functionapp,workflowapp": not function apps for the user.
  [/^(?!.*workflowapp).*functionapp/, 'func function functions serverless'],
  [/workflowapp/, 'logic workflow'],
  [/^openai$/, 'openai aoai gpt llm'],
];

/** All words that name a type ("vault", "postgres", "function"). */
export const TYPE_VOCAB: ReadonlySet<string> = new Set(
  [...Object.values(TYPE_SYNONYMS), ...KIND_SYNONYMS.map(([, w]) => w)].join(' ').split(/\s+/).filter(Boolean),
);

export function typeSynonyms(type: string, kind = ''): string {
  const k = kind.toLowerCase();
  // A function app or Logic App (Standard) is a Microsoft.Web/sites, but not a "web app".
  const notWeb = type.toLowerCase().startsWith('microsoft.web/sites') && /functionapp|workflowapp/.test(k);
  const base = notWeb ? '' : (TYPE_SYNONYMS[type.toLowerCase()] ?? '');
  const extra = k ? KIND_SYNONYMS.filter(([re]) => re.test(k)).map(([, w]) => w) : [];
  return [base, ...extra].filter(Boolean).join(' ');
}

/** Tags are stored as one string: "key=value" pairs, separated by \u0001. */
export const TAG_SEP = '\u0001';
const MAX_TAGS = 15;
const MAX_TAG_LEN = 80;

/** Packs ARG tags for the index. Keeps at most 15 tags, each cut to 80 characters. */
export function packTags(tags: unknown): string {
  if (!tags || typeof tags !== 'object') return '';
  const out: string[] = [];
  for (const [k, v] of Object.entries(tags as Record<string, unknown>)) {
    if (out.length >= MAX_TAGS) break;
    if (k.startsWith('hidden-')) continue; // portal links, not labels
    const s = `${k}=${v ?? ''}`.replace(/[\u0001\r\n]/g, ' ');
    out.push(s.length > MAX_TAG_LEN ? s.slice(0, MAX_TAG_LEN) : s);
  }
  return out.join(TAG_SEP);
}

export function unpackTags(packed: string | undefined): Map<string, string> {
  const m = new Map<string, string>();
  if (!packed) return m;
  for (const p of packed.split(TAG_SEP)) {
    const i = p.indexOf('=');
    if (i > 0) m.set(p.slice(0, i).toLowerCase(), p.slice(i + 1));
  }
  return m;
}

/**
 * Aliases: "pmt = payments" lines (or comma-separated). The palette replaces a
 * query word that is an alias key with its value before the search.
 */
export function parseAliases(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of text.split(/[\n,;]+/)) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const k = part.slice(0, i).trim().toLowerCase();
    const v = part.slice(i + 1).trim();
    if (k && v && !/\s/.test(k)) m.set(k, v);
  }
  return m;
}

export function applyAliases(query: string, aliases: Map<string, string>): string {
  if (!aliases.size) return query;
  return query.replace(/(^|\s)([^\s:!'^$]+)(?=\s|$)/g, (all, pre: string, w: string) => {
    const v = aliases.get(w.toLowerCase());
    return v ? pre + v : all;
  });
}
