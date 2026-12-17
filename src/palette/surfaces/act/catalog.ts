/**
 * The Act catalog: actions that change a resource (restart, start, stop).
 *
 * One row per verb and resource type. To add an action, add a row to CATALOG
 * and the api-version of its type to API.
 *
 * test/arm-spec.test.ts checks each row against the Azure REST API specs
 * (test/fixtures/arm-spec.json, made by scripts/gen-arm-catalog.mts): the
 * operation exists, the api-version is the newest stable one, and a body is
 * sent when the spec requires one. See docs/arm-catalog.md.
 */
import { armErrorInfo, type ArmErrorInfo } from '../../../shared/armError.ts';
import type { ArmMethod, ArmResult } from '../../../shared/types.ts';

export type ActVerb = 'restart' | 'start' | 'stop' | 'enable' | 'disable';

/** An ARM call: the surface passes data.armRequest. */
export type Arm = (method: ArmMethod, path: string, apiVersion: string) => Promise<ArmResult>;

/** Live details read before the confirm (for example the active revision). */
export type Live = Record<string, string | number | undefined>;

/**
 * The api-version of each type: the newest stable version in the specs.
 * test/arm-spec.test.ts fails when the specs have a newer one: update it here
 * and check the load functions (they read fields of the GET answer).
 */
export const API: Record<string, string> = {
  'microsoft.app/containerapps': '2026-07-01',
  'microsoft.app/jobs': '2026-07-01',
  'microsoft.web/sites': '2026-09-01',
  'microsoft.web/sites/slots': '2026-09-01',
  'microsoft.compute/virtualmachines': '2026-04-01',
  'microsoft.compute/virtualmachinescalesets': '2026-04-01',
  'microsoft.containerservice/managedclusters': '2026-09-01',
  'microsoft.containerinstance/containergroups': '2026-07-01',
  'microsoft.dbforpostgresql/flexibleservers': '2026-10-01',
  'microsoft.dbformysql/flexibleservers': '2024-12-30',
  'microsoft.network/applicationgateways': '2026-05-01',
  'microsoft.logic/workflows': '2019-05-01',
};

/**
 * Types whose newest spec version ARM does not serve yet (the call fails with InvalidResourceType or
 * NoRegisteredProviderFound). Check with GET /subscriptions/{id}/providers/{namespace}?api-version=2021-04-01
 * (resourceTypes[].apiVersions). Remove a row when ARM lists the API version.
 */
export const ROLLOUT: Record<string, string> = {
  'microsoft.web/sites': '2026-08-01',
  'microsoft.web/sites/slots': '2026-08-01',
};
const api = (type: string) => ROLLOUT[type] ?? API[type]!;

export interface ActionDef {
  /** Lower-case resource type. */
  type: string;
  verb: ActVerb;
  /** The button and the row title, for example "Restart". */
  title: string;
  /** The confirm question, for example "Restart the active revision?". */
  question: string;
  /** Stop-like: the button is red. */
  danger?: boolean;
  method: ArmMethod;
  apiVersion: string;
  /** The JSON body, if the operation needs one. */
  body?: unknown;
  /** The permission action the user needs. */
  permission: string;
  /** A built-in role that has the permission. */
  role: string;
  /** The portal blade to open instead, and its name on the button. */
  blade: string;
  bladeLabel: string;
  /** Reads live details with GET calls. Optional. */
  load?(id: string, arm: Arm): Promise<Live>;
  /** The path of the call. */
  path(id: string, live: Live): string;
  /** What happens, in one or two short sentences. */
  confirm(name: string, live: Live): string;
}

// ---------------------------------------------------------------------------
// Verb grammar

/** Each word maps to a verb. The intent verbs (logs, iam, open, ...) are not here. */
const WORDS: Record<string, ActVerb> = {
  restart: 'restart',
  reboot: 'restart',
  bounce: 'restart',
  recycle: 'restart',
  start: 'start',
  // A job "runs"; for other types run means start too.
  run: 'start',
  trigger: 'start',
  enable: 'enable',
  stop: 'stop',
  shutdown: 'stop',
  deallocate: 'stop',
  disable: 'disable',
};

/** Two-word verbs. They are found before the one-word verbs. */
const PAIRS: Record<string, ActVerb> = {
  'turn on': 'start',
  'power on': 'start',
  'shut down': 'stop',
  'turn off': 'stop',
  'power off': 'stop',
};

const SKIP = new Set(['the', 'please', 'a', 'an', 'my', 'now', 'in', 'on', 'for', 'of', 'to']);

