import { ArmError } from '../shared/armError.ts';
import { isPortalUrl } from '../shared/portal.ts';
import { getSettings, onSettingsChanged } from '../shared/settings.ts';
import { clearIndex, getMeta } from '../shared/storage.ts';
import type { BgMessage, BgResponse, TabMessage } from '../shared/types.ts';
import { aiRewrite } from './ai.ts';
import { argQuery, armRequest, pimRoles } from './arm.ts';
import { AuthError, authStatus, consentLogs, signIn, signOut } from './auth.ts';
import { clearCapabilities, getCapabilities, logScope, queryLogs } from './caps.ts';
import { clearGraphMemo, entraDetails, lookupGuid, searchEntra } from './graph.ts';
import { closeModel, localClassify } from './model.ts';
import { trustedSender } from './senders.ts';
import { startSync } from './sync.ts';

const SYNC_ALARM = 'azure-palette-sync';

/**
 * Opens or closes the palette in a portal or Entra tab. On another page the shortcut does nothing;
 * the toolbar button (`fromButton`) opens the settings page there, as an extension button should do something.
 */
async function togglePalette(tab: chrome.tabs.Tab | undefined, fromButton: boolean): Promise<void> {
  if (!tab?.id) return;
  if (!isPortalUrl(tab.url)) {
    if (fromButton) await chrome.runtime.openOptionsPage();
    return;
  }
  const msg: TabMessage = { type: 'palette/toggle' };
  await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 }).catch(() => {
    // No content script in the tab: it was open before the extension was installed or reloaded.
    console.info('[azure-palette] Reload the portal tab to use the palette.');
  });
}

async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-palette') await togglePalette(tab ?? (await activeTab()), false);
});

chrome.action.onClicked.addListener((tab) => togglePalette(tab, true));

async function scheduleSync(): Promise<void> {
  const { syncIntervalMinutes } = await getSettings();
  await chrome.alarms.clear(SYNC_ALARM);
  if (syncIntervalMinutes > 0) {
    await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: Math.max(5, syncIntervalMinutes) });
  }
}

/** Syncs if signed in and the index is older than the refresh interval. */
async function syncIfStale(): Promise<void> {
  const [{ signedIn }, settings, meta] = await Promise.all([authStatus(), getSettings(), getMeta()]);
  if (!signedIn) return;
  const age = Date.now() - (meta?.syncedAt ?? 0);
  if (!meta || (settings.syncIntervalMinutes > 0 && age > settings.syncIntervalMinutes * 60_000)) {
    startSync().catch((e) => console.warn('[azure-palette] sync failed:', e));
  }
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === SYNC_ALARM) syncIfStale();
});

chrome.runtime.onInstalled.addListener(async (details) => {
  await scheduleSync();
  if (details.reason === 'install' && !(await getSettings()).clientId) {
    await chrome.runtime.openOptionsPage();
  }
  syncIfStale();
});

chrome.runtime.onStartup.addListener(() => {
  scheduleSync();
  syncIfStale();
});

onSettingsChanged(() => scheduleSync());

async function handle(msg: BgMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'auth/status':
      return authStatus();
    case 'auth/signIn': {
      const status = await signIn(msg.perms);
      await clearCapabilities();
      clearGraphMemo();
      startSync().catch((e) => console.warn('[azure-palette] sync failed:', e));
      return status;
    }
    case 'auth/signOut':
      await signOut();
      await clearCapabilities();
      await clearIndex();
      return authStatus();
    case 'sync/start':
      await startSync();
      return getMeta();
    case 'index/clear':
      await clearIndex();
      return null;
    case 'tabs/open': {
      if (!isPortalUrl(msg.url)) throw new Error('Only portal URLs open in a new tab.');
      const tab = sender.tab;
      await chrome.tabs.create({
        url: msg.url,
        active: msg.active,
        ...(tab ? { index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId } : {}),
      });
      return null;
    }
    case 'palette/toggle':
      // From an iframe (a blade, or an embedded product like sandboxes.azure.com): forward to the
      // top frame of the same tab, but only when that tab is the portal.
      if (sender.tab?.id && isPortalUrl(sender.tab.url)) await chrome.tabs.sendMessage(sender.tab.id, { type: 'palette/toggle' } satisfies TabMessage, { frameId: 0 });
      return null;
    case 'options/open':
      await chrome.runtime.openOptionsPage();
      return null;
    case 'caps/get':
      return getCapabilities(msg.refresh);
    case 'logs/consent':
      await consentLogs();
      return getCapabilities(true);
    case 'logs/scope':
      return logScope(msg.resourceId);
    case 'logs/query':
      return queryLogs(msg.path, msg.query, msg.timespan);
    case 'ai/rewrite':
      return aiRewrite(msg.text);
    case 'ai/classify':
      return localClassify(msg.text);
    case 'model/idle':
      await closeModel();
      return null;
    case 'arm/request':
      return armRequest(msg.method, msg.path, msg.apiVersion, msg.body);
    case 'arg/query':
      return argQuery(msg.query, msg.subscriptions, msg.top);
    case 'entra/lookup':
      return lookupGuid(msg.guid);
    case 'entra/search':
      return searchEntra(msg.q, msg.kinds);
    case 'pim/roles':
      return pimRoles();
    case 'entra/details':
      return entraDetails({ kind: msg.kind, id: msg.id, appId: msg.appId });
  }
}

chrome.runtime.onMessage.addListener((msg: BgMessage, sender, sendResponse) => {
  if (!trustedSender(msg?.type, sender, chrome.runtime.id, chrome.runtime.getURL(''))) {
    sendResponse({ ok: false, error: 'This sender is not allowed.' } satisfies BgResponse);
    return false;
  }
  handle(msg, sender).then(
    (data) => sendResponse({ ok: true, data } satisfies BgResponse),
    (e: unknown) =>
      sendResponse({
        ok: false,
        error: (e as Error).message ?? String(e),
        code: e instanceof AuthError ? e.code : undefined,
        info: e instanceof ArmError ? e.info : undefined,
      } satisfies BgResponse),
  );
  return true;
});
