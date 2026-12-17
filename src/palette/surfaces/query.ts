/**
 * The Query surface: "vms without owner tag in prod" becomes a Resource Graph
 * query with filter chips, the KQL and a table of the results. The grammar is
 * in ./query/grammar.ts.
 *
 * The text stays in the palette input: the user edits it, and the card reads it
 * again after a short pause. The words that the card understood get a colored
 * underline in the input; a legend under it says what each color means, and its
 * x removes those words from the text.
 */
import type { ArgResult } from '../../shared/types.ts';
import { resourceUrl } from '../../shared/portal.ts';
import { typeLabel } from '../../shared/resourceTypes.ts';
import { h } from '../dom.ts';
import { type CountBy, type Filter, type Mark, type Parsed, type Plan, chipHelp, chipText, countChipText, filterText, marksOf, parse, planFor, summary, textWithout, toKql, withPlanTag } from './query/grammar.ts';
import type { InputMark, Surface, SurfaceContext, SurfaceProvider } from './types.ts';

const TOP = 100;
const TAG_API = '2021-04-01';

export const queryProvider: SurfaceProvider = {
  id: 'query',
  section: 'Query',
  entries(q) {
    const p = planFor(q);
    if (!p) return [];
    return [{
      title: `Query Resource Graph: ${summary(p.plan)}`,
      subtitle: 'Runs a Resource Graph query with your token and shows the results here',
      badge: 'RG',
      first: p.first,
      open: () => querySurface(p, q),
    }];
  },
};

type Row = Record<string, unknown>;
/** Tag-all state: the confirm step, then one result per resource ('run', 'ok' or an error). */
type Tagging = { step: 'confirm' | 'run' | 'done'; key: string; value: string; results: Map<string, string> };

/** The underline color of each filter kind (the same in the legend). Mid tones: they read on dark and light themes. */
const MARK_COLOR: Record<Mark['kind'], string> = {
  type: '#a371f7',
  env: '#d29922',
  tagMissing: '#db61a2',
  noTags: '#db61a2',
  tagSet: '#db61a2',
  tagEq: '#db61a2',
  loc: '#3fb950',
  rg: '#1f9fb0',
  name: '#8b949e',
  unattached: '#f0883e',
  power: '#f0883e',
  count: '#4c8eda',
};

/** The underlines for a text. A name filter is a guess (any unknown word), so its line is dashed. */
export function inputMarks(text: string): InputMark[] {
  const p = parse(text);
  return p ? marksOf(p).map((m) => ({ start: m.start, end: m.end, color: MARK_COLOR[m.kind], dashed: m.kind === 'name' })) : [];
}

/** The pause after a key before the card reads the text again. */
const REPARSE_MS = 350;

const COUNT_HEAD: Record<CountBy, string> = { '': '', location: 'Location', resourceGroup: 'Resource group', subscriptionId: 'Subscription', type: 'Type' };

