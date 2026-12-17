/**
 * The Facts surface: one value of a resource, read live.
 *
 * - "sand container url", "min tls version front door", "kubernetes version aks prod":
 *   one Resource Graph query reads the properties of the matched resources and
 *   of their child resources (Front Door custom domains, for example). No
 *   api-version, no catalog: match.ts matches the words with the property names.
 * - "available ips in wms subnet": Resource Graph reads the subnets of the
 *   virtual networks; the card counts the free addresses.
 * - "requests per minute in the last hour for orders api": Azure Monitor metrics
 *   (metricDefinitions, then metrics), api-version 2023-10-01.
 *
 * Reads only. Secret-like names are never shown (match.ts SECRET).
 */
import { errorInfo, type ArmErrorInfo } from '../../shared/armError.ts';
import { resourceUrl } from '../../shared/portal.ts';
import { typeBadge, typeColor } from '../../shared/resourceTypes.ts';
import { pickSure } from '../assume.ts';
import { h, svg } from '../dom.ts';
import { findTime } from '../intent.ts';
import type { SearchItem } from '../search.ts';
import { failureView, reportButton } from './failure.ts';
import { type FactAsk, type Leaf, type Match, type MetricDef, aggregationFor, bestLeaves, flatten, freeIps, intervalFor, parseFacts, pickMetric, prettyPath, wordsTitle } from './facts/match.ts';
import type { Surface, SurfaceContext, SurfaceProvider } from './types.ts';

/** Resources on one card when the words fit more than one. */
const MAX_RESOURCES = 5;
const METRICS_API = '2023-10-01';
const ARM = 'https://management.azure.com';

const subtitle = (it: SearchItem, ctx: SurfaceContext) => [it.typeLabel, it.rg, ctx.subscriptions[it.sub] ?? it.subName].filter(Boolean).join(' · ');
/** IDs in a KQL string: only the characters of an ARM ID. */
const kqlId = (id: string) => id.toLowerCase().replace(/[^a-z0-9/._()-]/g, '');

