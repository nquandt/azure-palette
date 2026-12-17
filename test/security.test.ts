import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustedSender } from '../src/background/senders.ts';
import { isArmPath } from '../src/background/arm.ts';
import { isAzureAiHost } from '../src/background/ask.ts';
import { CONFIRM_DELAY_MS, confirmGate } from '../src/palette/surfaces/confirm.ts';
import { copyLabel } from '../src/palette/surfaces/ask.ts';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}/`;
const portalTab = { url: 'https://portal.azure.com/#browse/all' } as chrome.tabs.Tab;

test('trustedSender: the palette in the top frame of a portal tab', () => {
  assert.ok(trustedSender('arm/request', { id: ID, frameId: 0, url: portalTab.url, tab: portalTab }, ID, ORIGIN));
});

test('trustedSender: extension pages (settings in a tab, offscreen model)', () => {
  assert.ok(trustedSender('auth/signIn', { id: ID, frameId: 0, url: `${ORIGIN}options.html`, tab: { url: `${ORIGIN}options.html` } as chrome.tabs.Tab }, ID, ORIGIN));
  assert.ok(trustedSender('ai/classify', { id: ID, url: `${ORIGIN}model.html` }, ID, ORIGIN));
});

test('trustedSender: an iframe may only toggle the palette', () => {
  const frame = { id: ID, frameId: 7, url: 'https://x.reactblade.portal.azure.net/blade', tab: portalTab };
  assert.ok(trustedSender('palette/toggle', frame, ID, ORIGIN));
  for (const type of ['arm/request', 'tabs/open', 'logs/scope', 'ask/chat', 'auth/signOut', 'arg/query']) {
    assert.equal(trustedSender(type, frame, ID, ORIGIN), false, type);
  }
});

test('trustedSender: other extensions and non-portal top frames are refused', () => {
  assert.equal(trustedSender('palette/toggle', { id: 'other', frameId: 0, url: portalTab.url, tab: portalTab }, ID, ORIGIN), false);
  const evil = { url: 'https://evil.cloudapp.azure.com/' } as chrome.tabs.Tab;
  assert.equal(trustedSender('arm/request', { id: ID, frameId: 0, url: evil.url, tab: evil }, ID, ORIGIN), false);
  // A portal iframe in a tab whose top page is not the portal.
  assert.equal(trustedSender('arm/request', { id: ID, frameId: 0, url: portalTab.url, tab: evil }, ID, ORIGIN), false);
});

test('isArmPath: only management paths, no host or encoding tricks', () => {
  assert.ok(isArmPath('/subscriptions/s/resourceGroups/rg/providers/Microsoft.App/containerApps/x'));
  assert.ok(isArmPath('/providers/Microsoft.Authorization/roleDefinitions'));
  for (const bad of [
    '.evil.example/providers/Microsoft.App/containerApps/x',
    '@evil.example/subscriptions/s',
    '/subscriptions/s/../../x',
    '/subscriptions/s/%2e%2e/x',
    '/subscriptions/s/%2E%2E/x',
    '/subscriptions/s%2fx',
    '/subscriptions/s\\x',
    '/subscriptions/s?api-version=1',
    '//evil.example/subscriptions/s',
  ]) {
    assert.equal(isArmPath(bad), false, bad);
  }
});

test('isAzureAiHost: the Entra token goes only to Azure AI hosts', () => {
  assert.ok(isAzureAiHost('team.openai.azure.com'));
  assert.ok(isAzureAiHost('team.cognitiveservices.azure.com'));
  assert.ok(isAzureAiHost('team.services.ai.azure.com'));
  for (const bad of ['api.openai.com', 'localhost', 'openai.azure.com.evil.example', 'evil-openai.azure.com.example']) {
    assert.equal(isAzureAiHost(bad), false, bad);
  }
});

test('confirmGate: a held Enter or a fast second Enter does not confirm', () => {
  let now = 1000;
  const gate = confirmGate(() => now);
  assert.equal(gate.allows({}), false, 'right after the card showed');
  now += CONFIRM_DELAY_MS;
  assert.equal(gate.allows({ repeat: true }), false, 'key repeat');
  assert.ok(gate.allows({ repeat: false }));
  gate.arm();
  assert.equal(gate.allows({}), false, 'armed again');
  now += CONFIRM_DELAY_MS + 1;
  assert.ok(gate.allows({}));
});

test('copyLabel: a copy button always says that it copies', () => {
  assert.equal(copyLabel('Copy KQL'), 'Copy KQL');
  assert.equal(copyLabel('Open IAM'), 'Copy: Open IAM');
});
