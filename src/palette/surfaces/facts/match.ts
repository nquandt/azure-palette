/**
 * Facts: questions about one value of a resource ("sand container url",
 * "min tls version front door", "kubernetes version aks prod").
 *
 * No catalog: the card reads the live properties of the resource (and its child
 * resources) with Resource Graph, and this file matches the words of the user
 * with the property paths. A short synonym list connects user words with Azure
 * names ("url" -> fqdn, hostName, uri). Secret-like names are never shown.
 *
 * Also here: the words for metrics ("requests per minute") and for free IPs in
 * a subnet. All of it is pure code: test/facts.test.ts.
 */
import { partsOf } from '../../assume.ts';

/**
 * User words and the Azure name parts they match, best first. A word that is
 * not here matches only itself. Only words in this list (or METRIC_WORDS)
 * make a query a facts question: other words are for the resource.
 */
export const FACT_SYNONYMS: Record<string, readonly string[]> = {
  url: ['fqdn', 'url', 'uri', 'defaulthostname', 'hostname', 'hostnames', 'endpoint', 'endpoints', 'defaultdomain', 'domain', 'host'],
  urls: ['fqdn', 'url', 'uri', 'hostname', 'hostnames', 'endpoint', 'endpoints', 'domain'],
  uri: ['uri', 'url', 'fqdn', 'endpoint'],
  fqdn: ['fqdn', 'hostname', 'domain'],
  hostname: ['hostname', 'hostnames', 'fqdn', 'host'],
  host: ['hostname', 'host', 'fqdn'],
  domain: ['domain', 'defaultdomain', 'fqdn', 'hostname', 'dnssuffix'],
  domains: ['domain', 'domains', 'hostnames', 'customdomains'],
  endpoint: ['endpoint', 'endpoints', 'fqdn', 'uri', 'url'],
  endpoints: ['endpoints', 'endpoint'],
  dns: ['dns', 'fqdn', 'domain', 'dnssuffix', 'dnsservers'],
  ip: ['ip', 'ipaddress', 'staticip', 'address', 'addresses', 'ips'],
  ips: ['ip', 'ips', 'ipaddress', 'addresses', 'address'],
  address: ['address', 'addresses', 'ip', 'ipaddress'],
  cidr: ['prefix', 'addressprefix', 'addressprefixes', 'cidr'],
  prefix: ['prefix', 'addressprefix', 'addressprefixes'],
  port: ['port', 'targetport', 'exposedport', 'ports'],
  tls: ['tls', 'ssl'],
  ssl: ['ssl', 'tls'],
  https: ['https', 'httpsonly', 'tls'],
  min: ['min', 'minimum', 'minimal'],
  minimum: ['minimum', 'min', 'minimal'],
  max: ['max', 'maximum'],
  maximum: ['maximum', 'max'],
  version: ['version', 'versions'],
  kubernetes: ['kubernetes', 'k8s'],
  k8s: ['kubernetes', 'k8s'],
  sku: ['sku', 'tier'],
  tier: ['tier', 'sku'],
  size: ['size', 'vmsize', 'capacity', 'sizegb', 'sizeinbytes'],
  capacity: ['capacity', 'count'],
  replicas: ['replicas', 'replica', 'minreplicas', 'maxreplicas'],
  replica: ['replica', 'replicas'],
  nodes: ['count', 'nodes', 'node'],
  node: ['node', 'nodes', 'count'],
  count: ['count'],
  image: ['image', 'imagereference', 'linuxfxversion'],
  runtime: ['runtime', 'linuxfxversion', 'netframeworkversion', 'stack', 'version'],
  stack: ['stack', 'linuxfxversion', 'runtime'],
  state: ['state', 'status', 'provisioningstate', 'runningstatus', 'powerstate'],
  status: ['status', 'state', 'runningstatus'],
  public: ['public', 'publicnetworkaccess', 'external'],
  private: ['private', 'privateendpoint', 'privateendpointconnections'],
  network: ['network', 'networkacls', 'publicnetworkaccess', 'vnet'],
  access: ['access', 'publicnetworkaccess', 'networkacls'],
  firewall: ['firewall', 'firewallrules', 'iprules', 'networkacls'],
  zone: ['zone', 'zones', 'zoneredundant', 'availabilityzone'],
  zones: ['zones', 'zone', 'zoneredundant'],
  redundancy: ['redundancy', 'zoneredundant', 'replication', 'georedundant'],
  replication: ['replication', 'georeplication', 'redundancy'],
  backup: ['backup', 'backupretentiondays', 'retention'],
  retention: ['retention', 'retentiondays', 'retentionindays', 'backupretentiondays'],
  identity: ['identity', 'principalid', 'clientid', 'userassignedidentities'],
  principal: ['principalid', 'principal'],
  client: ['clientid', 'client'],
  tenant: ['tenantid', 'tenant'],
  certificate: ['certificate', 'thumbprint', 'expirationdate', 'expiry'],
  cert: ['certificate', 'thumbprint', 'expirationdate'],
  expiry: ['expirationdate', 'expiry', 'expires', 'expiration'],
  expires: ['expirationdate', 'expires', 'expiry', 'expiration'],
  http2: ['http20enabled', 'http2'],
  ftp: ['ftpsstate', 'ftp'],
  alwayson: ['alwayson'],
  scale: ['scale', 'minreplicas', 'maxreplicas', 'capacity', 'autoscale'],
  location: ['location', 'region'],
  region: ['location', 'region'],
  kind: ['kind'],
  vault: ['vaulturi'],
  subnet: ['subnet', 'subnetid', 'subnets', 'infrastructuresubnetid'],
  vnet: ['vnet', 'virtualnetwork', 'subnet', 'vnetconfiguration'],
  outbound: ['outbound', 'outboundipaddresses', 'outboundip'],
  inbound: ['inbound', 'inboundip'],
  storage: ['storage', 'storagesizegb', 'storageprofile'],
  database: ['database', 'databasename'],
  collation: ['collation'],
  admin: ['administratorlogin', 'admin', 'administrators'],
  login: ['login', 'administratorlogin'],
  java: ['javaversion', 'java'],
  python: ['pythonversion', 'python'],
  php: ['phpversion', 'php'],
  dotnet: ['netframeworkversion', 'dotnet'],
  revision: ['revision', 'latestrevisionname', 'latestreadyrevisionname', 'revisionsmode'],
  revisions: ['revision', 'revisionsmode', 'latestrevisionname'],
  workspace: ['workspace', 'workspaceid', 'customerid', 'logsdestination'],
  plan: ['serverfarmid', 'plan', 'appserviceplan'],
  os: ['ostype', 'os', 'osprofile', 'osdisk'],
  disk: ['disk', 'osdisk', 'disksizegb'],
  pricing: ['tier', 'sku', 'pricing'],
};

