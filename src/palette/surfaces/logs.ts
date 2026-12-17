/**
 * The Logs surface ("Find logs" in the design): the count of errors (or lines)
 * with a trend and a small chart, then the top messages (or the newest lines).
 * The palette opens it from "errors <resource>" and "logs <resource>" when the
 * user has Log Analytics access. All calls here only read.
 */
import { resourceUrl } from '../../shared/portal.ts';
import { type LogQuery, type LogRow, type LogStats, logRows, logStats, logsPortalUrl, mentionedName, statsQuery, trendText } from '../../shared/logs.ts';
import { h, svg } from '../dom.ts';
import type { SearchItem } from '../search.ts';
import type { Surface, SurfaceContext } from './types.ts';

export interface LogsOptions {
  item: SearchItem;
  query: LogQuery;
  errors: boolean;
  /** ISO 8601 duration, for example PT1H. */
  timespan: string;
  /** For example "last 1 h". */
  timeLabel: string;
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  return hr < 48 ? `${hr} h ago` : `${Math.round(hr / 24)} d ago`;
}

/** A time for the chart axis: the clock time, or the date for spans longer than a day. */
function axisTime(ms: number, spanMs: number): string {
  const d = new Date(ms);
  return spanMs > 86_400_000 ? d.toLocaleDateString([], { month: 'short', day: 'numeric' }) : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** The workspace name, if the Logs blade resource is a workspace. */
function workspaceName(portalId: string): string | undefined {
  return /\/microsoft\.operationalinsights\/workspaces\/([^/]+)$/i.exec(portalId)?.[1];
}

/** The bar chart: one bar for each bin, then 3 times under it. */
function chart(stats: LogStats, spanMs: number): HTMLElement {
  const W = 600;
  const H = 56;
  const n = stats.bins.length;
  const max = Math.max(1, ...stats.bins);
  const step = W / n;
  const bars = stats.bins.map((c, i) => {
    const bh = c ? Math.max(2, (c / max) * H) : 1;
    return svg('rect', { class: c ? 'ap-logs-bar' : 'ap-logs-bar ap-logs-zero', x: (i * step + 1).toFixed(1), y: (H - bh).toFixed(1), width: Math.max(1, step - 2).toFixed(1), height: bh.toFixed(1) });
  });
  const now = Date.now();
  return h(
    'div',
    { class: 'ap-logs-chart' },
    svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', width: '100%', height: H, 'aria-hidden': 'true' }, ...bars),
    h('div', { class: 'ap-logs-axis' }, h('span', null, axisTime(now - spanMs, spanMs)), h('span', null, axisTime(now - spanMs / 2, spanMs)), h('span', null, axisTime(now, spanMs))),
  );
}

export function logsSurface(o: LogsOptions): Surface {
  const { item: it, query: lq, errors } = o;
  const stats = statsQuery(it.type, errors, it.name, o.timespan);
  let started = false;
  let disposed = false;
  let rows: LogRow[] | null = null;
  let error = '';
  /** undefined: loading or not asked. null: the count query failed (the view still shows the rows). */
  let counts: LogStats | null | undefined;
  let portalId = it.id;
  let filter = '';
  let sel = 0;
  let showKql = false;
  let root: HTMLElement | undefined;
  let names: Map<string, SearchItem> | undefined;

  async function load(ctx: SurfaceContext): Promise<void> {
    try {
      const scope = await ctx.data.logScope(it.id);
      portalId = scope.portalId;
      const main = ctx.data.queryLogs(scope.path, lq.kql, o.timespan).then((r) => (rows = logRows(r, lq.shape)));
      const side = stats
        ? ctx.data.queryLogs(scope.path, stats.kql, stats.timespan).then(
            (r) => (counts = logStats(r, stats.bins)),
            () => (counts = null),
          )
        : undefined;
      // Draw the rows as soon as they come; the count may come later.
      side?.then(() => !disposed && ctx.refresh());
      await main;
    } catch (e) {
      error = (e as Error).message || 'The query failed.';
    }
    if (!disposed) ctx.refresh();
  }

  /** The rows that match the words in the input. */
  function shown(): LogRow[] {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return (rows ?? []).filter((r) => words.every((w) => r.message.toLowerCase().includes(w)));
  }

  /** A resource of the index that the selected message (or else any shown message) names. */
  function target(ctx: SurfaceContext, list: LogRow[]): SearchItem | undefined {
    if (!names) {
      names = new Map();
      for (const x of ctx.items) if (x.idL !== it.idL && !names.has(x.nameL)) names.set(x.nameL, x);
    }
    const has = (n: string) => names!.has(n);
    const pick = list[sel] ? mentionedName(list[sel]!.message, has) : undefined;
    const name = pick ?? list.map((r) => mentionedName(r.message, has)).find(Boolean);
    return name ? names.get(name) : undefined;
  }

  function copyRow(ctx: SurfaceContext): void {
    const r = shown()[sel];
    if (r) ctx.env.copy(r.message, 'Log line');
  }

  async function openInLogs(ctx: SurfaceContext, alt: boolean): Promise<void> {
    ctx.env.open(await logsPortalUrl(ctx.env.origin, ctx.env.tenantId, portalId, lq.kql, o.timespan), { alt });
  }

  function summary(): HTMLElement | null {
    if (!stats || error) return null;
    if (counts === null) return null;
    const ws = workspaceName(portalId);
    const what = `${errors ? 'errors' : 'lines'} in ${it.name}${ws ? ` · workspace ${ws}` : ''}`;
    if (counts === undefined) {
      return h('div', { class: 'ap-logs-summary' }, h('div', { class: 'ap-logs-count ap-muted' }, '…'), h('div', null, h('div', null, what), h('div', { class: 'ap-muted' }, 'Counting…')));
    }
    const trend = trendText(counts.current, counts.previous, o.timeLabel);
    const up = trend.startsWith('up');
    const down = trend.startsWith('down');
    const tone = errors && up ? 'ap-bad' : errors && down ? 'ap-ok' : 'ap-muted';
    return h(
      'div',
      null,
      h(
        'div',
        { class: 'ap-logs-summary' },
        h('div', { class: counts.current ? 'ap-logs-count' : 'ap-logs-count ap-logs-none' }, counts.current.toLocaleString()),
        h('div', null, h('div', null, what), h('div', { class: tone }, `${up ? '↑ ' : down ? '↓ ' : ''}${trend}`)),
      ),
      chart(counts, stats.spanMs),
    );
  }

  function list(ctx: SurfaceContext, rowsShown: LogRow[]): HTMLElement {
    if (error) return h('div', { class: 'ap-logs-error ap-bad' }, error);
    if (!rows) return h('div', { class: 'ap-muted' }, 'Running the query…');
    if (!rows.length) {
      return h('div', null, h('div', null, `No rows in the ${o.timeLabel}`), h('div', { class: 'ap-muted' }, 'The resource may not send logs to Log Analytics (diagnostic settings).'));
    }
    if (!rowsShown.length) return h('div', { class: 'ap-muted' }, 'No rows match the filter.');
    return h(
      'div',
      { class: 'ap-logs-rows', role: 'listbox' },
      ...rowsShown.map((r, i) => {
        const row = h(
          'div',
          { class: `ap-logs-row${i === sel ? ' sel' : ''}`, role: 'option', 'aria-selected': String(i === sel), title: 'Click to copy' },
          h('span', { class: 'ap-logs-n' }, r.count !== undefined ? r.count.toLocaleString() : r.time ? ago(Date.parse(r.time)) : ''),
          h('span', { class: 'ap-logs-msg' }, r.message.replace(/\s+/g, ' ').trim() || '(empty)'),
        );
        // Keep the focus in the palette input.
        row.addEventListener('mousedown', (e) => e.preventDefault());
        row.addEventListener('click', () => {
          sel = i;
          copyRow(ctx);
          ctx.refresh();
        });
        return row;
      }),
    );
  }

  return {
    label: it.name,
    kind: `Logs · ${o.timeLabel}`,
    placeholder: errors ? 'Filter the messages' : 'Filter the lines',
    hints: [['↑↓', 'select'], ['↵', 'copy'], ['esc', 'back']],

    render(ctx) {
      if (!started) {
        started = true;
        void load(ctx);
      }
      const rowsShown = shown();
      if (sel >= rowsShown.length) sel = Math.max(0, rowsShown.length - 1);
      const go = rows ? target(ctx, rowsShown) : undefined;
      const btn = (text: string, cls: string, run: (e: MouseEvent) => void) => {
        const b = h('button', { class: cls, type: 'button' }, text);
        // Keep the focus in the palette input, so the keys still work after a click.
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', run);
        return b;
      };
      const buttons = h(
        'div',
        { class: 'ap-buttons' },
        go && btn(`Go to ${go.name}`, 'ap-btn ap-btn-primary', (e) => ctx.env.open(resourceUrl(ctx.env.origin, ctx.env.tenantId, go.id), { alt: e.ctrlKey || e.metaKey })),
        btn('Open in Logs', go ? 'ap-btn' : 'ap-btn ap-btn-primary', (e) => void openInLogs(ctx, e.ctrlKey || e.metaKey)),
        btn(showKql ? 'Hide KQL' : 'Show KQL', 'ap-btn', () => {
          showKql = !showKql;
          ctx.refresh();
        }),
      );
      const kql = showKql
        ? h(
            'div',
            { class: 'ap-logs-kql' },
            h('pre', { class: 'ap-code' }, lq.kql),
            btn('Copy', 'ap-btn', () => ctx.env.copy(lq.kql, 'KQL')),
          )
        : null;
      root = h(
        'div',
        { class: `ap-logs${errors ? ' ap-logs-errors' : ''}` },
        summary(),
        !error && h('div', { class: 'ap-label' }, errors ? 'Top messages' : lq.shape === 'lines' ? 'Newest lines' : lq.title),
        list(ctx, rowsShown),
        buttons,
        kql,
      );
      return root;
    },

    onKey(e, ctx) {
      const n = shown().length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!n) return true;
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        ctx.refresh();
        root?.querySelector('.ap-logs-row.sel')?.scrollIntoView({ block: 'nearest' });
        return true;
      }
      if (e.key === 'Enter') {
        copyRow(ctx);
        return true;
      }
      return false;
    },

    onInput(text, ctx) {
      filter = text;
      sel = 0;
      ctx.refresh();
    },

    dispose() {
      disposed = true;
    },
  };
}

