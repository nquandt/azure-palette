import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entraFromUrl, entraPages, entraPrefix, entraUrl, expiryText, grantedPerms, guidLinks, guidOf, roleAssignmentsQuery, searchText } from '../src/shared/entra.ts';
import { isPortalUrl } from '../src/shared/portal.ts';
import { tokenScope } from '../src/background/auth.ts';
import { trustedSender } from '../src/background/senders.ts';
import { parseQuery } from '../src/palette/search.ts';

const G = '6f2c9a1e-4b7d-4c3e-9a8f-1d2e3f4a5b6c';

test('guidOf: a GUID alone, also in quotes or braces; nothing else', () => {
  assert.equal(guidOf(G), G);
  assert.equal(guidOf(` "${G.toUpperCase()}" `), G);
  assert.equal(guidOf(`{${G}}`), G);
  assert.equal(guidOf(`app ${G}`), undefined);
  assert.equal(guidOf('orders api'), undefined);
  assert.equal(guidOf(G.slice(1)), undefined);
});

test('grantedPerms: from the scp claim, also from wider scopes', () => {
  assert.deepEqual(grantedPerms('User.ReadBasic.All openid'), { users: true, apps: false, groups: false });
  assert.deepEqual(grantedPerms('Application.Read.All GroupMember.Read.All User.ReadBasic.All'), { users: true, apps: true, groups: true });
  assert.deepEqual(grantedPerms('Directory.Read.All'), { users: true, apps: true, groups: true });
  assert.deepEqual(grantedPerms('Group.Read.All'), { users: false, apps: false, groups: true });
  assert.deepEqual(grantedPerms(''), { users: false, apps: false, groups: false });
});