/** Words that ask for a metric, and the metric name parts they match (normalized: lower case, letters and digits). */
export const METRIC_WORDS: Record<string, readonly string[]> = {
  requests: ['requests', 'request', 'requestcount', 'httprequests', 'totalrequests', 'incomingrequests'],
  request: ['requests', 'request', 'requestcount'],
  rpm: ['requests', 'request'],
  rps: ['requests', 'request'],
  traffic: ['requests', 'bytesreceived', 'bytessent', 'networkin', 'networkout'],
  cpu: ['cpu', 'cpupercentage', 'percentagecpu', 'usagenanocores', 'cputime', 'nodecpuusagepercentage'],
  memory: ['memory', 'memorypercentage', 'workingset', 'memoryworkingset', 'workingsetbytes', 'memoryworkingsetbytes', 'nodememoryworkingsetpercentage'],
  latency: ['latency', 'responsetime', 'averageresponsetime', 'httpresponsetime', 'duration', 'successe2elatency'],
  '5xx': ['http5xx', '5xx', 'servererrors'],
  '4xx': ['http4xx', '4xx'],
  failures: ['failed', 'failures', 'errors', 'http5xx', 'servererrors'],
  connections: ['connections', 'activeconnections', 'connectioncount'],
  throughput: ['throughput', 'bytes', 'transactions'],
  transactions: ['transactions'],
  dtu: ['dtu', 'dtuconsumptionpercent'],
  messages: ['messages', 'incomingmessages', 'activemessages'],
  restarts: ['restartcount', 'restarts'],
  replicas: ['replicas', 'replicacount'],
  bytes: ['bytes'],
};

/** Words that are never resource words or fact words. */
const STOP = new Set(['what', 'whats', "what's", 'which', 'is', 'are', 'was', 'the', 'of', 'for', 'in', 'on', 'at', 'to', 'show', 'get', 'me', 'my', 'a', 'an', 'does', 'do', 'value', 'tell', 'how', 'many', 'much', 'its', 'it', 'and', 'with', 'by', 'from', 'over', 'during']);

/** Time words for metrics; findTime reads them. */
const TIME = /^(last|past|this|today|yesterday|hour|hours|day|days|week|weeks|minute|minutes|min|mins|h|d|m|\d+[hdmw]?|per|every|each|a|an)$/;

