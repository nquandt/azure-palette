import { resourceIdCandidates, resourceUrl, tenantDomainFromUrl } from '../shared/portal.ts';
import { typeBadge, typeColor } from '../shared/resourceTypes.ts';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import { type LogQuery, hasAppLogs, logQuery, logsPortalUrl } from '../shared/logs.ts';
import type { ArgResult, ArmMethod, ArmResult, AuthStatus, Capabilities, IndexMeta, LogQueryResult, LogScope, RecentEntry, ResourceTuple, Settings, SyncStatus } from '../shared/types.ts';
import { type Command, type Env, type RunContext, browseCommands, portalCommands, resourceActions } from './commands.ts';
import { type Intent, type Verb, parseIntent } from './intent.ts';
import { type VerbScore, indexWords, isSure, missReport, semanticIntent, splitQuery } from './semantic.ts';
import { applyAliases, envWords, parseAliases } from './enrich.ts';
import { toSearchItem } from './model.ts';
import { type Highlights, type SearchItem, Searcher, fuzzyScore, highlights, parseQuery } from './search.ts';
import { applyTheme, resolveTheme } from './theme.ts';
import css from './palette.css';
import { type Child, h } from './dom.ts';
import { PROVIDERS, SURFACE_CSS } from './surfaces/index.ts';
import { type Candidate, candidates, pickPreview } from './surfaces/route.ts';
import { confidence, reaches } from './assume.ts';
import { actSurface } from './surfaces/act.ts';
import { type ActVerb, findAction } from './surfaces/act/catalog.ts';
import type { Surface, SurfaceContext } from './surfaces/types.ts';
import { logsSurface } from './surfaces/logs.ts';

/** Where the palette gets its data. The extension and the test harness each give one. */
export interface PaletteData {
  loadIndex(): Promise<{ meta?: IndexMeta; rows: ResourceTuple[] }>;
  getRecents(): Promise<RecentEntry[]>;
  touchRecent(id: string): Promise<void>;
  getSyncStatus(): Promise<SyncStatus | undefined>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  authStatus(): Promise<AuthStatus>;
  signIn(): Promise<AuthStatus>;
  signOut(): Promise<AuthStatus>;
  sync(): Promise<unknown>;
  openOptions(): Promise<unknown>;
  openTab(url: string, active: boolean): Promise<unknown>;
  /** What works now: log queries, the on-device model. */
  capabilities(refresh?: boolean): Promise<Capabilities>;
  /** Where the logs of a resource are (a container app: the workspace of its environment). */
  logScope(resourceId: string): Promise<LogScope>;
  /** path: from logScope. */
  queryLogs(path: string, query: string, timespan: string): Promise<LogQueryResult>;
  /** Free text to palette grammar, with the on-device model. */
  aiRewrite(text: string): Promise<string>;
  /** The 'local' model: the verb of a text. */
  classify(text: string): Promise<VerbScore>;
  /** One ARM call with the user's token. Send a write only after the user confirms it. */
  armRequest(method: ArmMethod, path: string, apiVersion: string, body?: unknown): Promise<ArmResult>;
  /** A read-only Resource Graph query. */
  argQuery(query: string, subscriptions?: string[], top?: number): Promise<ArgResult>;
  /** Ask: one request to the team's model (shape: src/background/ask.ts). */
  askChat(request: unknown): Promise<unknown>;
  onChange(cb: (what: DataChange) => void): void;
}

export type DataChange = 'index' | 'recents' | 'sync' | 'settings' | 'auth' | 'caps';

/** The page that shows the palette. */
export interface PaletteHost {
  origin: string;
  currentUrl(): string;
  navigate(url: string): void;
  document: Document;
}

type Entry =
  | { kind: 'resource'; item: SearchItem; hl?: Highlights; section?: string }
  | { kind: 'command'; cmd: Command; hl?: number[]; section?: string; target?: SearchItem };

/** A list of results inside the palette, for example log lines. Esc goes back. */
interface ResultView {
  label: string;
  title: string;
  cmds: Command[];
  savedQuery: string;
}

/** Intent verbs that are resource actions (see resourceActions). */
const VERB_ACTION: Partial<Record<Verb, string>> = { iam: 'iam', activity: 'activity', tags: 'tags', locks: 'locks', open: 'open', 'copy-id': 'copy-id' };
const INTENT_TARGETS = 3;
/** Footer names of the cards in Tab mode. */
const CARD_NAME: Record<string, string> = { act: 'action card', facts: 'facts card', form: 'create card', query: 'query card', logs: 'logs card' };
/** The local model gets the text when no key was pushed for this time. */
const VERB_DELAY_MS = 120;

const RECENTS_ON_HOME = 8;
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = IS_MAC ? '⌘' : 'Ctrl';

function searchIcon(): SVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ width: '18', height: '18', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const circle = document.createElementNS(NS, 'circle');
  circle.setAttribute('cx', '6.5');
  circle.setAttribute('cy', '6.5');
  circle.setAttribute('r', '4.75');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'm10 10 4.5 4.5');
  path.setAttribute('stroke-linecap', 'round');
  svg.append(circle, path);
  return svg;
}

/** Text with <mark> around the chars at `pos`. */
function marked(text: string, pos?: number[]): DocumentFragment {
  const frag = document.createDocumentFragment();
  if (!pos || pos.length === 0) {
    frag.append(text);
    return frag;
  }
  const set = new Set(pos);
  let i = 0;
  while (i < text.length) {
    const m = set.has(i);
    let j = i + 1;
    while (j < text.length && set.has(j) === m) j++;
    const part = text.slice(i, j);
    frag.append(m ? h('mark', null, part) : part);
    i = j;
  }
  return frag;
}

/** <kbd>key</kbd> label */
function hint(key: string, label: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  frag.append(h('kbd', null, key), ` ${label}`);
  return frag;
}

/** Resources that can have logs. Resource groups and subscriptions use the activity log. */
function hasLogs(it: SearchItem): boolean {
  return !it.type.startsWith('microsoft.resources/');
}

