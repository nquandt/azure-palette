import { bg } from '../shared/messaging.ts';
import { getSettings, saveSettings } from '../shared/settings.ts';
import { K, getRecents, getSyncStatus, loadIndex, touchRecent } from '../shared/storage.ts';
import type { ArgResult, ArmResult, AuthStatus, Capabilities, LogQueryResult, LogScope } from '../shared/types.ts';
import type { PaletteData } from '../palette/palette.ts';
import type { VerbScore } from '../palette/semantic.ts';

/** PaletteData from chrome.storage and the background service worker. */
export const chromeData: PaletteData = {
  loadIndex,
  getRecents,
  touchRecent,
  getSyncStatus,
  getSettings,
  saveSettings,
  authStatus: () => bg<AuthStatus>({ type: 'auth/status' }),
  signIn: () => bg<AuthStatus>({ type: 'auth/signIn' }),
  signOut: () => bg<AuthStatus>({ type: 'auth/signOut' }),
  sync: () => bg({ type: 'sync/start' }),
  openOptions: () => bg({ type: 'options/open' }),
  openTab: (url, active) => bg({ type: 'tabs/open', url, active }),
  capabilities: (refresh) => bg<Capabilities>({ type: 'caps/get', refresh }),
  logScope: (resourceId) => bg<LogScope>({ type: 'logs/scope', resourceId }),
  queryLogs: (path, query, timespan) => bg<LogQueryResult>({ type: 'logs/query', path, query, timespan }),
  aiRewrite: (text) => bg<string>({ type: 'ai/rewrite', text }),
  classify: (text) => bg<VerbScore>({ type: 'ai/classify', text }),
  armRequest: (method, path, apiVersion, body) => bg<ArmResult>({ type: 'arm/request', method, path, apiVersion, body }),
  argQuery: (query, subscriptions, top) => bg<ArgResult>({ type: 'arg/query', query, subscriptions, top }),
  askChat: (request) => bg<unknown>({ type: 'ask/chat', request }),
  entraLookup: (guid) => bg({ type: 'entra/lookup', guid }),
  entraSearch: (q, kinds) => bg({ type: 'entra/search', q, kinds }),
  entraDetails: (o) => bg({ type: 'entra/details', kind: o.kind, id: o.id, appId: o.appId }),
  pimRoles: () => bg({ type: 'pim/roles' }),
  onChange(cb) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes.settings) cb('settings');
      if (area !== 'local') return;
      if (changes[K.meta]) cb('index');
      if (changes[K.recents]) cb('recents');
      if (changes[K.sync]) cb('sync');
      if (changes[K.auth]) cb('auth');
      if (changes[K.caps]) cb('caps');
    });
  },
};
