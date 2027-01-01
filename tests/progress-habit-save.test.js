/**
 * Adding a habit is announced only once the write has landed.
 *
 * The save path showed "Habit added" and closed the form straight after addItem, so a
 * refused write told the user the habit existed and took the typed name away with it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function load(pendingFactory) {
  const added = [];
  const container = {
    classList: { add() {}, remove() {}, contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => true,
    addEventListener() {},
    getClientRects: () => []
  };
  const document = {
    getElementById: (id) => (id === 'section-progress' ? container : null),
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
      addItem: (collection, item) => { added.push(item); return { id: 'habit-1', ...item }; },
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
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'progress.js'), 'utf8'), sandbox);
  return { Progress: window.Progress, added };
}

test('a saved habit is announced once the write lands', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const { Progress, added } = load(() => pending);
  let saved = false;

  Progress._addHabitWhenSaved('Walk', '#3B82F6', () => { saved = true; });
  assert.equal(added.length, 1, 'the habit is handed to storage');
  assert.equal(saved, false, 'nothing is announced while the write is in flight');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.equal(saved, true, 'and it is announced once it landed');
});

test('a refused habit write is never announced as added', async () => {
  const { Progress } = load(() => Promise.resolve(false));
  let saved = false;
  Progress._addHabitWhenSaved('Walk', '#3B82F6', () => { saved = true; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(saved, false, 'a refused write leaves the form alone');
});
