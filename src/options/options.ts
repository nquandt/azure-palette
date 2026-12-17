import { bg } from '../shared/messaging.ts';
import { getManagedSettings, getSettings, saveSettings } from '../shared/settings.ts';
import { K, getMeta, getSyncStatus } from '../shared/storage.ts';
import { MODEL_BYTES, deleteModel, downloadModel as downloadLocal } from '../model/files.ts';
import type { AuthStatus, Capabilities, Settings } from '../shared/types.ts';
import { type AskStatus, endpointOrigin, isAzureAiHost, setAskKey } from '../background/ask.ts';
import type { SignInResult } from '../background/auth.ts';
import { ADMIN_PERMS, GRAPH_ORIGIN, type GraphPerm } from '../shared/entra.ts';
import { parseSubs } from '../shared/subs.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const redirect = chrome.identity.getRedirectURL();

function cliScript(): string {
  return `# New app registration. To add this browser to an app that exists,
# set APP_ID=<client id> and skip this command.
APP_ID=$(az ad app create --display-name "Palette for Azure" \\
  --sign-in-audience AzureADMyOrg --query appId -o tsv)

# Add the single-page application redirect URI of this browser.
# Each browser and each store has its own URI. This keeps the others.
OTHERS=$(az ad app show --id "$APP_ID" -o tsv \\
  --query "spa.redirectUris[?@ != '${redirect}']" | tr -d '\\r' | sed 's/.*/"&",/' | tr -d '\\n')
az rest --method PATCH \\
  --uri "https://graph.microsoft.com/v1.0/applications(appId='$APP_ID')" \\
  --headers Content-Type=application/json \\
  --body "{\\"spa\\":{\\"redirectUris\\":[$OTHERS\\"${redirect}\\"]}}"

# Delegated permission: Azure Service Management / user_impersonation
az ad app permission add --id "$APP_ID" \\
  --api 797f4846-ba00-4fd7-ba43-dac1f8f63013 \\
  --api-permissions 41094075-9dad-400e-a0bd-54e686782033=Scope

# Optional (log results in the palette): Log Analytics API / Data.Read
az ad app permission add --id "$APP_ID" \\
  --api ca7f3f0b-7d91-482c-8e09-c5d840d0eac5 \\
  --api-permissions e8dac03d-d467-4a7e-9293-9cca7df08b31=Scope

echo "Client ID: $APP_ID"`;
}

/** Hosts the extension needs. Firefox lets the user turn these off. */
const ORIGINS = ['https://management.azure.com/*', 'https://portal.azure.com/*'];

async function renderPermissions(): Promise<void> {
  const ok = await chrome.permissions.contains({ origins: ORIGINS }).catch(() => true);
  $('perm').hidden = ok;
}

/** Locks the inputs that the organization sets with browser policy. */
function lockManaged(managed: Partial<Settings>): void {
  const keys = Object.keys(managed);
  for (const k of keys) {
    const el = document.getElementById(k) as HTMLInputElement | HTMLSelectElement | null;
    if (!el) continue;
    el.disabled = true;
    el.title = 'Set by your organization';
  }
  $('managed').hidden = keys.length === 0;
}

const LOGS_ORIGIN = 'https://api.loganalytics.azure.com/*';
const LOGS_TEXT: Record<Capabilities['logs'], string> = {
  granted: 'On. The palette shows log results.',
  'needs-permission': 'Off. The browser must allow api.loganalytics.azure.com, and you give Log Analytics read consent.',
  'needs-consent': 'Off. You must give Log Analytics read consent (Data.Read). If your organization blocks user consent, an admin must grant it.',
  unknown: 'Sign in first.',
};
const AI_TEXT: Record<Capabilities['ai'], string> = {
  off: 'Off.',
  available: 'On. The model is ready.',
  downloadable: 'The browser can download the model (about 2 GB, one time). Click "Download the model".',
  downloading: 'The browser is downloading the model.',
  unavailable: 'This browser has no built-in model (Chrome or Edge with the Prompt API is necessary). The palette works without it.',
};
const LOCAL_TEXT: Partial<Record<Capabilities['ai'], string>> = {
  available: 'On. The model is ready. Its files were checked (SHA-256).',
  downloadable: `Click "Download the model" (${Math.round(MODEL_BYTES / 1e6)} MB, one time). The extension checks each file before it keeps it.`,
  unavailable: 'This browser cannot run the local model.',
};
let aiBusy = false;

