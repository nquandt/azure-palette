/**
 * Microsoft Entra ID sign-in with the authorization code flow and PKCE.
 *
 * The app registration must have a "Single-page application" platform with the
 * redirect URI from chrome.identity.getRedirectURL(). The token request goes
 * from the service worker with an Origin header, which the SPA platform requires.
 */
import { ADMIN_PERMS, GRAPH_SCOPE, type GraphPerm } from '../shared/entra.ts';
import { getSecret, removeSecret, setSecret } from '../shared/secrets.ts';
import { getSettings } from '../shared/settings.ts';
import { K } from '../shared/storage.ts';
import type { AuthStatus } from '../shared/types.ts';

const AUTHORITY = 'https://login.microsoftonline.com';
/** The APIs the extension calls. ARM is always necessary; the others are optional features. */
export type Api = 'arm' | 'logs' | 'ask' | 'graph';
const API_SCOPE: Record<Api, string> = {
  arm: 'https://management.azure.com/user_impersonation',
  logs: 'https://api.loganalytics.io/Data.Read',
  // Ask in 'entra' mode: Azure OpenAI (Azure AI services) with the user's own token.
  ask: 'https://cognitiveservices.azure.com/user_impersonation',
  // Entra lookups: .default gives a token with each Graph permission that the user or an admin
  // granted (see GRAPH_SCOPE). The palette checks the token's "scp" claim for what it can read.
  graph: 'https://graph.microsoft.com/.default',
};
const GRAPH = 'https://graph.microsoft.com/';
const graphScopes = (perms: readonly GraphPerm[]) => perms.map((p) => GRAPH + GRAPH_SCOPE[p]).join(' ');
const BASE_SCOPES = 'offline_access openid profile';
const scopesFor = (api: Api) => `${API_SCOPE[api]} ${BASE_SCOPES}`;
/** The scopes of the first resource in a scope list, and the base scopes. */
export function tokenScope(scope: string): string {
  const all = scope.split(/\s+/).filter(Boolean);
  const base = new Set(BASE_SCOPES.split(' '));
  const first = all.find((s) => !base.has(s));
  const resource = first?.slice(0, first.lastIndexOf('/') + 1);
  return [...all.filter((s) => !base.has(s) && resource && s.startsWith(resource)), BASE_SCOPES].join(' ');
}

interface Token {
  accessToken: string;
  expiresAt: number;
}

interface AuthState {
  /** ARM token (kept at the top level for older stored states). */
  accessToken?: string;
  expiresAt?: number;
  /** Tokens for the other APIs. One refresh token works for all of them. */
  other?: Partial<Record<Exclude<Api, 'arm'>, Token>>;
  refreshToken?: string;
  tenantId?: string;
  account?: string;
  name?: string;
}

export class AuthError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function redirectUri(): string {
  return chrome.identity.getRedirectURL();
}

/** The key of the tokens in the secrets store (src/shared/secrets.ts). */
const SECRET = 'auth';

/**
 * The tokens are in the secrets store, which content scripts cannot read.
 * Only the profile (tenant, account, name) is in chrome.storage.local.
 */
async function load(): Promise<AuthState> {
  const profile = ((await chrome.storage.local.get(K.auth))[K.auth] as AuthState | undefined) ?? {};
  if (profile.refreshToken || profile.accessToken || profile.other) {
    // An older version kept the tokens in storage.local: move them.
    await save(profile);
    return profile;
  }
  return { ...((await getSecret<AuthState>(SECRET)) ?? {}), ...profile };
}

async function save(s: AuthState): Promise<void> {
  const { tenantId, account, name, ...tokens } = s;
  await setSecret(SECRET, tokens);
  await chrome.storage.local.set({ [K.auth]: { tenantId, account, name } });
}

export async function authStatus(): Promise<AuthStatus> {
  const s = await load();
  // With an account but no tokens (for example after the tokens expired), getAccessToken signs in silently.
  return { signedIn: !!(s.refreshToken || s.accessToken || s.account), account: s.account, name: s.name, tenantId: s.tenantId };
}

