/**
 * The Act surface: an action that changes a resource ("restart orders api prod").
 *
 * The row opens a confirm card. The card reads live details and the user's
 * access with GET calls. The write runs only when the user presses the button
 * (or Enter) in the confirm state, and only once: it is never retried.
 */
import { errorInfo, type ArmErrorInfo } from '../../shared/armError.ts';
import { failureView, reportButton } from './failure.ts';
import { pickSure } from '../assume.ts';
import { resourceUrl } from '../../shared/portal.ts';
import { typeBadge, typeColor } from '../../shared/resourceTypes.ts';
import { confirmGate } from './confirm.ts';
import { h } from '../dom.ts';
import type { SearchItem } from '../search.ts';
import { type ActVerb, type ActionDef, type Live, PERMISSIONS_API, type Permission, findAction, hasPermission, parseAct, permissionsPath, pollState, shortOperation } from './act/catalog.ts';
import type { Surface, SurfaceContext, SurfaceProvider } from './types.ts';

/** Rows in the list: the best matches, like the intent rows. */
const TARGETS = 3;
/** More matches for "Also matches" on the card. */
const OTHERS = 3;
const POLL_MS = 2000;
const POLL_LIMIT_MS = 60_000;

const BADGE: Record<ActVerb, string> = { restart: '↻', start: '▶', enable: '▶', stop: '■', disable: '■' };

function typeText(it: SearchItem): string {
  return /functionapp/i.test(it.kind) ? 'Function App' : it.typeLabel;
}

function subtitle(it: SearchItem, ctx: SurfaceContext): string {
  return [typeText(it), it.rg, ctx.subscriptions[it.sub] ?? it.subName].filter(Boolean).join(' · ');
}

/** "Restart" -> "Restarted", "Stop" -> "Stopped". */
function past(title: string): string {
  return title.replace(/^\w+/, (w) => (w.endsWith('e') ? `${w}d` : w === 'Stop' ? 'Stopped' : `${w}ed`));
}