async function renderFeatures(refresh = false): Promise<void> {
  const [caps, settings] = await Promise.all([bg<Capabilities>({ type: 'caps/get', refresh }).catch(() => undefined), getSettings()]);
  if (!caps) return;
  renderPerms(caps, settings.entra);
  $('logs-state').textContent = LOGS_TEXT[caps.logs];
  $('logs-state').dataset.on = String(caps.logs === 'granted');
  const btn = $<HTMLButtonElement>('logs-enable');
  btn.hidden = caps.logs === 'granted';
  btn.disabled = !caps.signedIn;
  if (aiBusy) return;
  const local = settings.ai === 'local';
  $('ai-state').textContent = (local ? LOCAL_TEXT[caps.ai] : undefined) ?? AI_TEXT[caps.ai];
  $('ai-state').dataset.on = String(caps.ai === 'available');
  $('ai-download').hidden = caps.ai !== 'downloadable';
  $('ai-download').textContent = local ? `Download the model (${Math.round(MODEL_BYTES / 1e6)} MB)` : 'Download the model';
  $('ai-remove').hidden = !(local && caps.ai === 'available');
}

const GRAPH_PERMS: GraphPerm[] = ['users', 'apps', 'groups'];

/** Section 2: a permission that the user has is checked and locked; the others wait for a click. */
function renderPerms(caps: Capabilities, entraOn: boolean): void {
  const show = (id: string, granted: boolean, admin: boolean, off = false) => {
    const box = $<HTMLInputElement>(`perm-${id}`);
    const tag = $(`perm-${id}-tag`);
    box.disabled = granted || off;
    if (granted) box.checked = true;
    tag.textContent = granted ? 'granted' : off ? 'off in settings' : admin ? 'admin' : '';
    tag.className = `tag${granted ? ' on' : admin && !off ? ' admin' : ''}`;
  };
  show('logs', caps.logs === 'granted', false);
  for (const p of GRAPH_PERMS) show(p, caps.graph[p], ADMIN_PERMS.includes(p), !entraOn);
}

/** The permissions that are checked and not granted yet. */
function wantedPerms(): { logs: boolean; graph: GraphPerm[] } {
  const want = (id: string) => {
    const box = $<HTMLInputElement>(`perm-${id}`);
    return box.checked && !box.disabled;
  };
  return { logs: want('logs'), graph: GRAPH_PERMS.filter(want) };
}

let adminLink = '';
const PERM_NAME: Record<GraphPerm, string> = { users: 'User.ReadBasic.All', apps: 'Application.Read.All', groups: 'GroupMember.Read.All' };

/** The small local model: download, check and keep its files. */
async function downloadLocalModel(): Promise<void> {
  const { aiModelUrl } = await getSettings();
  const bar = $<HTMLProgressElement>('ai-progress');
  aiBusy = true;
  $('ai-download').hidden = true;
  bar.hidden = false;
  try {
    await downloadLocal(aiModelUrl, (done, total) => {
      bar.value = done / total;
      $('ai-state').textContent = `Downloading the model… ${Math.round((done / total) * 100)}%`;
    });
  } finally {
    aiBusy = false;
    bar.hidden = true;
  }
  renderFeatures();
}

