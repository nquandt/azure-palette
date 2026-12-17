/**
 * Ask: the parts without DOM or network, so tests can run them.
 * - looksLikeQuestion: when the palette shows the Ask row.
 * - TOOLS and checkTool: the read-only tools the model can call, and the check
 *   of their arguments (the scope must be in a subscription of the index).
 * - compactResult: makes a tool result small before it goes to the model.
 * - parseAnswer and parseInline: the model's final answer, as plain data.
 */

const QUESTION_WORDS = new Set(['why', 'how', 'what', 'who', 'which', 'can', 'does', 'is']);

/** True if the text reads like a question for the team's model. Runs on each key: keep it cheap. */
export function looksLikeQuestion(q: string): boolean {
  const t = q.trim();
  // "?" opens the help view and ">" the commands: never Ask.
  if (/^[?>]/.test(t)) return false;
  if (t.endsWith('?')) return t.replace(/\?+$/, '').trim().length >= 3;
  const words = t.split(/\s+/);
  return words.length >= 4 && QUESTION_WORDS.has(words[0]!.toLowerCase());
}

// ---------------------------------------------------------------------------
// Resources for the model

/** Words that never name a resource. */
const STOP = new Set(
  ('why how what who which can cant can\'t cannot does doesn\'t is isn\'t are was were do did the a an to in on of for from ' +
    'and or my our we i you it this that with at by be been not no deploy deploys deploying access get see read write ' +
    'fail failed failing work working broken down error errors happen happened change changed changes last today yesterday ' +
    'who\'s what\'s where when there their them they me us has have had any all some').split(' '),
);

