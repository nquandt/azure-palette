/**
 * Content script for iframes in the portal: blades (*.portal.azure.net,
 * *.ext.azure.com) and embedded products (sandboxes.azure.com, …). It matches
 * all of *.azure.com and *.azure.net, because Azure adds new embedded hosts.
 * Key events in an iframe do not reach the top page, so this script sends
 * Ctrl/Cmd+K to the background, which opens the palette in the top frame.
 * The background does that only when the top page of the tab is the portal.
 * In a top-level page (not an iframe) the script does nothing.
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
