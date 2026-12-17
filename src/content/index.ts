/** Content script for the top frame of the Azure portal. */
import { Palette } from '../palette/palette.ts';
import { getSettings, onSettingsChanged } from '../shared/settings.ts';
import type { TabMessage } from '../shared/types.ts';
import { chromeData } from './chromeData.ts';
import { isPaletteHotkey } from './hotkey.ts';

if (window.top === window) {
  const palette = new Palette(chromeData, {
    origin: location.origin,
    currentUrl: () => location.href,
    navigate: (url) => {
      // The portal is a single-page app: a hash change opens the blade without a reload.
      // The event tells history.ts (MAIN world) to fold the portal's URL rewrite into this entry.
      document.dispatchEvent(new CustomEvent('azure-palette:navigate'));
      location.href = url;
    },
    document,
  });

  let pageHotkey = true;
  getSettings().then((s) => (pageHotkey = s.pageHotkey));
  onSettingsChanged((s) => (pageHotkey = s.pageHotkey));

  // Capture phase on window: this runs before the portal's own key handlers.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!pageHotkey || !isPaletteHotkey(e) || palette.isVisible()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      palette.open();
    },
    true,
  );

  chrome.runtime.onMessage.addListener((msg: TabMessage) => {
    if (msg?.type === 'palette/toggle') palette.toggle();
  });

  // Load the index when the page is quiet, so the first open is instant.
  const preload = () => {
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
    if (idle) idle(() => palette.preload(), { timeout: 5000 });
    else setTimeout(() => palette.preload(), 1500);
  };
  if (document.readyState === 'complete') preload();
  else window.addEventListener('load', preload, { once: true });
}
