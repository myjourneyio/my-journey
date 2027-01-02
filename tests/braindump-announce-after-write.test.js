/**
 * Brain Dump reports a note as moved, restored or undone only once the write landed.
 *
 * Those messages used to fire straight after the storage call, so a refused write left
 * the user reading about a change that had not happened.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function load(pendingFactory) {
  const container = {
    classList: { add() {}, remove() {}, contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => true,
    addEventListener() {},
    getClientRects: () => []
  };
  const document = {
    getElementById: (id) => (id === 'section-braindump' ? container : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'ltr' }
  };
  const window = {
    document,
    innerWidth: 390,
    addEventListener() {},
    escapeHTML: (v) => String(v == null ? '' : v),
    I18n: { t: (k) => k },
    App: { showToast() {} },
    MJStorage: {
      getData: () => [],
      getItem: () => null,
      addItem: () => ({ id: 'n1' }),
      updateItem: () => null,
      deleteItem: () => null,
      generateId: () => 'gen-1',
      pendingWrite: pendingFactory
    }
  };
  window.window = window;
  const sandbox = {
    window, document, navigator: { onLine: true },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    Date, Math, JSON, Promise, Object, Array, String, Number, Boolean, RegExp, Error,
    CustomEvent: function () {}, Event: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'braindump.js'), 'utf8'), sandbox);
  return window.BrainDump;
}

test('the note message waits for the write to land', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const BrainDump = load(() => pending);
  let announced = 0;

  BrainDump._announceAfterWrite(() => { announced += 1; });
  assert.equal(announced, 0, 'nothing is said while the write is in flight');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.equal(announced, 1, 'the message lands with the write');
});

test('a refused write says nothing about a note that did not move', async () => {
  const BrainDump = load(() => Promise.resolve(false));
  let announced = 0;
  BrainDump._announceAfterWrite(() => { announced += 1; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(announced, 0);
});
