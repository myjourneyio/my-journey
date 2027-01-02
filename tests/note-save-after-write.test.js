/**
 * A saved note is announced, and its editor closed, only once the write has landed.
 *
 * Both save paths used to close the editor and say "saved" straight after the storage
 * call, so a refused write closed the editor over text that was never stored.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function loadApp(pendingFactory) {
  const document = {
    title: '',
    documentElement: { getAttribute: () => 'ltr' },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  };
  const window = {
    document,
    history: { pushState() {}, replaceState() {}, back() {} },
    innerWidth: 390,
    location: { hash: '' },
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    MJStorage: { pendingWrite: pendingFactory }
  };
  window.window = window;
  const sandbox = {
    window, document,
    navigator: { language: 'en', userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    Promise, Map, Set, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error,
    CustomEvent: function () {}, Event: function () {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8'), sandbox);
  return window.App;
}

test('the note save waits for the write to land', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const App = loadApp(() => pending);
  let saved = 0;

  App._announceNoteSaved(() => { saved += 1; });
  assert.equal(saved, 0, 'nothing is announced while the write is in flight');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.equal(saved, 1, 'and it is announced once it landed');
});

test('a refused note write is never announced as saved', async () => {
  const App = loadApp(() => Promise.resolve(false));
  let saved = 0;
  App._announceNoteSaved(() => { saved += 1; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(saved, 0);
});
