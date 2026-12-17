/**
 * Runs in the page's MAIN world on the portal (the portal's own `history` object).
 *
 * After the palette sets location.href, the portal often rewrites the URL with
 * history.pushState: it adds the tenant domain or a blade, or it opens a
 * "browse" page in its own form. That gives two history entries for one
 * navigation, and "Back" then goes to the same page. Here the first pushState
 * after a palette navigation becomes a replaceState. A user click or key press,
 * or a timeout, ends this, so normal portal navigation does not change.
 */
const NAV_EVENT = 'azure-palette:navigate';
const WINDOW_MS = 8000;

let armedUntil = 0;
const push = history.pushState;

history.pushState = function (this: History, ...args: Parameters<History['pushState']>) {
  if (Date.now() < armedUntil) {
    armedUntil = 0;
    return history.replaceState.apply(this, args);
  }
  return push.apply(this, args);
};

document.addEventListener(NAV_EVENT, () => {
  armedUntil = Date.now() + WINDOW_MS;
});

const disarm = (e: Event) => {
  if (e.isTrusted) armedUntil = 0;
};
window.addEventListener('pointerdown', disarm, true);
window.addEventListener('keydown', disarm, true);
