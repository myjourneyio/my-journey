/**
 * Multi-device sync conflict resolution tests.
 * Validates Last-Write-Wins (LWW), delete vs edit resolution, soft-deletes,
 * offline queue replay guards, and syncSetData safe upserts.
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

function createLocalStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    }
  };
}

function setupMockEnv() {
  const localStorage = createLocalStorage();
  const documentMock = {
    title: '',
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    createElement() {
      return {
        className: '',
        textContent: '',
        classList: { add() {}, remove() {} },
        addEventListener() {}
      };
    }
  };
  const navigatorMock = { onLine: true };

  global.localStorage = localStorage;
  Object.defineProperty(global, 'navigator', {
    value: navigatorMock,
    configurable: true,
    writable: true
  });
  global.document = documentMock;

  const tombstonesStore = {};
  const dataStore = {};

  const storageMock = {
    getData(key) { return dataStore[key] || []; },
    setData(key, val) { dataStore[key] = val; },
    setLocalData(key, val) { dataStore[key] = val; },
    getTombstones(key) { return key ? (tombstonesStore[key] || {}) : tombstonesStore; },
    recordTombstone(key, id) {
      if (!tombstonesStore[key]) tombstonesStore[key] = {};
      tombstonesStore[key][id] = Date.now();
    },
    clearTombstone(key, id) {
      if (tombstonesStore[key] && tombstonesStore[key][id]) {
        delete tombstonesStore[key][id];
      }
    }
  };

  global.window = {
    localStorage,
    navigator: navigatorMock,
    document: documentMock,
    MJStorage: storageMock,
    App: { refreshActive() {}, showToast() {} },
    addEventListener() {},
    dispatchEvent() {},
    confirm() { return true; }
  };

  if (typeof global.CustomEvent !== 'function') {
    global.CustomEvent = class CustomEvent extends Event {
      constructor(type, params = {}) {
        super(type);
        this.detail = params.detail || null;
      }
    };
  }

  // Clear module cache to load fresh auth module
  delete require.cache[require.resolve('../js/auth.js')];
  require('../js/auth.js');

  return {
    localStorage,
    tombstonesStore,
    dataStore,
    storageMock,
    auth: global.window.Auth
  };
}

describe('Multi-device sync conflict resolution', () => {

  test('LWW: newer local wins, newer cloud wins, equal timestamps -> cloud wins', () => {
    const { auth } = setupMockEnv();

    const localItems = [
      { id: '1', title: 'Local Newer', updatedAt: '2024-05-10T12:00:00.000Z' },
      { id: '2', title: 'Local Older', updatedAt: '2024-05-01T12:00:00.000Z' },
      { id: '3', title: 'Local Same', updatedAt: '2024-05-05T12:00:00.000Z' }
    ];

    const cloudItems = [
      { id: '1', title: 'Cloud Older', updatedAt: '2024-05-09T12:00:00.000Z' },
      { id: '2', title: 'Cloud Newer', updatedAt: '2024-05-02T12:00:00.000Z' },
      { id: '3', title: 'Cloud Same', updatedAt: '2024-05-05T12:00:00.000Z' }
    ];

    const result = auth.mergeCollections(localItems, cloudItems, {});
    const byId = Object.fromEntries(result.merged.map(item => [item.id, item]));

    // Newer local wins
    assert.equal(byId['1'].title, 'Local Newer');
    assert.ok(result.toUpload.some(item => item.id === '1'));

    // Newer cloud wins
    assert.equal(byId['2'].title, 'Cloud Newer');
    assert.ok(!result.toUpload.some(item => item.id === '2'));

    // Equal timestamps: cloud wins (server authority)
    assert.equal(byId['3'].title, 'Cloud Same');
    assert.ok(!result.toUpload.some(item => item.id === '3'));
  });

  test('Delete older than cloud edit -> keep cloud, clear local tombstone, no cloud soft-delete', () => {
    const { auth } = setupMockEnv();

    // Local deleted id 'x' at T1
    const tombstones = {
      'x': new Date('2024-03-01T10:00:00.000Z').getTime()
    };
    // Remote device edited id 'x' at T2 > T1
    const cloudItems = [
      { id: 'x', title: 'Remote Edit After Delete', updatedAt: '2024-03-02T10:00:00.000Z', deleted: false }
    ];
    const localItems = [];

    const result = auth.mergeCollections(localItems, cloudItems, tombstones);

    // Cloud edit is kept
    const kept = result.merged.find(item => item.id === 'x');
    assert.ok(kept, 'expected cloud edit to be kept in merged list');
    assert.equal(kept.title, 'Remote Edit After Delete');

    // Local tombstone is cleared
    assert.ok(result.tombstonesToClear.includes('x'), 'expected tombstone to be cleared');

    // No cloud delete scheduled
    assert.ok(!result.toDelete.includes('x'), 'must not soft-delete cloud row');
  });

  test('Delete newer than cloud edit -> soft-delete cloud (deleted true), id absent from local collection', () => {
    const { auth } = setupMockEnv();

    // Local deleted id 'y' at T2
    const tombstones = {
      'y': new Date('2024-04-01T10:00:00.000Z').getTime()
    };
    // Cloud had older edit at T1 < T2
    const cloudItems = [
      { id: 'y', title: 'Old Remote Item', updatedAt: '2024-03-15T10:00:00.000Z', deleted: false }
    ];
    const localItems = [];

    const result = auth.mergeCollections(localItems, cloudItems, tombstones);

    // Absent from local merged list
    assert.ok(!result.merged.some(item => item.id === 'y'), 'deleted item must be absent from merged');

    // Added to toDelete for soft-delete
    assert.ok(result.toDelete.includes('y'), 'expected toDelete to include id y');

    // Tombstone not cleared until cloud write succeeds
    assert.ok(!result.tombstonesToClear.includes('y'));
  });

  test('Cloud deleted newer than local edit -> local item removed, no resurrect upsert', () => {
    const { auth } = setupMockEnv();

    // Local has item edited at T1
    const localItems = [
      { id: 'z', title: 'Local Older Edit', updatedAt: '2024-02-01T10:00:00.000Z' }
    ];
    // Cloud has soft-deleted row with newer timestamp T2 > T1
    const cloudItems = [
      { id: 'z', title: 'Local Older Edit', updatedAt: '2024-02-15T10:00:00.000Z', deleted: true }
    ];

    const result = auth.mergeCollections(localItems, cloudItems, {});

    // Local item removed from active merged
    assert.ok(!result.merged.some(item => item.id === 'z'), 'item must be removed when cloud delete is newer');

    // Must not resurrect: not in toUpload
    assert.ok(!result.toUpload.some(item => item.id === 'z'), 'must not resurrect item on newer cloud delete');
  });

  test('Cloud deleted older than local edit -> local wins, upsert with deleted false', () => {
    const { auth } = setupMockEnv();

    // Local has item edited at T2
    const localItems = [
      { id: 'resurrect-1', title: 'Re-edited locally', updatedAt: '2024-05-01T10:00:00.000Z' }
    ];
    // Cloud has soft-deleted row at T1 < T2
    const cloudItems = [
      { id: 'resurrect-1', title: 'Old cloud item', updatedAt: '2024-04-01T10:00:00.000Z', deleted: true }
    ];

    const result = auth.mergeCollections(localItems, cloudItems, {});

    // Local wins and is kept in merged
    assert.ok(result.merged.some(item => item.id === 'resurrect-1'), 'local newer item must be kept');

    // Local item queued for upload
    assert.ok(result.toUpload.some(item => item.id === 'resurrect-1'), 'local item must be queued for upload');
  });

  test('Cloud deleted with equal timestamp to local edit -> server authority, cloud delete wins', () => {
    const { auth } = setupMockEnv();

    const localItems = [
      { id: 'eq-del', title: 'Equal Local', updatedAt: '2024-03-01T10:00:00.000Z' }
    ];
    const cloudItems = [
      { id: 'eq-del', title: 'Equal Local', updatedAt: '2024-03-01T10:00:00.000Z', deleted: true }
    ];

    const result = auth.mergeCollections(localItems, cloudItems, {});

    // Cloud soft-delete wins (server authority)
    assert.ok(!result.merged.some(item => item.id === 'eq-del'), 'item must be removed on equal timestamp');
    assert.ok(!result.toUpload.some(item => item.id === 'eq-del'), 'must not upload resurrect on equal timestamp');
  });

  test('Active merged list strips deleted:true and lingering deleted properties', () => {
    const { auth } = setupMockEnv();

    const cloudItems = [
      { id: 'active-1', title: 'Active Row', updatedAt: '2024-05-01T00:00:00.000Z', deleted: false },
      { id: 'del-1', title: 'Deleted Row', updatedAt: '2024-05-01T00:00:00.000Z', deleted: true }
    ];

    const result = auth.mergeCollections([], cloudItems, {});

    assert.equal(result.merged.length, 1);
    assert.equal(result.merged[0].id, 'active-1');
    assert.equal('deleted' in result.merged[0], false, 'deleted flag should not linger in local active list');
  });

  test('syncBidirectional: soft-deletes in cloud and clears tombstones', async () => {
    const { auth, storageMock, tombstonesStore } = setupMockEnv();

    tombstonesStore.mj_tasks = {
      'del-newer': new Date('2024-06-01T12:00:00.000Z').getTime(),
      'del-older': new Date('2024-02-01T12:00:00.000Z').getTime()
    };

    const cloudData = {
      tasks: [
        {
          id: 'del-newer',
          user_id: 'user-1',
          title: 'Title',
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-05-01T00:00:00.000Z',
          deleted: false
        },
        {
          id: 'del-older',
          user_id: 'user-1',
          title: 'Remote Edit Beat Delete',
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-05-15T00:00:00.000Z',
          deleted: false
        }
      ]
    };

    const recordedOps = { updates: [], deletes: [], upserts: [] };

    function createQuery(table) {
      const q = {
        _op: null,
        _updates: null,
        _eqs: [],
        select() { this._op = 'select'; return this; },
        update(u) { this._op = 'update'; this._updates = u; return this; },
        upsert(rows) { recordedOps.upserts.push({ table, rows }); return Promise.resolve({ error: null }); },
        eq(col, val) { this._eqs.push([col, val]); return this; },
        in(_col, ids) { this._ids = ids; return this; },
        then(resolve, reject) {
          if (this._op === 'select') {
            return Promise.resolve({ data: cloudData[table] || [], error: null }).then(resolve, reject);
          }
          if (this._op === 'update') {
            recordedOps.updates.push({ table, updates: this._updates, eqs: this._eqs });
            return Promise.resolve({ error: null }).then(resolve, reject);
          }
          return Promise.resolve({ error: null }).then(resolve, reject);
        }
      };
      return q;
    }

    global.window.SupabaseClient = {
      client: {
        from: createQuery,
        auth: {
          getSession: async () => ({
            data: { session: { user: { id: 'user-1', email: 'user@example.com' } } }
          })
        }
      }
    };

    await auth.init();

    // del-newer was soft-deleted via update({ deleted: true, ... })
    const softDel = recordedOps.updates.find(op =>
      op.table === 'tasks' &&
      op.updates && op.updates.deleted === true &&
      op.eqs.some(([c, v]) => c === 'id' && v === 'del-newer')
    );
    assert.ok(softDel, 'del-newer should have been soft-deleted');

    // del-older was NOT soft-deleted because cloud edit beat local delete
    const notSoftDel = recordedOps.updates.find(op =>
      op.table === 'tasks' &&
      op.updates && op.updates.deleted === true &&
      op.eqs.some(([c, v]) => c === 'id' && v === 'del-older')
    );
    assert.strictEqual(notSoftDel, undefined, 'del-older should not have been soft-deleted');

    // del-older should be kept in local storage
    const tasks = storageMock.getData('mj_tasks');
    assert.ok(tasks.some(t => t.id === 'del-older'), 'del-older must be in local storage');
    assert.ok(!tasks.some(t => t.id === 'del-newer'), 'del-newer must not be in local storage');

    // Both tombstones should be cleared (del-newer on soft-delete success, del-older as superseded)
    assert.strictEqual(tombstonesStore.mj_tasks['del-newer'], undefined);
    assert.strictEqual(tombstonesStore.mj_tasks['del-older'], undefined);
  });

  test('Offline queue: skip upsert when cloud is newer or equal, leave other users ops untouched', async () => {
    const { auth, localStorage } = setupMockEnv();

    const queue = [
      // Another user's op -> must remain in queue untouched
      {
        action: 'update',
        key: 'mj_tasks',
        id: 'task-other-user',
        userId: 'user-2',
        data: { title: 'Other user task', updatedAt: '2024-05-01T00:00:00.000Z' },
        timestamp: 1714521600000
      },
      // Current user's op, but cloud is newer -> must skip upsert and be removed
      {
        action: 'update',
        key: 'mj_tasks',
        id: 'task-stale',
        userId: 'user-1',
        data: { title: 'Local Stale Edit', updatedAt: '2024-04-01T00:00:00.000Z' },
        timestamp: 1711929600000
      },
      // Current user's op, cloud is older -> must upsert and be removed
      {
        action: 'update',
        key: 'mj_tasks',
        id: 'task-fresh',
        userId: 'user-1',
        data: { title: 'Local Fresh Edit', updatedAt: '2024-06-01T00:00:00.000Z' },
        timestamp: 1717200000000
      }
    ];

    localStorage.setItem('mj_pending_offline_sync', JSON.stringify(queue));

    const cloudRows = {
      'task-stale': { id: 'task-stale', updated_at: '2024-04-15T00:00:00.000Z', deleted: false },
      'task-fresh': { id: 'task-fresh', updated_at: '2024-05-01T00:00:00.000Z', deleted: false }
    };

    const upserted = [];

    function from(table) {
      let currentId = null;
      return {
        select() { return this; },
        eq(col, val) {
          if (col === 'id') currentId = val;
          return this;
        },
        upsert(row) {
          upserted.push(row);
          return Promise.resolve({ error: null });
        },
        then(resolve) {
          const row = cloudRows[currentId] ? [cloudRows[currentId]] : [];
          return Promise.resolve({ data: row, error: null }).then(resolve);
        }
      };
    }

    global.window.SupabaseClient = {
      client: {
        from,
        auth: {
          getSession: async () => ({
            data: { session: { user: { id: 'user-1', email: 'user@example.com' } } }
          })
        }
      }
    };

    await auth.init();
    await auth.processPendingOfflineQueue();

    // task-stale skipped; task-fresh upserted
    assert.strictEqual(upserted.length, 1);
    assert.strictEqual(upserted[0].id, 'task-fresh');
    assert.strictEqual(upserted[0].deleted, false);

    // Remaining queue must contain only user-2's op
    const remainingQueue = JSON.parse(localStorage.getItem('mj_pending_offline_sync') || '[]');
    assert.strictEqual(remainingQueue.length, 1);
    assert.strictEqual(remainingQueue[0].id, 'task-other-user');
    assert.strictEqual(remainingQueue[0].userId, 'user-2');
  });

  test('Offline queue: skip soft-delete when cloud updated_at is newer than queue op timestamp', async () => {
    const { auth, localStorage, tombstonesStore } = setupMockEnv();

    tombstonesStore.mj_tasks = {
      'del-stale': 1711929600000, // 2024-04-01
      'del-fresh': 1717200000000  // 2024-06-01
    };

    const queue = [
      {
        action: 'delete',
        key: 'mj_tasks',
        id: 'del-stale',
        userId: 'user-1',
        data: null,
        timestamp: 1711929600000 // 2024-04-01
      },
      {
        action: 'delete',
        key: 'mj_tasks',
        id: 'del-fresh',
        userId: 'user-1',
        data: null,
        timestamp: 1717200000000 // 2024-06-01
      }
    ];

    localStorage.setItem('mj_pending_offline_sync', JSON.stringify(queue));

    // Cloud has updated_at = 2024-05-01 for both rows
    // del-stale op timestamp (2024-04-01) < cloud (2024-05-01) -> skip soft-delete
    // del-fresh op timestamp (2024-06-01) > cloud (2024-05-01) -> perform soft-delete
    const cloudRows = {
      'del-stale': { id: 'del-stale', updated_at: '2024-05-01T00:00:00.000Z', deleted: false },
      'del-fresh': { id: 'del-fresh', updated_at: '2024-05-01T00:00:00.000Z', deleted: false }
    };

    const softDeleted = [];

    function from(table) {
      let currentId = null;
      let updates = null;
      return {
        select() { return this; },
        update(u) { updates = u; return this; },
        eq(col, val) {
          if (col === 'id') currentId = val;
          return this;
        },
        then(resolve) {
          if (updates) {
            softDeleted.push({ id: currentId, updates });
            return Promise.resolve({ error: null }).then(resolve);
          }
          const row = cloudRows[currentId] ? [cloudRows[currentId]] : [];
          return Promise.resolve({ data: row, error: null }).then(resolve);
        }
      };
    }

    global.window.SupabaseClient = {
      client: {
        from,
        auth: {
          getSession: async () => ({
            data: { session: { user: { id: 'user-1', email: 'user@example.com' } } }
          })
        }
      }
    };

    await auth.init();
    await auth.processPendingOfflineQueue();

    // del-stale skipped; del-fresh soft-deleted
    assert.strictEqual(softDeleted.length, 1);
    assert.strictEqual(softDeleted[0].id, 'del-fresh');
    assert.strictEqual(softDeleted[0].updates.deleted, true);

    // Both local tombstones cleared
    assert.strictEqual(tombstonesStore.mj_tasks['del-stale'], undefined);
    assert.strictEqual(tombstonesStore.mj_tasks['del-fresh'], undefined);

    // Queue emptied
    assert.strictEqual(localStorage.getItem('mj_pending_offline_sync'), null);
  });

  test('syncSetData does not delete cloud-only ids (orphan wipe eliminated)', async () => {
    const { auth } = setupMockEnv();

    const upserted = [];
    const deletedOps = [];

    function from(table) {
      return {
        select() { return this; },
        upsert(rows) {
          upserted.push({ table, rows });
          return Promise.resolve({ error: null });
        },
        delete() {
          deletedOps.push({ table });
          return this;
        },
        in() { return this; },
        eq() { return this; },
        then(resolve) {
          return Promise.resolve({ data: [], error: null }).then(resolve);
        }
      };
    }

    global.window.SupabaseClient = {
      client: {
        from,
        auth: {
          getSession: async () => ({
            data: { session: { user: { id: 'user-1', email: 'user@example.com' } } }
          })
        }
      }
    };

    await auth.init();

    // Local only has item-1. Cloud might have item-2 from another device.
    await auth.syncSetData('mj_tasks', [
      { id: 'item-1', title: 'Device A item', updatedAt: '2024-05-01T00:00:00.000Z' }
    ]);

    // Upserted item-1 with deleted = false
    assert.strictEqual(upserted.length, 1);
    assert.strictEqual(upserted[0].rows[0].id, 'item-1');
    assert.strictEqual(upserted[0].rows[0].deleted, false);

    // ZERO delete operations issued!
    assert.strictEqual(deletedOps.length, 0, 'syncSetData must never issue deletions');
  });

  test('syncDelete calls soft-delete update instead of hard delete', async () => {
    const { auth, tombstonesStore } = setupMockEnv();

    tombstonesStore.mj_tasks = { 'target-1': Date.now() };

    const updateOps = [];
    const deleteOps = [];

    function from(table) {
      let updates = null;
      const eqs = [];
      return {
        select() { return this; },
        update(u) { updates = u; return this; },
        delete() { deleteOps.push(table); return this; },
        eq(col, val) { eqs.push([col, val]); return this; },
        then(resolve) {
          if (updates) {
            updateOps.push({ table, updates, eqs });
            return Promise.resolve({ error: null }).then(resolve);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        }
      };
    }

    global.window.SupabaseClient = {
      client: {
        from,
        auth: {
          getSession: async () => ({
            data: { session: { user: { id: 'user-1', email: 'user@example.com' } } }
          })
        }
      }
    };

    await auth.init();
    auth.syncDelete('mj_tasks', 'target-1');

    await new Promise(resolve => setTimeout(resolve, 10));

    // Hard delete was NOT called
    assert.strictEqual(deleteOps.length, 0, 'hard delete should not be called');

    // Soft delete update was called
    assert.strictEqual(updateOps.length, 1);
    assert.strictEqual(updateOps[0].updates.deleted, true);
    assert.ok(updateOps[0].updates.updated_at);
    assert.ok(updateOps[0].eqs.some(([c, v]) => c === 'id' && v === 'target-1'));

    // Local tombstone cleared on success
    assert.strictEqual(tombstonesStore.mj_tasks['target-1'], undefined);
  });

  test('Privacy: source does not console.log item text, title, or content in sync paths', () => {
    const authSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'auth.js'), 'utf8');

    // Extract sync-related functions
    const syncFns = [
      'processPendingOfflineQueue',
      'syncBidirectional',
      'syncAdd',
      'syncUpdate',
      'syncDelete',
      'syncSetData',
      'mergeCollections'
    ];

    for (const fn of syncFns) {
      const fnRegex = new RegExp(`function\\s+${fn}[\\s\\S]*?(?=\\n  (?:function|return|let|const|var|\\/\\/ ----))`);
      const match = authSrc.match(fnRegex);
      assert.ok(match, `Could not find function ${fn} in js/auth.js`);
      const body = match[0];

      // Check all console.log / console.error calls in the body
      const logRegex = /console\.(?:log|error|warn|info)\(([^)]+)\)/g;
      let logMatch;
      while ((logMatch = logRegex.exec(body)) !== null) {
        const logArgs = logMatch[1];
        // Ensure none of the logged arguments evaluate or reference sensitive content fields
        assert.ok(!logArgs.includes('.title'), `Function ${fn} must not log .title: ${logArgs}`);
        assert.ok(!logArgs.includes('.text'), `Function ${fn} must not log .text: ${logArgs}`);
        assert.ok(!logArgs.includes('.content'), `Function ${fn} must not log .content: ${logArgs}`);
        assert.ok(!logArgs.includes('.description'), `Function ${fn} must not log .description: ${logArgs}`);
        assert.ok(!logArgs.includes('.notes'), `Function ${fn} must not log .notes: ${logArgs}`);
        assert.ok(!logArgs.includes('.name'), `Function ${fn} must not log .name: ${logArgs}`);
      }
    }
  });

  test('Service worker cache is bumped to my-journey-v596', () => {
    const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
    assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v596';"), 'sw.js CACHE_NAME must be my-journey-v596');
  });

});
