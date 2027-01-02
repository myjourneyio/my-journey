/**
 * The invite link copy is only announced when it happened.
 *
 * The old code showed "Invite link copied" after the clipboard call, after a
 * failed execCommand, and even when neither path could run at all, so a user who
 * pasted got nothing while the app said it worked.
 */
const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const COPY_OK = 'settings.invite_copied_toast';
const COPY_FAILED = 'settings.invite_copy_failed_toast';

function setupBrowser({ clipboard, execCommand } = {}) {
  const toasts = [];
  const store = {};

  global.localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  };

  const doc = {
    createElement: (tag) => ({ tagName: String(tag).toUpperCase(), style: {}, value: '', select() {} }),
    body: { appendChild() {}, removeChild() {} },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    dispatchEvent() {},
    hidden: false,
    activeElement: null
  };
  if (execCommand !== undefined) {
    doc.execCommand = () => execCommand;
  }

  const nav = {};
  if (clipboard !== undefined) {
    nav.clipboard = { writeText: clipboard };
  }

  global.window = {
    localStorage: global.localStorage,
    location: { origin: 'https://app.mjourny.com', pathname: '/', search: '', hash: '' },
    history: { replaceState() {} },
    navigator: nav,
    document: doc,
    App: { showToast: (m, kind) => toasts.push({ m, kind }) },
    addEventListener() {},
    dispatchEvent() {}
  };
  global.document = doc;
  global.navigator = nav;

  return { toasts };
}

function loadReferrals() {
  delete require.cache[require.resolve('../js/referrals.js')];
  return require('../js/referrals.js');
}

describe('Invite link copy tells the truth', () => {
  beforeEach(() => {
    delete global.window;
    delete global.document;
    delete global.navigator;
    delete global.localStorage;
  });

  test('a clipboard write that succeeds is announced as copied', async () => {
    let written = '';
    const env = setupBrowser({ clipboard: async (text) => { written = text; } });
    const Referrals = loadReferrals();
    Referrals.setUserReferralCode('SHARECODE');

    const copied = await Referrals.copyInviteLink();

    assert.equal(copied, true);
    assert.ok(written.includes('ref=SHARECODE'), 'the invite link is what was copied');
    assert.ok(env.toasts.some((x) => x.kind === 'success' && x.m === COPY_OK));
    assert.ok(!env.toasts.some((x) => x.kind === 'error'));
  });

  test('a clipboard write that fails is reported as a failure', async () => {
    const env = setupBrowser({ clipboard: async () => { throw new Error('NotAllowedError'); } });
    const Referrals = loadReferrals();
    Referrals.setUserReferralCode('SHARECODE');

    const copied = await Referrals.copyInviteLink();

    assert.equal(copied, false);
    assert.ok(env.toasts.some((x) => x.kind === 'error' && x.m === COPY_FAILED), 'the failure is reported');
    assert.ok(!env.toasts.some((x) => x.kind === 'success'), 'nothing claims the link was copied');
  });

  test('an execCommand fallback that returns false is reported as a failure', async () => {
    const env = setupBrowser({ execCommand: false });
    const Referrals = loadReferrals();
    Referrals.setUserReferralCode('SHARECODE');

    const copied = await Referrals.copyInviteLink();

    assert.equal(copied, false);
    assert.ok(env.toasts.some((x) => x.kind === 'error' && x.m === COPY_FAILED));
    assert.ok(!env.toasts.some((x) => x.kind === 'success'));
  });

  test('no clipboard and no execCommand is reported as a failure, not a copy', async () => {
    const env = setupBrowser({});
    const Referrals = loadReferrals();
    Referrals.setUserReferralCode('SHARECODE');

    const copied = await Referrals.copyInviteLink();

    assert.equal(copied, false);
    assert.ok(env.toasts.some((x) => x.kind === 'error' && x.m === COPY_FAILED));
    assert.ok(!env.toasts.some((x) => x.kind === 'success'));
  });

  test('an execCommand fallback that works is still announced as copied', async () => {
    const env = setupBrowser({ execCommand: true });
    const Referrals = loadReferrals();
    Referrals.setUserReferralCode('SHARECODE');

    const copied = await Referrals.copyInviteLink();

    assert.equal(copied, true);
    assert.ok(env.toasts.some((x) => x.kind === 'success' && x.m === COPY_OK));
  });
});