/** The surface for a parsed text. Each change of the filters runs the query again. */
export function querySurface(start: Parsed, text: string): Surface {
  let parsed = start;
  let plan: Plan = start.plan;
  /** The text has no filter: the card keeps the last query. */
  let noFilter = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let result: ArgResult | undefined;
  let error = '';
  let ms = 0;
  let loading = false;
  let runId = 0;
  let sel = 0;
  let scrollSel = false;
  let tagging: Tagging | undefined;
  let focusKey = false;

  const kql = () => toKql(plan);
  const rows = (): Row[] => result?.rows ?? [];

  async function run(ctx: SurfaceContext): Promise<void> {
    const id = ++runId;
    loading = true;
    error = '';
    tagging = undefined;
    ctx.refresh();
    const t0 = performance.now();
    try {
      const r = await ctx.data.argQuery(withPlanTag(plan, kql()), undefined, TOP);
      if (id !== runId) return;
      result = r;
    } catch (e) {
      if (id !== runId) return;
      result = undefined;
      error = (e as Error).message || String(e);
    }
    ms = Math.round(performance.now() - t0);
    loading = false;
    sel = 0;
    ctx.refresh();
  }

  /** Reads the text again. The query runs only if the KQL changed. */
  function reparse(value: string, ctx: SurfaceContext): void {
    clearTimeout(timer);
    timer = undefined;
    const p = parse(value);
    if (!p) {
      if (!noFilter) {
        noFilter = true;
        ctx.refresh();
      }
      return;
    }
    const before = kql();
    noFilter = false;
    parsed = p;
    plan = p.plan;
    if (kql() !== before) void run(ctx);
    else ctx.refresh();
  }

  /** Puts new text in the input and reads it at once. */
  function setText(value: string, ctx: SurfaceContext): void {
    const v = value.replace(/\s+/g, ' ').trim();
    ctx.setInput(v);
    reparse(v, ctx);
  }

  /** Enter on a row: open the resource, or (counts) show the resources of the group. */
  function openRow(i: number, alt: boolean, ctx: SurfaceContext): void {
    const r = rows()[i];
    if (!r) return;
    if (plan.count === undefined) {
      const id = String(r.id ?? '');
      if (id) ctx.env.open(resourceUrl(ctx.env.origin, ctx.env.tenantId, id), { alt });
      return;
    }
    // A group row: the words of the count and of a filter of the same kind go, the group comes in.
    const f = drill(plan.count, String(r[plan.count] ?? ''));
    const add = f && filterText(f);
    if (add) setText(`${textWithout(parsed, ['count', ...plan.filters.filter((x) => x.k === f.k)])} ${add}`, ctx);
  }

  async function tagAll(ctx: SurfaceContext): Promise<void> {
    const t = tagging;
    if (!t || t.step !== 'confirm' || !t.key.trim()) return;
    t.step = 'run';
    const ids = rows().map((r) => String(r.id ?? '')).filter(Boolean);
    for (const id of ids) t.results.set(id, 'run');
    ctx.refresh();
    const body = { operation: 'Merge', properties: { tags: { [t.key.trim()]: t.value } } };
    // A few at a time: ARM throttles writes.
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          const r = await ctx.data.armRequest('PATCH', `${id}/providers/Microsoft.Resources/tags/default`, TAG_API, body);
          t.results.set(id, r.status < 300 ? 'ok' : `HTTP ${r.status}`);
        } catch (e) {
          t.results.set(id, (e as Error).message || 'failed');
        }
        if (tagging === t) ctx.refresh();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    t.step = 'done';
    if (tagging === t) ctx.refresh();
  }

  function render(ctx: SurfaceContext): HTMLElement {
    // The first render starts the query.
    if (!result && !error && !loading) void run(ctx);
    const el = h('div', { class: 'ap-q' },
      renderChips(ctx),
      h('div', null, h('div', { class: 'ap-label' }, 'KQL'), h('pre', { class: 'ap-code ap-q-kql' }, kql())),
      renderStatus(),
      renderTable(ctx),
      renderTagging(ctx),
      renderButtons(ctx),
    );
    if (scrollSel) {
      scrollSel = false;
      requestAnimationFrame(() => el.querySelector('.ap-q-sel')?.scrollIntoView({ block: 'nearest' }));
    }
    return el;
  }

  function renderChips(ctx: SurfaceContext): HTMLElement {
    // The legend of the underlines. A filter without words (the grammar added it) has no x: the text would add it again.
    const chip = (text: string, help: string, kind: Mark['kind'], remove?: () => void) => {
      const line = h('span', { class: kind === 'name' ? 'ap-q-swatch ap-q-guess' : 'ap-q-swatch' });
      line.style.borderColor = MARK_COLOR[kind];
      if (!remove) return h('span', { class: 'ap-q-key ap-q-fixed', title: `${help} (added for you)` }, line, text);
      const x = h('button', { class: 'ap-q-x', type: 'button', title: 'Remove these words from the text', 'aria-label': `Remove ${text}` }, '×');
      x.addEventListener('click', () => {
        const input = paletteInput(x);
        remove();
        input?.focus();
      });
      return h('span', { class: 'ap-q-key', title: help }, line, text, x);
    };
    return h('div', null,
      h('div', { class: 'ap-q-chips' },
        ...plan.filters.map((f) => chip(chipText(f), chipHelp(f), f.k, parsed.spans.has(f) ? () => setText(textWithout(parsed, [f]), ctx) : undefined)),
        plan.count !== undefined ? chip(countChipText(plan.count), 'Counts instead of a list. Remove it to see the resources.', 'count', () => setText(textWithout(parsed, ['count']), ctx)) : null,
      ),
      noFilter ? h('div', { class: 'ap-q-note ap-muted' }, 'No filter in the text. The card shows the last query.') : null,
    );
  }

  function renderStatus(): HTMLElement {
    if (loading) return h('div', { class: 'ap-q-status ap-muted' }, 'Running…');
    if (error) return h('div', { class: 'ap-q-status ap-bad' }, `The query failed: ${error}`);
    if (!result) return h('div', { class: 'ap-q-status' });
    // A plain count: the number of resources, not the one row.
    if (plan.count === '') {
      const c = Number(result.rows[0]?.count_ ?? 0);
      return h('div', { class: 'ap-q-status ap-muted' }, `${c} resource${c === 1 ? '' : 's'} · ${ms} ms · runs with your token`);
    }
    const n = result.total;
    const what = plan.count === undefined ? (n === 1 ? 'result' : 'results') : n === 1 ? 'group' : 'groups';
    const more = n > result.rows.length ? ` · showing the first ${result.rows.length}` : '';
    return h('div', { class: 'ap-q-status ap-muted' }, `${n} ${what} · ${ms} ms · runs with your token${more}`);
  }

  function renderTable(ctx: SurfaceContext): HTMLElement | null {
    if (!result || loading) return null;
    const list = rows();
    if (!list.length) return h('div', { class: 'ap-q-empty ap-muted' }, 'No resources match. Remove a filter (× or edit the text) to see more.');
    const status = tagging && tagging.step !== 'confirm' ? tagging.results : undefined;
    let head: string[];
    let cells: (r: Row) => Array<Node | string>;
    if (plan.count === undefined) {
      head = ['Name', 'Resource group', 'Location', 'Tags', ...(status ? ['Tag'] : [])];
      cells = (r) => [
        h('span', { class: 'ap-q-name', title: String(r.type ?? '') }, String(r.name ?? '')),
        String(r.resourceGroup ?? ''),
        String(r.location ?? ''),
        h('span', { class: 'ap-q-tags' }, tagKeys(r.tags).join(' · ') || '—'),
        ...(status ? [resultCell(status.get(String(r.id ?? '')))] : []),
      ];
    } else {
      const by = plan.count;
      head = by ? [COUNT_HEAD[by], 'Count'] : ['Count'];
      cells = (r) => {
        const n = h('span', { class: 'ap-q-count' }, String(r.count_ ?? r.Count ?? ''));
        if (!by) return [n];
        const v = String(r[by] ?? '');
        return [by === 'type' ? typeLabel(v) : by === 'subscriptionId' ? (ctx.subscriptions[v] ?? v) : v || '(none)', n];
      };
    }
    const body = list.map((r, i) => {
      const tr = h('tr', { class: i === sel ? 'ap-q-row ap-q-sel' : 'ap-q-row' }, ...cells(r).map((c) => h('td', null, c)));
      tr.addEventListener('click', (e) => {
        sel = i;
        openRow(i, e.ctrlKey || e.metaKey, ctx);
      });
      return tr;
    });
    return h('table', { class: 'ap-table ap-q-table' }, h('thead', null, h('tr', null, ...head.map((t) => h('th', null, t)))), h('tbody', null, ...body));
  }

  function renderTagging(ctx: SurfaceContext): HTMLElement | null {
    const t = tagging;
    if (!t || !result) return null;
    const n = rows().length;
    if (t.step !== 'confirm') {
      const ok = [...t.results.values()].filter((v) => v === 'ok').length;
      const bad = [...t.results.values()].filter((v) => v !== 'ok' && v !== 'run').length;
      const text = t.step === 'run' ? `Adding the tag ${t.key}=${t.value}… ${ok + bad} of ${n}` : `Tag ${t.key}=${t.value}: ${ok} added${bad ? `, ${bad} failed` : ''}.`;
      return h('div', { class: `ap-q-tagline ${bad ? 'ap-warn' : t.step === 'done' ? 'ap-ok' : 'ap-muted'}` }, text);
    }
    const key = h('input', { class: 'ap-field', placeholder: 'Tag name, e.g. owner', 'aria-label': 'Tag name', value: t.key }) as HTMLInputElement;
    const value = h('input', { class: 'ap-field', placeholder: 'Value', 'aria-label': 'Tag value', value: t.value }) as HTMLInputElement;
    const go = h('button', { class: 'ap-btn ap-btn-primary', type: 'button' }, `Add tag to ${n} resource${n === 1 ? '' : 's'}`) as HTMLButtonElement;
    const cancel = h('button', { class: 'ap-btn', type: 'button' }, 'Cancel');
    go.disabled = !t.key.trim();
    // Keep the typed text in the state without drawing again (that would lose the focus).
    key.addEventListener('input', () => {
      t.key = key.value;
      go.disabled = !t.key.trim();
    });
    value.addEventListener('input', () => (t.value = value.value));
    // The fields go away when the tag runs: the focus goes back to the palette input.
    const start = () => {
      const input = paletteInput(go);
      void tagAll(ctx);
      input?.focus();
    };
    for (const f of [key, value]) {
      f.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && t.key.trim()) {
          e.preventDefault();
          start();
        }
      });
    }
    go.addEventListener('click', start);
    cancel.addEventListener('click', () => {
      const input = paletteInput(cancel);
      tagging = undefined;
      ctx.refresh();
      input?.focus();
    });
    if (focusKey) {
      focusKey = false;
      requestAnimationFrame(() => {
        key.focus();
        card.scrollIntoView({ block: 'nearest' });
      });
    }
    const more = result.total > n ? ` Only the ${n} rows shown here, not all ${result.total}.` : '';
    const card = h('div', { class: 'ap-card ap-q-confirm' },
      h('div', { class: 'ap-label' }, `Add a tag to ${n} resource${n === 1 ? '' : 's'}`),
      h('div', { class: 'ap-q-fields' }, key, value),
      h('div', { class: 'ap-note' }, `Merges the tag into each resource; other tags stay. One PATCH per resource with your token.${more}`),
      h('div', { class: 'ap-buttons' }, go, cancel),
    );
    return card;
  }

  function renderButtons(ctx: SurfaceContext): HTMLElement {
    const btn = (text: string, onClick: () => void, cls = 'ap-btn') => {
      const b = h('button', { class: cls, type: 'button' }, text);
      b.addEventListener('click', () => {
        // Keys go to the palette input again (the button may be gone after the click).
        const input = paletteInput(b);
        onClick();
        if (!focusKey) input?.focus();
      });
      return b;
    };
    const n = rows().length;
    const canTag = plan.count === undefined && n > 0 && !loading && !tagging;
    return h('div', { class: 'ap-buttons' },
      btn('Open in Resource Graph Explorer', () => ctx.env.open(`${ctx.env.origin}/#view/HubsExtension/ArgQueryBlade/query/${encodeURIComponent(kql())}`, { alt: false })),
      btn('Copy KQL', () => ctx.env.copy(kql(), 'KQL')),
      canTag ? btn(`Add tag to all ${n}…`, () => {
        tagging = { step: 'confirm', key: firstMissingTag(plan), value: '', results: new Map() };
        focusKey = true;
        ctx.refresh();
      }) : null,
      tagging?.step === 'done' ? btn('Run the query again', () => void run(ctx)) : null,
    );
  }

  return {
    label: 'Resource Graph',
    kind: 'Query · Resource Graph',
    input: text,
    placeholder: 'Type a query: vms in westeurope without owner tag…',
    hints: [['↑↓', 'select'], ['↵', 'open'], ['esc', 'back']],
    render,
    marks: inputMarks,
    onInput(value, ctx) {
      clearTimeout(timer);
      timer = setTimeout(() => reparse(value, ctx), REPARSE_MS);
    },
    onKey(e, ctx) {
      const input = e.target as HTMLInputElement;
      const n = rows().length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!n) return true;
        sel = Math.max(0, Math.min(n - 1, sel + (e.key === 'ArrowDown' ? 1 : -1)));
        scrollSel = true;
        ctx.refresh();
        return true;
      }
      if (e.key === 'Enter') {
        // Text not read yet: read it first, then Enter opens the rows of the new query.
        if (timer) reparse(input.value, ctx);
        else openRow(sel, e.ctrlKey || e.metaKey, ctx);
        return true;
      }
      return false;
    },
    dispose() {
      clearTimeout(timer);
      runId++;
      tagging = undefined;
    },
  };
}