export const logsCss = `
.ap-logs { display: flex; flex-direction: column; gap: 10px; }
.ap-logs-summary { display: flex; align-items: center; gap: 14px; font-size: 13px; }
.ap-logs-count { font-size: 34px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; min-width: 2ch; }
.ap-logs-errors .ap-logs-count { color: #e74856; }
.ap-logs-errors .ap-logs-count.ap-logs-none { color: var(--ap-fg); }
.ap-logs-chart { margin-top: 10px; }
.ap-logs-chart svg { display: block; }
.ap-logs-bar { fill: var(--ap-accent); opacity: 0.85; }
.ap-logs-errors .ap-logs-bar { fill: #e74856; }
.ap-logs-bar.ap-logs-zero { fill: var(--ap-border); opacity: 1; }
.ap-logs-axis { display: flex; justify-content: space-between; font-size: 11px; color: var(--ap-muted); margin-top: 4px; font-variant-numeric: tabular-nums; }
.ap-logs-rows { display: flex; flex-direction: column; border: 1px solid var(--ap-border); border-radius: 6px; overflow: hidden; }
.ap-logs-row { display: flex; gap: 12px; align-items: baseline; padding: 6px 10px; cursor: pointer; font-size: 13px; }
.ap-logs-row + .ap-logs-row { border-top: 1px solid var(--ap-border); }
.ap-logs-row:hover { background: var(--ap-hover); }
.ap-logs-row.sel { background: var(--ap-selected); }
.ap-logs-n { flex: none; min-width: 5ch; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
.ap-logs:not(.ap-logs-errors) .ap-logs-n { font-weight: 400; color: var(--ap-muted); font-size: 12px; min-width: 9ch; }
.ap-logs-msg { font-family: ui-monospace, Consolas, monospace; font-size: 12px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word; }
.ap-logs-kql { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.ap-logs-kql .ap-code { align-self: stretch; }
.ap-logs-error { white-space: pre-wrap; }
`;