export const factsProvider: SurfaceProvider = {
  id: 'facts',
  section: 'Facts',
  entries(q, ctx) {
    if (ctx.settings.facts === false) return [];
    const ask = parseFacts(q);
    if (!ask) return [];
    if (ask.kind === 'subnets') return subnetEntries(ask, ctx);
    // Subscriptions and resource groups have no properties to read (and a group would read all its resources).
    const found = ctx.search(ask.rest, 20).filter((it) => !/^microsoft\.resources\//.test(it.type));
    if (!found.length) return [];
    const words = ask.rest.toLowerCase().split(/\s+/).filter((w) => w && !/[:'!^$]/.test(w));
    const picked = pickSure(found, (it) => it, words);
    const list = picked.found;
    const what = wordsTitle(ask.words);
    // A sure match: the card is about one resource. Not sure: the card shows the value for each match.
    const targets = picked.sure ? [list[0]!] : list.slice(0, MAX_RESOURCES);
    return [
      {
        title: picked.sure ? `${what} of ${list[0]!.name}` : `${what} of ${ask.rest}`,
        subtitle: picked.sure ? subtitle(list[0]!, ctx) : `${targets.length} matches: ${targets.map((t) => t.name).join(', ')}`,
        badge: ask.kind === 'metric' ? '∿' : '=',
        target: picked.sure ? list[0] : undefined,
        first: true,
        score: picked.sure ? 0.9 : 0.7,
        open: () => (ask.kind === 'metric' ? metricSurface(ask, list[0]!, list.slice(1, MAX_RESOURCES), q) : propsSurface(ask, targets)),
      },
    ];
  },
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------------------
// Shared parts

function header(it: SearchItem, ctx: SurfaceContext): HTMLElement {
  const badge = h('div', { class: 'ap-badge' }, typeBadge(it.type));
  badge.style.setProperty('--badge', typeColor(it.type));
  const open = h('button', { class: 'ap-facts-open', type: 'button', title: 'Open the resource in the portal' }, it.name);
  open.addEventListener('click', () => ctx.env.open(resourceUrl(ctx.env.origin, ctx.env.tenantId, it.id), { alt: false }));
  return h('div', { class: 'ap-facts-head' }, badge, h('div', { class: 'ap-facts-headtext' }, open, h('div', { class: 'ap-muted ap-facts-sub' }, subtitle(it, ctx))));
}

function spinner(text: string): HTMLElement {
  return h('div', { class: 'ap-muted ap-facts-loading' }, h('span', { class: 'ap-act-spin' }), text);
}

function copyButton(ctx: SurfaceContext, value: string, what: string): HTMLElement {
  const b = h('button', { class: 'ap-btn ap-facts-copy', type: 'button', title: `Copy ${what}` }, 'Copy');
  b.addEventListener('click', () => ctx.env.copy(value, what));
  return b;
}

/** The failure view with "Open the resource" and "Copy error report". */
function failed(ctx: SurfaceContext, title: string, info: ArmErrorInfo, it: SearchItem | undefined, what: string): HTMLElement {
  const buttons: HTMLElement[] = [];
  if (it) {
    const open = h('button', { class: 'ap-btn ap-btn-primary', type: 'button' }, 'Open the resource');
    open.addEventListener('click', () => ctx.env.open(resourceUrl(ctx.env.origin, ctx.env.tenantId, it.id), { alt: false }));
    buttons.push(open);
  }
  buttons.push(reportButton(ctx, info, what));
  return h('div', { class: 'ap-facts' }, failureView(title, info), h('div', { class: 'ap-buttons' }, ...buttons));
}

/** Enter copies the first value; the card puts it here. */
type CopyFirst = { value: string; what: string } | undefined;

// ---------------------------------------------------------------------------
// Properties

interface Found {
  item: SearchItem;
  matches: Match[];
  /** All leaves, for "closest" when nothing matches. */
  count: number;
}

/** Leaves of one ARG row: the top fields and the properties (no "properties." prefix). */
function leavesOf(row: Record<string, unknown>, prefix: string): Leaf[] {
  const top: Record<string, unknown> = {};
  for (const k of ['kind', 'location', 'sku', 'zones', 'identity', 'extendedLocation']) if (row[k] !== undefined && row[k] !== null && row[k] !== '') top[k] = row[k];
  const out = flatten(top);
  flatten(row.properties, '', out);
  return prefix ? out.map((l) => ({ ...l, path: `${prefix} › ${l.path}` })) : out;
}

/** "…/profiles/fd/customdomains/www" under "…/profiles/fd" -> "customdomains/www". */
function childPrefix(parentId: string, id: string): string {
  return id.slice(parentId.length + 1);
}

export function propsSurface(ask: FactAsk, targets: SearchItem[]): Surface {
  let state: 'loading' | 'done' | 'failed' = 'loading';
  let results: Found[] = [];
  let failure: ArmErrorInfo | undefined;
  let started = false;
  let copyFirst: CopyFirst;
  const what = wordsTitle(ask.words);

  async function load(ctx: SurfaceContext): Promise<void> {
    const ids = targets.map((t) => kqlId(t.id));
    // The resources and their child resources, in one query.
    const where = ids.map((id) => `id =~ '${id}' or tolower(id) startswith '${id}/'`).join(' or ');
    const kql = `resources | where ${where} | project id, kind, location, sku, zones, identity, extendedLocation, properties | take 200 // palette-facts`;
    try {
      const r = await ctx.data.argQuery(kql, [...new Set(targets.map((t) => t.sub))], 200);
      results = targets.map((item) => {
        const own = item.id.toLowerCase();
        const leaves: Leaf[] = [];
        for (const row of r.rows) {
          const id = String(row.id ?? '').toLowerCase();
          if (id === own) leaves.unshift(...leavesOf(row, ''));
          else if (id.startsWith(`${own}/`)) leaves.push(...leavesOf(row, childPrefix(own, id)));
        }
        return { item, matches: bestLeaves(leaves, ask.words, 6), count: leaves.length };
      });
      state = 'done';
    } catch (e) {
      failure = errorInfo(e, { method: 'POST', path: '/providers/Microsoft.ResourceGraph/resources' });
      state = 'failed';
    }
    ctx.refresh();
  }

  function valueRow(ctx: SurfaceContext, m: Match, item: SearchItem): HTMLElement {
    return h(
      'div',
      { class: 'ap-facts-row' },
      h('div', { class: 'ap-facts-path', title: m.path }, prettyPath(m.path)),
      h('div', { class: 'ap-mono ap-facts-value' }, m.value),
      copyButton(ctx, m.value, `${prettyPath(m.path)} of ${item.name}`),
    );
  }

  const surface: Surface = {
    label: targets.length === 1 ? targets[0]!.name : what,
    kind: `Facts · ${what}`,
    hints: [['enter', 'copy the first value'], ['esc', 'back']],
    render(ctx) {
      if (!started) {
        started = true;
        void load(ctx);
      }
      if (state === 'loading') return h('div', { class: 'ap-facts' }, targets.length === 1 ? header(targets[0]!, ctx) : null, spinner('Reading live properties…'));
      if (state === 'failed') return failed(ctx, 'Could not read the properties', failure!, targets[0], `Facts: ${what}`);
      copyFirst = undefined;
      const hits = results.filter((f) => f.matches.length);
      const misses = results.filter((f) => !f.matches.length);
      const blocks: HTMLElement[] = [];
      for (const f of hits) {
        const first = f.matches[0]!;
        if (!copyFirst) copyFirst = { value: first.value, what: `${prettyPath(first.path)} of ${f.item.name}` };
        blocks.push(h('div', { class: 'ap-card ap-facts-card' }, header(f.item, ctx), h('div', { class: 'ap-facts-rows' }, ...f.matches.map((m) => valueRow(ctx, m, f.item)))));
      }
      // One resource: say why there is no value. More: one line for the ones without a match.
      if (!hits.length && results.length === 1) {
        const f = results[0]!;
        blocks.push(h('div', { class: 'ap-card ap-facts-card' }, header(f.item, ctx), h('div', { class: 'ap-muted' }, f.count ? `${f.item.typeLabel} has no property for "${what}".` : 'Resource Graph has no properties for this resource.')));
      } else if (misses.length) {
        blocks.push(h('div', { class: 'ap-muted ap-facts-sub' }, `No "${what}" on ${misses.map((f) => f.item.name).join(', ')}.`));
      }
      return h(
        'div',
        { class: 'ap-facts' },
        h('div', { class: 'ap-facts-question' }, targets.length === 1 ? `${what} of ${targets[0]!.name}` : `${what} · ${hits.length} of ${targets.length} matches`),
        ...blocks,
        h('div', { class: 'ap-note' }, 'Live values from Resource Graph, read with your sign-in. Secrets are never shown. Click a name to open it.'),
      );
    },
    onKey(e, ctx) {
      if (e.key !== 'Enter') return false;
      if (copyFirst) ctx.env.copy(copyFirst.value, copyFirst.what);
      return true;
    },
  };
  return surface;
}

// ---------------------------------------------------------------------------
// Subnets

interface SubnetRow {
  vnet: string;
  vnetId: string;
  name: string;
  prefix: string;
  used: number;
  delegation: string;
}

function subnetEntries(ask: FactAsk, ctx: SurfaceContext): ReturnType<SurfaceProvider['entries']> {
  const words = ask.rest.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const vnets = ctx.items.filter((it) => it.type === 'microsoft.network/virtualnetworks');
  if (!vnets.length) return [];
  return [
    {
      title: `Free IPs in subnets named like "${ask.rest}"`,
      subtitle: `Reads the subnets of ${vnets.length} virtual network${vnets.length === 1 ? '' : 's'} with Resource Graph`,
      badge: '#',
      first: true,
      // Subnets are not in the index: the card cannot be sure before it reads them.
      score: 0.86,
      open: () => subnetSurface(words),
    },
  ];
}

export function subnetSurface(words: string[]): Surface {
  let state: 'loading' | 'done' | 'failed' = 'loading';
  let rows: SubnetRow[] = [];
  let failure: ArmErrorInfo | undefined;
  let started = false;

  async function load(ctx: SurfaceContext): Promise<void> {
    const name = words.map((w) => `(tolower(subnet.name) contains '${w.replace(/[^a-z0-9._-]/g, '')}' or tolower(name) contains '${w.replace(/[^a-z0-9._-]/g, '')}')`).join(' and ');
    const kql = [
      "resources | where type =~ 'microsoft.network/virtualnetworks'",
      'mv-expand subnet = properties.subnets',
      `| where ${name}`,
      '| project vnet = name, vnetId = id, name = tostring(subnet.name),',
      '  prefix = tostring(coalesce(subnet.properties.addressPrefix, subnet.properties.addressPrefixes[0])),',
      '  used = array_length(subnet.properties.ipConfigurations),',
      '  delegation = tostring(subnet.properties.delegations[0].properties.serviceName)',
      '| take 50 // palette-facts',
    ].join(' ');
    try {
      const r = await ctx.data.argQuery(kql, Object.keys(ctx.subscriptions), 50);
      rows = r.rows.map((x) => ({ vnet: String(x.vnet ?? ''), vnetId: String(x.vnetId ?? ''), name: String(x.name ?? ''), prefix: String(x.prefix ?? ''), used: Number(x.used ?? 0) || 0, delegation: String(x.delegation ?? '') }));
      state = 'done';
    } catch (e) {
      failure = errorInfo(e, { method: 'POST', path: '/providers/Microsoft.ResourceGraph/resources' });
      state = 'failed';
    }
    ctx.refresh();
  }

  const surface: Surface = {
    label: words.join(' '),
    kind: 'Facts · free IPs',
    hints: [['esc', 'back']],
    render(ctx) {
      if (!started) {
        started = true;
        void load(ctx);
      }
      if (state === 'loading') return h('div', { class: 'ap-facts' }, spinner('Reading subnets…'));
      if (state === 'failed') return failed(ctx, 'Could not read the subnets', failure!, undefined, 'Facts: free IPs');
      if (!rows.length) return h('div', { class: 'ap-facts' }, h('div', { class: 'ap-muted' }, `No subnet or virtual network has "${words.join(' ')}" in its name.`));
      const table = h(
        'div',
        { class: 'ap-facts-subnets' },
        ...['Subnet', 'Prefix', 'Used', 'Free'].map((t) => h('div', { class: 'ap-label' }, t)),
        ...rows.flatMap((r) => {
          const f = freeIps(r.prefix, r.used);
          const open = h('button', { class: 'ap-facts-open', type: 'button', title: `Open ${r.vnet}` }, r.name);
          open.addEventListener('click', () => ctx.env.open(resourceUrl(ctx.env.origin, ctx.env.tenantId, r.vnetId, 'subnets'), { alt: false }));
          const low = f && f.size > 0 && f.free / f.size < 0.1;
          return [
            h('div', null, open, h('div', { class: 'ap-muted ap-facts-sub' }, [r.vnet, r.delegation].filter(Boolean).join(' · '))),
            h('div', { class: 'ap-mono' }, r.prefix || '—'),
            h('div', { class: 'ap-mono' }, String(r.used)),
            h('div', { class: `ap-mono ap-facts-free${low ? ' ap-warn' : ''}` }, f ? `${f.free} of ${f.size}` : '—'),
          ];
        }),
      );
      return h(
        'div',
        { class: 'ap-facts' },
        h('div', { class: 'ap-facts-question' }, `Free IPs · ${rows.length} subnet${rows.length === 1 ? '' : 's'}`),
        h('div', { class: 'ap-card' }, table),
        h('div', { class: 'ap-note' }, 'Free = all addresses − 5 that Azure keeps − IP configurations in the subnet. Some services (for example App Service integration, Container Apps) keep more addresses than they show.'),
      );
    },
  };
  return surface;
}

// ---------------------------------------------------------------------------
// Metrics

interface Point {
  t: number;
  v: number;
}

/** Values of the first series for one aggregation. */
function pointsOf(body: unknown, agg: string): Point[] {
  const key = agg.toLowerCase();
  const data = (body as { value?: Array<{ timeseries?: Array<{ data?: Array<Record<string, unknown>> }> }> } | null)?.value?.[0]?.timeseries?.[0]?.data ?? [];
  return data.map((d) => ({ t: Date.parse(String(d.timeStamp)), v: Number(d[key]) })).filter((p) => Number.isFinite(p.v));
}

function fmt(v: number, unit: string): string {
  if (/^bytes$/i.test(unit)) {
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i++;
    }
    return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`;
  }
  const n = Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v).toLocaleString('en-US') : v.toFixed(2);
  return /percent/i.test(unit) ? `${n} %` : /milliseconds/i.test(unit) ? `${n} ms` : /seconds/i.test(unit) ? `${n} s` : n;
}

function sparkline(points: Point[]): SVGElement {
  const W = 520;
  const H = 64;
  const max = Math.max(...points.map((p) => p.v), 1e-9);
  const step = points.length > 1 ? W / (points.length - 1) : W;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(H - 2 - (p.v / max) * (H - 6)).toFixed(1)}`).join(' ');
  return svg(
    'svg',
    { class: 'ap-facts-spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Chart of the values' },
    svg('path', { d: `${d} L${W},${H} L0,${H} Z`, class: 'ap-facts-area' }),
    svg('path', { d, class: 'ap-facts-line' }),
  );
}

export function metricSurface(ask: FactAsk, first: SearchItem, others: SearchItem[], query: string): Surface {
  let item = first;
  let state: 'loading' | 'done' | 'failed' | 'none' = 'loading';
  let def: MetricDef | undefined;
  let defs: MetricDef[] = [];
  let points: Point[] = [];
  let agg = 'Average';
  let failure: ArmErrorInfo | undefined;
  let started = false;
  let token = 0;
  // "per minute" is the bucket, not the time span.
  const time = findTime(query.replace(/\b(per|a|each|every)\s+min(ute)?s?\b/gi, ' ')) ?? { timespan: 'PT1H', label: 'last hour' };
  const bucket = intervalFor(time.timespan, !!ask.perMinute);

  async function load(ctx: SurfaceContext): Promise<void> {
    const my = ++token;
    state = 'loading';
    ctx.refresh();
    const at = `${ARM}${item.id}/providers/Microsoft.Insights`;
    try {
      const d = await ctx.data.armRequest('GET', `${at}/metricDefinitions?api-version=${METRICS_API}`, METRICS_API);
      if (my !== token) return;
      defs = ((d.body as { value?: MetricDef[] } | null)?.value ?? []);
      def = pickMetric(defs, ask.words);
      if (!def) {
        state = 'none';
        ctx.refresh();
        return;
      }
      agg = aggregationFor(def);
      const params = new URLSearchParams({ 'api-version': METRICS_API, timespan: time.timespan, interval: bucket.interval, metricnames: def.name.value, aggregation: agg });
      const m = await ctx.data.armRequest('GET', `${at}/metrics?${params}`, METRICS_API);
      if (my !== token) return;
      points = pointsOf(m.body, agg);
      state = 'done';
    } catch (e) {
      if (my !== token) return;
      failure = errorInfo(e, { method: 'GET', path: `${item.id}/providers/Microsoft.Insights/metrics`, apiVersion: METRICS_API });
      state = 'failed';
    }
    ctx.refresh();
  }

  function pick(ctx: SurfaceContext, next: SearchItem): void {
    others = [item, ...others.filter((o) => o !== next)];
    item = next;
    surface.label = item.name;
    void load(ctx);
  }

  function alsoMatches(ctx: SurfaceContext): HTMLElement | null {
    if (!others.length) return null;
    return h(
      'div',
      null,
      h('div', { class: 'ap-label' }, 'Also matches'),
      ...others.slice(0, 3).map((o) => {
        const b = h('div', { class: 'ap-badge ap-act-mini' }, typeBadge(o.type));
        b.style.setProperty('--badge', typeColor(o.type));
        const row = h('button', { class: 'ap-act-other', type: 'button' }, b, h('span', null, o.name), h('span', { class: 'ap-muted' }, ` · ${o.rg}`));
        row.addEventListener('click', () => pick(ctx, o));
        return row;
      }),
    );
  }

  function body(ctx: SurfaceContext): HTMLElement {
    if (state === 'loading') return spinner('Reading metrics…');
    if (state === 'failed') return failed(ctx, 'Could not read the metrics', failure!, item, `Facts: metric ${wordsTitle(ask.words)}`);
    if (state === 'none') {
      const names = defs.slice(0, 12).map((d) => d.name.localizedValue || d.name.value);
      return h('div', null, h('div', null, `${item.typeLabel} has no metric for "${wordsTitle(ask.words)}".`), names.length ? h('div', { class: 'ap-muted ap-facts-sub' }, `Its metrics: ${names.join(', ')}${defs.length > names.length ? ', …' : ''}`) : null);
    }
    const unit = def!.unit ?? '';
    if (!points.length) return h('div', { class: 'ap-muted' }, `No data for ${def!.name.localizedValue || def!.name.value} in the ${time.label}.`);
    const vals = points.map((p) => p.v);
    const total = vals.reduce((a, b) => a + b, 0);
    const latest = vals[vals.length - 1]!;
    const stats: Array<[string, string]> = [
      ['Latest', fmt(latest, unit)],
      ['Average', fmt(total / vals.length, unit)],
      ['Max', fmt(Math.max(...vals), unit)],
    ];
    if (agg === 'Total') stats.push(['Total', fmt(total, unit)]);
    return h(
      'div',
      { class: 'ap-facts-metric' },
      h('div', { class: 'ap-facts-big' }, h('span', { class: 'ap-facts-bigval' }, fmt(total / vals.length, unit)), h('span', { class: 'ap-muted' }, ` ${agg === 'Total' ? bucket.label : ''} · average of the ${time.label}`)),
      sparkline(points),
      h('div', { class: 'ap-facts-stats' }, ...stats.flatMap(([k, v]) => [h('span', { class: 'ap-label' }, k), h('span', { class: 'ap-mono' }, v)])),
    );
  }

  const surface: Surface = {
    label: item.name,
    kind: 'Facts · metric',
    hints: [['esc', 'back']],
    render(ctx) {
      if (!started) {
        started = true;
        void load(ctx);
      }
      const name = def ? def.name.localizedValue || def.name.value : wordsTitle(ask.words);
      return h(
        'div',
        { class: 'ap-facts' },
        h('div', { class: 'ap-facts-question' }, `${cap(name)} · ${agg === 'Total' && def ? `${agg.toLowerCase()} ${bucket.label}` : agg.toLowerCase()} · ${time.label}`),
        h('div', { class: 'ap-card ap-facts-card' }, header(item, ctx), body(ctx)),
        alsoMatches(ctx),
        h('div', { class: 'ap-note' }, `Azure Monitor metrics (${METRICS_API}), read with your sign-in.`),
      );
    },
  };
  return surface;
}

export const factsCss = `
.ap-facts { display: flex; flex-direction: column; gap: 10px; font-size: 13px; line-height: 1.45; }
.ap-facts-question { font-size: 14px; font-weight: 600; }
.ap-facts-card { display: flex; flex-direction: column; gap: 8px; }
.ap-facts-head { display: flex; align-items: center; gap: 10px; }
.ap-facts-headtext { min-width: 0; }
.ap-facts-open { font: inherit; font-weight: 600; color: var(--ap-fg); background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
.ap-facts-open:hover, .ap-facts-open:focus-visible { text-decoration: underline; outline: none; }
.ap-facts-sub { font-size: 12px; }
.ap-facts-loading { display: flex; align-items: center; gap: 6px; }
.ap-facts-rows { display: grid; grid-template-columns: minmax(120px, max-content) 1fr auto; gap: 4px 10px; align-items: center; }
.ap-facts-row { display: contents; }
.ap-facts-path { font-size: 12px; color: var(--ap-muted); overflow-wrap: anywhere; }
.ap-facts-value { overflow-wrap: anywhere; }
.ap-btn.ap-facts-copy { padding: 2px 8px; font-size: 12px; }
.ap-facts-subnets { display: grid; grid-template-columns: 1fr auto auto auto; gap: 4px 14px; align-items: baseline; }
.ap-facts-metric { display: flex; flex-direction: column; gap: 6px; }
.ap-facts-bigval { font-size: 22px; font-weight: 600; }
.ap-facts-spark { width: 100%; height: 64px; display: block; }
.ap-facts-line { fill: none; stroke: var(--ap-accent); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.ap-facts-area { fill: var(--ap-accent); opacity: 0.12; }
.ap-facts-stats { display: grid; grid-template-columns: repeat(4, max-content max-content); gap: 2px 8px; font-size: 12px; }
`;