/** The filter for one group of a count ("eastus" -> location = eastus). */
function drill(by: CountBy, v: string): Filter | undefined {
  if (!v) return undefined;
  if (by === 'location') return { k: 'loc', loc: v };
  if (by === 'resourceGroup') return { k: 'rg', rg: v };
  if (by === 'type') {
    const label = typeLabel(v);
    return { k: 'type', def: { label, plural: `${label.toLowerCase()}s`, types: [v.toLowerCase()] } };
  }
  return undefined;
}

/** The tag the query looks for: the default key in the tag-all form. */
function firstMissingTag(plan: Plan): string {
  const f = plan.filters.find((x) => x.k === 'tagMissing');
  return f?.k === 'tagMissing' ? f.key : '';
}

function tagKeys(tags: unknown): string[] {
  return tags && typeof tags === 'object' ? Object.keys(tags as object).filter((k) => !k.startsWith('hidden-')) : [];
}

function resultCell(v: string | undefined): Node | string {
  if (!v) return '';
  if (v === 'run') return h('span', { class: 'ap-muted' }, '…');
  if (v === 'ok') return h('span', { class: 'ap-ok' }, '✓ added');
  // "ARM 403: The client does not have…" -> "✕ 403"; the whole text is in the tooltip.
  const code = /^ARM (\d+)/.exec(v)?.[1];
  return h('span', { class: 'ap-bad', title: v }, `✕ ${code ? `failed (${code})` : 'failed'}`);
}

