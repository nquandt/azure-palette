/**
 * The Form surface: create a resource from a sentence.
 *
 * "new storage account in orders prod westeurope" gives a row "Create a storage
 * account in rg-orders-prod". The form fills each field with a guess and says
 * where the guess came from. Create asks to confirm first, then sends the PUT
 * and polls the operation. The az command and Bicep need no Azure call.
 *
 * The form keeps its own DOM between renders, so a field keeps its text and
 * focus while async answers arrive: those answers change the DOM in place.
 */
import { confirmGate } from './confirm.ts';
import { resourceUrl } from '../../shared/portal.ts';
import { h } from '../dom.ts';
import { envOfWord, unpackTags } from '../enrich.ts';
import type { SearchItem } from '../search.ts';
import {
  type CreateQuery,
  type FormValues,
  type Kind,
  REGIONS,
  RG_TYPE,
  azCommand,
  bicep,
  guessGroupName,
  guessName,
  matchGroups,
  parseCreate,
  pollState,
  putRequest,
  regionLabel,
  resourceId,
  validateName,
} from './form/catalog.ts';
import type { Surface, SurfaceContext, SurfaceProvider } from './types.ts';

const RG_API = '2021-04-01';
const SUB_API = '2022-12-01';
const POLL_MS = 2000;
const POLL_MAX = 150;

function groupsOf(ctx: SurfaceContext): SearchItem[] {
  return ctx.items.filter((i) => i.type === RG_TYPE);
}

export const formProvider: SurfaceProvider = {
  id: 'form',
  section: 'Create',
  entries(q, ctx) {
    const p = parseCreate(q);
    if (!p) return [];
    const k = p.kind;
    const a = /^[aeiou]/i.test(k.label) ? 'an' : 'a';
    const what = `${a} ${k.label.toLowerCase()}`;
    if (k.id === 'rg') {
      const name = guessGroupName(p.words, groupsOf(ctx)).name;
      return [{ title: `Create ${what}${name ? ` ${name}` : ''}`, subtitle: p.region ? regionLabel(p.region) : 'Pick a subscription and region', badge: '+', first: true, open: () => formSurface(p) }];
    }
    const g = matchGroups(p.words, groupsOf(ctx))[0];
    const where = g ? ` in ${g.name}` : '';
    const sub = g ? [g.subName, regionLabel(p.region ?? g.loc)].filter(Boolean).join(' · ') : 'Pick a resource group';
    // Sure only when the text names a group; else the row waits in the list.
    return [{ title: `Create ${what}${where}`, subtitle: sub, badge: '+', first: true, score: g ? 0.9 : 0.7, open: () => formSurface(p) }];
  },
};

type Step = 'edit' | 'confirm' | 'running' | 'done' | 'failed';

/** One field: a label (with an optional note on the right), the control and a hint line. */
function field(label: string, control: HTMLElement, hint: HTMLElement, note?: HTMLElement): HTMLElement {
  return h('label', { class: 'apf-f' }, h('div', { class: 'apf-lab' }, h('span', { class: 'ap-label' }, label), note), control, hint);
}

function option(value: string, text: string, selected: boolean): HTMLElement {
  const o = h('option', { value }, text) as HTMLOptionElement;
  o.selected = selected;
  return o;
}

/** The most common value of a list, and how often it occurs. */
function most<T>(list: T[]): [T, number] | undefined {
  const m = new Map<T, number>();
  for (const x of list) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1])[0];
}