test('entraUrl: the blade routes of each kind', () => {
  assert.equal(
    entraUrl('https://portal.azure.com', { kind: 'app', id: '', appId: G }),
    `https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/${G}`,
  );
  assert.equal(
    entraUrl('https://entra.microsoft.com', { kind: 'app', id: '', appId: G }, 'secrets'),
    `https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Credentials/appId/${G}`,
  );
  assert.match(entraUrl('https://portal.azure.com', { kind: 'sp', id: 'x1', appId: G }), /ManagedAppMenuBlade\/~\/Overview\/objectId\/x1\/appId\//);
  assert.match(entraUrl('https://portal.azure.com', { kind: 'group', id: G }, 'members'), /GroupDetailsMenuBlade\/~\/Members\/groupId\//);
  assert.match(entraUrl('https://portal.azure.com', { kind: 'user', id: G }), /UserProfileMenuBlade\/~\/overview\/userId\//);
  // An unknown page: the overview.
  assert.match(entraUrl('https://portal.azure.com', { kind: 'group', id: G }, 'nope'), /\/~\/Overview\//);
  for (const kind of ['app', 'sp', 'user', 'group'] as const) assert.equal(entraPages({ kind, id: G, appId: G })[0]![0], 'overview');
});

test('entraFromUrl: reads the object of the page back', () => {
  for (const o of [
    { kind: 'app' as const, id: '', appId: G },
    { kind: 'sp' as const, id: G, appId: G },
    { kind: 'group' as const, id: G },
    { kind: 'user' as const, id: G },
  ]) {
    const back = entraFromUrl(entraUrl('https://entra.microsoft.com', o));
    assert.equal(back?.kind, o.kind);
    assert.equal(o.kind === 'app' ? back?.appId : back?.id, G);
  }
  assert.equal(entraFromUrl('https://portal.azure.com/#home'), undefined);
  assert.equal(entraFromUrl('not a url'), undefined);
});

test('guidLinks: one link for each kind', () => {
  assert.deepEqual(guidLinks(G).map((l) => l.kind), ['app', 'sp', 'user', 'group']);
});

test('entraPrefix: app:, sp:, user:, group:, entra:, and an email; rg: is the resource group filter', () => {
  assert.deepEqual(entraPrefix('app: payments'), { kinds: ['app', 'sp'], text: 'payments' });
  assert.deepEqual(entraPrefix('user:jane'), { kinds: ['user'], text: 'jane' });
  assert.deepEqual(entraPrefix('entra: sql admins'), { text: 'sql admins' });
  assert.deepEqual(entraPrefix('group: sql admins'), { kinds: ['group'], text: 'sql admins' });
  assert.deepEqual(entraPrefix('jane.d@'), { kinds: ['user'], text: 'jane.d@' });
  assert.deepEqual(entraPrefix(' jane@contoso.com '), { kinds: ['user'], text: 'jane@contoso.com' });
  assert.equal(entraPrefix('@'), undefined);
  assert.equal(entraPrefix('rg:orders'), undefined);
  assert.equal(entraPrefix('orders api'), undefined);
  assert.equal(parseQuery('rg:rg-orders')[0]!.field, 'rg');
  assert.equal(parseQuery('group:rg-orders')[0]!.field, undefined);
});

test('searchText: only safe characters go in the quoted $search', () => {
  assert.equal(searchText('pay"ments) OR "x'), 'pay ments OR x');
  assert.equal(searchText('jane.doe@contoso.com'), 'jane.doe@contoso.com');
});

test('roleAssignmentsQuery: the GUID is the only value, and only hex and dashes', () => {
  assert.match(roleAssignmentsQuery(G), new RegExp(`=~ '${G}'`));
  assert.match(roleAssignmentsQuery("x' or 1==1 //"), /=~ '11'\n/);
  assert.doesNotMatch(roleAssignmentsQuery(G, false), /join/);
});

test('expiryText: past, soon and later', () => {
  const now = Date.parse('2026-01-10T00:00:00Z');
  assert.deepEqual(expiryText('2026-01-05T00:00:00Z', now), { text: 'expired 5 days ago', warn: true });
  assert.deepEqual(expiryText('2026-01-22T00:00:00Z', now), { text: 'expires in 12 days', warn: true });
  assert.deepEqual(expiryText('2026-06-10T00:00:00Z', now), { text: 'expires in 151 days', warn: false });
});

test('tokenScope: the token request has the scopes of the first resource only', () => {
  const s = 'https://management.azure.com/user_impersonation https://graph.microsoft.com/User.ReadBasic.All https://api.loganalytics.io/Data.Read offline_access openid profile';
  assert.equal(tokenScope(s), 'https://management.azure.com/user_impersonation offline_access openid profile');
  assert.equal(
    tokenScope('https://graph.microsoft.com/Application.Read.All https://graph.microsoft.com/GroupMember.Read.All offline_access openid profile'),
    'https://graph.microsoft.com/Application.Read.All https://graph.microsoft.com/GroupMember.Read.All offline_access openid profile',
  );
});

test('the Entra admin center is a palette host; other Microsoft hosts are not', () => {
  assert.ok(isPortalUrl('https://entra.microsoft.com/#home'));
  assert.ok(!isPortalUrl('https://entra.microsoft.com.evil.example/'));
  assert.ok(!isPortalUrl('https://myapps.microsoft.com/'));
  const ID = 'abcdefghijklmnopabcdefghijklmnop';
  const tab = { url: 'https://entra.microsoft.com/#home' } as chrome.tabs.Tab;
  assert.ok(trustedSender('entra/lookup', { id: ID, frameId: 0, url: tab.url, tab }, ID, `chrome-extension://${ID}/`));
});

test('prefixHints: a word that starts a prefix', async () => {
  const { prefixHints } = await import('../src/palette/prefixes.ts');
  const p = (q: string) => prefixHints(q).map((x) => x.prefix);
  assert.deepEqual(p('gro'), ['group:']);
  assert.deepEqual(p('rg'), ['rg:']);
  assert.deepEqual(p('sub'), ['s:']);
  assert.deepEqual(p('us'), []); // two letters: only a full word
  assert.deepEqual(p('use'), ['user:']);
  assert.deepEqual(p('orders api'), []);
  assert.deepEqual(p('rg:x'), []);
});

test('ancestorScopes: the resource, its parents, its group, its subscription, the root', async () => {
  const { ancestorScopes, accessQuery } = await import('../src/shared/entra.ts');
  const db = '/subscriptions/S1/resourceGroups/RG/providers/Microsoft.Sql/servers/srv/databases/db';
  assert.deepEqual(ancestorScopes(db), [
    '/',
    '/subscriptions/s1',
    '/subscriptions/s1/resourcegroups/rg',
    '/subscriptions/s1/resourcegroups/rg/providers/microsoft.sql/servers/srv',
    '/subscriptions/s1/resourcegroups/rg/providers/microsoft.sql/servers/srv/databases/db',
  ]);
  assert.deepEqual(ancestorScopes('/subscriptions/S1'), ['/', '/subscriptions/s1']);
  assert.ok(!accessQuery("/subscriptions/s1/resourceGroups/a'b").includes("a'b"));
});

test('nameMatch: type and page names, plural or not', async () => {
  const { nameMatch } = await import('../src/palette/pages.ts');
  assert.equal(nameMatch('sql server', 'SQL server'), 2);
  assert.equal(nameMatch('storage accounts', 'Storage account'), 2);
  assert.equal(nameMatch('storage', 'Storage account'), 1);
  assert.equal(nameMatch('pim', 'Privileged Identity Management', 'pim privileged'), 2);
  assert.equal(nameMatch('orders api', 'API connection'), 0);
  assert.equal(nameMatch('sq', 'SQL server'), 0);
});

test('parseSubs: GUIDs only, lower case, no duplicates', async () => {
  const { parseSubs } = await import('../src/shared/subs.ts');
  assert.deepEqual(parseSubs(''), []);
  assert.deepEqual(parseSubs('AAAAAAAA-0000-4000-8000-000000000001, aaaaaaaa-0000-4000-8000-000000000001;bad bbbbbbbb-0000-4000-8000-000000000002'), [
    'aaaaaaaa-0000-4000-8000-000000000001',
    'bbbbbbbb-0000-4000-8000-000000000002',
  ]);
});