export interface FactAsk {
  kind: 'props' | 'metric' | 'subnets';
  /** The fact words, lower case ("min", "tls", "version"). */
  words: string[];
  /** The resource words, for the normal search. */
  rest: string;
  /** For metric: "per minute" asks for 1-minute buckets. */
  perMinute?: boolean;
}

const clean = (t: string) => t.toLowerCase().replace(/[?,.!]+$/g, '');

/**
 * Reads a facts question. Returns null if the query has no fact word or no
 * resource word left. "url" alone gives null: it needs a resource.
 */
export function parseFacts(q: string): FactAsk | null {
  const raw = q.trim().split(/\s+/).filter(Boolean);
  if (raw.length < 2) return null;
  const facts: string[] = [];
  const metric: string[] = [];
  const rest: string[] = [];
  let perMinute = false;
  let subnetWord = false;
  let freeWord = false;
  for (let i = 0; i < raw.length; i++) {
    const t = clean(raw[i]!);
    if (STOP.has(t) || !t) continue;
    // Search syntax (t:, quotes, !) is always for the resource.
    if (/[:'"!^$]/.test(t)) {
      rest.push(raw[i]!);
      continue;
    }
    if ((t === 'per' || t === 'a' || t === 'each' || t === 'every') && /^min(ute)?s?$/.test(clean(raw[i + 1] ?? ''))) {
      perMinute = true;
      i++;
      continue;
    }
    if (t === 'rpm') perMinute = true;
    if (t === 'available' || t === 'free' || t === 'unused' || t === 'remaining' || t === 'left') {
      freeWord = true;
      continue;
    }
    if (t === 'subnet' || t === 'subnets' || t === 'snet') subnetWord = true;
    if (METRIC_WORDS[t]) metric.push(t);
    else if (FACT_SYNONYMS[t] && !(t === 'subnet' || t === 'subnets')) facts.push(t);
    else if (metric.length && TIME.test(t)) continue;
    else rest.push(raw[i]!.replace(/[?,.!]+$/g, ''));
  }
  // "available ips in wms subnet": the free IPs of subnets named like the other words.
  if (freeWord && subnetWord && (facts.includes('ip') || facts.includes('ips') || facts.includes('address') || !facts.length)) {
    const words = rest.filter((w) => !/^(subnet|subnets|snet)$/i.test(w));
    return { kind: 'subnets', words: ['available', 'ips'], rest: words.join(' ') };
  }
  // A metric needs a metric word; "replicas" is both, a time word makes it a metric.
  const timeWord = raw.some((w) => /^(last|past|today|yesterday|\d+[hdmw])$/i.test(w)) || perMinute;
  if (metric.length && (timeWord || metric.some((m) => m !== 'replicas'))) {
    if (!rest.length) return null;
    return { kind: 'metric', words: metric, rest: [...rest, ...facts].join(' '), perMinute };
  }
  if (metric.includes('replicas')) facts.push('replicas');
  if (!facts.length || !rest.length) return null;
  return { kind: 'props', words: facts, rest: rest.join(' ') };
}

// ---------------------------------------------------------------------------
// Properties

/** Names that are never shown, even when a GET returns them. */
export const SECRET = /(password|secret|key$|keys$|token|connectionstring|sas|credential|certificatedata|pfx|signature)/i;

export interface Leaf {
  /** "configuration.ingress.fqdn", "subnets[0].properties.addressPrefix"; a child resource adds "customDomains/www › ". */
  path: string;
  value: string;
}

/** Leaves of a JSON value. Arrays of scalars become one leaf ("a, b"). At most `limit` leaves. */
export function flatten(v: unknown, prefix = '', out: Leaf[] = [], limit = 600, depth = 0): Leaf[] {
  if (out.length >= limit || depth > 8) return out;
  if (v === null || v === undefined) return out;
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== 'object')) {
      if (v.length) out.push({ path: prefix, value: v.map(String).join(', ') });
      return out;
    }
    v.slice(0, 50).forEach((x, i) => flatten(x, `${prefix}[${i}]`, out, limit, depth + 1));
    return out;
  }
  if (typeof v === 'object') {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (SECRET.test(k)) continue;
      flatten(x, prefix ? `${prefix}.${k}` : k, out, limit, depth + 1);
    }
    return out;
  }
  out.push({ path: prefix, value: String(v) });
  return out;
}

