/**
 * A language the device refused to store must not look saved.
 *
 * setLocale switched the interface and swallowed the storage failure, so the choice
 * appeared to stick and the next launch quietly put the old language back.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'js', 'i18n.js'), 'utf8');

function load({ refuseWrites }) {
  const store = { mj_locale: 'en' };
  const toasts = [];
  const documentElement = {
    setAttribute() {},
    getAttribute() { return null; },
    lang: 'en',
    dir: 'ltr'
  };
  const document = {
    documentElement,
    body: documentElement,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} })
  };
  const window = {
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        if (refuseWrites) throw new Error('QuotaExceededError');
        store[k] = String(v);
      },
      removeItem: (k) => { delete store[k]; }
    },
    document,
    navigator: { language: 'en-US' },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    App: { showToast: (message, type) => toasts.push({ message, type }) }
  };
  window.window = window;
  const sandbox = {
    window,
    document,
    navigator: window.navigator,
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
    CustomEvent: function (type, init) { return { type, detail: init && init.detail }; },
    Event: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: 'js/i18n.js' });
  // The module publishes itself on its root, which in this context is the sandbox.
  const I18n = sandbox.I18n || window.I18n;
  window.I18n = I18n;
  return { I18n, toasts, store };
}

test('a language the device would not store is reported', () => {
  const { I18n, toasts } = load({ refuseWrites: true });

  I18n.setLocale('ar');

  assert.equal(I18n.getLocale(), 'ar', 'the interface still switches');
  const last = toasts[toasts.length - 1];
  assert.ok(last, 'the user must hear that the choice will not stick');
  assert.equal(last.type, 'error');
});

test('a language the device stored reports nothing', () => {
  const { I18n, toasts, store } = load({ refuseWrites: false });

  I18n.setLocale('ar');

  assert.equal(I18n.getLocale(), 'ar');
  assert.equal(store.mj_locale, 'ar', 'the choice is stored');
  assert.equal(toasts.length, 0, 'nothing to report when the write worked');
});
