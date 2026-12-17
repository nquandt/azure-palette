export type OpenIn = 'current' | 'new';
export type ThemePref = 'auto' | 'system' | 'light' | 'dark';
/**
 * 'local': a small embedding model (about 24 MB) that the extension downloads once
 * and runs itself. 'on-device': the browser's built-in model (Chrome, Edge).
 * In both, the text stays on the computer.
 */
export type AiPref = 'off' | 'local' | 'on-device';

export interface Settings {
  /** Application (client) ID of the Entra ID app registration. */
  clientId: string;
  /** Tenant ID or domain. "organizations" uses the account's home tenant. */
  tenant: string;
  /** Where Enter opens a result. Ctrl/Cmd+Enter does the other one. */
  openIn: OpenIn;
  theme: ThemePref;
  /** Also listen for Ctrl+K / Cmd+K in the portal page itself. */
  pageHotkey: boolean;
  /** Minutes between automatic index refreshes. 0 = manual only. */
  syncIntervalMinutes: number;
  maxResults: number;
  /**
   * 'tab': the actions of a resource show when the user presses Tab.
   * 'assume': they also show under the best match while the user types, when the
   * match is at least as clear as assumeAt.
   */
  actions: 'tab' | 'assume';
  /**
   * 'assume': a card (restart, create, query) opens under the input while the user
   * types, when the palette is at least as sure as cardsAt. 'tab': the card opens
   * only when the user presses Tab.
   */
  cards: 'assume' | 'tab';
  /** high: the card owner's bar. medium, low: lower bars (more cards, more wrong guesses). */
  cardsAt: 'high' | 'medium' | 'low';
  /** The Facts card: live values ("orders web url", "min tls version front door"), free IPs and metrics. Reads only. */
  facts: boolean;
  /** high: one result alone has all the words. medium: the best is well ahead. low: always the best. */
  assumeAt: 'high' | 'medium' | 'low';
  ai: AiPref;
  /**
   * Where the 'local' model files come from: a folder URL with the same files as
   * the Hugging Face repository (config.json, tokenizer.json, ...). Empty: Hugging
   * Face. The extension checks each file against its built-in SHA-256.
   */
  aiModelUrl: string;
  /** Words that the palette replaces before the search: "pmt = payments" lines. */
  aliases: string;
  /** Ask: the team's model endpoint (Azure OpenAI resource URL or an OpenAI-compatible base URL). Empty: Ask is off. */
  askEndpoint: string;
  /** Ask: the deployment (Azure OpenAI) or model name. */
  askModel: string;
  /** Ask: 'entra' = Azure OpenAI with the user's Entra token; 'key' = an API key the user enters (kept in storage.local). */
  askAuth: 'entra' | 'key';
  /** Entra ID lookups (app registrations, enterprise apps, users, groups). Off: no Microsoft Graph calls. */
  entra: boolean;
  /** Subscription IDs to index, comma-separated. Empty: all subscriptions, new ones too. */
  syncSubscriptions: string;
}

/**
 * One row in the index, stored as a tuple to keep storage small:
 * [id, name, type (lower case), resourceGroup, subscriptionId, location, kind, tags]
 * tags: "key=value" pairs separated by \u0001 (see packTags). Older indexes have no tags.
 */
export type ResourceTuple = [string, string, string, string, string, string, string, string?];

export interface IndexMeta {
  /** Generation key; chunks are stored under `index:<gen>:<n>`. */
  gen: string;
  chunks: number;
  count: number;
  syncedAt: number;
  tenantId: string;
  /** Default domain of the tenant ("contoso.onmicrosoft.com"), for portal links. */
  tenantDomain?: string;
  /** subscriptionId -> display name, of the subscriptions in the index */
  subscriptions: Record<string, string>;
  /** All subscriptions that the account can read (for the sync choice in the settings). */
  allSubscriptions?: Record<string, string>;
  /** subscriptionId -> number of resources, for all subscriptions. */
  subCounts?: Record<string, number>;
}

export interface SyncStatus {
  state: 'idle' | 'running' | 'error';
  fetched: number;
  total?: number;
  phase?: string;
  message?: string;
  at: number;
}

