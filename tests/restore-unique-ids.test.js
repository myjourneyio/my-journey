/**
 * A restore must not produce two records with the same id.
 *
 * Every lookup returns the first match and deletion removes every match, so two
 * restored events sharing an id behave as one: deleting either deletes both, and
 * the confirmation can name the other event.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

function load() {
  let counter = 0;
  const window = {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    addEventListener() {},
    dispatchEvent() {},
    confirm: () => true,
    App: { showToast() {}, navigate() {} },
    MJStorage: {
      getData: () => [],
      setData: () => null,
      generateId: () => `fresh-${++counter}`,
      writeState: () => ({ failing: false, quota: false, count: 0 })
    },
    I18n: { t: (k) => k }
  };
  window.window = window;
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ className: '', textContent: '', classList: { add() {}, remove() {} }, addEventListener() {} })
  };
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
    CustomEvent: function () {},
    Event: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'backup.js'), 'utf8'), sandbox);
  return window.Backup;
}

test('an overwrite restore gives a duplicate id a fresh one', () => {
  const Backup = load();
  const parsed = {
    version: 2,
    data: {
      mj_events: [
        { id: 'e1', title: 'June 10 event', date: '2026-06-10' },
        { id: 'e1', title: 'June 20 event', date: '2026-06-20' }
      ]
    }
  };

  const plan = Backup.planRestore(parsed, 'overwrite');
  const events = plan.changes.mj_events;

  assert.equal(events.length, 2, 'both events survive the restore');
  assert.equal(new Set(events.map((e) => e.id)).size, 2, 'the ids are distinct');
  assert.deepEqual(events.map((e) => e.title), ['June 10 event', 'June 20 event'], 'neither record is dropped');
});

test('unique ids are left alone', () => {
  const Backup = load();
  const parsed = { data: { mj_events: [{ id: 'a', date: '2026-06-10' }, { id: 'b', date: '2026-06-20' }] } };

  const plan = Backup.planRestore(parsed, 'overwrite');

  assert.deepEqual(plan.changes.mj_events.map((e) => e.id), ['a', 'b']);
});