export const actProvider: SurfaceProvider = {
  id: 'act',
  section: 'Act',
  entries(q, ctx) {
    const p = parseAct(q);
    if (!p) return [];
    // All targets that support the verb: the "sure" checks need all of them, not only the shown ones.
    const found: Array<{ item: SearchItem; def: ActionDef }> = [];
    for (const item of ctx.search(p.rest, 30)) {
      const def = findAction(p.verb, item.type);
      if (def) found.push({ item, def });
    }
    // Sure only when one target alone has all the words ("orders api prod"), not for "restart orders".
    const words = p.rest.toLowerCase().split(/\s+/).filter((w) => w && !/[:'!^$]/.test(w));
    const picked = pickSure(found, (f) => f.item, words);
    found.splice(0, found.length, ...picked.found);
    const sure = picked.sure;
    return found.slice(0, TARGETS).map(({ item, def }, i) => ({
      title: `${def.title} ${item.name}`,
      subtitle: subtitle(item, ctx),
      badge: BADGE[p.verb],
      target: item,
      first: true,
      // The verb is exact. The live card needs one clear target; the card lists the others.
      score: i === 0 && sure ? 0.9 : 0.6,
      open: () => actSurface(item, def, found.filter((f) => f.item !== item).slice(0, TARGETS + OTHERS - 1)),
    }));
  },
};

type Phase = 'confirm' | 'running' | 'done' | 'failed' | 'timeout';
type Access = 'checking' | 'allowed' | 'denied' | 'unknown';

/** The confirm card for one action on one resource. Other matches can be picked on the card. */
export function actSurface(first: SearchItem, firstDef: ActionDef, others: Array<{ item: SearchItem; def: ActionDef }>): Surface {
  let item = first;
  let def = firstDef;
  let live: Live = {};
  let loading = true;
  let loadError = '';
  /** Details of the failure (phase 'failed' or a load error). */
  let failure: ArmErrorInfo | undefined;
  let access: Access = 'checking';
  let phase: Phase = 'confirm';
  let message = '';
  let started = false;
  let disposed = false;
  const gate = confirmGate();
  /** Answers for an old target are dropped. */
  let token = 0;
  let ctx: SurfaceContext | undefined;

  const refresh = () => ctx?.refresh();

  function load(c: SurfaceContext): void {
    const my = ++token;
    loading = !!def.load;
    loadError = '';
    live = {};
    access = 'checking';
    const arm = c.data.armRequest.bind(c.data);
    if (def.load) {
      def.load(item.id, arm).then(
        (l) => {
          if (my !== token) return;
          live = l;
          loading = false;
          refresh();
        },
        (e: Error) => {
          if (my !== token) return;
          loading = false;
          loadError = e.message;
          failure = errorInfo(e);
          refresh();
        },
      );
    }
    arm('GET', permissionsPath(item.id), PERMISSIONS_API).then(
      (r) => {
        if (my !== token) return;
        const perms = ((r.body as { value?: Permission[] } | null)?.value ?? []);
        access = hasPermission(perms, def.permission) ? 'allowed' : 'denied';
        refresh();
      },
      () => {
        if (my !== token) return;
        access = 'unknown';
        refresh();
      },
    );
  }

  const canRun = () => phase === 'confirm' && !loading && !loadError && (access === 'allowed' || access === 'unknown');

  async function run(): Promise<void> {
    const c = ctx;
    if (!c || !canRun()) return;
    phase = 'running';
    message = `Sending ${def.title.toLowerCase()}…`;
    refresh();
    const name = item.name;
    try {
      // The write: one call, no retry.
      const r = await c.data.armRequest(def.method, def.path(item.id, live), def.apiVersion, def.body);
      if (r.asyncUrl) {
        const end = Date.now() + POLL_LIMIT_MS;
        for (;;) {
          const secs = Math.round((POLL_LIMIT_MS - (end - Date.now())) / 1000);
          message = `${def.title} in progress…${secs ? ` (${secs} s)` : ''}`;
          refresh();
          if (Date.now() >= end) {
            phase = 'timeout';
            message = 'Still running after 60 s. Check the activity log for the result.';
            break;
          }
          await new Promise((res) => setTimeout(res, POLL_MS));
          const s = pollState(await c.data.armRequest('GET', r.asyncUrl, def.apiVersion));
          if (!s.done) continue;
          if (s.error) throw Object.assign(new Error(s.error), { info: { ...s.info!, method: def.method, path: def.path(item.id, live), apiVersion: def.apiVersion } });
          break;
        }
      }
      if (phase === 'running') {
        phase = 'done';
        message = `${past(def.title)} ${def.verb === 'restart' && live.revision ? live.revision : name}.`;
      }
    } catch (e) {
      phase = 'failed';
      failure = errorInfo(e, { method: def.method, path: def.path(item.id, live), apiVersion: def.apiVersion });
      message = failure.message;
    }
    if (disposed) c.toast(phase === 'done' ? message : `${def.title} ${name}: ${message}`);
    refresh();
  }

  function pick(next: { item: SearchItem; def: ActionDef }): void {
    if (phase === 'running' || !ctx) return;
    others = [{ item, def }, ...others.filter((o) => o !== next)];
    item = next.item;
    def = next.def;
    phase = 'confirm';
    gate.arm();
    message = '';
    failure = undefined;
    surface.label = item.name;
    load(ctx);
    refresh();
  }

  function header(): HTMLElement {
    const badge = h('div', { class: 'ap-badge' }, typeBadge(item.type));
    badge.style.setProperty('--badge', typeColor(item.type));
    return h('div', { class: 'ap-act-head' }, badge, h('div', { class: 'ap-act-headtext' }, h('div', { class: 'ap-act-name' }, item.name), h('div', { class: 'ap-muted ap-act-sub' }, subtitle(item, ctx!))));
  }

  function whatHappens(): HTMLElement {
    if (loading) return h('div', { class: 'ap-muted ap-act-loading' }, h('span', { class: 'ap-act-spin' }), 'Reading live details…');
    if (loadError) return failureView('Could not read the resource', failure ?? errorInfo(new Error(loadError)));
    return h('div', null, def.confirm(item.name, live));
  }

  function accessView(): HTMLElement {
    switch (access) {
      case 'checking':
        return h('div', { class: 'ap-muted ap-act-loading' }, h('span', { class: 'ap-act-spin' }), 'Checking…');
      case 'allowed':
        return h('div', { class: 'ap-ok' }, '✓ allowed');
      case 'denied':
        return h('div', null, h('span', { class: 'ap-bad' }, '✕ not allowed'), h('div', { class: 'ap-muted ap-act-small' }, `Needs ${def.role} (or a role with ${def.permission}).`));
      default:
        return h('div', { class: 'ap-warn' }, 'Could not check. Azure decides when it runs.');
    }
  }

  function statusView(): HTMLElement | null {
    if (phase === 'confirm') return null;
    const cls = phase === 'done' ? 'ap-ok' : phase === 'failed' ? 'ap-bad' : phase === 'timeout' ? 'ap-warn' : 'ap-muted';
    const icon = phase === 'done' ? '✓ ' : phase === 'failed' ? '✕ ' : '';
    if (phase === 'failed' && failure) return failureView(`${def.title} failed`, failure);
    return h('div', { class: `ap-act-status ${cls}`, role: 'status' }, phase === 'running' ? h('span', { class: 'ap-act-spin' }) : null, icon, message);
  }

  function buttons(c: SurfaceContext): HTMLElement {
    const openBlade = h('button', { class: 'ap-btn', type: 'button' }, `Open ${def.bladeLabel} blade`);
    openBlade.addEventListener('click', () => c.env.open(resourceUrl(c.env.origin, c.env.tenantId, item.id, def.blade), { alt: false }));
    // On a failure: the report and the way to do it in the portal.
    if (failure && (phase === 'failed' || loadError)) {
      const report = reportButton(c, failure, `${def.title} ${item.type}`);
      const portal = h('button', { class: 'ap-btn ap-btn-primary', type: 'button' }, 'Open the resource');
      portal.addEventListener('click', () => c.env.open(resourceUrl(c.env.origin, c.env.tenantId, item.id, def.blade), { alt: false }));
      return h('div', { class: 'ap-buttons' }, portal, report, h('span', { class: 'ap-muted ap-act-keys' }, `Do it on the ${def.bladeLabel} blade · Esc goes back`));
    }
    if (phase !== 'confirm') {
      const close = h('button', { class: 'ap-btn', type: 'button' }, 'Close');
      close.addEventListener('click', () => c.close());
      return h('div', { class: 'ap-buttons' }, close, openBlade);
    }
    const go = h('button', { class: `ap-btn ${def.danger ? 'ap-btn-danger' : 'ap-btn-primary'}`, type: 'button' }, def.title) as HTMLButtonElement;
    go.disabled = !canRun();
    // A click that the keyboard made (Enter or Space on the focused button, detail 0) is gated like Enter.
    go.addEventListener('click', (e) => {
      if (e.detail === 0 && !gate.allows(e as MouseEvent & { repeat?: boolean })) return;
      void run();
    });
    go.addEventListener('keydown', (e) => {
      if (e.repeat) e.preventDefault();
    });
    return h('div', { class: 'ap-buttons' }, go, openBlade, h('span', { class: 'ap-muted ap-act-keys' }, canRun() ? 'Enter confirms · Esc cancels' : 'Esc cancels'));
  }

  function alsoMatches(): HTMLElement | null {
    const list = others.slice(0, OTHERS);
    if (!list.length) return null;
    return h(
      'div',
      null,
      h('div', { class: 'ap-label' }, 'Also matches'),
      ...list.map((o) => {
        const b = h('div', { class: 'ap-badge ap-act-mini' }, typeBadge(o.item.type));
        b.style.setProperty('--badge', typeColor(o.item.type));
        const row = h('button', { class: 'ap-act-other', type: 'button', title: `${o.def.title} ${o.item.name}` }, b, h('span', null, o.item.name), h('span', { class: 'ap-muted' }, ` · ${o.item.rg}`));
        row.addEventListener('click', () => pick(o));
        return row;
      }),
    );
  }

  const surface: Surface = {
    label: item.name,
    kind: `Action · ${def.title}`,
    hints: [['enter', 'confirm'], ['esc', 'cancel']],
    render(c) {
      ctx = c;
      if (!started) {
        started = true;
        load(c);
      }
      surface.kind = `Action · ${def.title}`;
      // After a failure, Enter does nothing: the footer must not say "confirm".
      surface.hints = failure && (phase === 'failed' || loadError) ? [['esc', 'back']] : phase === 'confirm' ? [['enter', 'confirm'], ['esc', 'cancel']] : [['esc', 'back']];
      const op = loading || loadError ? `${def.method} …` : shortOperation(def, item.id, live);
      const card = h(
        'div',
        { class: 'ap-card ap-act-card' },
        h('div', { class: 'ap-act-question' }, def.question),
        whatHappens(),
        h(
          'div',
          { class: 'ap-act-grid' },
          h('div', null, h('div', { class: 'ap-label' }, 'Operation'), h('div', { class: 'ap-mono', title: loading || loadError ? '' : `${def.method} ${def.path(item.id, live)}?api-version=${def.apiVersion}` }, op)),
          h('div', null, h('div', { class: 'ap-label' }, 'Your access'), accessView()),
        ),
        statusView(),
        buttons(c),
      );
      const provider = def.permission.split('/').slice(0, -1).join('/');
      return h(
        'div',
        { class: 'ap-act' },
        header(),
        card,
        alsoMatches(),
        h('div', { class: 'ap-note' }, `Calls ${provider} with your Azure sign-in, only after you confirm. Nothing is retried.`),
      );
    },
    onKey(e) {
      if (e.key !== 'Enter') return false;
      // Enter runs only in the confirm state with access. Otherwise it does nothing.
      if (canRun() && gate.allows(e)) void run();
      return true;
    },
    dispose() {
      disposed = true;
    },
  };
  return surface;
}

export const actCss = `
.ap-act { display: flex; flex-direction: column; gap: 12px; }
.ap-act-head { display: flex; align-items: center; gap: 10px; }
.ap-act-headtext { min-width: 0; }
.ap-act-name { font-size: 15px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ap-act-sub { font-size: 12px; }
.ap-act-card { display: flex; flex-direction: column; gap: 10px; font-size: 13px; line-height: 1.45; }
.ap-act-question { font-size: 14px; font-weight: 600; }
.ap-act-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding-top: 2px; }
.ap-act-grid .ap-mono { overflow-wrap: anywhere; }
.ap-act-small { font-size: 12px; margin-top: 2px; }
.ap-act-keys { font-size: 12px; margin-left: auto; }
.ap-act-status { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.ap-act-loading { display: flex; align-items: center; gap: 6px; }
.ap-act-spin {
  width: 10px; height: 10px; flex: none; border-radius: 50%;
  border: 2px solid var(--ap-border); border-top-color: var(--ap-accent);
  animation: ap-act-spin 0.8s linear infinite;
}
@keyframes ap-act-spin { to { transform: rotate(360deg); } }
.ap-act-other {
  display: flex; align-items: center; gap: 8px; width: 100%;
  font: inherit; font-size: 13px; text-align: left; color: var(--ap-fg);
  background: transparent; border: 0; border-radius: 4px; padding: 4px 6px; cursor: pointer;
}
.ap-act-other:hover, .ap-act-other:focus-visible { background: var(--ap-hover); outline: none; }
.ap-badge.ap-act-mini { width: 20px; height: 20px; font-size: 9px; border-radius: 4px; }
`;