/** The palette input, found from an element of the surface while it is still in the page. */
function paletteInput(from: Element): HTMLInputElement | null {
  const root = from.getRootNode() as ShadowRoot | Document;
  return root.querySelector<HTMLInputElement>('.ap-head input');
}

export const queryCss = `
.ap-q { display: flex; flex-direction: column; gap: 12px; }
.ap-q-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; font-size: 12px; color: var(--ap-muted); }
.ap-q-key { display: inline-flex; align-items: center; gap: 6px; }
.ap-q-swatch { display: inline-block; width: 14px; border-top: 2px solid; }
.ap-q-guess { border-top-style: dashed; }
.ap-q-x {
  font: inherit; font-size: 13px; line-height: 1; border: 0; background: transparent; color: var(--ap-muted);
  cursor: pointer; padding: 0 4px; border-radius: 8px;
}
.ap-q-x:hover, .ap-q-x:focus-visible { color: var(--ap-fg); background: var(--ap-selected); outline: none; }
.ap-q-kql { max-height: 9.5em; overflow: auto; }
.ap-q-status { font-size: 12px; }
.ap-q-empty { font-size: 13px; padding: 4px 0; }
.ap-q-row { cursor: pointer; }
.ap-q-row:hover td { background: var(--ap-hover); }
.ap-q-sel td, .ap-q-sel:hover td { background: var(--ap-selected); }
.ap-q-sel td:first-child { box-shadow: inset 2px 0 0 var(--ap-accent); }
.ap-q-name { font-weight: 600; }
.ap-q-table td:not(:nth-child(4)) { white-space: nowrap; }
.ap-q-tags { font-size: 12px; color: var(--ap-muted); }
.ap-q-count { font-variant-numeric: tabular-nums; font-weight: 600; }
.ap-q-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 6px 0 10px; }
.ap-q-confirm .ap-note { margin-bottom: 10px; }
.ap-q-tagline { font-size: 12px; }
.ap-q-note { font-size: 12px; margin-top: 6px; }
`;