/** Finds an action verb in a query: "restart orders api prod" gives restart and "orders api prod". */
export function parseAct(q: string): { verb: ActVerb; rest: string } | null {
  const raw = q.trim().split(/\s+/).filter(Boolean);
  if (raw.length < 2) return null;
  const lower = raw.map((t) => t.toLowerCase());
  let verb: ActVerb | undefined;
  const keep: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = lower[i]!;
    // Search syntax is always part of the resource words.
    if (/[:'!^$]/.test(t)) {
      keep.push(raw[i]!);
      continue;
    }
    const pair = !verb && i + 1 < raw.length ? PAIRS[`${t} ${lower[i + 1]}`] : undefined;
    if (pair) {
      verb = pair;
      i++;
      continue;
    }
    if (!verb && WORDS[t]) {
      verb = WORDS[t];
      continue;
    }
    if (SKIP.has(t)) continue;
    keep.push(raw[i]!);
  }
  if (!verb || !keep.length) return null;
  return { verb, rest: keep.join(' ') };
}

// ---------------------------------------------------------------------------
// Catalog

const last = (id: string) => id.split('/').pop() ?? id;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
type Props = { properties?: Record<string, unknown> } | null;

/** The active revision of a container app and its replica count. */
async function loadContainerApp(id: string, arm: Arm): Promise<Live> {
  const app = (await arm('GET', id, api('microsoft.app/containerapps'))).body as Props;
  const rev = str(app?.properties?.latestReadyRevisionName);
  if (!rev) throw new Error('The app has no ready revision.');
  const r = (await arm('GET', `${id}/revisions/${rev}`, api('microsoft.app/containerapps'))).body as Props;
  return { revision: rev, replicas: num(r?.properties?.replicas) };
}

/** The state of an app (Running, Stopped). */
const loadState = (apiVersion: string) => async (id: string, arm: Arm): Promise<Live> => {
  const r = (await arm('GET', id, apiVersion)).body as Props;
  return { state: str(r?.properties?.state) };
};

/** The power state of a VM, from its instance view. */
async function loadVm(id: string, arm: Arm): Promise<Live> {
  const r = (await arm('GET', `${id}/instanceView`, api('microsoft.compute/virtualmachines'))).body as { statuses?: Array<{ code?: string; displayStatus?: string }> } | null;
  const power = r?.statuses?.find((s) => s.code?.startsWith('PowerState/'));
  return { state: power?.displayStatus };
}

