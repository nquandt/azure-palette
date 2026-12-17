/**
 * Content script for portal iframes (blades from *.portal.azure.net and others).
 * Key events in an iframe do not reach the top page, so this script sends
 * Ctrl/Cmd+K to the background, which opens the palette in the top frame.
 */
import { getSettings, onSettingsChanged } from '../shared/settings.ts';
import { isPaletteHotkey } from './hotkey.ts';

if (window.top !== window) {
  let pageHotkey = true;
  getSettings().then((s) => (pageHotkey = s.pageHotkey));
  onSettingsChanged((s) => (pageHotkey = s.pageHotkey));

  window.addEventListener(
    'keydown',
    (e) => {
      if (!pageHotkey || !isPaletteHotkey(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      chrome.runtime.sendMessage({ type: 'palette/toggle' }).catch(() => {});
    },
    true,
  );
}