/** Downloads the model. create() must run in a page with a user click. */
async function downloadModel(): Promise<void> {
  const lm = (globalThis as unknown as { LanguageModel?: { create(o: unknown): Promise<{ destroy(): void }> } }).LanguageModel;
  if (!lm) return;
  $('ai-state').textContent = 'Downloading the model… 0%';
  const s = await lm.create({
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }],
    monitor(m: EventTarget) {
      m.addEventListener('downloadprogress', (e) => {
        $('ai-state').textContent = `Downloading the model… ${Math.round((e as ProgressEvent).loaded * 100)}%`;
      });
    },
  });
  s.destroy();
  renderFeatures();
}

/** Ask: shows the state (endpoint allowed, key saved, consent given). */
async function renderAsk(): Promise<void> {
  const s = await getSettings();
  const mode = $<HTMLSelectElement>('askAuth').value;
  $('ask-key-row').hidden = mode !== 'key';
  $('ask-entra-help').hidden = mode !== 'entra';
  const el = $('ask-state');
  el.dataset.on = 'false';
  if (!s.askEndpoint.trim()) {
    el.textContent = 'Off. Enter the endpoint and click "Save and allow".';
    return;
  }
  const st = await bg<AskStatus>({ type: 'ask/chat', request: { status: true } }).catch(() => undefined);
  const where = (() => {
    try {
      return new URL(s.askEndpoint).host;
    } catch {
      return s.askEndpoint;
    }
  })();
  $<HTMLInputElement>('ask-key').placeholder = st?.hasKey ? 'Saved. Enter a new key to change it.' : 'Kept on this computer only';
  if (!st) el.textContent = 'Unknown state.';
  else if (!st.permission) el.textContent = `Off. Click "Save and allow" so the browser can reach ${where}.`;
  else if (s.askAuth === 'key' && !st.hasKey) el.textContent = 'Off. Enter the API key and click "Save and allow".';
  else if (s.askAuth === 'entra' && st.consent === 'needs-consent') el.textContent = 'Off. Click "Save and allow" to give consent to Azure Cognitive Services (user_impersonation).';
  else if (s.askAuth === 'entra' && st.consent !== 'granted') el.textContent = 'Sign in first.';
  else {
    el.textContent = `On. Questions go to ${where} only.`;
    el.dataset.on = 'true';
  }
}

function initAsk(s: Settings): void {
  const endpoint = $<HTMLInputElement>('askEndpoint');
  const model = $<HTMLInputElement>('askModel');
  const mode = $<HTMLSelectElement>('askAuth');
  const key = $<HTMLInputElement>('ask-key');
  endpoint.value = s.askEndpoint;
  model.value = s.askModel;
  mode.value = s.askAuth;
  mode.addEventListener('change', () => renderAsk());
  const fail = (msg: string) => {
    $('ask-error').textContent = msg;
    $('ask-error').hidden = false;
  };

  $('ask-save').addEventListener('click', async () => {
    $('ask-error').hidden = true;
    const url = endpoint.value.trim();
    let origin: string;
    try {
      origin = endpointOrigin(url);
    } catch (e) {
      fail((e as Error).message);
      return;
    }
    if (mode.value === 'entra' && !isAzureAiHost(new URL(origin).hostname)) {
      // The Entra token is for Azure only. Another endpoint needs an API key.
      mode.value = 'key';
      renderAsk();
      fail(`${new URL(origin).host} is not an Azure OpenAI host, so it cannot use your Entra sign-in. Enter its API key, then click again.`);
      return;
    }
    // The permission request must come first: it needs the click. Only this one origin.
    const ok = await chrome.permissions.request({ origins: [`${origin}/*`] }).catch((e: Error) => {
      fail(e.message);
      return false;
    });
    const auth = mode.value === 'key' ? 'key' : 'entra';
    await save({ askEndpoint: url, askModel: model.value.trim(), askAuth: auth });
    if (key.value.trim()) {
      await setAskKey(key.value.trim());
      key.value = '';
    }
    if (ok && auth === 'entra') {
      const st = await bg<AskStatus>({ type: 'ask/chat', request: { status: true } }).catch(() => undefined);
      if (st?.consent !== 'granted') await bg({ type: 'ask/chat', request: { consent: true } }).catch((e: Error) => fail(e.message));
    }
    renderAsk();
  });

  $('ask-off').addEventListener('click', async () => {
    $('ask-error').hidden = true;
    const old = (await getSettings()).askEndpoint;
    await save({ askEndpoint: '' });
    await setAskKey('');
    endpoint.value = '';
    try {
      await chrome.permissions.remove({ origins: [`${endpointOrigin(old)}/*`] });
    } catch {
      // no endpoint, or the browser keeps the permission
    }
    renderAsk();
  });
}

