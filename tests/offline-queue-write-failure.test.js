/**
 * A queue write that the device refuses must not turn a saved capture into a
 * duplicate. The record is already stored locally when the queue write happens,
 * so throwing there made the caller report a failed capture, the input stayed,
 * and the retry created a second record with a new ID.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const QUEUE_KEY = 'mj_pending_offline_sync';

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

async function setup() {
  const store = {};
  const state = { refuseQueueWrites: false };
  const log = { handler: null };
  const client = {
    auth: {
      onAuthStateChange(fn) { log.handler = fn; },
      async getSession() { return { data: { session: null } }; },
      async signOut() {}
    },
    from: () => loose()
  };
  const win = {
    SupabaseClient: { client },
    addEventListener() {},
    dispatchEvent() {},
    navigator: { onLine: false }
  };
  const doc = {
    getElementById: () => loose(),
    querySelector: () => loose(),
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => loose(),
    body: loose(),
    documentElement: loose(),
    dispatchEvent() {}
  };
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      if (state.refuseQueueWrites && k === QUEUE_KEY) {
        const err = new Error('quota');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store[k] = String(v);
    },
    removeItem: (k) => { delete store[k]; }
  };
  const sandbox = {
    window: win,
    document: doc,
    navigator: win.navigator,
    console: { log() {}, warn() {}, error() {} },
    localStorage,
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'auth.js'), 'utf8'), sandbox);

  const Auth = win.Auth;
  await Auth.init();
  log.handler('SIGNED_IN', { user: { id: 'u1', email: 'me@example.com' } });
  await new Promise((r) => setTimeout(r, 50));

  return {
    Auth,
    store,
    state,
    stored: () => JSON.parse(store[QUEUE_KEY] || '[]')
  };
}

const note = {
  id: 'n1',
  title: 'Groceries',
  text: 'milk, eggs',
  updatedAt: '2026-12-30T07:00:00.000Z',
  createdAt: '2026-12-30T07:00:00.000Z'
};

test('a refused queue write does not throw out of the sync call', async () => {
  const { Auth, state } = await setup();
  state.refuseQueueWrites = true;

  assert.doesNotThrow(() => Auth.syncAdd('mj_braindump', note));
});

test('the operation is still pending after a refused queue write', async () => {
  const { Auth, state } = await setup();
  state.refuseQueueWrites = true;

  Auth.syncAdd('mj_braindump', note);

  const pending = Auth.getPendingOfflineQueue();
  assert.equal(pending.length, 1, 'the operation is not lost');
  assert.equal(pending[0].id, 'n1');
  assert.equal(pending[0].action, 'add');
});

test('a later write that the device accepts stores everything queued so far', async () => {
  const { Auth, state, stored } = await setup();
  state.refuseQueueWrites = true;
  Auth.syncAdd('mj_braindump', note);

  state.refuseQueueWrites = false;
  Auth.syncAdd('mj_braindump', { ...note, id: 'n2', title: 'Second note' });

  const persisted = stored();
  assert.equal(persisted.length, 2, 'both operations are on disk now');
  assert.deepEqual(persisted.map((op) => op.id).sort(), ['n1', 'n2']);
});
