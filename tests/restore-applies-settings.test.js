/**
 * A restore writes the allowlisted settings and then asks Settings to reload and
 * apply them. Those two functions were private, so the call was skipped and the
 * restored preferences only took effect on the next launch.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loose() {
  const f = function () {};
  return new Proxy(f, {
    get: (t, k) => {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k === 'length') return 0;
      if (k === 'value' || k === 'textContent' || k === 'innerHTML') return '';
      return loose();
    },
    set: () => true,
    apply: () => loose()
  });
}

test('the restore path can reload and apply the restored settings', () => {
  const store = {};
  const window = {
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
      key: () => null,
      length: 0
    },
    addEventListener() {},
    dispatchEvent() {},
    navigator: { onLine: true }
  };
  const sandbox = {
    window,
    document: loose(),
    localStorage: window.localStorage,
    navigator: window.navigator,
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, setInterval() {}, clearInterval() {},
    Date, Math, JSON, Promise, CustomEvent: function () {}, Event: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'settings.js'), 'utf8'), sandbox);

  assert.equal(typeof window.Settings, 'object', 'Settings is exported');
  assert.equal(typeof window.Settings.loadSettings, 'function', 'restore can reload the settings');
  assert.equal(typeof window.Settings.applySettings, 'function', 'restore can apply them');
});