function timeAgo(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

let savedTimer = 0;
async function save(patch: Partial<Settings>): Promise<void> {
  await saveSettings(patch);
  const el = $('saved');
  el.hidden = false;
  clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => (el.hidden = true), 1200);
  renderAuth();
}

async function renderAuth(): Promise<void> {
  const [status, settings] = await Promise.all([bg<AuthStatus>({ type: 'auth/status' }), getSettings()]);
  $('account').textContent = status.signedIn
    ? `Signed in as ${status.name ? `${status.name} (${status.account})` : (status.account ?? 'unknown')} · tenant ${status.tenantId ?? '?'}`
    : settings.clientId
      ? 'Not signed in.'
      : 'Add the client ID first.';
  $('signin').textContent = status.signedIn ? 'Sign in again' : 'Sign in';
  ($('signin') as HTMLButtonElement).disabled = !settings.clientId;
  $('signout').hidden = !status.signedIn;
  ($('sync') as HTMLButtonElement).disabled = !status.signedIn;
}

/** The subscription choice: "all" or a list with checkboxes. Saves after a short pause, then syncs. */
let subsTimer: ReturnType<typeof setTimeout> | undefined;
async function renderSubs(): Promise<void> {
  const [meta, s, managed] = await Promise.all([getMeta(), getSettings(), getManagedSettings()]);
  const locked = managed.syncSubscriptions !== undefined;
  const all = meta?.allSubscriptions ?? meta?.subscriptions ?? {};
  const counts = meta?.subCounts ?? {};
  const chosen = new Set(parseSubs(s.syncSubscriptions));
  const allBox = $<HTMLInputElement>('subs-all');
  allBox.checked = chosen.size === 0;
  allBox.disabled = locked;
  $('subs-pick').hidden = allBox.checked;
  const list = $('subs-list');
  const ids = Object.keys(all).sort((a, b) => all[a]!.localeCompare(all[b]!));
  list.replaceChildren(
    ...ids.map((id) => {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = id.toLowerCase();
      box.checked = chosen.has(id.toLowerCase());
      box.disabled = locked;
      const name = document.createElement('span');
      name.textContent = all[id]!;
      name.title = id;
      const n = document.createElement('span');
      n.textContent = counts[id] !== undefined ? `${counts[id]!.toLocaleString()} resources` : '';
      const l = document.createElement('label');
      l.className = 'check';
      l.dataset.name = all[id]!.toLowerCase();
      l.append(box, name, n);
      return l;
    }),
  );
  if (!ids.length) list.textContent = 'Sign in and refresh the index to see your subscriptions.';
  $('subs-info').textContent = locked
    ? 'Set by your organization.'
    : 'The palette searches only the subscriptions in the index. You can still open any resource from its page.';
}

function saveSubs(): void {
  const all = $<HTMLInputElement>('subs-all').checked;
  const picked = [...document.querySelectorAll<HTMLInputElement>('#subs-list input:checked')].map((b) => b.value);
  clearTimeout(subsTimer);
  if (!all && !picked.length) {
    $('subs-info').textContent = 'Select one subscription or more. Until then, the index keeps all of them.';
    return;
  }
  clearTimeout(subsTimer);
  subsTimer = setTimeout(async () => {
    await save({ syncSubscriptions: all ? '' : picked.join(',') });
    $('subs-info').textContent = `Saved: ${all ? 'all subscriptions' : `${picked.length} subscription${picked.length === 1 ? '' : 's'}`}. The index refreshes now.`;
    bg({ type: 'sync/start' }).catch(() => renderIndex());
  }, 1200);
}

