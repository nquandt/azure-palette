import type { Settings } from './types.ts';

export const DEFAULT_SETTINGS: Settings = {
  clientId: '',
  tenant: 'organizations',
  openIn: 'current',
  theme: 'auto',
  pageHotkey: true,
  syncIntervalMinutes: 60,
  maxResults: 50,
  actions: 'tab',
  assumeAt: 'high',
  cards: 'assume',
  cardsAt: 'high',
  facts: true,
  ai: 'off',
  aiModelUrl: '',
  aliases: '',
  askEndpoint: '',
  askModel: '',
  askAuth: 'entra',
  entra: true,
  syncSubscriptions: '',
};

const KEYS = Object.keys(DEFAULT_SETTINGS) as Array<keyof Settings>;

/**
 * Settings that the organization sets with browser policy (chrome.storage.managed,
 * see managed_schema.json). They have priority over the user's own settings, and
 * the settings page shows them as locked.
 */
export async function getManagedSettings(): Promise<Partial<Settings>> {
  try {
    const all = (await chrome.storage.managed.get(null)) as Record<string, unknown>;
    const out: Partial<Settings> = {};
    for (const k of KEYS) {
      const v = all[k];
      if (v === undefined || v === null || v === '') continue;
      if (typeof v !== typeof DEFAULT_SETTINGS[k]) continue;
      (out as Record<string, unknown>)[k] = v;
    }
    return out;
  } catch {
    // Firefox throws when no policy exists; some browsers have no managed storage.
    return {};
  }
}

async function getUserSettings(): Promise<Partial<Settings>> {
  const r = await chrome.storage.sync.get('settings');
  return (r.settings as Partial<Settings> | undefined) ?? {};
}

export async function getSettings(): Promise<Settings> {
  const [user, managed] = await Promise.all([getUserSettings(), getManagedSettings()]);
  return { ...DEFAULT_SETTINGS, ...user, ...managed };
}

/** Saves the user's own settings. A managed value still has priority when it is read. */
export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const user = { ...(await getUserSettings()), ...patch };
  await chrome.storage.sync.set({ settings: user });
  return getSettings();
}

export function onSettingsChanged(cb: (s: Settings) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if ((area === 'sync' && changes.settings) || area === 'managed') getSettings().then(cb);
  });
}