export interface AuthStatus {
  signedIn: boolean;
  account?: string;
  name?: string;
  tenantId?: string;
}

/**
 * What the palette can do now. Each feature shows only when it works, or it
 * changes to a smaller form (for example a portal link in place of results).
 */
export interface Capabilities {
  signedIn: boolean;
  /**
   * granted: the palette can run log queries.
   * needs-permission: the browser must allow api.loganalytics.azure.com.
   * needs-consent: the user must consent to Log Analytics Data.Read.
   * unknown: not checked (for example, not signed in).
   */
  logs: 'granted' | 'needs-permission' | 'needs-consent' | 'unknown';
  /** State of the browser's on-device model. 'off' if the setting is off. */
  ai: 'off' | 'available' | 'downloadable' | 'downloading' | 'unavailable';
  /** The Microsoft Graph permissions that the user has (all false: the Entra lookups give portal links only). */
  graph: Record<import('./entra.ts').GraphPerm, boolean>;
}

/**
 * Where a log query runs. path is a resource ID (resource-centric query) or
 * /workspaces/<workspace GUID>. portalId is the resource for the portal Logs blade.
 */
export interface LogScope {
  path: string;
  portalId: string;
}

export interface LogQueryResult {
  tables?: Array<{ columns: Array<{ name: string }>; rows: unknown[][] }>;
}

/** One of the user's PIM roles on Azure resources (read only). */
export interface PimRole {
  state: 'eligible' | 'active';
  role: string;
  scope: string;
  scopeName: string;
  /** End of the eligibility or the activation (ISO), if any. */
  end?: string;
}

export interface RecentEntry {
  /** Resource ID, lower case. */
  id: string;
  /** Last open time (ms). */
  t: number;
  /** Open count. */
  n: number;
}

/** Messages that go to the background service worker. */
export type BgMessage =
  | { type: 'auth/status' }
  | { type: 'auth/signIn'; perms?: import('../background/auth.ts').SignInPerms }
  | { type: 'auth/signOut' }
  | { type: 'sync/start' }
  | { type: 'index/clear' }
  | { type: 'tabs/open'; url: string; active: boolean }
  | { type: 'palette/toggle' }
  | { type: 'options/open' }
  | { type: 'caps/get'; refresh?: boolean }
  | { type: 'logs/consent' }
  | { type: 'logs/scope'; resourceId: string }
  | { type: 'logs/query'; path: string; query: string; timespan: string }
  | { type: 'ai/rewrite'; text: string }
  /** The 'local' model: the verb of a text (resource words removed). */
  | { type: 'ai/classify'; text: string }
  /** From the model page: it was idle; the background closes it. */
  | { type: 'model/idle' }
  /** One ARM call with the user's token. Surfaces send a write only after the user confirms it. */
  | { type: 'arm/request'; method: ArmMethod; path: string; apiVersion: string; body?: unknown }
  /** A Resource Graph query (read-only). */
  | { type: 'arg/query'; query: string; subscriptions?: string[]; top?: number }
  /** Ask: one request to the team's model. The shape belongs to src/background/ask.ts. */
  | { type: 'ask/chat'; request: unknown }
  /** Entra: the objects with a GUID (object ID or app ID). */
  | { type: 'entra/lookup'; guid: string }
  /** Entra: objects whose name has the words. */
  | { type: 'entra/search'; q: string; kinds?: import('./entra.ts').EntraKind[] }
  /** Entra: the facts of one object (metadata only). */
  | { type: 'entra/details'; kind: import('./entra.ts').EntraKind; id: string; appId?: string }
  | { type: 'pim/roles' };

export type ArmMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ArmResult {
  status: number;
  body: unknown;
  /** For a long operation (202): the URL to poll (Azure-AsyncOperation or Location header). */
  asyncUrl?: string;
}

export interface ArgResult {
  rows: Array<Record<string, unknown>>;
  /** All matching rows (rows has at most `top`). */
  total: number;
}

/** Messages that go from the background to the top frame of a portal tab. */
export type TabMessage = { type: 'palette/toggle' };

export interface BgResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: string;
  /** Details of a failed ARM call (src/shared/armError.ts). */
  info?: import('./armError.ts').ArmErrorInfo;
}
