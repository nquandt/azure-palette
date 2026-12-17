/**
 * Log queries for one resource. The queries are resource-centric: Log Analytics
 * finds the workspace from the resource ID, so no workspace lookup is necessary.
 *
 * Each query gives one of two shapes:
 *  - "lines": TimeGenerated, message (the newest lines first)
 *  - "counts": message, count (the most frequent first)
 */

export type LogShape = 'lines' | 'counts';

export interface LogQuery {
  kql: string;
  shape: LogShape;
  /** Text for the palette, for example "Top errors". */
  title: string;
}

export interface LogRow {
  message: string;
  count?: number;
  time?: string;
}

/**
 * An empty table with the two columns. With it, "union isfuzzy=true" is valid
 * also when none of the other tables exist (no logs of that kind yet).
 */
const EMPTY = 'datatable(TimeGenerated: datetime, message: string)[]';

/** A KQL string literal. */
function str(v: string): string {
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/**
 * Tables that give TimeGenerated and message, for each resource type.
 * Container apps write to custom tables without _ResourceId, so their query runs
 * on the workspace of the environment and filters on the app name.
 */
const SOURCES: Record<string, (name: string) => { all: string; errors: string }> = {
  'microsoft.insights/components': () => ({
    all: `union isfuzzy=true
  (traces | project TimeGenerated = timestamp, message),
  (exceptions | project TimeGenerated = timestamp, message = coalesce(outerMessage, type)),
  (requests | project TimeGenerated = timestamp, message = strcat(resultCode, ' ', name)),
  (${EMPTY})`,
    errors: `union isfuzzy=true
  (exceptions | project TimeGenerated = timestamp, message = coalesce(outerMessage, type)),
  (requests | where success == false | project TimeGenerated = timestamp, message = strcat(resultCode, ' ', name)),
  (traces | where severityLevel >= 3 | project TimeGenerated = timestamp, message),
  (${EMPTY})`,
  }),
  'microsoft.app/containerapps': (name) => {
    const lines = `union isfuzzy=true
  (ContainerAppConsoleLogs_CL | where ContainerAppName_s == ${str(name)} | project TimeGenerated, message = Log_s),
  (ContainerAppConsoleLogs | where ContainerAppName == ${str(name)} | project TimeGenerated, message = Log),
  (${EMPTY})`;
    return { all: lines, errors: `${lines}\n| where message has_any ('error', 'exception', 'fail', 'fatal', 'panic')` };
  },
  'microsoft.web/sites': () => ({
    all: `union isfuzzy=true
  (AppServiceConsoleLogs | project TimeGenerated, message = ResultDescription),
  (AppServiceAppLogs | project TimeGenerated, message = Message),
  (${EMPTY})`,
    errors: `union isfuzzy=true
  (AppServiceHTTPLogs | where ScStatus >= 500 | project TimeGenerated, message = strcat(ScStatus, ' ', CsMethod, ' ', CsUriStem)),
  (AppServiceAppLogs | where Level in~ ('Error', 'Critical') | project TimeGenerated, message = Message),
  (AppServiceConsoleLogs | where Level in~ ('Error', 'Critical') | project TimeGenerated, message = ResultDescription),
  (${EMPTY})`,
  }),
};

/** Resource types whose logs are in another resource (the workspace of the environment). */
/** True if the type has its own log query (application logs), not only the generic one. */
export function hasAppLogs(type: string): boolean {
  return type.toLowerCase() in SOURCES;
}

export function logsInWorkspace(type: string): boolean {
  return type.toLowerCase() === 'microsoft.app/containerapps';
}

const GENERIC_ERRORS = `union isfuzzy=true (AzureDiagnostics
| where tostring(column_ifexists('Level', '')) in~ ('Error', 'Critical', 'Warning')
    or tostring(column_ifexists('ResultType', '')) in~ ('Failed', 'Failure', 'Error')
| project TimeGenerated, message = strcat(OperationName, ': ', tostring(column_ifexists('ResultDescription', column_ifexists('Message', ''))))),
  (${EMPTY})`;

/** The rows (TimeGenerated, message) of a query, or undefined if the type has no line source. */
function source(type: string, errors: boolean, name: string): string | undefined {
  const src = SOURCES[type.toLowerCase()]?.(name);
  return errors ? (src?.errors ?? GENERIC_ERRORS) : src?.all;
}

/** The query for "logs <resource>" or "errors <resource>". */
export function logQuery(type: string, errors: boolean, name = ''): LogQuery {
  const src = SOURCES[type.toLowerCase()]?.(name);
  if (errors) {
    return {
      kql: `${source(type, true, name)}
| summarize count = count() by message = substring(message, 0, 200)
| top 10 by count`,
      shape: 'counts',
      title: 'Top errors',
    };
  }
  if (src) {
    return {
      kql: `${src.all}
| top 20 by TimeGenerated desc
| project TimeGenerated, message = substring(message, 0, 300)`,
      shape: 'lines',
      title: 'Newest lines',
    };
  }
  // The type is not known: show which tables have data for the resource.
  return {
    kql: `union withsource = message *
| summarize count = count() by message
| top 10 by count`,
    shape: 'counts',
    title: 'Tables with data',
  };
}

/** gzip + base64, as the portal "Copy link to query" makes it. */
async function compress(text: string): Promise<string> {
  const stream = new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** A portal link that opens the Logs blade for the resource with the query and time span. */
export async function logsPortalUrl(origin: string, tenant: string, resourceId: string, kql: string, timespan: string): Promise<string> {
  const t = tenant ? `@${tenant}/` : '';
  const q = encodeURIComponent(await compress(kql));
  return `${origin}/#${t}blade/Microsoft_Azure_Monitoring_Logs/LogsBlade/resourceId/${encodeURIComponent(resourceId)}/source/LogsBlade.AnalyticsShareLinkToQuery/q/${q}/timespan/${timespan}`;
}

interface ApiTable {
  columns: Array<{ name: string }>;
  rows: unknown[][];
}

/** Rows from a Log Analytics query API response. */
export function logRows(res: { tables?: ApiTable[] }, shape: LogShape): LogRow[] {
  const table = res.tables?.[0];
  if (!table) return [];
  const col = (n: string) => table.columns.findIndex((c) => c.name === n);
  const m = col('message');
  const c = col('count');
  const t = col('TimeGenerated');
  return table.rows.map((r) => ({
    message: String(r[m] ?? ''),
    ...(shape === 'counts' && c >= 0 ? { count: Number(r[c]) } : {}),
    ...(t >= 0 ? { time: String(r[t]) } : {}),
  }));
}

// ---------------------------------------------------------------------------
// Count, trend and chart: one extra query over two time spans.

/** An ISO 8601 duration (PT1H, P1D, PT30M) in ms, or 0 if it is not one. */
export function durationMs(iso: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(iso);
  if (!m) return 0;
  const [, d = '0', hh = '0', mm = '0', ss = '0'] = m;
  return (((Number(d) * 24 + Number(hh)) * 60 + Number(mm)) * 60 + Number(ss)) * 1000;
}

/** A KQL timespan literal: 2h, 150s, 1d. */
export function kqlSpan(ms: number): string {
  for (const [unit, size] of [['d', 86_400_000], ['h', 3_600_000], ['m', 60_000], ['s', 1000]] as const) {
    if (ms % size === 0) return `${ms / size}${unit}`;
  }
  return `${Math.round(ms)}ms`;
}

export interface StatsQuery {
  kql: string;
  /** The API time span: two times the span of the view. */
  timespan: string;
  /** Bins in one span. */
  bins: number;
  /** The span of the view in ms. */
  spanMs: number;
}

/**
 * The count query for the chart and the trend. It counts the rows in 2 × bins
 * slots back from now: slot 0 is the newest. Slots 0..bins-1 are the span of the
 * view, the others the span before it. Undefined if the type has no line source
 * or the time span is not known.
 */
export function statsQuery(type: string, errors: boolean, name: string, timespan: string): StatsQuery | undefined {
  const src = source(type, errors, name);
  const spanMs = durationMs(timespan);
  if (!src || !spanMs) return undefined;
  // Days: 24 bins (one hour each for a day). Else 30 bins (2 min each for an hour).
  const bins = spanMs % 86_400_000 === 0 ? 24 : 30;
  const kql = `let end = now();
let size = ${kqlSpan(spanMs / bins)};
${src}
| where TimeGenerated > end - ${kqlSpan(spanMs * 2)}
| summarize count = count() by slot = toint((end - TimeGenerated) / size)
| where slot >= 0 and slot < ${bins * 2}`;
  return { kql, timespan: `PT${(spanMs * 2) / 1000}S`, bins, spanMs };
}

export interface LogStats {
  /** Counts per bin of the view span, oldest first. */
  bins: number[];
  current: number;
  previous: number;
}

/** The counts from the answer of statsQuery. */
export function logStats(res: { tables?: ApiTable[] }, bins: number): LogStats {
  const out: LogStats = { bins: new Array<number>(bins).fill(0), current: 0, previous: 0 };
  const table = res.tables?.[0];
  if (!table) return out;
  const s = table.columns.findIndex((c) => c.name === 'slot');
  const c = table.columns.findIndex((c) => c.name === 'count');
  for (const r of table.rows) {
    const slot = Number(r[s]);
    const n = Number(r[c]) || 0;
    if (!Number.isInteger(slot) || slot < 0 || slot >= bins * 2) continue;
    if (slot < bins) {
      out.bins[bins - 1 - slot]! += n;
      out.current += n;
    } else out.previous += n;
  }
  return out;
}

/** "the hour before", "the day before", "the 12 h before", from a label like "last 1 h". */
function before(timeLabel: string): string {
  const span = timeLabel.replace(/^last\s+/, '');
  if (span === '1 h') return 'the hour before';
  if (span === '24 h' || span === '1 day') return 'the day before';
  return `the ${span} before`;
}

/** "up 6× from the hour before", "down 40% from the hour before", "same as the hour before". */
export function trendText(current: number, previous: number, timeLabel: string): string {
  const b = before(timeLabel);
  if (current === previous || (previous > 0 && Math.abs(current / previous - 1) < 0.1)) return `same as ${b}`;
  if (previous === 0) return `up from 0 in ${b}`;
  const r = current / previous;
  if (r >= 2) return `up ${r >= 3 ? Math.round(r) : r.toFixed(1).replace(/\.0$/, '')}× from ${b}`;
  if (r > 1) return `up ${Math.round((r - 1) * 100)}% from ${b}`;
  return `down ${Math.round((1 - r) * 100)}% from ${b}`;
}

/**
 * The first word of a message that is a resource name (has(name) says so), for
 * example "sql-orders-prod" in "Cannot open server 'sql-orders-prod.database.windows.net'".
 * Host names count by their first label.
 */
export function mentionedName(message: string, has: (nameL: string) => boolean): string | undefined {
  for (const m of message.matchAll(/[A-Za-z0-9][A-Za-z0-9._-]*[A-Za-z0-9]/g)) {
    const w = m[0].toLowerCase();
    if (w.length < 3 || /^\d+$/.test(w)) continue;
    if (has(w)) return w;
    const head = w.split('.')[0]!;
    if (head !== w && head.length >= 3 && has(head)) return head;
  }
  return undefined;
}