/** The name parts of a path: "configuration.ingress.targetPort" gives configuration, ingress, target, port, targetport. */
function pathTokens(path: string): { all: Set<string>; leaf: Set<string>; whole: Set<string> } {
  const segs = path.replace(/\[\d+\]/g, '').split(/[.›/ ]+/).filter(Boolean);
  const all = new Set<string>();
  const leaf = new Set<string>();
  const whole = new Set<string>();
  segs.forEach((s, i) => {
    const w = s.toLowerCase().replace(/[^a-z0-9]/g, '');
    whole.add(w);
    for (const p of [w, ...partsOf(s)]) {
      all.add(p);
      if (i === segs.length - 1) leaf.add(p);
    }
  });
  return { all, leaf, whole };
}

/**
 * How well a path matches the fact words, 0 to about 1.1. Each word must match
 * a part of the path (exact, or a part that starts with it). A match in the last
 * part and an earlier synonym count more; a deep path counts a little less.
 */
export function scorePath(path: string, words: readonly string[]): number {
  if (!words.length) return 0;
  const { all, leaf, whole } = pathTokens(path);
  let total = 0;
  for (const w of words) {
    const alts = FACT_SYNONYMS[w] ?? [w];
    let best = 0;
    alts.forEach((a, i) => {
      for (const t of all) {
        // A whole segment ("fqdn") counts more than a part of a name ("latestRevisionFqdn").
        const hit = t === a ? (whole.has(t) ? 1 : 0.92) : a.length >= 3 && t.startsWith(a) ? 0.85 : a.length >= 5 && t.includes(a) ? 0.7 : 0;
        if (!hit) continue;
        const s = hit * (1 - i * 0.03) * (leaf.has(t) ? 1 : 0.8);
        if (s > best) best = s;
      }
    });
    if (!best) return 0;
    total += best;
  }
  const depth = path.split(/[.[]/).length;
  return total / words.length - depth * 0.005;
}

export interface Match extends Leaf {
  score: number;
}

/** The best leaves for the words: all leaves with the top score (within 0.1), at most `max`. */
export function bestLeaves(leaves: readonly Leaf[], words: readonly string[], max = 8): Match[] {
  const scored = leaves.map((l) => ({ ...l, score: scorePath(l.path, words) })).filter((m) => m.score > 0);
  scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
  const top = scored[0]?.score ?? 0;
  return scored.filter((m) => m.score >= top - 0.1 && m.score >= 0.5).slice(0, max);
}

const ACR: Record<string, string> = { fqdn: 'FQDN', ip: 'IP', ips: 'IPs', tls: 'TLS', ssl: 'SSL', uri: 'URI', url: 'URL', urls: 'URLs', dns: 'DNS', id: 'ID', sku: 'SKU', vm: 'VM', os: 'OS', cpu: 'CPU', cidr: 'CIDR', '5xx': '5xx', '4xx': '4xx', rpm: 'RPM', rps: 'RPS', dtu: 'DTU', http2: 'HTTP/2', https: 'HTTPS', ftp: 'FTP', k8s: 'K8s' };

/** The fact words as a title: "min tls version" -> "Min TLS version". */
export function wordsTitle(words: readonly string[]): string {
  const s = words.map((w) => ACR[w] ?? w).join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "configuration.ingress.fqdn" -> "Configuration › Ingress › FQDN". */
export function prettyPath(path: string): string {
  return path
    .split('.')
    .filter((s) => s !== 'properties')
    .map((s) =>
      s
        .replace(/\[(\d+)\]/g, ' #$1')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(' ')
        .map((w, i) => ACR[w.toLowerCase()] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w.toLowerCase()))
        .join(' '),
    )
    .join(' › ');
}

// ---------------------------------------------------------------------------
// Subnets

/** The ARG query for the subnets whose name, or whose vnet name, has all the words. */
export function subnetKql(words: readonly string[]): string {
  const name = words.map((w) => `(tolower(subnet.name) contains '${w.replace(/[^a-z0-9._-]/g, '')}' or tolower(name) contains '${w.replace(/[^a-z0-9._-]/g, '')}')`).join(' and ');
  return [
    "resources | where type =~ 'microsoft.network/virtualnetworks'",
    '| mv-expand subnet = properties.subnets',
    name ? `| where ${name}` : '',
    '| project vnet = name, vnetId = id, name = tostring(subnet.name),',
    '  prefix = tostring(coalesce(subnet.properties.addressPrefix, subnet.properties.addressPrefixes[0])),',
    '  used = array_length(subnet.properties.ipConfigurations),',
    '  delegation = tostring(subnet.properties.delegations[0].properties.serviceName)',
    '| take 50 // palette-facts',
  ].join(' ');
}

/** Free IPs in an IPv4 subnet: all addresses minus the 5 that Azure keeps, minus the used ones. Null for IPv6 or a bad prefix. */
export function freeIps(prefix: string, used: number): { size: number; free: number } | null {
  const m = /^(\d{1,3})(\.\d{1,3}){3}\/(\d{1,2})$/.exec(prefix.trim());
  if (!m) return null;
  const bits = Number(m[3]);
  if (bits > 29 || bits < 8) return bits > 29 && bits <= 32 ? { size: 2 ** (32 - bits), free: 0 } : null;
  const size = 2 ** (32 - bits);
  return { size, free: Math.max(0, size - 5 - used) };
}

// ---------------------------------------------------------------------------
// Metrics

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface MetricDef {
  name: { value: string; localizedValue?: string };
  unit?: string;
  primaryAggregationType?: string;
  supportedAggregationTypes?: string[];
  metricAvailabilities?: Array<{ timeGrain?: string }>;
}

/** The metric definition that matches the words best, or undefined. */
export function pickMetric(defs: readonly MetricDef[], words: readonly string[]): MetricDef | undefined {
  let best: MetricDef | undefined;
  let bestScore = 0;
  for (const d of defs) {
    const names = [norm(d.name.value), norm(d.name.localizedValue ?? '')];
    let s = 0;
    for (const w of words) {
      const alts = METRIC_WORDS[w] ?? [w];
      let ws = 0;
      alts.forEach((a, i) => {
        for (const n of names) {
          const hit = n === a ? 1 : n.startsWith(a) ? 0.8 : n.includes(a) ? 0.6 : 0;
          ws = Math.max(ws, hit * (1 - i * 0.04));
        }
      });
      s += ws;
    }
    // Shorter names first on a tie: "Requests" before "RequestsInApplicationQueue".
    s -= norm(d.name.value).length * 0.001;
    if (s > bestScore) {
      bestScore = s;
      best = d;
    }
  }
  return bestScore > 0.4 ? best : undefined;
}

/** The bucket for a timespan: 1 minute up to 6 h (or when asked per minute), then 5 min, 1 h, 1 day. */
function isoMinutes(d: string): number | undefined {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(d);
  return m && d !== 'P' && d !== 'PT' ? Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : undefined;
}

function grainLabel(minutes: number): string {
  if (minutes === 1) return 'per minute';
  if (minutes < 60) return `per ${minutes} minutes`;
  if (minutes === 60) return 'per hour';
  if (minutes < 1440) return `per ${minutes / 60} hours`;
  return minutes === 1440 ? 'per day' : `per ${minutes / 1440} days`;
}

/**
 * The bucket the metric supports: the wanted one if it is listed, else the smallest larger one, else the
 * largest. Some metrics (storage UsedCapacity) have only 1-hour grains, and other grains get a 400.
 */
export function grainFor(d: MetricDef, wanted: { interval: string; label: string }): { interval: string; label: string } {
  const grains = [...new Set((d.metricAvailabilities ?? []).map((a) => a.timeGrain ?? ''))]
    .map((g) => ({ g, min: isoMinutes(g) }))
    .filter((x): x is { g: string; min: number } => !!x.min)
    .sort((a, b) => a.min - b.min);
  const want = isoMinutes(wanted.interval) ?? 1;
  if (!grains.length || grains.some((x) => x.min === want)) return wanted;
  const pick = grains.find((x) => x.min > want) ?? grains[grains.length - 1];
  return { interval: pick.g, label: grainLabel(pick.min) };
}

export function intervalFor(timespan: string, perMinute: boolean): { interval: string; label: string } {
  const minutes = isoMinutes(timespan) ?? 60;
  if (perMinute && minutes <= 1440) return { interval: 'PT1M', label: 'per minute' };
  if (minutes <= 360) return { interval: 'PT1M', label: 'per minute' };
  if (minutes <= 1440) return { interval: 'PT5M', label: 'per 5 minutes' };
  if (minutes <= 10080) return { interval: 'PT1H', label: 'per hour' };
  return { interval: 'P1D', label: 'per day' };
}

/** The aggregation to ask for: Total for counts, else the primary one. */
export function aggregationFor(d: MetricDef): string {
  const sup = d.supportedAggregationTypes ?? [];
  if (/count/i.test(d.unit ?? '') && (sup.includes('Total') || d.primaryAggregationType === 'Total')) return 'Total';
  return d.primaryAggregationType ?? 'Average';
}
