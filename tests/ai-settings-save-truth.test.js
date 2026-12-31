/**
 * A preference the device refused to store must not stay on screen as if it were set.
 *
 * The AI settings toggles write the value into memory, then save, then toast success.
 * A refused write left the switch flipped and the old value on disk, so the screen and
 * the device disagreed until the next launch quietly undid the change.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'js', 'ai-provider.js'), 'utf8');
const SETTINGS_KEY = 'mj_ai_settings';

function fakeElement(extra = {}) {
  return Object.assign({
    value: '',
    checked: false,
    style: {},
    textContent: '',
    _handlers: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { this._handlers[type] = fn; },
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild() {},
    focus() {}
  }, extra);
}

function load({ refuseWrites }) {
  const store = { [SETTINGS_KEY]: JSON.stringify({ mode: 'local', allowRemote: true }) };
  const toasts = [];
  const elements = {
    'ai-allow-remote': fakeElement({ checked: true, type: 'checkbox' })
  };
  const window = {
    addEventListener() {},
    dispatchEvent() {},
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        if (refuseWrites && k === SETTINGS_KEY) throw new Error('QuotaExceededError');
        store[k] = String(v);
      },
      removeItem: (k) => { delete store[k]; }
    },
    App: { showToast: (message, type) => toasts.push({ message, type }) },
    I18n: { t: (key) => key },
    Auth: { getUser: () => null },
    Settings: {},
    document: {
      getElementById: (id) => elements[id] || fakeElement(),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => fakeElement(),
      body: fakeElement(),
      documentElement: fakeElement()
    }
  };
  window.window = window;
  const sandbox = {
    window,
    document: window.document,
    navigator: {},
    localStorage: window.localStorage,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    setInterval() {},
    clearInterval() {},
    Date,
    Math,
    JSON,
    Promise,
    CustomEvent: function () {},
    Event: function () {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) })
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: 'js/ai-provider.js' });
  const AI = window.AIProvider;
  return { AI, toasts, store, toggle: elements['ai-allow-remote'] };
}

test('a refused save puts the switch back and says the change was not saved', () => {
  const { AI, toasts, toggle } = load({ refuseWrites: true });
  assert.equal(AI.getSettings().allowRemote, true, 'starts from the stored value');

  // The user turns remote processing off; the device refuses the write.
  AI.revokeRemoteConsent();

  assert.equal(AI.getSettings().allowRemote, true, 'the setting falls back to what is stored');
  assert.equal(toggle.checked, true, 'the switch shows what the device actually holds');
  const last = toasts[toasts.length - 1];
  assert.equal(last.type, 'error', 'the user is told the change did not save');
  assert.notEqual(last.message, 'toast.ai_settings_saved');
});

test('a save the device accepts keeps the change and reports no failure', () => {
  const { AI, toasts, toggle } = load({ refuseWrites: false });
  AI.revokeRemoteConsent();

  assert.equal(AI.getSettings().allowRemote, false);
  assert.equal(toggle.checked, false);
  assert.equal(toasts.filter((toast) => toast.type === 'error').length, 0,
    'a save that worked reports no failure');
});
