'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../js/auth.js'), 'utf8');
const user = { id: 'test-user', email: 'test@example.invalid' };
const task = { id: 'task-1', title: 'Keep me', updatedAt: '2026-01-01T00:00:00Z' };
const queueKey = 'mj_pending_offline_sync';

async function setup() {
  const store = new Map();
  const localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  const queue = () => JSON.parse(localStorage.getItem(queueKey) ?? '[]');
  const collections = new Map();
  const toasts = [];
  const dot = {};
  const indicator = {
    setAttribute() {},
    addEventListener(type, handler) {
      if (type === 'click') this.click = handler;
    }
  };
  const elements = {
    'sync-status-indicator': indicator,
    'sync-status-dot': dot,
    'sync-status-text': {}
  };

  // Arm faults only after the automatic sign-in pull has finished.
  const calls = { fault: null, reads: 0, failures: [], writes: [] };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user } } }) },
    from(table) {
      return {
        select(columns) { this.columns = columns; return this; },
        eq() { return this; },
        then(resolve) {
          if (table === 'tasks' && this.columns === '*') {
            calls.reads++;
            if (calls.fault === 'read') {
              calls.failures.push('read');
              return resolve({ data: null, error: { message: 'SELECT failed' } });
            }
          }
          resolve({ data: [], error: null });
        },
        async upsert(rows) {
          if (table === 'tasks') {
            calls.writes.push({ ids: [rows].flat().map(row => row.id), queue: queue() });
            if (calls.fault === 'replay' && calls.writes.length === 1) {
              calls.failures.push('replay');
              return { error: { message: 'Transient write failure' } };
            }
          }
          return { error: null };
        }
      };
    }
  };

  const context = {
    localStorage, navigator: { onLine: true }, SupabaseClient: { client },
    document: {
      getElementById: id => elements[id] ?? null,
      querySelector: () => null, querySelectorAll: () => [], addEventListener() {}
    },
    MJStorage: {
      getData: key => structuredClone(collections.get(key) ?? []),
      setLocalData: (key, rows) => collections.set(key, structuredClone(rows)),
      getTombstones: () => ({})
    },
    App: { showToast: (message, type) => toasts.push({ message, type }) },
    addEventListener() {}, dispatchEvent() {}, CustomEvent: class {},
    // The session resolves immediately. Never schedule its fallback timer.
    setTimeout() {}, clearTimeout() {}
  };
  context.window = context;
  vm.runInNewContext(source, context, { filename: 'auth.js' });
  await context.Auth.init();
  assert.equal(typeof indicator.click, 'function');
  collections.set('mj_tasks', [{ ...task }]);

  function arm(fault) {
    calls.fault = fault;
    calls.reads = 0;
    calls.failures.length = calls.writes.length = toasts.length = 0;
    if (fault === 'replay') {
      localStorage.setItem(queueKey, JSON.stringify([{
        action: 'add', key: 'mj_tasks', id: task.id, userId: user.id,
        data: task, retryCount: 2
      }]));
    }
  }

  function checkFailure(fault) {
    assert.deepEqual(calls.failures, [fault]);
    if (fault === 'replay') {
      const first = calls.writes[0];
      assert.deepEqual(first.ids, [task.id]);
      assert.equal(first.queue.length, 1);
      assert.equal(first.queue[0].id, task.id);
      assert.equal(first.queue[0].retryCount, 2);
      assert.deepEqual(queue(), []);
    }
    const [saved] = collections.get('mj_tasks');
    assert.equal(saved.id, task.id);
    assert.equal(saved.title, task.title);
  }

  async function checkSuccess() {
    arm(null);
    assert.equal((await context.Auth.syncBidirectional()).success, true);
    assert.ok(calls.reads > 0);
    arm(null);
    await indicator.click();
    assert.ok(calls.reads > 0);
    assert.ok(toasts.some(t => t.type === 'success' && t.message));
    assert.match(dot.className, /\bonline\b/);
  }

  return { auth: context.Auth, arm, checkFailure, checkSuccess, indicator, toasts, dot };
}

for (const fault of ['read', 'replay']) {
  test('sync reports failure and recovers after ' + fault + ' error', async () => {
    const h = await setup();
    h.arm(fault);
    const result = await h.auth.syncBidirectional();
    h.checkFailure(fault);
    assert.equal(result.success, false);
    await h.checkSuccess();
  });

  test('manual indicator warns after ' + fault + ' error', async () => {
    const h = await setup();
    h.arm(fault);
    await h.indicator.click();
    h.checkFailure(fault);
    assert.ok(!h.toasts.some(t => t.type === 'success'));
    assert.ok(h.toasts.some(t => ['warning', 'error'].includes(t.type) && t.message?.trim()));
    assert.match(h.dot.className, /\b(error|warning)\b/);
    await h.checkSuccess();
  });
}

test('healthy sync reports success and shows a success toast', async () => {
  await (await setup()).checkSuccess();
});
