const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const storageSrc = fs.readFileSync(path.join(root, 'js/storage.js'), 'utf8');

// localStorage that can be made to refuse writes, and no IndexedDB: the only copy
// of the data is localStorage, so a refused write is a rolled-back write.
function boot() {
  let refuse = false;
  const store = {};
  const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem(k, v) {
      if (refuse) {
        const err = new Error('quota');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store[k] = String(v);
    },
    removeItem(k) { delete store[k]; },
    key: i => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; }
  };
  class CustomEventStub {
    constructor(type, params) {
      this.type = type;
      this.detail = (params && params.detail) || null;
    }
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
  const ctx = {
    window,
    document: { createElement: () => ({ innerHTML: '', content: { querySelectorAll: () => [] } }) },
    localStorage,
    navigator: window.navigator,
    CustomEvent: CustomEventStub,
    console: { log() {}, warn() {}, error() {} }
  };
  window.window = window;
  vm.runInNewContext(storageSrc, ctx);
  return {
    storage: window.MJStorage,
    setRefuse(v) { refuse = v; }
  };
}

test('a rolled-back fallback write leaves storage in a failed state', () => {
  const h = boot();
  assert.equal(h.storage.writeState().failing, false);

  h.setRefuse(true);
  h.storage.addItem('mj_tasks', { title: 'Lost on purpose' });

  const state = h.storage.writeState();
  assert.equal(state.failing, true, 'the failed write must be visible to callers');
  assert.equal(state.count, 1);
  assert.equal(h.storage.getData('mj_tasks').length, 0, 'the row is not kept');
});

test('the failed state clears once a later write lands', () => {
  const h = boot();
  h.setRefuse(true);
  h.storage.addItem('mj_tasks', { title: 'First, refused' });
  assert.equal(h.storage.writeState().failing, true);

  h.setRefuse(false);
  h.storage.addItem('mj_tasks', { title: 'Second, stored' });

  assert.equal(h.storage.writeState().failing, false);
  assert.equal(h.storage.getData('mj_tasks').length, 1);
});
