/**
 * Ask: one call to the team's own model (OpenAI chat completions format).
 *
 * The text goes only to the endpoint that the user or IT set (settings.askEndpoint).
 * Two auth modes:
 * - 'entra': Azure OpenAI with the user's Entra token (scope cognitiveservices.azure.com).
 *   The user consents one time from the settings page. Only Azure AI hosts get this token.
 * - 'key': an API key that the user enters on the settings page. It stays in
 *   the secrets store (src/shared/secrets.ts; never sync, never policy). Azure OpenAI hosts get it in the
 *   api-key header, other (OpenAI-compatible) endpoints as a Bearer token.
 *
 * The request from the palette: { messages, tools?, tool_choice? } (see
 * src/palette/surfaces/ask.ts). Two more forms are for the settings page:
 * { status: true } and { consent: true }.
 */
import { getSecret, removeSecret, setSecret } from '../shared/secrets.ts';
import { getSettings } from '../shared/settings.ts';
import type { Settings } from '../shared/types.ts';
import { AuthError, consentAsk, getAccessToken } from './auth.ts';

/** The secrets-store key of the API key for 'key' mode. */
export const ASK_KEY = 'askKey';
const API_VERSION = '2024-10-21';
const AZURE_HOST = /\.(openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/i;
/** Limits for one request. */
const MAX_MESSAGES = 40;
const MAX_BYTES = 200_000;

export interface AskStatus {
  /** The browser lets the extension call the endpoint. */
  permission: boolean;
  /** 'key' mode: a key is saved. */
  hasKey: boolean;
  /** 'entra' mode: the consent state. */
  consent?: 'granted' | 'needs-consent' | 'unknown';
}

/** The API key for 'key' mode. An older version kept it in storage.local: move it. */
export async function askKey(): Promise<string> {
  const old = (await chrome.storage.local.get(ASK_KEY))[ASK_KEY];
  if (old) {
    await setSecret(ASK_KEY, String(old));
    await chrome.storage.local.remove(ASK_KEY);
  }
  return String((await getSecret<string>(ASK_KEY)) ?? '');
}

export async function setAskKey(key: string): Promise<void> {
  if (key) await setSecret(ASK_KEY, key);
  else await removeSecret(ASK_KEY);
  await chrome.storage.local.remove(ASK_KEY);
}

/** True for an Azure OpenAI or Azure AI services host. */
export function isAzureAiHost(hostname: string): boolean {
  return AZURE_HOST.test(hostname);
}

/** The origin of the endpoint, or throws. Only https (http only for localhost). */
export function endpointOrigin(endpoint: string): string {
  let u: URL;
  try {
    u = new URL(endpoint.trim());
  } catch {
    throw new Error('The Ask endpoint is not a URL.');
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('The Ask endpoint must use https.');
  return u.origin;
}

/** The URL and auth headers for the settings. */
export async function target(s: Settings): Promise<{ url: string; headers: Record<string, string>; sendModel: boolean }> {
  const origin = endpointOrigin(s.askEndpoint);
  const base = s.askEndpoint.trim().replace(/\/+$/, '').replace(/\/openai$/i, '');
  const azureHost = AZURE_HOST.test(new URL(origin).hostname);
  // The Entra token is for Azure. Never send it to another host.
  if (s.askAuth === 'entra' && !azureHost) throw new Error(`Sign-in mode works only with Azure OpenAI or Azure AI services endpoints. For ${new URL(origin).host}, select "API key" in the settings.`);
  const azure = s.askAuth === 'entra' || azureHost;
  if (azure && !s.askModel.trim()) throw new Error('Set the deployment name for Ask in the settings.');
  const url = azure ? `${base}/openai/deployments/${encodeURIComponent(s.askModel.trim())}/chat/completions?api-version=${API_VERSION}` : `${base}/chat/completions`;
  if (s.askAuth === 'entra') return { url, headers: { Authorization: `Bearer ${await getAccessToken(false, 'ask')}` }, sendModel: false };
  const key = await askKey();
  if (!key) throw new Error('Enter the API key for Ask in the settings.');
  return { url, headers: azure ? { 'api-key': key } : { Authorization: `Bearer ${key}` }, sendModel: !azure };
}

async function status(): Promise<AskStatus> {
  const s = await getSettings();
  let permission = false;
  try {
    permission = await chrome.permissions.contains({ origins: [`${endpointOrigin(s.askEndpoint)}/*`] });
  } catch {
    // no endpoint or not a URL
  }
  const hasKey = !!(await askKey());
  if (s.askAuth !== 'entra') return { permission, hasKey };
  let consent: AskStatus['consent'] = 'unknown';
  try {
    await getAccessToken(false, 'ask');
    consent = 'granted';
  } catch (e) {
    if (e instanceof AuthError && e.code === 'consent_required') consent = 'needs-consent';
  }
  return { permission, hasKey, consent };
}

/** Checks the request from the palette and keeps only the known fields. */
function body(request: unknown, model: string | undefined): Record<string, unknown> {
  const r = (request ?? {}) as Record<string, unknown>;
  if (!Array.isArray(r.messages) || !r.messages.length || r.messages.length > MAX_MESSAGES) throw new Error('Ask: bad request.');
  const out: Record<string, unknown> = { messages: r.messages, temperature: 0 };
  if (Array.isArray(r.tools) && r.tools.length) {
    out.tools = r.tools;
    if (r.tool_choice === 'none' || r.tool_choice === 'auto') out.tool_choice = r.tool_choice;
  }
  if (model) out.model = model;
  return out;
}

export async function askChat(request: unknown): Promise<unknown> {
  const r = (request ?? {}) as Record<string, unknown>;
  if (r.status) return status();
  if (r.consent) {
    await consentAsk();
    return status();
  }
  const s = await getSettings();
  if (!s.askEndpoint.trim()) throw new Error('Ask is off. Set the endpoint in the extension settings.');
  const origin = endpointOrigin(s.askEndpoint);
  const allowed = await chrome.permissions.contains({ origins: [`${origin}/*`] }).catch(() => false);
  if (!allowed) throw new Error(`The browser does not allow ${new URL(origin).host} yet. Click "Save and allow" in the settings (5. Features → Ask).`);

  for (let retry = 0; ; retry++) {
    const t = await target(s);
    const payload = JSON.stringify(body(request, t.sendModel ? s.askModel.trim() || undefined : undefined));
    if (payload.length > MAX_BYTES) throw new Error('Ask: the request is too large.');
    const res = await fetch(t.url, {
      method: 'POST',
      headers: { ...t.headers, 'Content-Type': 'application/json' },
      body: payload,
      // No cookies or other credentials of the browser go to the endpoint.
      credentials: 'omit',
      signal: AbortSignal.timeout(90_000),
    });
    // An Entra token that the endpoint does not accept: get a new one, one time.
    if (res.status === 401 && s.askAuth === 'entra' && retry === 0) {
      await getAccessToken(true, 'ask');
      continue;
    }
    const json = (await res.json().catch(() => ({}))) as { choices?: Array<{ message?: unknown }>; error?: { message?: string; code?: string } };
    if (!res.ok) throw new Error(`The model returned HTTP ${res.status}: ${(json.error?.message ?? json.error?.code ?? res.statusText).slice(0, 300)}`);
    const msg = json.choices?.[0]?.message;
    if (!msg) throw new Error('The model returned no message.');
    return msg;
  }
}
