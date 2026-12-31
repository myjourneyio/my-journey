/**
 * A retry after a refused write must reuse the id it already tried, so a record that
 * reached the cloud before the local rollback is upserted instead of duplicated.
 * addItem stays backward compatible: without the option it mints a fresh id.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadStorage() {
  const store = {};
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    key: (i) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; }
  };
  class CustomEventStub {
    constructor(type, params) { this.type = type; this.detail = (params && params.detail) || null; }
  }
  const window = {
    localStorage,
    indexedDB: undefined,
    navigator: {},
    CustomEvent: CustomEventStub,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {}
  };
  const sandbox = {
    window,
    document: { createElement: () => ({ innerHTML: '', content: { querySelectorAll: () => [] } }) },
    localStorage,
    navigator: window.navigator,
    CustomEvent: CustomEventStub,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Promise
  };
  window.window = window;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'storage.js'), 'utf8'), sandbox);
  return window.MJStorage;
}

test('addItem without an explicit id still mints its own', () => {
  const storage = loadStorage();
  const first = storage.addItem('mj_tasks', { title: 'Buy stamps' });
  const second = storage.addItem('mj_tasks', { title: 'Buy stamps' });
  assert.ok(first.id && second.id);
  assert.notEqual(first.id, second.id);
  assert.equal(storage.getData('mj_tasks').length, 2);
});

test('addItem stores the id a retry passes in', () => {
  const storage = loadStorage();
  const created = storage.addItem('mj_tasks', { title: 'Buy stamps' }, { id: 'retry-id-1' });
  assert.equal(created.id, 'retry-id-1');
  assert.equal(storage.getItem('mj_tasks', 'retry-id-1').title, 'Buy stamps');
});

test('a retry whose id already landed returns that record instead of adding a second', () => {
  const storage = loadStorage();
  const first = storage.addItem('mj_tasks', { title: 'Buy stamps' }, { id: 'retry-id-2' });
  const retry = storage.addItem('mj_tasks', { title: 'Buy stamps' }, { id: 'retry-id-2' });
  assert.equal(retry.id, first.id);
  assert.equal(storage.getData('mj_tasks').length, 1, 'the collection keeps one record');
});
