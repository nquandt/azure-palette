import { isPortalUrl } from '../shared/portal.ts';

/**
 * Who may send a message. frame.js runs in iframes of hosts that we do not
 * control, so from there only 'palette/toggle' is accepted. Everything else
 * must come from an extension page (settings, model) or from the top frame of
 * a portal tab, where the palette runs.
 */
export function trustedSender(type: string, sender: chrome.runtime.MessageSender, extensionId: string, extensionOrigin: string): boolean {
  if (sender.id !== extensionId) return false;
  if (type === 'palette/toggle') return true;
  if (sender.url?.startsWith(extensionOrigin) && !sender.tab) return true;
  if (sender.url?.startsWith(extensionOrigin) && sender.frameId === 0) return true;
  return sender.frameId === 0 && isPortalUrl(sender.url) && isPortalUrl(sender.tab?.url);
}
