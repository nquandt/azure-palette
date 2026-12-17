/**
 * Commands for Microsoft Entra objects in the palette: the row of an object, the links
 * for a GUID without Graph, and the Tab view (facts, pages, copy, related).
 */
import { type EntraDetails, type EntraKind, type EntraObject, KIND_BADGE, KIND_LABEL, entraPages, entraUrl, guidLinks } from '../shared/entra.ts';
import type { Command, RunContext } from './commands.ts';

export interface EntraEnv {
  /** Where Entra pages open: this host (portal or Entra admin center). */
  entraOrigin: string;
  open(url: string, ctx: RunContext): void;
  copy(text: string, what: string): void;
  /** Opens the Tab view of another object (the pair of an app). */
  show(o: EntraObject): void;
  /** Shows the Azure role assignments of a principal (Resource Graph). */
  roles(principalId: string, name: string): void;
  /** Opens an Azure resource (a managed identity's resource). */
  openResource(resourceId: string, ctx: RunContext): void;
}

const MATCHED: Record<'appId' | 'id', string> = { appId: 'matched by app ID', id: 'matched by object ID' };

/** The row of one object in the list. Enter opens its overview; Tab opens its view. */
export function objectCommand(o: EntraObject, env: EntraEnv): Command {
  return {
    id: `entra:${o.kind}:${o.id}`,
    title: o.name,
    subtitle: [KIND_LABEL[o.kind], o.matchedBy ? MATCHED[o.matchedBy] : '', o.detail ?? ''].filter(Boolean).join(' · '),
    badge: KIND_BADGE[o.kind],
    keywords: `${o.kind} ${KIND_LABEL[o.kind]} ${o.appId ?? ''} ${o.id}`,
    opensPage: true,
    run: (ctx) => env.open(entraUrl(env.entraOrigin, o), ctx),
  };
}

const LINK_TITLE: Record<EntraKind, string> = {
  app: 'Open as an app registration',
  sp: 'Open as an enterprise app',
  user: 'Open as a user',
  group: 'Open as a group',
};

/** Links for a GUID that the palette cannot look up: the portal does the lookup. */
export function guidLinkCommands(guid: string, kinds: EntraKind[], env: EntraEnv): Command[] {
  return guidLinks(guid)
    .filter((l) => kinds.includes(l.kind))
    .map((l) => ({
      id: `entra-link:${l.kind}`,
      title: LINK_TITLE[l.kind],
      subtitle: `${l.by === 'appId' ? 'If this is an app (client) ID' : 'If this is an object ID'} · the portal looks it up`,
      badge: KIND_BADGE[l.kind],
      opensPage: true,
      run: (ctx: RunContext) => env.open(`${env.entraOrigin}/${l.hash}`, ctx),
    }));
}

export function rolesCommand(principalId: string, name: string, env: EntraEnv): Command {
  return {
    id: 'entra-roles',
    title: 'Azure role assignments',
    subtitle: 'Where this principal has Azure roles · Resource Graph, no Graph permission needed',
    badge: 'RB',
    keywords: 'rbac iam roles access assignments',
    closes: false,
    run: () => env.roles(principalId, name),
  };
}

/**
 * The groups of the Tab view. details: undefined while it loads, null when the palette
 * cannot read the object (no permission): then only pages and copy.
 */
export function objectGroups(o: EntraObject, details: EntraDetails | 'loading' | null | Error, env: EntraEnv): Array<[string, Command[]]> {
  const groups: Array<[string, Command[]]> = [];
  if (details === 'loading') groups.push(['Facts', [{ id: 'entra-loading', title: 'Reading Microsoft Graph…', badge: '…', closes: false, run: () => {} }]]);
  else if (details instanceof Error) groups.push(['Facts', [{ id: 'entra-error', title: details.message, badge: '!', closes: false, run: () => {} }]]);
  else if (details) {
    groups.push([
      'Facts',
      details.facts.map((f, i) => ({
        id: `entra-fact:${i}`,
        title: `${f.label}: ${f.value}`,
        subtitle: f.warn ? 'Check this' : undefined,
        badge: f.warn ? '!' : 'i',
        keywords: f.label,
        closes: false,
        run: () => env.copy(f.value, f.label),
      })),
    ]);
  }
  const canOpen = o.kind !== 'app' || !!o.appId;
  if (canOpen) {
    groups.push([
      `Open in ${env.entraOrigin.includes('entra.microsoft.com') ? 'the Entra admin center' : 'the portal'}`,
      entraPages(o).map(([id, title]) => ({
        id: `entra-page:${id}`,
        title,
        badge: '↗',
        opensPage: true,
        run: (ctx: RunContext) => env.open(entraUrl(env.entraOrigin, o, id), ctx),
      })),
    ]);
  }
  const copy: Command[] = [];
  if (o.appId) copy.push({ id: 'entra-copy-app', title: 'Copy the app (client) ID', subtitle: o.appId, badge: '⧉', run: () => env.copy(o.appId!, 'App ID') });
  if (o.id) copy.push({ id: 'entra-copy-id', title: 'Copy the object ID', subtitle: o.id, badge: '⧉', run: () => env.copy(o.id, 'Object ID') });
  copy.push({ id: 'entra-copy-name', title: 'Copy the name', subtitle: o.name, badge: '⧉', run: () => env.copy(o.name, 'Name') });
  groups.push(['Copy', copy]);

  const related: Command[] = [];
  const pair = details && details !== 'loading' && !(details instanceof Error) ? details.pair : undefined;
  if (pair) {
    related.push({
      id: 'entra-pair',
      title: pair.kind === 'sp' ? `Enterprise app: ${pair.name}` : `App registration: ${pair.name}`,
      subtitle: pair.kind === 'sp' ? 'The service principal of this app in your tenant' : 'The app registration of this enterprise app',
      badge: KIND_BADGE[pair.kind],
      closes: false,
      run: () => env.show(pair),
    });
  }
  // Role assignments belong to service principals, users and groups (an app: its service principal).
  const principal = o.kind === 'app' ? pair?.id : o.id;
  if (principal) related.push(rolesCommand(principal, o.name, env));
  if (o.resourceId) {
    related.push({
      id: 'entra-resource',
      title: `Azure resource: ${o.resourceId.split('/').pop()}`,
      subtitle: 'The resource of this managed identity',
      badge: '↗',
      opensPage: true,
      run: (ctx: RunContext) => env.openResource(o.resourceId!, ctx),
    });
  }
  if (related.length) groups.push(['Related', related]);
  return groups;
}