function formSurface(p: CreateQuery): Surface {
  const kind: Kind = p.kind;
  let ctx: SurfaceContext;
  let root: HTMLElement | null = null;
  let step: Step = 'edit';
  let status = '';
  let createdId = '';
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let nameTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const gate = confirmGate();
  // Each async read has a number: an old answer that comes late is dropped.
  let seqName = 0;
  let seqGroup = 0;
  let seqSku = 0;

  // Values.
  let name = '';
  let nameEdited = false;
  let group: SearchItem | undefined;
  let sub = '';
  let location = p.region ?? '';
  let sku = kind.defaultSku;
  let tags: Record<string, string> = {};
  let copyTags = true;
  let tagsLoading = false;
  let tenantId = '';
  /** The name and subscription of the last name check. */
  let checked = '';

  // DOM parts that change.
  const nameIn = h('input', { class: 'ap-field ap-mono', spellcheck: 'false', autocomplete: 'off' }) as HTMLInputElement;
  const nameHint = h('div', { class: 'apf-hint' });
  const nameCheck = h('span', { class: 'apf-check' });
  const groupSel = h('select', { class: 'ap-field' }) as HTMLSelectElement;
  const groupHint = h('div', { class: 'apf-hint' });
  const subSel = h('select', { class: 'ap-field' }) as HTMLSelectElement;
  const subHint = h('div', { class: 'apf-hint' });
  const regionSel = h('select', { class: 'ap-field' }) as HTMLSelectElement;
  const regionHint = h('div', { class: 'apf-hint' });
  const skuSel = h('select', { class: 'ap-field' }) as HTMLSelectElement;
  const skuHint = h('div', { class: 'apf-hint' });
  const tagsBox = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const tagsText = h('span', null);
  const tagsLine = h('label', { class: 'apf-tags' }, tagsBox, tagsText);
  const actions = h('div', { class: 'apf-actions' });

  const values = (): FormValues => ({ kind: kind.id, name: name.trim(), sub, rg: group?.name ?? '', location, sku, tags: copyTags ? tags : {} });

  let regionFromGroup = !p.region;

  // ---- guesses

  function guessForGroup(): void {
    if (!group) return;
    sub = group.sub;
    if (regionFromGroup) location = group.loc;
    if (!nameEdited) {
      const same = ctx.items.filter((i) => i.type === kind.type).map((i) => ({ name: i.name, rg: i.rg }));
      const taken = new Set(ctx.items.filter((i) => i.type === kind.type).map((i) => i.nameL));
      const g = guessName(kind, group.name, same, taken);
      name = g.name;
      nameHint.textContent = g.hint;
    }
    readGroup();
    readSkus();
    readTenant();
  }

  function init(): void {
    const groups = groupsOf(ctx);
    if (kind.id === 'rg') {
      const g = guessGroupName(p.words, groups);
      name = g.name;
      nameHint.textContent = g.hint;
      // The subscription: the one of other groups in the same environment, else the one with most groups.
      const envOf = p.words.map((w) => envOfWord(w)).find(Boolean);
      const like = envOf ? groups.filter((x) => x.env === envOf) : [];
      const best = most((like.length ? like : groups).map((x) => x.sub));
      sub = best?.[0] ?? Object.keys(ctx.subscriptions)[0] ?? '';
      subHint.textContent = like.length ? `Like your other ${envOf} groups` : sub ? 'The subscription with most groups' : 'Pick a subscription';
      if (!location) {
        location = most(groups.filter((x) => x.sub === sub).map((x) => x.loc))?.[0] ?? 'westeurope';
        regionHint.textContent = 'Most used in this subscription';
      } else regionHint.textContent = 'From your text';
      return;
    }
    const matched = matchGroups(p.words, groups);
    group = matched[0];
    const others = groups.filter((g) => !matched.includes(g)).sort((a, b) => a.name.localeCompare(b.name));
    // The subscription goes in the text only when two groups have the same name.
    const dup = new Set(groups.filter((g, i) => groups.findIndex((x) => x.nameL === g.nameL) !== i).map((g) => g.nameL));
    const text = (g: SearchItem) => (dup.has(g.nameL) ? `${g.name} · ${g.subName}` : g.name);
    groupSel.replaceChildren(
      ...(group ? [] : [option('', 'Pick a resource group', true)]),
      ...matched.map((g) => option(g.id, text(g), g === group)),
      ...(others.length ? [h('optgroup', { label: matched.length ? 'Other groups' : 'All groups' }, ...others.map((g) => option(g.id, text(g), false)))] : []),
    );
    groupHint.textContent = group ? `Matched "${p.words.join(' ')}" · ${group.subName}` : p.words.length ? `No group matches "${p.words.join(' ')}"` : 'Pick a group';
    regionHint.textContent = p.region ? 'From your text' : 'From the group';
    if (!group) nameHint.textContent = 'Pick a group to get a name from its pattern';
    guessForGroup();
  }

  // ---- reads (all GET or read-like: no confirm needed)

  /** The group's tags, with their case (the index has them in lower case). */
  function readGroup(): void {
    if (!group || kind.id === 'rg') return;
    const g = group;
    const n = ++seqGroup;
    const fromIndex = Object.fromEntries(unpackTags(g.tagsL));
    tags = fromIndex;
    tagsLoading = true;
    tagsText.textContent = 'Reading the tags of the group…';
    ctx.data
      .armRequest('GET', `/subscriptions/${g.sub}/resourcegroups/${g.name}`, RG_API)
      .then((r) => {
        if (n !== seqGroup) return;
        const t = (r.body as { tags?: Record<string, string> } | null)?.tags;
        tags = t && typeof t === 'object' ? { ...t } : {};
      })
      .catch(() => {
        // Keep the index tags (lower case).
      })
      .finally(() => {
        if (n !== seqGroup) return;
        tagsLoading = false;
        sync();
      });
  }

  /** The most common SKU of the accounts in the group: one Resource Graph query. */
  function readSkus(): void {
    if (kind.id !== 'storage' || !group) return;
    const g = group;
    const n = ++seqSku;
    skuHint.textContent = 'Reading the accounts in this group…';
    const q = (s: string) => s.replace(/'/g, "\\'");
    const kql = `resources | where type =~ '${kind.type}' and subscriptionId =~ '${q(g.sub)}' and resourceGroup =~ '${q(g.name)}' | summarize n = count() by sku = tostring(sku.name) | order by n desc`;
    ctx.data
      .argQuery(kql, [g.sub], 20)
      .then((r) => {
        if (n !== seqSku) return;
        const rows = r.rows.map((x) => ({ sku: String(x.sku ?? ''), n: Number(x.n ?? 0) })).filter((x) => x.sku);
        const total = rows.reduce((s, x) => s + x.n, 0);
        const top = rows[0];
        if (top && kind.skus.some(([v]) => v === top.sku)) {
          sku = top.sku;
          const short = /\(([^)]+)\)/.exec(kind.skus.find(([v]) => v === top.sku)![1])?.[1] ?? top.sku;
          skuHint.textContent = `${top.n} of ${total} ${total === 1 ? 'account' : 'accounts'} in this group use${top.n === 1 ? 's' : ''} ${short}`;
        } else {
          sku = kind.defaultSku;
          skuHint.textContent = top ? `The group uses ${top.sku}; default ${sku} here` : 'No accounts in this group: the default';
        }
      })
      .catch(() => {
        if (n === seqSku) skuHint.textContent = 'Could not read the accounts in this group: the default';
      })
      .finally(() => n === seqSku && sync());
  }

  /** A key vault needs the tenant ID (a GUID) of its subscription. */
  function readTenant(): void {
    if (kind.id !== 'keyvault' || !sub || tenantId) return;
    ctx.data
      .armRequest('GET', `/subscriptions/${sub}`, SUB_API)
      .then((r) => {
        tenantId = String((r.body as { tenantId?: string } | null)?.tenantId ?? '');
      })
      .catch(() => {})
      .finally(sync);
  }

  /**
   * Is the name free? Storage and key vault names are global: ask the
   * provider. checkNameAvailability is a POST, but it only reads, so it runs
   * without a confirm. A resource group: a GET (404 = free).
   */
  function checkName(): void {
    clearTimeout(nameTimer);
    checked = `${sub}|${name}`;
    const nm = name.trim();
    const n = ++seqName;
    const err = validateName(kind.id, nm);
    nameIn.classList.toggle('apf-invalid', !!err);
    if (err) {
      setCheck(err, 'ap-bad');
      return;
    }
    const inIndex = ctx.items.some((i) => i.type === kind.type && i.nameL === nm.toLowerCase() && (kind.id !== 'rg' || i.sub === sub));
    if (inIndex) {
      setCheck('A resource with this name exists already', 'ap-bad');
      return;
    }
    if (!sub) {
      setCheck('', '');
      return;
    }
    setCheck('Checking the name…', 'ap-muted');
    nameTimer = setTimeout(() => {
      let req: Promise<string>;
      if (kind.id === 'rg') {
        req = ctx.data.armRequest('GET', `/subscriptions/${sub}/resourcegroups/${nm}`, RG_API).then(
          () => 'A group with this name exists already',
          (e: Error) => (/\b404\b|not ?found/i.test(e.message) ? '' : Promise.reject(e)),
        );
      } else {
        const provider = kind.id === 'storage' ? 'Microsoft.Storage' : 'Microsoft.KeyVault';
        const type = kind.id === 'storage' ? 'Microsoft.Storage/storageAccounts' : 'Microsoft.KeyVault/vaults';
        req = ctx.data.armRequest('POST', `/subscriptions/${sub}/providers/${provider}/checkNameAvailability`, kind.apiVersion, { name: nm, type }).then((r) => {
          const b = r.body as { nameAvailable?: boolean; message?: string; reason?: string } | null;
          return b?.nameAvailable === false ? b.message || b.reason || 'The name is taken' : '';
        });
      }
      req.then(
        (taken) => n === seqName && setCheck(taken || 'The name is free', taken ? 'ap-bad' : 'ap-ok'),
        () => n === seqName && setCheck('Could not check the name', 'ap-warn'),
      );
    }, 350);
  }

  function setCheck(text: string, cls: string): void {
    nameCheck.textContent = text;
    nameCheck.className = `apf-check ${cls}`;
    syncActions();
  }

  // ---- create

  function missing(): string {
    const v = values();
    const err = validateName(kind.id, v.name);
    if (err) return `Name: ${err}`;
    if (kind.id !== 'rg' && !v.rg) return 'Pick a resource group';
    if (!v.sub) return 'Pick a subscription';
    if (!v.location) return 'Pick a region';
    if (kind.id === 'keyvault' && !tenantId) return 'Reading the tenant of the subscription…';
    return '';
  }

  /**
   * e: the Enter key, or the click. A mouse click is not gated. A click that
   * the keyboard made (Enter on a focused button, detail 0) is gated.
   */
  function submit(e?: Event): void {
    if (step === 'edit') {
      if (missing()) return;
      step = 'confirm';
      gate.arm();
      renderActions();
      (actions.querySelector('.apf-confirm .ap-btn-primary') as HTMLElement | null)?.focus();
    } else if (step === 'confirm') {
      const keyboard = e instanceof KeyboardEvent || (e instanceof MouseEvent && e.detail === 0);
      if (keyboard && !gate.allows(e as KeyboardEvent)) return;
      create();
    } else if (step === 'done') {
      goTo();
    }
  }

  function create(): void {
    const v = values();
    const req = putRequest(v, tenantId);
    step = 'running';
    status = `Creating ${v.name}…`;
    renderActions();
    // The user confirmed: this is the only write.
    ctx.data
      .armRequest('PUT', req.path, req.apiVersion, req.body)
      .then((r) => {
        createdId = resourceId(v);
        const state = pollState(r.status, r.body);
        if (state) return finish(state);
        // No async URL: poll the resource itself.
        poll(r.asyncUrl ?? req.path, req.apiVersion, 0);
      })
      .catch((e: Error) => fail(e.message));
  }

  function poll(url: string, apiVersion: string, n: number): void {
    if (disposed) return;
    if (n >= POLL_MAX) return fail('Still running after 5 minutes. Look in the portal.');
    status = `Creating ${name.trim()}… (${Math.round(((n + 1) * POLL_MS) / 1000)} s)`;
    renderActions();
    pollTimer = setTimeout(() => {
      ctx.data
        .armRequest('GET', url, apiVersion)
        .then((r) => {
          const state = pollState(r.status, r.body);
          if (state) finish(state, (r.body as { error?: { message?: string } } | null)?.error?.message);
          else poll(url, apiVersion, n + 1);
        })
        .catch((e: Error) => fail(e.message));
    }, POLL_MS);
  }

  function finish(state: string, msg?: string): void {
    if (state === 'Succeeded') {
      step = 'done';
      status = kind.id === 'rg' ? `Created ${name.trim()}.` : `Created ${name.trim()} in ${group?.name}.`;
    } else fail(`${state}${msg ? `: ${msg}` : ''}`);
    renderActions();
    (actions.querySelector('.ap-btn-primary') as HTMLElement | null)?.focus();
  }

  function fail(msg: string): void {
    step = 'failed';
    status = msg;
    renderActions();
  }

  // ---- DOM

  function btn(text: string, cls: string, run: () => void): HTMLButtonElement {
    const b = h('button', { type: 'button', class: `ap-btn ${cls}` }, text) as HTMLButtonElement;
    b.addEventListener('click', run);
    return b;
  }

  function renderActions(): void {
    const v = values();
    // The values are fixed once the create runs.
    for (const c of [nameIn, groupSel, subSel, regionSel, skuSel, tagsBox]) c.disabled = step === 'running' || step === 'done' || (c === tagsBox && !Object.keys(tags).length);
    const copy = [
      btn('Copy az command', '', () => ctx.env.copy(azCommand(values()), 'az command')),
      btn('Copy Bicep', '', () => ctx.env.copy(bicep(values()), 'Bicep')),
      btn('Open the portal create page', '', () => ctx.env.open(`${ctx.env.origin}/${kind.portalCreate}`, { alt: false })),
    ];
    if (step === 'edit') {
      const create = btn('Create', 'ap-btn-primary apf-create', submit);
      actions.replaceChildren(h('div', { class: 'ap-buttons' }, create, ...copy, h('span', { class: 'apf-why ap-muted' })));
      syncActions();
      return;
    }
    if (step === 'confirm') {
      const where = kind.id === 'rg' ? ctx.subscriptions[v.sub] ?? v.sub : v.rg;
      const req = putRequest(v, tenantId);
      actions.replaceChildren(
        h(
          'div',
          { class: 'ap-card apf-confirm' },
          h('div', { class: 'apf-q' }, `Create ${v.name} in ${where}? `, h('span', { class: 'ap-warn' }, kind.id === 'rg' ? 'This adds a resource group.' : 'This creates a billable resource.')),
          h('div', { class: 'ap-mono ap-muted apf-path' }, `PUT ${req.path}?api-version=${req.apiVersion}`),
          h('pre', { class: 'ap-code' }, JSON.stringify(req.body, null, 2)),
          h('div', { class: 'ap-buttons' }, btn(`Create ${v.name}`, 'ap-btn-primary', submit), btn('Cancel', '', cancel), h('span', { class: 'ap-muted apf-why' }, 'Enter confirms · Esc cancels')),
        ),
      );
      return;
    }
    const line = h('div', { class: `apf-status ${step === 'done' ? 'ap-ok' : step === 'failed' ? 'ap-bad' : 'ap-muted'}` }, step === 'running' ? h('span', { class: 'apf-spin' }) : null, status);
    const more =
      step === 'done'
        ? [btn('Go to resource', 'ap-btn-primary', goTo), ...copy.slice(0, 2)]
        : step === 'failed'
          ? [btn('Back to the form', '', cancel), ...copy]
          : [];
    actions.replaceChildren(line, ...(more.length ? [h('div', { class: 'ap-buttons' }, ...more)] : []));
  }

  function goTo(): void {
    ctx.env.open(resourceUrl(ctx.env.origin, ctx.env.tenantId, createdId), { alt: false });
  }

  function cancel(): void {
    step = 'edit';
    renderActions();
    nameIn.focus();
  }

  /** Enables Create and says what is missing. */
  function syncActions(): void {
    if (step !== 'edit') return;
    const why = missing();
    const b = actions.querySelector('.apf-create') as HTMLButtonElement | null;
    if (b) b.disabled = !!why;
    const w = actions.querySelector('.apf-why');
    if (w) w.textContent = why || 'Tab moves between fields';
  }

  /** A change while the confirm step shows: the confirm text is old, so go back to the form. */
  function edited(): void {
    if (step !== 'confirm') return;
    step = 'edit';
    renderActions();
  }

  /** Puts the values into the fields and hints (after a guess or an async answer). */
  function sync(): void {
    if (nameIn.value !== name) nameIn.value = name;
    regionSel.replaceChildren(
      ...(location && !REGIONS.some(([n]) => n === location) ? [option(location, location, true)] : []),
      ...REGIONS.map(([n, label]) => option(n, label, n === location)),
    );
    if (kind.skus.length) {
      skuSel.replaceChildren(...kind.skus.map(([v, t]) => option(v, t, v === sku)));
      if (kind.id === 'keyvault' && !skuHint.textContent) skuHint.textContent = 'RBAC authorization on · soft delete 90 days';
    }
    if (kind.id === 'rg') {
      subSel.replaceChildren(...Object.entries(ctx.subscriptions).map(([id, n]) => option(id, n, id === sub)));
    }
    const t = Object.entries(tags);
    tagsBox.checked = copyTags;
    tagsBox.disabled = !t.length;
    if (!tagsLoading) {
      tagsText.replaceChildren(
        t.length ? 'Tags copied from the group: ' : group ? 'The group has no tags to copy' : 'Tags: pick a group to copy its tags',
        ...t.flatMap(([k, v], i) => [...(i ? [h('span', { class: 'ap-muted' }, ' · ')] : []), h('span', { class: 'ap-mono' }, `${k}=${v}`)]),
      );
    }
    if (checked !== `${sub}|${name}`) checkName();
  }

  function build(): HTMLElement {
    nameIn.addEventListener('input', () => {
      name = nameIn.value;
      nameEdited = true;
      edited();
      nameHint.textContent = 'Typed by you';
      checkName();
    });
    groupSel.addEventListener('change', () => {
      group = groupsOf(ctx).find((g) => g.id === groupSel.value);
      groupHint.textContent = group ? `Picked by you · ${group.subName}` : '';
      edited();
      if (regionFromGroup) regionHint.textContent = 'From the group';
      guessForGroup();
      sync();
    });
    subSel.addEventListener('change', () => {
      sub = subSel.value;
      subHint.textContent = 'Picked by you';
      edited();
      checkName();
    });
    regionSel.addEventListener('change', () => {
      location = regionSel.value;
      regionFromGroup = false;
      regionHint.textContent = 'Picked by you';
      edited();
      syncActions();
    });
    skuSel.addEventListener('change', () => {
      sku = skuSel.value;
      skuHint.textContent = 'Picked by you';
      edited();
    });
    tagsBox.addEventListener('change', () => {
      copyTags = tagsBox.checked;
      edited();
    });

    const fields: HTMLElement[] = [field('Name', nameIn, nameHint, nameCheck)];
    if (kind.id === 'rg') fields.push(field('Subscription', subSel, subHint));
    else fields.push(field('Resource group', groupSel, groupHint));
    fields.push(field('Region', regionSel, regionHint));
    if (kind.skus.length) fields.push(field(kind.skuLabel, skuSel, skuHint));

    const a = /^[aeiou]/i.test(kind.label) ? 'an' : 'a';
    const title = h('div', { class: 'apf-title' }, `Create ${a} ${kind.label.toLowerCase()}`);
    const el = h('div', { class: 'apf' }, title, h('div', { class: 'apf-grid' }, ...fields), kind.id === 'rg' ? null : tagsLine, actions);
    el.addEventListener('keydown', onFormKey);
    return el;
  }

  // ---- keys

  /** The stops for Tab: the palette input, the fields, the buttons. */
  function stops(): HTMLElement[] {
    const shadow = root?.getRootNode() as ShadowRoot | Document | undefined;
    const input = shadow?.querySelector<HTMLElement>('.ap-input');
    const inner = [...(root?.querySelectorAll<HTMLElement>('input, select, button') ?? [])].filter((x) => !(x as HTMLButtonElement).disabled);
    return input ? [input, ...inner] : inner;
  }

  function moveFocus(from: Element | null, dir: 1 | -1): void {
    const s = stops();
    if (!s.length) return;
    const i = s.indexOf(from as HTMLElement);
    s[(i + dir + s.length) % s.length]!.focus();
  }

  function onFormKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && e.repeat) {
      // A held Enter must not click the focused Create button.
      e.preventDefault();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      moveFocus(e.target as Element, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      submit(e);
    } else if (e.key === 'Escape' && step === 'confirm') {
      // Esc leaves the confirm step, not the form.
      e.preventDefault();
      cancel();
    }
  }

  return {
    label: 'Create',
    kind: `Create · ${kind.label}`,
    placeholder: 'Tab moves to the fields · Enter creates',
    hints: [
      ['tab', 'next field'],
      ['↵', 'create'],
      ['esc', 'back'],
    ],
    render(c) {
      ctx = c;
      if (!root) {
        init();
        root = build();
        renderActions();
        sync();
      } else {
        // The palette rebuilds its list: keep the focus in the form.
        const active = (root.getRootNode() as ShadowRoot | Document).activeElement as HTMLElement | null;
        if (active && root.contains(active)) queueMicrotask(() => active.focus());
      }
      return root;
    },
    onKey(e, c) {
      ctx = c;
      if (e.key === 'Tab') {
        moveFocus(e.target as Element, e.shiftKey ? -1 : 1);
        return true;
      }
      if (e.key === 'Enter') {
        submit(e);
        return true;
      }
      if (e.key === 'Escape' && step === 'confirm') {
        cancel();
        return true;
      }
      return false;
    },
    dispose() {
      disposed = true;
      clearTimeout(pollTimer);
      clearTimeout(nameTimer);
    },
  };
}