function timeAgo(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export class Palette {
  private data: PaletteData;
  private host: PaletteHost;

  private el?: HTMLElement;
  private backdrop!: HTMLElement;
  private input!: HTMLInputElement;
  private list!: HTMLElement;
  private scope!: HTMLElement;
  private hints!: HTMLElement;
  private status!: HTMLElement;
  private progress!: HTMLElement;

  private searcher = new Searcher();
  private items: SearchItem[] = [];
  private byId = new Map<string, SearchItem>();
  private typeCounts = new Map<string, number>();
  /** The words of the index (names and their parts, groups, types, locations), for the local model. */
  private vocab = new Set<string>();
  /** The user's search aliases ("pmt" -> "payments"). */
  private aliases = new Map<string, string>();
  /** Answers of the local model, by the text it got. */
  private verbCache = new Map<string, VerbScore | 'pending' | 'failed'>();
  private verbTimer: ReturnType<typeof setTimeout> | undefined;
  private meta?: IndexMeta;
  private settings: Settings = DEFAULT_SETTINGS;
  private recents: RecentEntry[] = [];
  private syncStatus?: SyncStatus;
  private auth?: AuthStatus;
  private caps?: Capabilities;
  private view: ResultView | null = null;
  /** The open surface (an action card, a form, a table…), or null for the list. */
  private surface: Surface | null = null;
  private surfaceQuery = '';
  /** The live card under the input while the user types (see surfaces/route.ts). */
  private previewEl!: HTMLElement;
  private preview: { key: string; surface: Surface } | null = null;
  private previewWant: Candidate | null = null;
  private previewTimer = 0;
  /** The card the user hid with Esc: it stays hidden until the text asks for another card. */
  private previewHidden = '';
  /** true after an arrow key: Enter runs the selected row, not the card. */
  private inList = false;
  private root!: ShadowRoot;
  /** Increments for each log query, so a slow answer cannot replace a newer view. */
  private viewSeq = 0;
  /** The tenant domain the portal itself uses, seen in its URL. */
  private portalTenant?: string;

  private loading: Promise<void> | null = null;
  private entries: Entry[] = [];
  private sel = 0;
  private isOpen = false;
  private actionTarget: SearchItem | null = null;
  private savedQuery = '';
  private context?: SearchItem;
  private prevFocus: Element | null = null;
  private pending = 0;
  private totalHits = 0;

  constructor(data: PaletteData, host: PaletteHost) {
    this.data = data;
    this.host = host;
    data.onChange((what) => this.onDataChange(what));
  }

  /** Loads the index ahead of time so the first open is instant. */
  preload(): Promise<void> {
    if (!this.loading) this.loading = this.loadAll();
    return this.loading;
  }

  isVisible(): boolean {
    return this.isOpen;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  async open(): Promise<void> {
    this.mount();
    this.isOpen = true;
    this.prevFocus = this.host.document.activeElement;
    applyTheme(this.backdrop, resolveTheme(this.settings.theme, this.host.document));
    this.backdrop.hidden = false;
    this.actionTarget = null;
    this.view = null;
    this.disposeSurface();
    this.clearPreview();
    this.previewHidden = '';
    this.input.value = '';
    this.input.focus();
    this.updateContext();
    this.update();
    this.data.authStatus().then((a) => {
      this.auth = a;
      if (this.isOpen) this.update(true);
    }, () => {});
    this.refreshCaps();
    await this.preload();
    this.updateContext();
    if (this.isOpen) this.update();
  }

  private refreshCaps(): void {
    this.data.capabilities().then((c) => {
      this.caps = c;
      if (this.isOpen) this.update(true);
    }, () => {});
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.backdrop.hidden = true;
    this.clearPreview();
    const prev = this.prevFocus as HTMLElement | null;
    if (prev && typeof prev.focus === 'function') prev.focus({ preventScroll: true });
  }

  // -------------------------------------------------------------------------
  // Data

  private async loadAll(): Promise<void> {
    const [settings, recents, sync] = await Promise.all([this.data.getSettings(), this.data.getRecents(), this.data.getSyncStatus()]);
    this.settings = settings;
    this.aliases = parseAliases(settings.aliases);
    this.recents = recents;
    this.syncStatus = sync;
    await this.loadIndex();
  }

  private async loadIndex(): Promise<void> {
    const { meta, rows } = await this.data.loadIndex();
    const subs = meta?.subscriptions ?? {};
    const items = new Array<SearchItem>(rows.length);
    const byId = new Map<string, SearchItem>();
    const counts = new Map<string, number>();
    const vocab = new Set<string>();
    let hasEnv = false;
    for (let i = 0; i < rows.length; i++) {
      const it = toSearchItem(rows[i]!, subs);
      items[i] = it;
      byId.set(it.idL, it);
      counts.set(it.typeL, (counts.get(it.typeL) ?? 0) + 1);
      indexWords([it.name, it.rg, it.subName, it.typeLabel, it.loc, it.syn, it.tagValsL], vocab);
      if (it.env) hasEnv = true;
    }
    // "prd" is a resource word when the index has environments, also if no name contains it.
    if (hasEnv) for (const w of envWords()) vocab.add(w);
    this.vocab = vocab;
    this.meta = meta;
    this.items = items;
    this.byId = byId;
    this.typeCounts = counts;
    this.searcher.setItems(items);
    this.applyBoost();
  }

  private applyBoost(): void {
    const now = Date.now();
    const map = new Map<string, number>();
    for (const r of this.recents) {
      const age = now - r.t;
      const recency = age < 3_600_000 ? 12 : age < 86_400_000 ? 8 : age < 7 * 86_400_000 ? 4 : 1;
      map.set(r.id, recency + Math.min(r.n, 10));
    }
    this.searcher.setBoost((it) => map.get(it.idL) ?? 0);
  }

  private async onDataChange(what: DataChange): Promise<void> {
    if (what === 'caps' || what === 'auth' || what === 'settings') {
      if (this.isOpen) this.refreshCaps();
      else this.caps = undefined;
      if (what === 'caps') return;
    }
    if (!this.loading) return; // Not loaded yet: the next load reads fresh data.
    if (what === 'index') await this.loadIndex();
    else if (what === 'recents') {
      this.recents = await this.data.getRecents();
      this.applyBoost();
    } else if (what === 'sync') this.syncStatus = await this.data.getSyncStatus();
    else if (what === 'settings') {
      this.settings = await this.data.getSettings();
      this.aliases = parseAliases(this.settings.aliases);
    }
    else if (what === 'auth') this.auth = await this.data.authStatus();
    if (this.isOpen) {
      if (what === 'settings') applyTheme(this.backdrop, resolveTheme(this.settings.theme, this.host.document));
      if (what === 'sync') this.renderFooter();
      else this.update(true);
    }
  }

  private updateContext(): void {
    this.portalTenant = tenantDomainFromUrl(this.host.currentUrl()) ?? this.portalTenant;
    this.context = undefined;
    for (const id of resourceIdCandidates(this.host.currentUrl())) {
      const it = this.byId.get(id.toLowerCase());
      if (it) {
        this.context = it;
        break;
      }
    }
  }

  // -------------------------------------------------------------------------
  // DOM

  private mount(): void {
    if (this.el) return;
    const doc = this.host.document;
    const el = doc.createElement('azure-palette');
    const root = el.attachShadow({ mode: 'closed' });
    this.root = root;
    const style = h('style', null, `${css}\n${SURFACE_CSS}`);
    this.scope = h('span', { class: 'ap-scope', hidden: '' });
    this.input = h('input', {
      class: 'ap-input',
      type: 'text',
      spellcheck: 'false',
      autocomplete: 'off',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': 'ap-list',
    }) as HTMLInputElement;
    this.progress = h('div', { class: 'ap-progress', style: 'width:0' });
    this.list = h('div', { class: 'ap-list', id: 'ap-list', role: 'listbox' });
    this.previewEl = h('div', { class: 'ap-preview', hidden: '' });
    this.hints = h('span', { class: 'ap-hints' });
    this.status = h('span', { class: 'ap-status' });
    this.backdrop = h(
      'div',
      { class: 'ap-backdrop', hidden: '' },
      h(
        'div',
        { class: 'ap-panel', role: 'dialog', 'aria-label': 'Palette for Azure' },
        h('div', { class: 'ap-head' }, searchIcon(), this.scope, this.input, h('span', { class: 'ap-kbd' }, 'esc')),
        this.progress,
        this.previewEl,
        this.list,
        h('div', { class: 'ap-foot' }, this.hints, this.status),
      ),
    );
    root.append(style, this.backdrop);

    // Keep keys inside the palette: the portal must not see them.
    for (const type of ['keydown', 'keyup', 'keypress', 'input', 'focusin', 'focusout', 'paste', 'copy', 'cut']) {
      el.addEventListener(type, (e) => e.stopPropagation());
    }
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('input', () => {
      if (this.surface) this.surface.onInput?.(this.input.value, this.surfaceCtx());
      else {
        this.inList = false;
        this.schedule();
      }
    });
    // Keys in the fields of a surface: Esc goes back if the surface did not use it.
    this.list.addEventListener('keydown', (e) => {
      if (this.surface && e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        this.closeSurface();
      }
    });
    this.backdrop.addEventListener('mousedown', (e) => {
      if (e.target === this.backdrop) {
        e.preventDefault();
        this.close();
      }
    });
    // A click on the live card opens it.
    this.previewEl.addEventListener('mousedown', (e) => e.preventDefault());
    this.previewEl.addEventListener('click', () => this.openPreview());
    this.list.addEventListener('mousemove', (e) => {
      const row = (e.target as Element).closest<HTMLElement>('.ap-row');
      if (row && Number(row.dataset.i) !== this.sel) this.select(Number(row.dataset.i), false);
    });
    this.list.addEventListener('mousedown', (e) => {
      // Keep focus in the input. A surface has its own fields and buttons.
      if (!this.surface) e.preventDefault();
    });
    // After a click on a surface button or row, give the keys back to the input.
    this.list.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (this.surface && !t.closest('input, textarea, select, [contenteditable]')) this.input.focus();
    });
    this.list.addEventListener('click', (e) => {
      const row = (e.target as Element).closest<HTMLElement>('.ap-row');
      if (row) this.run(Number(row.dataset.i), { alt: e.ctrlKey || e.metaKey });
    });
    this.list.addEventListener('auxclick', (e) => {
      const row = (e.target as Element).closest<HTMLElement>('.ap-row');
      if (row && e.button === 1) this.run(Number(row.dataset.i), { alt: false, background: true });
    });
    (doc.documentElement ?? doc.body).appendChild(el);
    this.el = el;
  }

  private onKey(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    let handled = true;
    if (this.surface) {
      if (this.surface.onKey?.(e, this.surfaceCtx())) handled = true;
      else if (key === 'Escape' || (key === 'Tab' && e.shiftKey) || (key === 'Backspace' && this.input.value === '')) this.closeSurface();
      else if (mod && key.toLowerCase() === 'k') this.close();
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (this.preview && !this.inList && !mod && !e.altKey) {
      if (key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.openPreview();
        return;
      }
      if (key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.previewHidden = this.preview.key;
        this.clearPreview();
        this.renderFooter();
        return;
      }
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      this.inList = true;
      if (this.preview) queueMicrotask(() => this.renderFooter());
    }
    if (key === 'ArrowDown' || (e.ctrlKey && (key === 'n' || key === 'j'))) this.move(1);
    else if (key === 'ArrowUp' || (e.ctrlKey && key === 'p')) this.move(-1);
    else if (key === 'PageDown') this.move(8);
    else if (key === 'PageUp') this.move(-8);
    else if (key === 'Enter') this.run(this.sel, { alt: mod });
    else if (key === 'Tab' && !e.shiftKey && this.tabCard()) this.openSurface(this.tabCard()!.entry.open());
    else if (key === 'Tab' && !e.shiftKey) this.enterActions();
    else if (key === 'Tab' && e.shiftKey) this.view ? this.exitView() : this.exitActions();
    else if (key === 'Escape') {
      if (this.view) this.exitView();
      else if (this.actionTarget) this.exitActions();
      else this.close();
    } else if (key === 'Backspace' && this.input.value === '' && (this.view || this.actionTarget)) this.view ? this.exitView() : this.exitActions();
    else if (mod && key.toLowerCase() === 'k') this.close();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private schedule(): void {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => {
      this.pending = 0;
      this.update();
    });
  }

  // -------------------------------------------------------------------------
  // Views

  private env(): Env {
    return {
      origin: this.host.origin,
      tenantId: this.portalTenant ?? this.meta?.tenantDomain ?? this.meta?.tenantId ?? this.auth?.tenantId ?? '',
      open: (url, ctx) => this.openUrl(url, ctx),
      copy: (text, what) => this.copy(text, what),
      setQuery: (q) => this.setQuery(q),
      findById: (id) => this.byId.get(id.toLowerCase()),
    };
  }

  /** Rebuilds the list. keepSel keeps the selected index (for data refreshes). */
  private update(keepSel = false): void {
    if (!this.el) return;
    if (this.surface) {
      this.renderSurface();
      return;
    }
    const q = this.input.value;
    let entries: Entry[];
    this.totalHits = -1;
    if (this.view) entries = this.filterCommands([[this.view.title, this.view.cmds]], q);
    else if (this.actionTarget) entries = this.actionsView(q);
    else if (q.startsWith('>')) entries = this.commandsView(q.slice(1));
    else if (q.trim() === '?') entries = [];
    else {
      const qa = applyAliases(q, this.aliases);
      const terms = parseQuery(qa);
      if (!terms.some((t) => !t.negate)) entries = this.homeView();
      else entries = this.searchView(qa, terms);
    }
    this.entries = entries;
    if (!keepSel || this.sel >= entries.length) this.sel = 0;
    if (this.view || this.actionTarget || !entries.some((e) => e.kind === 'command' && e.cmd.id.startsWith('surface:'))) this.previewWant = null;
    this.syncPreview();
    this.renderHead();
    this.renderList(q);
    this.renderFooter();
  }

  private searchView(q: string, terms: ReturnType<typeof parseQuery>): Entry[] {
    let intent = parseIntent(q);
    let suggested = intent ? this.intentEntries(intent) : [];
    // A grammar intent is exact: it goes first. A meaning intent goes first only if the model is sure.
    let sure = true;
    if (!intent) {
      const m = this.meaningIntent(q);
      if (m) {
        intent = m.intent;
        sure = m.sure;
        suggested = this.intentEntries(intent, 'Suggested by meaning');
      }
    }
    let { results, total } = this.searcher.search(terms, this.settings.maxResults);
    let rterms = terms;
    if (total === 0 && intent) {
      // "logs payments api": the verb matches no resource. Search the other words.
      rterms = parseQuery(intent.rest);
      ({ results, total } = this.searcher.search(rterms, this.settings.maxResults));
    }
    this.totalHits = total;
    const section = suggested.length ? 'Resources' : undefined;
    const found: Entry[] = results.map((r) => ({ kind: 'resource' as const, item: r.item, hl: highlights(r.item, rterms), section }));
    const ai = intent || this.settings.ai !== 'on-device' ? null : this.aiEntry(q);
    const { top, bottom } = this.surfaceEntries(q);
    // Assume action: the actions of a clear best match show under it (no Tab needed).
    if (!intent && !top.length && !this.previewWant && this.settings.actions === 'assume' && found.length) {
      const words = rterms.filter((t) => !t.negate).map((t) => t.text);
      if (reaches(confidence(results, words), this.settings.assumeAt)) {
        // Sections keep the other results apart from the actions.
        for (const [i, f] of found.entries()) f.section = i === 0 ? 'Best match' : 'Other results';
        found.splice(1, 0, ...this.assumedActions(results[0]!.item));
      }
    }
    if (top.length || bottom.length) {
      const rest = sure || !found.length ? [...suggested, ...found] : [...found, ...suggested];
      return [...top, ...rest, ...bottom, ...(ai ? [ai] : [])];
    }
    // The AI row goes first only if the search finds nothing.
    if (ai) return found.length ? [...found, ai] : [ai];
    if (!found.length && !suggested.length) {
      // "who scaled down orders prod": show the resources for the words that occur in the index.
      const { resource } = splitQuery(q, (w) => this.vocab.has(w));
      const rq = parseQuery(resource.join(' '));
      if (resource.length && !/[:>'!^$]/.test(q)) {
        const near = this.searcher.search(rq, this.settings.maxResults);
        if (near.total) {
          this.totalHits = near.total;
          const hits: Entry[] = near.results.map((r) => ({ kind: 'resource' as const, item: r.item, hl: highlights(r.item, rq), section: `Closest: ${resource.join(' ')}` }));
          return [...hits, ...this.noMatchEntries(q, rq)];
        }
      }
      return this.noMatchEntries(q, terms);
    }
    return sure || !found.length ? [...suggested, ...found] : [...found, ...suggested];
  }

  // -------------------------------------------------------------------------
  // Surfaces

  private surfaceCtx(): SurfaceContext {
    return {
      data: this.data,
      env: this.env(),
      settings: this.settings,
      caps: this.caps,
      items: this.items,
      search: (q, limit = 20) => this.searcher.search(parseQuery(applyAliases(q, this.aliases)), limit).results.map((r) => r.item),
      subscriptions: this.meta?.subscriptions ?? {},
      refresh: () => {
        if (!this.isOpen) return;
        if (this.surface) this.renderSurface();
        else if (this.preview) this.renderPreview();
      },
      focusInput: () => this.input.focus(),
      setInput: (text) => {
        this.input.value = text;
      },
      toast: (msg) => this.toast(msg),
      back: () => this.closeSurface(),
      close: () => this.close(),
    };
  }

  /** Rows of the surface providers for the query. Also picks the live card. */
  private surfaceEntries(q: string): { top: Entry[]; bottom: Entry[] } {
    const top: Entry[] = [];
    const bottom: Entry[] = [];
    const cands = candidates(q, this.surfaceCtx(), PROVIDERS);
    this.previewWant = pickPreview(cands, this.settings.cardsAt);
    for (const { provider: p, entry: r } of cands) {
      const entry: Entry = {
        kind: 'command',
        section: p.section,
        target: r.target,
        cmd: { id: `surface:${p.id}`, title: r.title, subtitle: r.subtitle, badge: r.badge ?? '◆', closes: false, run: () => this.openSurface(r.open()) },
      };
      (r.first ? top : bottom).push(entry);
    }
    return { top, bottom };
  }

  // The live card ------------------------------------------------------------

  /** Shows, keeps or hides the live card after the list changed. Opens a new card after a short pause. */
  private syncPreview(): void {
    const want = this.previewWant;
    const key = want ? `${want.provider.id}:${want.entry.title}` : '';
    if (key && key === this.preview?.key) return;
    window.clearTimeout(this.previewTimer);
    // Tab mode: no card while typing. The footer offers Tab.
    if (this.settings.cards === 'tab') {
      this.clearPreview();
      this.renderFooter();
      return;
    }
    if (!want || key === this.previewHidden) {
      if (!want) this.previewHidden = '';
      this.clearPreview();
      return;
    }
    // Wait for a pause in the typing: the card may read from Azure when it opens.
    this.previewTimer = window.setTimeout(() => {
      if (!this.isOpen || this.surface || this.previewWant !== want) return;
      this.clearPreview();
      let surface: Surface;
      try {
        surface = want.entry.open();
      } catch (e) {
        console.warn(`[azure-palette] ${want.provider.id}:`, e);
        return;
      }
      this.preview = { key, surface };
      this.renderPreview();
      this.renderFooter();
    }, this.preview ? 150 : 300);
  }

  private renderPreview(): void {
    const p = this.preview;
    if (!p) return;
    let body: HTMLElement;
    try {
      body = p.surface.render(this.surfaceCtx());
    } catch (e) {
      body = h('div', { class: 'ap-empty' }, `This card failed: ${(e as Error).message}`);
    }
    const keep = this.previewEl.scrollTop;
    this.previewEl.replaceChildren(
      h('div', { class: 'ap-surface', 'data-surface': p.surface.kind }, h('div', { class: 'ap-kindline' }, p.surface.kind, h('span', { class: 'ap-live' }, '↵ open · ↓ results · esc hide')), body),
    );
    this.previewEl.scrollTop = keep;
    this.previewEl.hidden = false;
  }

  /** Hides the live card. keep: the card becomes the open surface, so do not dispose it. */
  private clearPreview(keep = false): void {
    window.clearTimeout(this.previewTimer);
    if (!this.previewEl) return;
    if (this.preview && !keep) {
      try {
        this.preview.surface.dispose?.();
      } catch {
        // ignore
      }
    }
    this.preview = null;
    this.previewEl.hidden = true;
    this.previewEl.replaceChildren();
  }

  /** Tab mode: the card that Tab opens, or null. */
  private tabCard(): Candidate | null {
    return this.settings.cards === 'tab' && !this.view && !this.actionTarget ? this.previewWant : null;
  }

  /** Enter on the live card: it becomes the open surface. */
  private openPreview(): void {
    const p = this.preview;
    if (!p) return;
    this.clearPreview(true);
    this.openSurface(p.surface);
  }

  /** Opens a surface in place of the list. */
  openSurface(s: Surface): void {
    this.mount();
    if (this.preview?.surface !== s) this.clearPreview();
    this.disposeSurface();
    if (!this.surface) this.surfaceQuery = this.input.value;
    this.actionTarget = null;
    this.view = null;
    this.surface = s;
    this.input.value = s.input ?? '';
    this.input.focus();
    this.renderSurface();
  }

  private renderSurface(): void {
    const s = this.surface;
    if (!s) return;
    this.scope.hidden = !s.label;
    this.scope.textContent = s.label;
    this.input.placeholder = s.placeholder ?? 'Esc to go back';
    let body: HTMLElement;
    try {
      body = s.render(this.surfaceCtx());
    } catch (e) {
      body = h('div', { class: 'ap-empty' }, `This view failed: ${(e as Error).message}`);
    }
    const keep = this.list.scrollTop;
    const same = this.list.firstElementChild?.getAttribute('data-surface') === s.kind;
    const wrap = h('div', { class: 'ap-surface', 'data-surface': s.kind }, h('div', { class: 'ap-kindline' }, s.kind), body);
    this.list.replaceChildren(wrap);
    if (same) this.list.scrollTop = keep;
    // A new render can remove the focused button: then the keys go back to the input.
    if (!this.root.activeElement) this.input.focus();
    this.entries = [];
    this.totalHits = -1;
    this.renderFooter();
  }

  private disposeSurface(): void {
    if (!this.surface) return;
    try {
      this.surface.dispose?.();
    } catch {
      // ignore
    }
    this.surface = null;
  }

  private closeSurface(): void {
    if (!this.surface) return;
    this.disposeSurface();
    this.input.value = this.surfaceQuery;
    this.input.focus();
    this.update();
  }

  /**
   * Rows when nothing matches: search all of Azure in Resource Graph Explorer
   * (the index can be old, or the resource is in a subscription that the index
   * does not have), and copy a miss report with the resource words removed.
   */
  private noMatchEntries(q: string, terms: ReturnType<typeof parseQuery>): Entry[] {
    if (!this.items.length) return [];
    const section = 'No exact match';
    const out: Entry[] = [];
    const words = terms.filter((t) => !t.negate && !t.field).map((t) => t.text);
    if (words.length) {
      const kql = `resources\n| where ${words.map((w) => `name contains "${w.replace(/["\\]/g, '')}"`).join(' and ')}\n| project name, type, resourceGroup, subscriptionId, location\n| limit 100`;
      out.push({
        kind: 'command',
        section,
        cmd: {
          id: 'arg-search',
          title: `Search all of Azure for "${words.join(' ')}"`,
          subtitle: 'Opens Resource Graph Explorer. It finds resources that are not in the index yet.',
          badge: 'RG',
          opensPage: true,
          run: (ctx) => this.openUrl(`${this.host.origin}/#view/HubsExtension/ArgQueryBlade/query/${encodeURIComponent(kql)}`, ctx),
        },
      });
    }
    out.push({
      kind: 'command',
      section,
      cmd: {
        id: 'miss-report',
        title: 'Copy a miss report',
        subtitle: 'Copies the text with your resource names removed. Paste it in a GitHub issue to help the palette learn this phrase.',
        badge: '⧉',
        run: () => this.copy(missReport(q, (w) => this.vocab.has(w), this.settings.ai), 'Miss report'),
      },
    });
    return out;
  }

  /**
   * The local model: an intent from the meaning of the text ("why is checkout
   * crashing in prod"). The words that occur in the index find the resource; the
   * model reads only the other words. The answer comes later: the list updates.
   */
  private meaningIntent(q: string): { intent: Intent; sure: boolean } | null {
    if (this.settings.ai !== 'local' || this.caps?.ai !== 'available') return null;
    if (/[:>?'!^$]/.test(q) || q.trim().split(/\s+/).length < 2) return null;
    const { resource, rest } = splitQuery(q, (w) => this.vocab.has(w));
    const text = rest.trim().toLowerCase();
    if (!resource.length || !text) return null;
    const s = this.verbCache.get(text);
    if (s === undefined) {
      // Ask only when the typing stops.
      clearTimeout(this.verbTimer);
      this.verbTimer = setTimeout(() => this.requestVerb(text), VERB_DELAY_MS);
      return null;
    }
    if (typeof s !== 'object') return null;
    const intent = semanticIntent(q, resource, s);
    return intent ? { intent, sure: isSure(s) } : null;
  }

  private requestVerb(text: string): void {
    if (this.verbCache.has(text)) return;
    this.verbCache.set(text, 'pending');
    if (this.verbCache.size > 200) this.verbCache.delete(this.verbCache.keys().next().value!);
    this.data.classify(text).then(
      (r) => {
        this.verbCache.set(text, r);
        // The list reads the cache again for the text that is in the input now.
        if (this.isOpen && !this.view && !this.actionTarget) this.update(true);
      },
      () => this.verbCache.set(text, 'failed'),
    );
  }

  /** Rows for an intent: the action on the best matching resources. */
  private intentEntries(intent: Intent, section = 'Suggested'): Entry[] {
    let { results } = this.searcher.search(parseQuery(intent.rest), 30);
    // Logs: apps (with their own log query) before other resources. The sort keeps the search order in each group.
    if (intent.verb === 'logs') results = [...results].sort((a, b) => Number(hasAppLogs(b.item.type)) - Number(hasAppLogs(a.item.type)));
    const targets: SearchItem[] = [];
    for (const r of results) {
      if (targets.length >= INTENT_TARGETS) break;
      if (intent.verb === 'logs' && !hasLogs(r.item)) continue;
      targets.push(r.item);
    }
    const out: Entry[] = [];
    for (const it of targets) {
      const cmd = intent.verb === 'logs' ? this.logCommand(it, intent.errors, intent) : this.actionCommand(intent.verb, it);
      if (cmd) out.push({ kind: 'command', cmd, section, target: it });
    }
    if (intent.verb === 'logs' && out.length) {
      const up = this.logsUpgradeCommand();
      if (up) out.push({ kind: 'command', cmd: up, section });
    }
    return out;
  }

  private actionCommand(verb: Verb, it: SearchItem): Command | undefined {
    const id = VERB_ACTION[verb];
    const action = resourceActions(this.env(), it).find((c) => c.id === id);
    if (!action) return undefined;
    return {
      ...action,
      id: `intent:${verb}:${it.idL}`,
      title: `${action.title}: ${it.name}`,
      subtitle: [it.typeLabel, it.rg, it.subName].filter(Boolean).join(' · '),
    };
  }

  /**
   * "Logs" or "Errors" for a resource. With Log Analytics access the palette shows
   * the result itself. Without it, the row opens the portal Logs blade with the
   * same query (the smaller form of the feature).
   */
  private logCommand(it: SearchItem, errors: boolean, intent?: Intent): Command {
    const lq = logQuery(it.type, errors, it.name);
    const timespan = intent?.timespan ?? 'PT1H';
    const timeLabel = intent?.timeLabel ?? 'last 1 h';
    const inline = this.caps?.logs === 'granted';
    const env = this.env();
    const title = `${errors ? 'Errors' : 'Logs'}: ${it.name}`;
    if (inline) {
      return {
        id: `logs:${errors ? 'errors' : 'all'}:${it.idL}`,
        title,
        subtitle: `${lq.title} · ${timeLabel} · results here`,
        badge: errors ? '!' : 'LG',
        keywords: 'logs errors kql log analytics',
        closes: false,
        run: () => this.showLogs(it, lq, errors, timespan, timeLabel),
      };
    }
    return {
      id: `logs:${errors ? 'errors' : 'all'}:${it.idL}`,
      title,
      subtitle: `${lq.title} · ${timeLabel} · opens in Logs`,
      badge: errors ? '!' : 'LG',
      keywords: 'logs errors kql log analytics',
      opensPage: true,
      run: async (ctx) => env.open(await logsPortalUrl(env.origin, env.tenantId, await this.portalLogsId(it), lq.kql, timespan), ctx),
    };
  }

  /** "Show log results here": only if the user can turn it on. */
  private logsUpgradeCommand(): Command | undefined {
    const s = this.caps?.logs;
    if (s !== 'needs-permission' && s !== 'needs-consent') return undefined;
    return {
      id: 'enable-logs',
      title: 'Palette for Azure: Show log results in the palette',
      subtitle: s === 'needs-permission' ? 'Allow api.loganalytics.azure.com in the settings (one time)' : 'Give Log Analytics read consent in the settings (one time)',
      badge: '+',
      keywords: 'enable logs log analytics permission consent feature',
      run: () => this.data.openOptions(),
    };
  }

  /** The resource for the portal Logs blade. If the lookup fails, the resource itself. */
  private async portalLogsId(it: SearchItem): Promise<string> {
    return (await this.data.logScope(it.id).catch(() => undefined))?.portalId ?? it.id;
  }

  /** The Logs surface: count, trend, chart and the rows (see surfaces/logs.ts). */
  private showLogs(it: SearchItem, query: LogQuery, errors: boolean, timespan: string, timeLabel: string): void {
    this.openSurface(logsSurface({ item: it, query, errors, timespan, timeLabel }));
  }

  private exitView(): void {
    if (!this.view) return;
    const q = this.view.savedQuery;
    this.view = null;
    this.viewSeq++;
    this.input.value = q;
    this.update();
  }

  /** "Interpret with on-device AI", when the user turned it on and the browser has a model. */
  private aiEntry(q: string): Entry | null {
    const words = q.trim().split(/\s+/).length;
    const a = this.caps?.ai;
    if (words < 3 || /[:>?]/.test(q) || !a || a === 'off' || a === 'unavailable') return null;
    const ready = a === 'available';
    return {
      kind: 'command',
      section: 'Ask',
      cmd: {
        id: 'ai',
        title: `Interpret with on-device AI: ${q.trim()}`,
        subtitle: ready ? 'The model turns the text into a palette command. The text stays on this computer.' : 'Download the model in the settings first',
        badge: '✦',
        closes: !ready,
        run: () => (ready ? this.runAi(q) : this.data.openOptions()),
      },
    };
  }

  private async runAi(q: string): Promise<void> {
    this.status.textContent = 'Thinking…';
    try {
      const out = await this.data.aiRewrite(q.trim());
      this.setQuery(`${out} `);
      if (!parseIntent(out)) this.toast('The model found no action. This is a normal search.');
    } catch (e) {
      this.toast(`On-device AI failed: ${(e as Error).message}`);
      this.renderFooter();
    }
  }

  private setupEntries(): Entry[] {
    const out: Entry[] = [];
    const section = 'Get started';
    if (!this.settings.clientId) {
      out.push({ kind: 'command', section, cmd: { id: 'setup', title: 'Set up Palette for Azure', subtitle: 'Add your app registration client ID in the settings', badge: '⚙', run: () => this.data.openOptions() } });
    } else if (this.auth && !this.auth.signedIn) {
      out.push({ kind: 'command', section, cmd: this.signInCommand() });
    } else if (this.items.length === 0 && this.syncStatus?.state !== 'running' && this.auth?.signedIn) {
      out.push({ kind: 'command', section, cmd: this.syncCommand() });
    }
    return out;
  }

  private homeView(): Entry[] {
    const out = this.setupEntries();
    if (this.context) {
      const section = 'Current page';
      out.push({ kind: 'resource', item: this.context, section });
      const keep = new Set(['iam', 'activity', 'open-rg', 'copy-id']);
      for (const cmd of resourceActions(this.env(), this.context)) {
        if (keep.has(cmd.id)) out.push({ kind: 'command', cmd, section, target: this.context });
      }
    }
    let n = 0;
    for (const r of this.recents) {
      if (n >= RECENTS_ON_HOME) break;
      const it = this.byId.get(r.id);
      if (!it || it === this.context) continue;
      out.push({ kind: 'resource', item: it, section: 'Recent' });
      n++;
    }
    return out;
  }

  private signInCommand(): Command {
    return {
      id: 'signin',
      title: 'Sign in to Azure',
      subtitle: 'Sign in to build the resource index',
      badge: '→',
      closes: false,
      run: async () => {
        try {
          this.auth = await this.data.signIn();
          this.toast('Signed in. Building the index…');
        } catch (e) {
          this.toast(`Sign-in failed: ${(e as Error).message}`);
        }
        this.update();
      },
    };
  }

  private syncCommand(): Command {
    return {
      id: 'sync',
      title: 'Palette for Azure: Refresh resource index',
      subtitle: 'Download all resources from Azure Resource Graph again',
      badge: '↻',
      keywords: 'sync reload update cache',
      closes: false,
      run: async () => {
        this.data.sync().catch((e: Error) => this.toast(`Refresh failed: ${e.message}`));
        this.toast('Refreshing the resource index…');
      },
    };
  }

  private extensionCommands(): Command[] {
    const cmds: Command[] = [this.syncCommand()];
    cmds.push({
      id: 'settings',
      title: 'Palette for Azure: Open settings',
      badge: '⚙',
      keywords: 'options preferences config',
      run: () => this.data.openOptions(),
    });
    const other = this.settings.openIn === 'current' ? 'new' : 'current';
    cmds.push({
      id: 'toggle-open',
      title: `Palette for Azure: Open results in ${other === 'new' ? 'a new tab' : 'the current tab'} by default`,
      badge: '⇄',
      keywords: 'setting tab',
      closes: false,
      run: async () => {
        this.settings = await this.data.saveSettings({ openIn: other });
        this.toast(`Enter now opens in ${other === 'new' ? 'a new tab' : 'the current tab'}`);
        this.update(true);
      },
    });
    const up = this.logsUpgradeCommand();
    if (up) cmds.push(up);
    if (this.caps?.ai === 'off') {
      cmds.push({
        id: 'enable-ai',
        title: 'Palette for Azure: Turn on text understanding',
        subtitle: 'Free-text requests, with a small local model (24 MB) or the model of the browser',
        badge: '✦',
        keywords: 'ai model intent natural language feature',
        run: () => this.data.openOptions(),
      });
    }
    if (this.auth?.signedIn) {
      cmds.push({
        id: 'signout',
        title: 'Palette for Azure: Sign out',
        subtitle: this.auth.account,
        badge: '⏻',
        keywords: 'logout',
        closes: false,
        run: async () => {
          this.auth = await this.data.signOut();
          this.toast('Signed out. The index was removed.');
          this.update();
        },
      });
    } else if (this.settings.clientId) {
      cmds.push(this.signInCommand());
    }
    return cmds;
  }

  private commandsView(q: string): Entry[] {
    const env = this.env();
    const groups: Array<[string, Command[], SearchItem?]> = [];
    if (this.context) groups.push([`Current: ${this.context.name}`, resourceActions(env, this.context), this.context]);
    groups.push(['Portal', portalCommands(env)]);
    groups.push(['Palette for Azure', this.extensionCommands()]);
    groups.push(['Browse by type', browseCommands(env, this.typeCounts)]);
    return this.filterCommands(groups, q);
  }

  /** The rows that "assume action" shows under a clear best match: Act verbs, logs, then the common actions. */
  private assumedActions(it: SearchItem): Entry[] {
    const section = `Actions: ${it.name}`;
    const cmds: Command[] = [];
    for (const verb of ['restart', 'start', 'stop'] as ActVerb[]) {
      const def = findAction(verb, it.type);
      if (def) cmds.push({ id: `act:${verb}`, title: `${def.title}…`, subtitle: 'Opens a confirm card', badge: verb === 'restart' ? '↻' : verb === 'start' ? '▶' : '■', closes: false, run: () => this.openSurface(actSurface(it, def, [])) });
    }
    if (hasLogs(it)) cmds.push(this.logCommand(it, true), this.logCommand(it, false));
    const skip = new Set(['open', 'open-alt', 'open-sub', 'filter-rg', 'filter-type', 'filter-in-rg']);
    for (const c of resourceActions(this.env(), it)) if (!skip.has(c.id)) cmds.push(c);
    return cmds.slice(0, 7).map((cmd) => ({ kind: 'command' as const, cmd, section, target: it }));
  }

  private actionsView(q: string): Entry[] {
    const t = this.actionTarget!;
    const cmds = resourceActions(this.env(), t);
    if (hasLogs(t)) cmds.splice(4, 0, this.logCommand(t, true), this.logCommand(t, false));
    return this.filterCommands([[`Actions: ${t.name}`, cmds, t]], q);
  }

  private filterCommands(groups: Array<[string, Command[], SearchItem?]>, q: string): Entry[] {
    const pat = q.trim().toLowerCase().replace(/\s+/g, ' ');
    const out: Array<Extract<Entry, { kind: 'command' }> & { s: number; g: number }> = [];
    groups.forEach(([section, cmds, target], g) => {
      for (const cmd of cmds) {
        if (!pat) {
          out.push({ kind: 'command', cmd, section, target, s: 0, g });
          continue;
        }
        const pos: number[] = [];
        let s = fuzzyScore(cmd.title, cmd.title.toLowerCase(), pat, false, pos);
        if (s < 0 && cmd.keywords) {
          s = fuzzyScore(cmd.keywords, cmd.keywords.toLowerCase(), pat, true) * 0.6;
          pos.length = 0;
        }
        if (s >= 0) out.push({ kind: 'command', cmd, section, target, hl: pos, s, g });
      }
    });
    if (pat) {
      out.sort((a, b) => b.s - a.s || a.g - b.g);
      // Without sections, two commands with the same title look the same: keep the first.
      const keep = new Set<string>();
      for (let i = 0; i < out.length; i++) {
        const t = out[i]!.cmd.title;
        if (keep.has(t)) out.splice(i--, 1);
        else keep.add(t);
      }
    }
    // Sections only make sense when the list is in group order.
    return out.slice(0, 200).map(({ s: _s, g: _g, ...e }) => (pat ? { ...e, section: undefined } : e) as Entry);
  }

  // -------------------------------------------------------------------------
  // Render

  private renderHead(): void {
    const t = this.actionTarget;
    const v = this.view;
    this.scope.hidden = !t && !v;
    if (v) this.scope.textContent = v.label;
    else if (t) this.scope.textContent = t.name;
    const count = this.items.length;
    this.input.placeholder = v
      ? 'Filter the results…'
      : t
      ? 'Search actions…'
      : count
        ? `Search ${count.toLocaleString()} resources…   > commands   ? help`
        : 'Search resources…   > commands   ? help';
  }

  private renderList(q: string): void {
    if (!this.actionTarget && !this.view && q.trim() === '?') {
      this.list.replaceChildren(this.helpView());
      return;
    }
    if (this.entries.length === 0) {
      let msg: Child[];
      if (this.view) msg = ['No matching rows.'];
      else if (this.actionTarget || q.startsWith('>')) msg = ['No matching commands.'];
      else if (q.trim()) msg = [this.items.length ? 'No matching resources.' : 'The resource index is empty.'];
      else
        msg = this.items.length
          ? [`Type to search ${this.items.length.toLocaleString()} resources. Type `, h('kbd', null, '?'), ' for help.']
          : ['The resource index is empty. Type ', h('kbd', null, '>'), ' for commands.'];
      this.list.replaceChildren(h('div', { class: 'ap-empty' }, ...msg));
      return;
    }
    const frag = document.createDocumentFragment();
    let section: string | undefined;
    this.entries.forEach((e, i) => {
      if (e.section && e.section !== section) frag.append(h('div', { class: 'ap-section' }, e.section));
      section = e.section;
      frag.append(e.kind === 'resource' ? this.resourceRow(e, i) : this.commandRow(e, i));
    });
    if (this.totalHits > this.entries.length) {
      frag.append(h('div', { class: 'ap-section' }, `${(this.totalHits - this.entries.length).toLocaleString()} more — type more to narrow`));
    }
    this.list.replaceChildren(frag);
    this.list.scrollTop = 0;
    this.select(this.sel, true);
  }

  private resourceRow(e: Extract<Entry, { kind: 'resource' }>, i: number): HTMLElement {
    const it = e.item;
    const hl = e.hl;
    const sub = h('div', { class: 'ap-sub' }, marked(it.typeLabel, hl?.typeLabel));
    const more: DocumentFragment[] = [];
    if (it.rg && it.type !== 'microsoft.resources/subscriptions/resourcegroups') more.push(marked(it.rg, hl?.rg));
    if (it.type !== 'microsoft.resources/subscriptions') more.push(marked(it.subName, hl?.subName));
    for (const m of more) sub.append(h('span', { class: 'ap-sep' }, '·'), m);
    const badge = h('div', { class: 'ap-badge' }, typeBadge(it.type));
    badge.style.setProperty('--badge', typeColor(it.type));
    return h(
      'div',
      { class: 'ap-row', role: 'option', 'data-i': String(i), title: it.id },
      badge,
      h('div', { class: 'ap-main' }, h('div', { class: 'ap-title' }, marked(it.name, hl?.name)), sub),
      h('div', { class: 'ap-meta' }, marked(it.loc, hl?.loc)),
    );
  }

  private commandRow(e: Extract<Entry, { kind: 'command' }>, i: number): HTMLElement {
    const c = e.cmd;
    return h(
      'div',
      { class: 'ap-row', role: 'option', 'data-i': String(i) },
      h('div', { class: 'ap-badge ap-cmd' }, c.badge ?? '›'),
      h(
        'div',
        { class: 'ap-main' },
        h('div', { class: 'ap-title' }, marked(c.title, e.hl)),
        c.subtitle ? h('div', { class: 'ap-sub' }, c.subtitle) : null,
      ),
      c.opensPage ? h('div', { class: 'ap-meta ap-hint' }, hint(`${MOD}+↵`, this.settings.openIn === 'current' ? 'new tab' : 'this tab')) : null,
    );
  }

  private helpView(): HTMLElement {
    const el = h('div', { class: 'ap-help' });
    const section = (t: string) => el.append(h('div', { class: 'ap-section' }, t));
    const row = (code: string, text: string) => el.append(h('code', null, code), h('span', null, text));
    section('Search');
    row('orders api', 'Fuzzy match. All words must match. Initials work: fdp → front-door-prod');
    row('orders ca', 'A word can also match the type, group, subscription or location: ca → Container App');
    row('t:containerapp', 'Filter on type (label or Microsoft.App/containerApps)');
    row('g:rg-orders', 'Filter on resource group (also rg:)');
    row('s:prod', 'Filter on subscription name or ID (also sub:)');
    row('l:westeurope', 'Filter on location (also loc:)');
    row("'exact  ^start  end$", 'Exact substring, starts with, ends with');
    row('!test  !t:disk', 'Exclude matches');
    section('Say what you want');
    row('logs payments api', 'Log lines of the resource (results here if Log Analytics access is on)');
    row('errors orders prod 24h', 'Top errors. Times: 30m, 1h, 24h, 7d, today');
    row('iam kv-orders', 'Also: activity, tags, locks, copy id, open');
    if (this.settings.ai === 'local') row('why is orders prod failing', 'Free text: the small local model finds the action (Suggested by meaning)');
    section('Keys');
    row('↵', `Open (${this.settings.openIn === 'current' ? 'this tab' : 'new tab'})`);
    row(`${MOD}+↵`, `Open in ${this.settings.openIn === 'current' ? 'a new tab' : 'this tab'}`);
    row('Tab', 'Actions for the selected resource (IAM, activity log, copy ID…)');
    row('>', 'Commands: portal pages, browse by type, refresh, settings');
    row('↑ ↓  Ctrl+N/P', 'Move');
    return el;
  }

  private renderFooter(): void {
    if (!this.el) return;
    const parts = this.surface
      ? (this.surface.hints ?? [['esc', 'back']]).map(([k, l]) => hint(k, l))
      : this.preview && !this.inList
      ? [hint('↵', 'open card'), hint('↓', 'results'), hint('esc', 'hide card')]
      : this.view
      ? [hint('↵', 'copy line'), hint('esc', 'back')]
      : this.actionTarget
      ? [hint('↵', 'run'), hint('esc', 'back')]
      : [hint('↵', 'open'), hint(`${MOD}+↵`, this.settings.openIn === 'current' ? 'new tab' : 'this tab'), hint('tab', this.tabCard() ? (CARD_NAME[this.tabCard()!.provider.id] ?? 'card') : 'actions')];
    this.hints.replaceChildren(...parts.flatMap((p, i) => (i ? ['\u2002', p] : [p])));

    const s = this.syncStatus;
    let text = '';
    let error = false;
    let pct = 0;
    if (s?.state === 'running') {
      text = `Indexing ${s.phase ?? ''}… ${s.fetched.toLocaleString()}${s.total ? ` / ${s.total.toLocaleString()}` : ''}`;
      pct = s.total ? Math.min(100, (s.fetched / s.total) * 100) : 5;
    } else if (s?.state === 'error') {
      text = `Index refresh failed: ${s.message ?? 'unknown error'}`;
      error = true;
    } else if (this.meta) {
      text = `${this.meta.count.toLocaleString()} resources · ${timeAgo(this.meta.syncedAt)}`;
    }
    if (this.totalHits >= 0 && !error && s?.state !== 'running') text = `${this.totalHits.toLocaleString()} ${this.totalHits === 1 ? 'match' : 'matches'} · ${text}`;
    this.status.textContent = text;
    this.status.title = text;
    this.status.classList.toggle('ap-error', error);
    this.progress.style.width = `${pct}%`;
  }

  // -------------------------------------------------------------------------
  // Actions

  private select(i: number, scroll: boolean): void {
    const rows = this.list.querySelectorAll<HTMLElement>('.ap-row');
    if (rows.length === 0) return;
    this.sel = Math.max(0, Math.min(rows.length - 1, i));
    rows.forEach((r) => r.setAttribute('aria-selected', String(Number(r.dataset.i) === this.sel)));
    if (scroll) {
      const row = rows[this.sel]!;
      // Show the section header above the first row.
      if (this.sel === 0) this.list.scrollTop = 0;
      else row.scrollIntoView({ block: 'nearest' });
    }
  }

  private move(d: number): void {
    const n = this.entries.length;
    if (!n) return;
    let i = this.sel + d;
    if (Math.abs(d) === 1) i = (i + n) % n;
    this.select(i, true);
  }

  private run(i: number, ctx: RunContext): void {
    const e = this.entries[i];
    if (!e) return;
    if (e.kind === 'resource') {
      this.data.touchRecent(e.item.id).catch(() => {});
      this.openUrl(resourceUrl(this.host.origin, this.env().tenantId, e.item.id), ctx);
      return;
    }
    const target = e.target ?? this.actionTarget;
    if (target && e.cmd.opensPage) this.data.touchRecent(target.id).catch(() => {});
    if (e.cmd.closes !== false && !e.cmd.opensPage) this.close();
    Promise.resolve(e.cmd.run(ctx)).catch((err: Error) => this.toast(err.message));
  }

  private openUrl(url: string, ctx: RunContext): void {
    if (!url) return;
    const newTab = ctx.newTab || ctx.background || (this.settings.openIn === 'new') !== ctx.alt;
    this.close();
    if (newTab) this.data.openTab(url, !ctx.background).catch((e: Error) => this.toast(e.message));
    else this.host.navigate(url);
  }

  private enterActions(): void {
    const e = this.entries[this.sel];
    const target = e?.kind === 'resource' ? e.item : e?.kind === 'command' ? e.target : undefined;
    if (!target || this.actionTarget || this.view) return;
    this.savedQuery = this.input.value;
    this.actionTarget = target;
    this.input.value = '';
    this.update();
  }

  private exitActions(): void {
    if (!this.actionTarget) return;
    this.actionTarget = null;
    this.input.value = this.savedQuery;
    this.update();
  }

  private setQuery(q: string): void {
    this.actionTarget = null;
    this.view = null;
    this.disposeSurface();
    this.clearPreview();
    this.previewHidden = '';
    this.input.value = q;
    this.input.focus();
    this.input.setSelectionRange(q.length, q.length);
    this.update();
  }

  private async copy(text: string, what: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = this.host.document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      this.host.document.body.appendChild(ta);
      ta.select();
      this.host.document.execCommand('copy');
      ta.remove();
    }
    this.toast(`${what} copied`);
  }

  private toast(msg: string): void {
    this.mount();
    const shadow = this.backdrop.getRootNode() as ShadowRoot;
    shadow.querySelector('.ap-toast')?.remove();
    const t = this.host.document.createElement('div');
    t.className = 'ap-toast';
    t.textContent = msg;
    applyTheme(t, resolveTheme(this.settings.theme, this.host.document));
    shadow.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }
}