async function renderIndex(): Promise<void> {
  const [meta, sync] = await Promise.all([getMeta(), getSyncStatus()]);
  $('index-info').textContent = meta
    ? `${meta.count.toLocaleString()} items from ${Object.keys(meta.subscriptions).length} subscriptions · updated ${timeAgo(meta.syncedAt)}`
    : 'No index yet.';
  let s = '';
  if (sync?.state === 'running') s = `Indexing ${sync.phase ?? ''}… ${sync.fetched.toLocaleString()}${sync.total ? ` / ${sync.total.toLocaleString()}` : ''}`;
  else if (sync?.state === 'error') s = `Last refresh failed: ${sync.message ?? ''}`;
  $('sync-info').textContent = s;
  $('sync-info').className = sync?.state === 'error' ? 'error' : 'muted';
}

async function init(): Promise<void> {
  document.querySelectorAll('.mod').forEach((el) => (el.textContent = IS_MAC ? '⌘' : 'Ctrl'));
  const cmds = await chrome.commands.getAll();
  const shortcut = cmds.find((c) => c.name === 'toggle-palette')?.shortcut;
  $('shortcut').textContent = shortcut || 'no shortcut set';

  ($('redirect') as HTMLInputElement).value = redirect;
  $('cli').textContent = cliScript();
  $('copy-redirect').addEventListener('click', async () => {
    await navigator.clipboard.writeText(redirect);
    $('copy-redirect').textContent = 'Copied';
    setTimeout(() => ($('copy-redirect').textContent = 'Copy'), 1200);
  });

  const [s, managed] = await Promise.all([getSettings(), getManagedSettings()]);
  const clientId = $<HTMLInputElement>('clientId');
  const tenant = $<HTMLInputElement>('tenant');
  clientId.value = s.clientId;
  tenant.value = s.tenant === 'organizations' ? '' : s.tenant;
  clientId.addEventListener('change', () => save({ clientId: clientId.value.trim() }));
  tenant.addEventListener('change', () => save({ tenant: tenant.value.trim() || 'organizations' }));

  for (const id of ['openIn', 'theme', 'syncIntervalMinutes', 'maxResults', 'cards', 'cardsAt', 'actions', 'assumeAt', 'ai'] as const) {
    const el = $<HTMLSelectElement>(id);
    el.value = String(s[id]);
    el.addEventListener('change', () => {
      const v = id === 'syncIntervalMinutes' || id === 'maxResults' ? Number(el.value) : el.value;
      save({ [id]: v } as Partial<Settings>).then(() => renderFeatures());
    });
  }
  const aliases = $<HTMLTextAreaElement>('aliases');
  aliases.value = s.aliases;
  aliases.addEventListener('change', () => save({ aliases: aliases.value }));
  const hk = $<HTMLInputElement>('pageHotkey');
  hk.checked = s.pageHotkey;
  hk.addEventListener('change', () => save({ pageHotkey: hk.checked }));
  const facts = $<HTMLInputElement>('facts');
  facts.checked = s.facts;
  facts.addEventListener('change', () => save({ facts: facts.checked }));
  const entra = $<HTMLInputElement>('entra');
  entra.checked = s.entra;
  entra.addEventListener('change', () => save({ entra: entra.checked }).then(() => renderFeatures(true)));
  lockManaged(managed);

  $('grant').addEventListener('click', async () => {
    await chrome.permissions.request({ origins: ORIGINS }).catch(() => false);
    renderPermissions();
  });

  $('logs-enable').addEventListener('click', async () => {
    $('logs-error').hidden = true;
    // The permission request must come first: it needs the click.
    const ok = await chrome.permissions.request({ origins: [LOGS_ORIGIN] }).catch(() => false);
    if (ok) {
      try {
        await bg({ type: 'logs/consent' });
      } catch (e) {
        $('logs-error').textContent = (e as Error).message;
        $('logs-error').hidden = false;
      }
    }
    renderFeatures(true);
  });
  $('ai-download').addEventListener('click', async () => {
    const local = (await getSettings()).ai === 'local';
    (local ? downloadLocalModel() : downloadModel()).catch((e: Error) => {
      $('ai-state').textContent = `The download failed: ${e.message}`;
      $('ai-download').hidden = false;
    });
  });
  $('ai-remove').addEventListener('click', async () => {
    await deleteModel();
    renderFeatures();
  });

  initAsk(s);

  $('shortcuts').addEventListener('click', (e) => {
    e.preventDefault();
    const cmds = chrome.commands as typeof chrome.commands & { openShortcutSettings?: () => Promise<void> };
    if (cmds.openShortcutSettings) cmds.openShortcutSettings();
    else chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });

  $('signin').addEventListener('click', async () => {
    $('auth-error').hidden = true;
    $('admin-consent').hidden = true;
    const want = wantedPerms();
    // The browser asks for the hosts first: that needs the click.
    const origins = [...(want.logs ? [LOGS_ORIGIN] : []), ...(want.graph.length ? [GRAPH_ORIGIN] : [])];
    if (origins.length && !(await chrome.permissions.request({ origins }).catch(() => false))) {
      want.logs = false;
      want.graph = [];
    }
    try {
      const res = await bg<SignInResult>({ type: 'auth/signIn', perms: want });
      if (res.needsAdmin?.length) {
        adminLink = res.adminConsentUrl ?? '';
        $('admin-consent-text').textContent =
          `You are signed in. An admin must grant ${res.needsAdmin.map((p) => PERM_NAME[p]).join(' and ')}. ` +
          'Send the admin link to an admin of your tenant. After they open it and accept, click Sign in again.';
        $('admin-consent').hidden = false;
      }
    } catch (e) {
      $('auth-error').textContent = (e as Error).message;
      $('auth-error').hidden = false;
    }
    renderAuth();
    renderFeatures(true);
  });
  $('admin-consent-copy').addEventListener('click', () => {
    navigator.clipboard.writeText(adminLink).then(() => ($('admin-consent-copy').textContent = 'Copied'));
  });
  $('signout').addEventListener('click', async () => {
    await bg({ type: 'auth/signOut' });
    renderAuth();
    renderIndex();
  });
  $('sync').addEventListener('click', () => {
    bg({ type: 'sync/start' }).catch(() => renderIndex());
  });
  $('subs-all').addEventListener('change', () => {
    $('subs-pick').hidden = $<HTMLInputElement>('subs-all').checked;
    saveSubs();
  });
  $('subs-list').addEventListener('change', saveSubs);
  $('subs-filter').addEventListener('input', () => {
    const f = $<HTMLInputElement>('subs-filter').value.trim().toLowerCase();
    document.querySelectorAll<HTMLElement>('#subs-list label').forEach((l) => (l.hidden = !!f && !(l.dataset.name ?? '').includes(f)));
  });
  for (const [id, on] of [['subs-select', true], ['subs-clear', false]] as const) {
    $(id).addEventListener('click', () => {
      document.querySelectorAll<HTMLInputElement>('#subs-list label:not([hidden]) input').forEach((b) => (b.checked = on));
      saveSubs();
    });
  }
  $('clear').addEventListener('click', async () => {
    await bg({ type: 'index/clear' });
    renderIndex();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[K.meta] || changes[K.sync])) renderIndex();
    if (area === 'local' && changes[K.meta]) renderSubs();
    if (area === 'local' && changes[K.auth]) {
      renderAuth();
      renderFeatures();
      renderAsk();
    }
  });

  renderAuth();
  renderIndex();
  renderSubs();
  renderPermissions();
  renderFeatures();
  renderAsk();
  setInterval(renderIndex, 30_000);
}

init();