/** The power state and node count of an AKS cluster. */
async function loadAks(id: string, arm: Arm): Promise<Live> {
  const r = (await arm('GET', id, api('microsoft.containerservice/managedclusters'))).body as Props;
  const p = r?.properties as { powerState?: { code?: string }; agentPoolProfiles?: Array<{ count?: number }> } | undefined;
  const nodes = p?.agentPoolProfiles?.reduce((n, a) => n + (a.count ?? 0), 0);
  return { state: p?.powerState?.code, nodes };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const stateText = (live: Live) => (live.state ? ` It is ${String(live.state).toLowerCase()} now.` : '');

const CA = 'microsoft.app/containerapps';
const WEB = 'microsoft.web/sites';
const VM = 'microsoft.compute/virtualmachines';
const AKS = 'microsoft.containerservice/managedclusters';
const LOGIC = 'microsoft.logic/workflows';
const SLOT = 'microsoft.web/sites/slots';
const VMSS = 'microsoft.compute/virtualmachinescalesets';
const ACI = 'microsoft.containerinstance/containergroups';
const JOB = 'microsoft.app/jobs';
const PG = 'microsoft.dbforpostgresql/flexibleservers';
const MYSQL = 'microsoft.dbformysql/flexibleservers';
const AGW = 'microsoft.network/applicationgateways';

/** The state of a flexible server (Ready, Stopped). */
const loadServer = (apiVersion: string) => async (id: string, arm: Arm): Promise<Live> => {
  const r = (await arm('GET', id, apiVersion)).body as Props;
  return { state: str(r?.properties?.state) };
};

/** The operational state of an application gateway (Running, Stopped). */
async function loadAgw(id: string, arm: Arm): Promise<Live> {
  const r = (await arm('GET', id, api('microsoft.network/applicationgateways'))).body as Props;
  return { state: str(r?.properties?.operationalState) };
}

/** The instance count of a scale set. */
async function loadVmss(id: string, arm: Arm): Promise<Live> {
  const r = (await arm('GET', id, api('microsoft.compute/virtualmachinescalesets'))).body as { sku?: { capacity?: number } } | null;
  return { instances: num(r?.sku?.capacity) };
}
const instancesText = (live: Live) => (typeof live.instances === 'number' ? ` (${plural(live.instances, 'instance')})` : '');

/** Start, stop and restart of a database flexible server: the same three calls for PostgreSQL and MySQL. */
function flexibleServer(type: string, provider: string, product: string, restartBody?: unknown): ActionDef[] {
  const apiVersion = api(type);
  const base = { role: 'Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadServer(apiVersion) };
  return [
    post(type, 'restart', 'restart', apiVersion, provider, {
      ...base, title: 'Restart', question: `Restart the ${product} server?`, ...(restartBody !== undefined ? { body: restartBody } : {}),
      confirm: (name, live) => `Restarts ${name}.${stateText(live)} Open connections drop for about a minute.`,
    }),
    post(type, 'start', 'start', apiVersion, provider, {
      ...base, title: 'Start', question: `Start the ${product} server?`,
      confirm: (name, live) => `Starts ${name}.${stateText(live)} Compute billing starts again.`,
    }),
    post(type, 'stop', 'stop', apiVersion, provider, {
      ...base, title: 'Stop', question: `Stop the ${product} server?`, danger: true,
      confirm: (name, live) => `Stops ${name}.${stateText(live)} Apps cannot connect. Azure starts it again after 7 days.`,
    }),
  ];
}

/** A plain POST on {id}/<op>. */
function post(type: string, verb: ActVerb, op: string, apiVersion: string, provider: string, rest: Omit<ActionDef, 'type' | 'verb' | 'method' | 'apiVersion' | 'permission' | 'path'>): ActionDef {
  return { type, verb, method: 'POST', apiVersion, permission: `${provider}/${op}/action`, path: (id) => `${id}/${op}`, ...rest };
}

export const CATALOG: ActionDef[] = [
  {
    type: CA,
    verb: 'restart',
    title: 'Restart',
    question: 'Restart the active revision?',
    method: 'POST',
    apiVersion: api(CA),
    permission: 'Microsoft.App/containerApps/revisions/restart/action',
    role: 'Contributor',
    blade: 'revisionManagement',
    bladeLabel: 'Revisions',
    load: loadContainerApp,
    path: (id, live) => `${id}/revisions/${live.revision}/restart`,
    confirm: (_, live) =>
      `Restarts ${live.revision}${typeof live.replicas === 'number' ? ` (${plural(live.replicas, 'replica')})` : ''}. Requests can fail for about 30 seconds.`,
  },
  post(CA, 'start', 'start', api(CA), 'Microsoft.App/containerApps', {
    title: 'Start', question: 'Start the container app?', role: 'Contributor', blade: 'overview', bladeLabel: 'Overview',
    confirm: (name) => `Starts ${name} and its active revisions.`,
  }),
  post(CA, 'stop', 'stop', api(CA), 'Microsoft.App/containerApps', {
    title: 'Stop', question: 'Stop the container app?', danger: true, role: 'Contributor', blade: 'overview', bladeLabel: 'Overview',
    confirm: (name) => `Stops ${name}. It serves no requests until you start it again.`,
  }),
  post(WEB, 'restart', 'restart', api(WEB), 'Microsoft.Web/sites', {
    title: 'Restart', question: 'Restart the app?', role: 'Website Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(WEB)),
    confirm: (name, live) => `Restarts ${name}.${stateText(live)} Requests can fail for about 30 seconds.`,
  }),
  post(WEB, 'start', 'start', api(WEB), 'Microsoft.Web/sites', {
    title: 'Start', question: 'Start the app?', role: 'Website Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(WEB)),
    confirm: (name, live) => `Starts ${name}.${stateText(live)}`,
  }),
  post(WEB, 'stop', 'stop', api(WEB), 'Microsoft.Web/sites', {
    title: 'Stop', question: 'Stop the app?', danger: true, role: 'Website Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(WEB)),
    confirm: (name, live) => `Stops ${name}.${stateText(live)} It serves no requests until you start it again.`,
  }),
  post(VM, 'restart', 'restart', api(VM), 'Microsoft.Compute/virtualMachines', {
    title: 'Restart', question: 'Restart the virtual machine?', role: 'Virtual Machine Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadVm,
    confirm: (name, live) => `Restarts ${name}.${stateText(live)} It is down for a few minutes.`,
  }),
  post(VM, 'start', 'start', api(VM), 'Microsoft.Compute/virtualMachines', {
    title: 'Start', question: 'Start the virtual machine?', role: 'Virtual Machine Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadVm,
    confirm: (name, live) => `Starts ${name}.${stateText(live)} Compute billing starts again.`,
  }),
  post(VM, 'stop', 'deallocate', api(VM), 'Microsoft.Compute/virtualMachines', {
    title: 'Stop', question: 'Stop and deallocate the virtual machine?', danger: true, role: 'Virtual Machine Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadVm,
    confirm: (name, live) => `Stops ${name} and frees its compute.${stateText(live)} A dynamic public IP can change.`,
  }),
  post(AKS, 'start', 'start', api(AKS), 'Microsoft.ContainerService/managedClusters', {
    title: 'Start', question: 'Start the cluster?', role: 'Azure Kubernetes Service Contributor Role', blade: 'overview', bladeLabel: 'Overview', load: loadAks,
    confirm: (name, live) => `Starts ${name}.${stateText(live)} This can take several minutes.`,
  }),
  post(AKS, 'stop', 'stop', api(AKS), 'Microsoft.ContainerService/managedClusters', {
    title: 'Stop', question: 'Stop the cluster?', danger: true, role: 'Azure Kubernetes Service Contributor Role', blade: 'overview', bladeLabel: 'Overview', load: loadAks,
    confirm: (name, live) =>
      `Stops ${name}${typeof live.nodes === 'number' ? ` and its ${plural(live.nodes, 'node')}` : ''}.${stateText(live)} Workloads stop until you start it.`,
  }),
  post(SLOT, 'restart', 'restart', api(SLOT), 'Microsoft.Web/sites/slots', {
    title: 'Restart', question: 'Restart the slot?', role: 'Website Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(WEB)),
    confirm: (name, live) => `Restarts the slot ${name}.${stateText(live)}`,
  }),
  post(SLOT, 'start', 'start', api(SLOT), 'Microsoft.Web/sites/slots', {
    title: 'Start', question: 'Start the slot?', role: 'Website Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(WEB)),
    confirm: (name, live) => `Starts the slot ${name}.${stateText(live)}`,
  }),
  post(SLOT, 'stop', 'stop', api(SLOT), 'Microsoft.Web/sites/slots', {
    title: 'Stop', question: 'Stop the slot?', danger: true, role: 'Website Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(WEB)),
    confirm: (name, live) => `Stops the slot ${name}.${stateText(live)}`,
  }),
  post(VMSS, 'restart', 'restart', api(VMSS), 'Microsoft.Compute/virtualMachineScaleSets', {
    title: 'Restart', question: 'Restart all instances of the scale set?', role: 'Virtual Machine Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadVmss,
    confirm: (name, live) => `Restarts all instances of ${name}${instancesText(live)} at the same time.`,
  }),
  post(VMSS, 'start', 'start', api(VMSS), 'Microsoft.Compute/virtualMachineScaleSets', {
    title: 'Start', question: 'Start all instances of the scale set?', role: 'Virtual Machine Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadVmss,
    confirm: (name, live) => `Starts all instances of ${name}${instancesText(live)}. Compute billing starts again.`,
  }),
  post(VMSS, 'stop', 'deallocate', api(VMSS), 'Microsoft.Compute/virtualMachineScaleSets', {
    title: 'Stop', question: 'Stop and deallocate all instances?', danger: true, role: 'Virtual Machine Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadVmss,
    confirm: (name, live) => `Stops all instances of ${name}${instancesText(live)} and frees their compute.`,
  }),
  post(ACI, 'restart', 'restart', api(ACI), 'Microsoft.ContainerInstance/containerGroups', {
    title: 'Restart', question: 'Restart the container group?', role: 'Contributor', blade: 'overview', bladeLabel: 'Overview',
    confirm: (name) => `Restarts all containers in ${name}. They pull their images again.`,
  }),
  post(ACI, 'start', 'start', api(ACI), 'Microsoft.ContainerInstance/containerGroups', {
    title: 'Start', question: 'Start the container group?', role: 'Contributor', blade: 'overview', bladeLabel: 'Overview',
    confirm: (name) => `Starts all containers in ${name}.`,
  }),
  post(ACI, 'stop', 'stop', api(ACI), 'Microsoft.ContainerInstance/containerGroups', {
    title: 'Stop', question: 'Stop the container group?', danger: true, role: 'Contributor', blade: 'overview', bladeLabel: 'Overview',
    confirm: (name) => `Stops all containers in ${name}. Data that is not in a volume is lost.`,
  }),
  post(JOB, 'start', 'start', api(JOB), 'Microsoft.App/jobs', {
    title: 'Run now', question: 'Start a run of the job now?', role: 'Contributor', blade: 'executionHistory', bladeLabel: 'Execution history',
    confirm: (name) => `Starts one run of ${name} with its current template.`,
  }),
  ...flexibleServer(PG, 'Microsoft.DBforPostgreSQL/flexibleServers', 'PostgreSQL'),
  // MySQL restart needs a body. Its fields are optional: {} is a plain restart without failover.
  ...flexibleServer(MYSQL, 'Microsoft.DBforMySQL/flexibleServers', 'MySQL', {}),
  post(AGW, 'start', 'start', api(AGW), 'Microsoft.Network/applicationGateways', {
    title: 'Start', question: 'Start the application gateway?', role: 'Network Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadAgw,
    confirm: (name, live) => `Starts ${name}.${stateText(live)} This can take several minutes. Billing starts again.`,
  }),
  post(AGW, 'stop', 'stop', api(AGW), 'Microsoft.Network/applicationGateways', {
    title: 'Stop', question: 'Stop the application gateway?', danger: true, role: 'Network Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadAgw,
    confirm: (name, live) => `Stops ${name}.${stateText(live)} It serves no traffic until you start it.`,
  }),
  post(LOGIC, 'enable', 'enable', api(LOGIC), 'Microsoft.Logic/workflows', {
    title: 'Enable', question: 'Enable the workflow?', role: 'Logic App Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(LOGIC)),
    confirm: (name, live) => `Enables ${name}. Its triggers run again.${stateText(live)}`,
  }),
  post(LOGIC, 'disable', 'disable', api(LOGIC), 'Microsoft.Logic/workflows', {
    title: 'Disable', question: 'Disable the workflow?', danger: true, role: 'Logic App Contributor', blade: 'overview', bladeLabel: 'Overview', load: loadState(api(LOGIC)),
    confirm: (name, live) => `Disables ${name}. Its triggers stop firing.${stateText(live)}`,
  }),
];

/** The action for a verb on a resource type, or undefined. */
export function findAction(verb: ActVerb, type: string): ActionDef | undefined {
  const t = type.toLowerCase();
  return CATALOG.find((a) => a.verb === verb && a.type === t);
}

/** The call in short, for example "POST …/revisions/v42/restart". */
export function shortOperation(def: ActionDef, id: string, live: Live): string {
  const name = last(id);
  let rel = def.path(id, live).slice(id.length);
  if (rel.split('/').length <= 2) rel = `/${name}${rel}`;
  return `${def.method} …${rel.replace(`/${name}--`, '/')}`;
}

// ---------------------------------------------------------------------------
// Permissions

export interface Permission {
  actions?: string[];
  notActions?: string[];
}

/** An action pattern with * wildcards, case-insensitive. */
function matches(pattern: string, action: string): boolean {
  const re = new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('.*')}$`, 'i');
  return re.test(action);
}

/**
 * True if one of the permissions (one per role assignment) has the action in
 * its actions and not in its notActions. This is how Azure adds up roles.
 */
export function hasPermission(perms: readonly Permission[], action: string): boolean {
  return perms.some((p) => (p.actions ?? []).some((a) => matches(a, action)) && !(p.notActions ?? []).some((n) => matches(n, action)));
}

/** The permissions endpoint of a resource (GET, api-version 2022-04-01). */
export const permissionsPath = (id: string) => `${id}/providers/Microsoft.Authorization/permissions`;
export const PERMISSIONS_API = '2022-04-01';

/** Reads the state of a long operation from one poll answer: done, failed (with the text) or running. */
export function pollState(r: ArmResult): { done: true; error?: string; info?: ArmErrorInfo } | { done: false } {
  const b = r.body as { status?: string; error?: { message?: string; code?: string } } | null;
  const status = b?.status?.toLowerCase();
  if (status === 'succeeded') return { done: true };
  if (status === 'failed' || status === 'canceled' || status === 'cancelled') {
    const info = armErrorInfo(r.status, b?.error ? { error: b.error } : null, { message: b?.error?.message ?? `The operation ${status}.` });
    return { done: true, error: b?.error?.message ?? b?.error?.code ?? `The operation ${status}.`, info };
  }
  // A Location poll: 202 while it runs, then 200 or 204.
  if (!status && r.status !== 202) return { done: true };
  return { done: false };
}