export const formCss = `
.apf { display: flex; flex-direction: column; gap: 14px; }
.apf-title { font-size: 17px; font-weight: 600; }
.apf-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; }
.apf-f { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.apf-lab { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; min-width: 0; }
.apf-lab .ap-label { margin: 0; }
.apf-check { font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.apf-hint { font-size: 12px; color: var(--ap-muted); min-height: 16px; }
.apf .ap-field { font-size: 14px; padding: 7px 10px; height: 36px; }
.apf .ap-field.apf-invalid { border-color: #e74856; }
.apf .ap-field:disabled { opacity: 0.6; }
.apf-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; font-size: 13px; line-height: 1.5; padding: 9px 12px; background: var(--ap-hover); border-radius: 6px; cursor: pointer; }
.apf-tags input { margin: 0 6px 0 0; accent-color: var(--ap-accent); }
.apf-tags .ap-mono { font-size: 12.5px; color: var(--ap-fg); }
.apf .ap-buttons .ap-btn { font-size: 13.5px; padding: 7px 13px; border-radius: 6px; }
.apf-why { font-size: 12px; margin-left: auto; white-space: nowrap; }
.apf-confirm { display: flex; flex-direction: column; gap: 8px; border-color: var(--ap-accent); }
.apf-q { font-weight: 600; }
.apf-path { font-size: 11px; word-break: break-all; }
.apf-confirm .ap-code { max-height: 150px; overflow: auto; }
.apf-status { display: flex; align-items: center; gap: 8px; font-weight: 600; margin-bottom: 10px; }
.apf-spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--ap-border); border-top-color: var(--ap-accent); animation: apf-spin 0.8s linear infinite; }
@keyframes apf-spin { to { transform: rotate(360deg); } }
`;