export async function signOut(): Promise<void> {
  await chrome.storage.local.remove(K.auth);
  await removeSecret(SECRET);
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(n: number): string {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

export function decodeJwt(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      Array.from(atob(part), (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
    );
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function tokenRequest(tenant: string, body: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(`${AUTHORITY}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const desc = String(json.error_description ?? `HTTP ${res.status}`).split('\r\n')[0]!;
    // AADSTS65001: the user (or an admin) has not consented to the scope.
    const consent = (json.error_codes as number[] | undefined)?.includes(65001) || json.suberror === 'consent_required';
    throw new AuthError(consent ? 'consent_required' : String(json.error ?? 'token_error'), desc);
  }
  return json;
}

async function storeTokens(json: Record<string, unknown>, prev: AuthState, api: Api = 'arm'): Promise<AuthState> {
  const access = String(json.access_token);
  const expiresAt = Date.now() + Number(json.expires_in ?? 3600) * 1000;
  const claims = json.id_token ? decodeJwt(String(json.id_token)) : decodeJwt(access);
  const state: AuthState = {
    accessToken: api === 'arm' ? access : prev.accessToken,
    expiresAt: api === 'arm' ? expiresAt : prev.expiresAt,
    other: api === 'arm' ? prev.other : { ...prev.other, [api]: { accessToken: access, expiresAt } },
    refreshToken: (json.refresh_token as string | undefined) ?? prev.refreshToken,
    tenantId: (claims.tid as string | undefined) ?? prev.tenantId,
    account: (claims.preferred_username as string | undefined) ?? (claims.upn as string | undefined) ?? prev.account,
    name: (claims.name as string | undefined) ?? prev.name,
  };
  await save(state);
  return state;
}

/**
 * Runs the browser sign-in flow. With interactive=false it only succeeds if no UI is needed.
 * scope: the scopes to consent to (default: the API's own). The token is for the first resource
 * in it; a consent for the other resources stays, so their refresh works later.
 */
async function authorize(interactive: boolean, loginHint?: string, api: Api = 'arm', scope = scopesFor(api)): Promise<AuthState> {
  const settings = await getSettings();
  if (!settings.clientId) {
    throw new AuthError('no_client_id', 'Set the application (client) ID in the extension settings.');
  }
  const tenant = settings.tenant.trim() || 'organizations';
  const verifier = randomString(48);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = randomString(16);

  const url = new URL(`${AUTHORITY}/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`);
  url.search = new URLSearchParams({
    client_id: settings.clientId,
    response_type: 'code',
    response_mode: 'query',
    redirect_uri: redirectUri(),
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    // A first sign-in lets the user pick the account. A consent for one more API
    // uses the account that is signed in; Entra ID shows the consent page.
    ...(interactive ? (api === 'arm' ? { prompt: 'select_account' } : {}) : { prompt: 'none' }),
    ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();

  let result: string | undefined;
  try {
    result = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive });
  } catch (e) {
    throw new AuthError(interactive ? 'auth_cancelled' : 'interaction_required', (e as Error).message);
  }
  if (!result) throw new AuthError('auth_cancelled', 'Sign-in was cancelled.');
  const params = new URL(result).searchParams;
  if (params.get('error')) {
    throw new AuthError(params.get('error')!, params.get('error_description') ?? params.get('error')!);
  }
  if (params.get('state') !== state) throw new AuthError('state_mismatch', 'Sign-in state does not match.');
  const code = params.get('code');
  if (!code) throw new AuthError('no_code', 'Sign-in returned no code.');

  const json = await tokenRequest(tenant, {
    client_id: settings.clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(),
    code_verifier: verifier,
    // The token endpoint takes the scopes of one resource only: the first one.
    scope: tokenScope(scope),
  });
  return storeTokens(json, api === 'arm' ? {} : await load(), api);
}

/** Asks the user to consent to Log Analytics Data.Read. */
export async function consentLogs(): Promise<void> {
  const s = await load();
  await authorize(true, s.account, 'logs');
}

/** Asks the user to consent to Azure AI services (Azure OpenAI) for Ask. */
export async function consentAsk(): Promise<void> {
  const s = await load();
  await authorize(true, s.account, 'ask');
}

/** Asks the user (or an admin) to consent to Microsoft Graph read permissions. */
export async function consentGraph(perms: readonly GraphPerm[]): Promise<void> {
  if (!perms.length) return;
  const s = await load();
  await authorize(true, s.account, 'graph', `${graphScopes(perms)} ${BASE_SCOPES}`);
}

/** The link that an admin opens to grant the Graph permissions for the whole organization. */
export async function adminConsentUrl(perms: readonly GraphPerm[]): Promise<string> {
  const [s, settings] = await Promise.all([load(), getSettings()]);
  const tenant = s.tenantId || settings.tenant || 'organizations';
  const url = new URL(`${AUTHORITY}/${encodeURIComponent(tenant)}/v2.0/adminconsent`);
  url.search = new URLSearchParams({ client_id: settings.clientId, scope: graphScopes(perms), redirect_uri: redirectUri() }).toString();
  return url.toString();
}

/** The permissions to ask for at sign-in. ARM is always in. */
export interface SignInPerms {
  graph?: GraphPerm[];
  logs?: boolean;
}

export interface SignInResult extends AuthStatus {
  /** Admin-only Graph permissions that the user could not grant. */
  needsAdmin?: GraphPerm[];
  adminConsentUrl?: string;
  adminError?: string;
}

/**
 * Signs in with ARM and the permissions that a user can grant, in one consent.
 * Then, if asked, the admin-only Graph permissions in a second step: when the user
 * cannot grant them, the sign-in still works, and the result says what an admin must do.
 */
export async function signIn(perms: SignInPerms = {}): Promise<SignInResult> {
  const graph = perms.graph ?? [];
  const user = graph.filter((p) => !ADMIN_PERMS.includes(p));
  const admin = graph.filter((p) => ADMIN_PERMS.includes(p));
  const extra = [graphScopes(user), perms.logs ? API_SCOPE.logs : ''].filter(Boolean).join(' ');
  const s = await load();
  // Signed in already: no account picker, the same account gets the new consents.
  await authorize(true, s.account, 'arm', `${API_SCOPE.arm} ${extra} ${BASE_SCOPES}`.replace(/\s+/g, ' '));
  const out: SignInResult = await authStatus();
  if (admin.length) {
    try {
      await consentGraph(admin);
    } catch (e) {
      out.needsAdmin = admin;
      out.adminConsentUrl = await adminConsentUrl(admin);
      out.adminError = (e as Error).message;
    }
  }
  return out;
}

const inflight = new Map<Api, Promise<string>>();

/** Returns a valid access token for the API. Refreshes or signs in silently when it must. */
export function getAccessToken(force = false, api: Api = 'arm'): Promise<string> {
  let p = inflight.get(api);
  if (!p) {
    p = acquire(force, api).finally(() => inflight.delete(api));
    inflight.set(api, p);
  }
  return p;
}

function cached(s: AuthState, api: Api): Token | undefined {
  if (api === 'arm') return s.accessToken ? { accessToken: s.accessToken, expiresAt: s.expiresAt ?? 0 } : undefined;
  return s.other?.[api];
}

async function refresh(s: AuthState, api: Api): Promise<string> {
  const settings = await getSettings();
  const json = await tokenRequest(s.tenantId || settings.tenant || 'organizations', {
    client_id: settings.clientId,
    grant_type: 'refresh_token',
    refresh_token: s.refreshToken!,
    scope: `${API_SCOPE[api]} offline_access`,
  });
  await storeTokens(json, s, api);
  return String(json.access_token);
}

async function acquire(force: boolean, api: Api): Promise<string> {
  const s = await load();
  const tok = cached(s, api);
  if (!force && tok && tok.expiresAt > Date.now() + 120_000) return tok.accessToken;

  const settings = await getSettings();
  if (s.refreshToken && settings.clientId) {
    try {
      return await refresh(s, api);
    } catch (e) {
      // No consent for this API: only the user can fix that.
      if (e instanceof AuthError && e.code === 'consent_required') throw e;
      // Otherwise the refresh token expired (24 h for SPA clients).
    }
  }
  if (api !== 'arm') {
    // A new ARM sign-in gives a new refresh token. Then try this API once more.
    await getAccessToken(true, 'arm');
    return refresh(await load(), api);
  }
  if (s.account || s.refreshToken) {
    try {
      return (await authorize(false, s.account)).accessToken!;
    } catch {
      /* fall through */
    }
  }
  throw new AuthError('interaction_required', 'Sign in to Palette for Azure.');
}