/** The words of a question that can name a resource ("orders", "prod"). */
export function resourceWords(question: string): string[] {
  return question
    .toLowerCase()
    .replace(/[?!.,;:"()]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP.has(w));
}

export interface AskResource {
  id: string;
  name: string;
  type: string;
}

// ---------------------------------------------------------------------------
// Tools

/** The tool definitions in OpenAI function-calling format. All are read-only. */
export const TOOLS = [
  tool('get_role_assignments', 'Role assignments that apply at a scope (at the scope and inherited from above).', { scope: 'ARM ID of a subscription, resource group or resource.' }),
  tool('get_deny_assignments', 'Deny assignments that apply at a scope.', { scope: 'ARM ID of a subscription, resource group or resource.' }),
  tool('get_activity_log', 'Activity log events (writes, deployments, failures, with the caller) of a scope.', {
    scope: 'ARM ID of a subscription, resource group or resource.',
    hours: 'How many hours back (1 to 168).',
  }),
  tool('get_resource', 'The properties of one resource, resource group or subscription.', { id: 'ARM ID.' }),
  tool('resource_graph', 'A read-only Azure Resource Graph (KQL) query, for example "resources | where type =~ \'microsoft.web/sites\' | project id, name".', { query: 'The KQL query.' }),
] as const;

function tool(name: string, description: string, params: Record<string, string>) {
  const properties: Record<string, { type: string; description: string }> = {};
  for (const [k, d] of Object.entries(params)) properties[k] = { type: k === 'hours' ? 'integer' : 'string', description: d };
  return { type: 'function' as const, function: { name, description, parameters: { type: 'object', properties, required: Object.keys(params) } } };
}

/** What the palette runs for one tool call. Always a GET or a Resource Graph query. */
export type ToolPlan =
  | { kind: 'arm'; url: string; label: string; step: string }
  | { kind: 'arg'; query: string; label: string; step: string };

const ARM = 'https://management.azure.com';
const SCOPE = /^\/subscriptions\/([0-9a-f-]{36})(?:\/resourceGroups\/[\w.()-]+(?:\/providers\/[\w./() -]+)?)?$/i;
/** Resource Graph tables. A query must start with one of them. */
const ARG_TABLES = /^\s*(resources|resourcecontainers|authorizationresources|advisorresources|healthresources|policyresources|securityresources|servicehealthresources|maintenanceresources)\b/i;

/** Last part of an ID, or the subscription name. */
export function shortName(id: string, subs: Record<string, string>): string {
  const segs = id.split('/').filter(Boolean);
  if (segs.length === 2) return subs[segs[1]!.toLowerCase()] ?? subs[segs[1]!] ?? segs[1]!;
  return segs[segs.length - 1] ?? id;
}

/** Checks a scope: an ARM ID in a subscription of the index. Returns the clean ID or throws. */
export function checkScope(scope: unknown, subs: Record<string, string>): string {
  const s = String(scope ?? '').trim().replace(/\/+$/, '');
  const m = SCOPE.exec(s);
  if (!m || s.includes('..')) throw new Error(`Not an ARM ID: ${s.slice(0, 120)}`);
  const known = Object.keys(subs).some((k) => k.toLowerCase() === m[1]!.toLowerCase());
  if (!known) throw new Error('The scope is not in a subscription of your index.');
  return s;
}

/** Checks a Resource Graph query: a plain read query on a known table, nothing else. */
export function checkArgQuery(query: unknown): string {
  const q = String(query ?? '').trim();
  if (!q || q.length > 2000) throw new Error('The query is empty or too long.');
  if (!ARG_TABLES.test(q)) throw new Error('Only plain Resource Graph read queries are allowed.');
  // No control commands, several statements or functions that are not read queries.
  if (/(^|[\n;])\s*\./.test(q) || q.includes(';')) throw new Error('Only plain Resource Graph read queries are allowed.');
  return q;
}

const kqlString = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * Turns a tool call from the model into a read-only call, after its arguments
 * pass the checks. Throws with a short reason (that goes back to the model).
 */
export function planTool(name: string, rawArgs: unknown, subs: Record<string, string>, now = Date.now()): ToolPlan {
  let args: Record<string, unknown>;
  try {
    args = typeof rawArgs === 'string' ? (JSON.parse(rawArgs || '{}') as Record<string, unknown>) : ((rawArgs ?? {}) as Record<string, unknown>);
  } catch {
    throw new Error('The arguments are not JSON.');
  }
  switch (name) {
    case 'get_role_assignments': {
      const s = checkScope(args.scope, subs);
      const n = shortName(s, subs);
      return {
        kind: 'arm',
        url: `${ARM}${s}/providers/Microsoft.Authorization/roleAssignments?api-version=2022-04-01&$filter=${encodeURIComponent('atScope()')}`,
        label: `Role assignments · ${n}`,
        step: `Reading role assignments on ${n}`,
      };
    }
    case 'get_deny_assignments': {
      const s = checkScope(args.scope, subs);
      const n = shortName(s, subs);
      return {
        kind: 'arm',
        url: `${ARM}${s}/providers/Microsoft.Authorization/denyAssignments?api-version=2022-04-01`,
        label: `Deny assignments · ${n}`,
        step: `Reading deny assignments on ${n}`,
      };
    }
    case 'get_activity_log': {
      const s = checkScope(args.scope, subs);
      const hours = Math.max(1, Math.min(168, Math.round(Number(args.hours) || 24)));
      const sub = s.split('/')[2]!;
      const rg = /\/resourceGroups\/([^/]+)/i.exec(s)?.[1];
      const from = new Date(now - hours * 3_600_000).toISOString();
      const to = new Date(now).toISOString();
      let filter = `eventTimestamp ge '${from}' and eventTimestamp le '${to}'`;
      if (/\/providers\//i.test(s)) filter += ` and resourceUri eq '${s}'`;
      else if (rg) filter += ` and resourceGroupName eq '${rg}'`;
      const select = 'eventTimestamp,operationName,status,subStatus,caller,resourceId,properties';
      const n = shortName(s, subs);
      return {
        kind: 'arm',
        url: `${ARM}/subscriptions/${sub}/providers/Microsoft.Insights/eventtypes/management/values?api-version=2015-04-01&$filter=${encodeURIComponent(filter)}&$select=${select}`,
        label: `Activity log · ${n} · ${hours} h`,
        step: `Reading the activity log of ${n} (${hours} h)`,
      };
    }
    case 'get_resource': {
      const s = checkScope(args.id, subs);
      const n = shortName(s, subs);
      const table = /\/providers\//i.test(s) ? 'resources' : 'resourcecontainers';
      return { kind: 'arg', query: `${table} | where id =~ ${kqlString(s)}`, label: `Resource · ${n}`, step: `Reading ${n}` };
    }
    case 'resource_graph': {
      const q = checkArgQuery(args.query);
      return { kind: 'arg', query: q, label: 'Resource Graph query', step: 'Running a Resource Graph query' };
    }
    default:
      throw new Error(`Unknown tool: ${String(name).slice(0, 60)}`);
  }
}

// ---------------------------------------------------------------------------
// Results for the model

/** Built-in roles by definition GUID, so the model sees names (role assignments have only the GUID). */
const ROLES: Record<string, string> = {
  '8e3af657-a8ff-443c-a75c-2fe8c4bcb635': 'Owner',
  'b24988ac-6180-42a0-ab88-20f7382dd24c': 'Contributor',
  'acdd72a7-3385-48ef-bd42-f606fba81ae7': 'Reader',
  '18d7d88d-d35e-4fb5-a5c3-7773c20a72d9': 'User Access Administrator',
  'f58310d9-a9f6-439a-9e8d-f62e7b41a168': 'Role Based Access Control Administrator',
  'de139f84-1756-47ae-9be6-808fbbe84772': 'Website Contributor',
  'ad710c24-b039-4e85-a019-deb4a06e8570': 'Container Apps Contributor',
  '7f951dda-4ed3-4680-a7ca-43fe172d538d': 'AcrPull',
  '8311e382-0749-4cb8-b61a-304f252e45ec': 'AcrPush',
  '4633458b-17de-408a-b874-0445c86b69e6': 'Key Vault Secrets User',
  '00482a5a-887f-4fb3-b363-3b7fe8e74483': 'Key Vault Administrator',
  'ba92f5b4-2d11-453d-a403-e96b0029c9fe': 'Storage Blob Data Contributor',
};

const text = (v: unknown, max = 300) => (v === undefined || v === null ? undefined : String(v).slice(0, max));

function compactItem(x: Record<string, unknown>): Record<string, unknown> {
  const p = (x.properties ?? {}) as Record<string, unknown>;
  // A role assignment.
  if (p.roleDefinitionId && p.principalId) {
    const guid = String(p.roleDefinitionId).split('/').pop()!.toLowerCase();
    return { role: ROLES[guid] ?? `role ${guid}`, principalId: p.principalId, principalType: p.principalType, scope: p.scope, condition: text(p.condition) };
  }
  // A deny assignment.
  if (p.denyAssignmentName) {
    return { name: p.denyAssignmentName, scope: p.scope, permissions: p.permissions, principals: p.principals, excludePrincipals: p.excludePrincipals };
  }
  // An activity log event.
  if (x.eventTimestamp) {
    const v = (o: unknown) => (o && typeof o === 'object' ? ((o as Record<string, unknown>).localizedValue ?? (o as Record<string, unknown>).value) : o);
    return {
      time: x.eventTimestamp,
      operation: v(x.operationName),
      status: v(x.status),
      subStatus: v(x.subStatus) || undefined,
      caller: x.caller,
      resource: x.resourceId,
      message: text(p.statusMessage, 400),
    };
  }
  return x;
}

/** Makes a tool result small (key fields, at most 40 items, at most maxChars) and returns it as JSON text. */
export function compactResult(body: unknown, maxChars = 6000): string {
  const list = Array.isArray(body) ? body : Array.isArray((body as { value?: unknown })?.value) ? (body as { value: unknown[] }).value : undefined;
  if (list) {
    const all = list.slice(0, 40).map((x) => (x && typeof x === 'object' ? compactItem(x as Record<string, unknown>) : x));
    // Fewer items until it fits, so the model still gets valid JSON.
    for (let n = all.length; ; n = Math.floor(n / 2)) {
      const out = { count: list.length, items: all.slice(0, n), ...(n < list.length ? { note: `Only the first ${n} of ${list.length}.` } : {}) };
      const s = JSON.stringify(out);
      if (s.length <= maxChars || n <= 1) return s.length <= maxChars ? s : cut(s, maxChars);
    }
  }
  return cut(JSON.stringify(body) ?? 'null', maxChars);
}

function cut(s: string, maxChars: number): string {
  return s.length <= maxChars ? s : `${s.slice(0, maxChars)} …(cut: the result was ${s.length} characters)`;
}

// ---------------------------------------------------------------------------
// The answer

/** A button: the model names the type and a resource ID from the list; the palette builds the URL. */
export type AskAction =
  | { type: 'open'; id: string; page: AskPage; label: string }
  | { type: 'copy'; text: string; label: string };

/** Portal pages that a button can open. */
export type AskPage = 'overview' | 'iam' | 'activity' | 'deployments';
const PAGES = new Set<AskPage>(['overview', 'iam', 'activity', 'deployments']);

export interface AskAnswer {
  answer: string;
  steps: string[];
  actions: AskAction[];
}

/** The JSON in a reply: the whole text, a ```json block or the first {...}. */
function findJson(s: string): Record<string, unknown> | undefined {
  const tries = [s, /```(?:json)?\s*([\s\S]*?)```/i.exec(s)?.[1], s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)];
  for (const t of tries) {
    if (!t || !t.trim().startsWith('{')) continue;
    try {
      const v = JSON.parse(t) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      // try the next form
    }
  }
  return undefined;
}

/**
 * Reads the model's final reply. JSON {answer, steps[], actions[]} is best; plain
 * text also works (a "To fix" list at the end becomes the steps). Actions are kept
 * only if they are a safe type, and an "open" only for an ID that knownId accepts.
 */
export function parseAnswer(content: unknown, knownId: (id: string) => string | undefined): AskAnswer {
  const raw = typeof content === 'string' ? content : '';
  const json = findJson(raw);
  if (!json) return parsePlain(raw);
  const steps = Array.isArray(json.steps) ? json.steps.map((s) => String(s).trim()).filter(Boolean).slice(0, 10) : [];
  const actions: AskAction[] = [];
  for (const a of Array.isArray(json.actions) ? json.actions.slice(0, 6) : []) {
    const x = (a ?? {}) as Record<string, unknown>;
    const label = String(x.label ?? '').trim().slice(0, 60);
    if (x.type === 'open') {
      const id = knownId(String(x.id ?? x.resourceId ?? ''));
      const page = PAGES.has(x.page as AskPage) ? (x.page as AskPage) : 'overview';
      if (id) actions.push({ type: 'open', id, page, label: label || 'Open' });
    } else if (x.type === 'copy' && typeof x.text === 'string' && x.text.trim()) {
      actions.push({ type: 'copy', text: x.text.slice(0, 2000), label: label || 'Copy' });
    }
  }
  const answer = String(json.answer ?? '').trim() || (steps.length ? '' : raw.trim());
  return { answer, steps, actions };
}

function parsePlain(raw: string): AskAnswer {
  const lines = raw.trim().split(/\r?\n/);
  const at = lines.findIndex((l) => /^\W*(to fix|how to fix|steps|fix)\b.*:?\W*$/i.test(l.trim()));
  if (at < 0) return { answer: raw.trim(), steps: [], actions: [] };
  const steps = lines
    .slice(at + 1)
    .map((l) => l.trim().replace(/^(\d+[.)]|[-*•])\s+/, ''))
    .filter(Boolean);
  return { answer: lines.slice(0, at).join('\n').trim(), steps, actions: [] };
}

/** A piece of inline text: plain, **bold** or `code`. Only text, never HTML. */
export interface Inline {
  text: string;
  bold?: boolean;
  code?: boolean;
}

/** Splits "**bold** and `code`" into pieces. Anything else stays plain text. */
export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push(m[1] !== undefined ? { text: m[1], code: true } : { text: m[2]!, bold: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** Paragraphs: split on empty lines. */
export function paragraphs(s: string): string[] {
  return s
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** The system message: what the model must do, and the answer format. */
export const SYSTEM_PROMPT = `You help an engineer answer a question about their Azure resources.
You get the question and a short list of resources from their index (id, name, type).
You can call read-only tools to look at role assignments, deny assignments, the activity log and resources. Use only IDs under the listed resources' subscriptions. Call at most a few tools.
Role assignments show principal IDs, not names; the activity log shows callers by name. Say so if you cannot be sure who a principal is.
When you know enough, reply with JSON only, no other text:
{"answer": "2-4 short sentences. You may use **bold** and \`code\`.",
 "steps": ["numbered fix steps, if there is a fix"],
 "actions": [{"type": "open", "id": "<an id from the list>", "page": "overview|iam|activity|deployments", "label": "short button text"},
             {"type": "copy", "text": "an az CLI command", "label": "Copy az command"}]}
Never invent IDs. If you are not sure, say what you checked and what is still unknown.`;
