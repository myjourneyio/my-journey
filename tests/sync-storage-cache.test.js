/**
 * Bidirectional sync must publish the merged collection through Storage
 * (memory cache, IndexedDB, localStorage) and re-render the active module.
 * Last-write-wins and tombstones stay as they are. setLocalData must not
 * echo the merge back to the cloud.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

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
    }
  };
}

function createFakeIndexedDB() {
  const databases = new Map();

  function makeDb(record) {
    return {
      objectStoreNames: {
        contains(name) {
          return record.stores.has(name);
        }
      },
      createObjectStore(name) {
        record.stores.set(name, new Map());
        return {};
      },
      transaction(storeNames) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        return {
          objectStore(name) {
            if (!names.includes(name) || !record.stores.has(name)) {
              throw new Error('Missing object store ' + name);
            }
            const map = record.stores.get(name);
            return {
              put(item) {
                const key = Object.prototype.hasOwnProperty.call(item, 'key') ? item.key : item.id;
                map.set(key, JSON.parse(JSON.stringify(item)));
                const req = {};
                queueMicrotask(() => {
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                return req;
              },
              get(key) {
                const req = {};
                queueMicrotask(() => {
                  req.result = map.has(key) ? map.get(key) : undefined;
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                return req;
              },
              getAll() {
                const req = {};
                queueMicrotask(() => {
                  req.result = Array.from(map.values());
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                return req;
              },
              delete(key) {
                map.delete(key);
                const req = {};
                queueMicrotask(() => {
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                return req;
              },
              clear() {
                map.clear();
                const req = {};
                queueMicrotask(() => {
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                return req;
              }
            };
          }
        };
      }
    };
  }

  return {
    api: {
      open(name, version) {
        let record = databases.get(name);
        if (!record) {
          record = { version: 0, stores: new Map() };
          databases.set(name, record);
        }
        const req = {
          result: null,
          error: null,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null
        };
        queueMicrotask(() => {
          try {
            req.result = makeDb(record);
            if (record.version < version && typeof req.onupgradeneeded === 'function') {
              req.onupgradeneeded({ target: req });
            }
            record.version = version;
            if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
          } catch (err) {
            req.error = err;
            if (typeof req.onerror === 'function') req.onerror({ target: req });
          }
        });
        return req;
      }
    },
    read(dbName, storeName, key) {
      const record = databases.get(dbName);
      if (!record || !record.stores.has(storeName)) return null;
      return record.stores.get(storeName).get(key) || null;
    }
  };
}

function idsOf(items) {
  return (items || []).map(item => item && item.id).filter(Boolean).sort();
}

test('sync merge updates Storage cache, IndexedDB, and the active module', async () => {
  const localStorage = createLocalStorage();
  const idb = createFakeIndexedDB();
  let queryAllCount = 0;
  const rendered = [];

  const documentMock = {
    title: '',
    getElementById() { return null; },
    querySelector(sel) {
      if (sel === '.section.active') return { id: 'section-tasks' };
      return null;
    },
    querySelectorAll() {
      queryAllCount += 1;
      return [];
    },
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
  global.window = {
    localStorage,
    navigator: navigatorMock,
    document: documentMock,
    indexedDB: idb.api,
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

  require('../js/storage.js');
  await global.window.MJStorage.ready();

  const localOnly = {
    id: 'local-only',
    title: 'Local only',
    createdAt: '2024-04-01T00:00:00.000Z',
    updatedAt: '2024-04-01T00:00:00.000Z'
  };
  const sharedLocal = {
    id: 'shared',
    title: 'Local older',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-02-01T00:00:00.000Z'
  };
  const localNewer = {
    id: 'local-newer',
    title: 'Local newer',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-08-01T00:00:00.000Z'
  };
  global.window.MJStorage.setLocalData('mj_tasks', [localOnly, sharedLocal, localNewer]);
  localStorage.setItem('mj_deleted_ids', JSON.stringify({
    mj_tasks: { 'deleted-local': 1714521600000 }
  }));

  const cloud = {
    tasks: [
      {
        id: 'remote-1',
        user_id: 'user-1',
        title: 'Remote task',
        created_at: '2024-06-01T00:00:00.000Z',
        updated_at: '2024-06-01T00:00:00.000Z',
        description: '',
        tags: [],
        due_date: null,
        status: 'todo',
        priority: 'medium',
        category: ''
      },
      {
        id: 'shared',
        user_id: 'user-1',
        title: 'Cloud newer',
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-05-01T00:00:00.000Z',
        description: '',
        tags: [],
        due_date: null,
        status: 'todo',
        priority: 'medium',
        category: ''
      },
      {
        id: 'local-newer',
        user_id: 'user-1',
        title: 'Cloud older',
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-01-02T00:00:00.000Z',
        description: '',
        tags: [],
        due_date: null,
        status: 'todo',
        priority: 'medium',
        category: ''
      },
      {
        id: 'deleted-local',
        user_id: 'user-1',
        title: 'Deleted on this device',
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-03-01T00:00:00.000Z',
        description: '',
        tags: [],
        due_date: null,
        status: 'todo',
        priority: 'medium',
        category: ''
      }
    ]
  };

  const ops = { upserts: [], deletes: [] };

  function from(table) {
    const query = {
      _op: null,
      _ids: null,
      _eqs: [],
      select() { this._op = 'select'; return this; },
      delete() { this._op = 'delete'; return this; },
      insert() { this._op = 'insert'; return this; },
      update(updates) { this._op = 'update'; this._updates = updates; return this; },
      in(_col, ids) { this._ids = ids; return this; },
      eq(col, val) { this._eqs.push([col, val]); return this; },
      upsert(rows) {
        ops.upserts.push({ table, ids: rows.map(row => row.id) });
        return Promise.resolve({ error: null });
      },
      then(resolve, reject) {
        if (this._op === 'select') {
          return Promise.resolve({ data: cloud[table] || [], error: null }).then(resolve, reject);
        }
        if (this._op === 'delete') {
          const ids = this._ids || this._eqs.filter(([col]) => col === 'id').map(([, val]) => val);
          ops.deletes.push({ table, ids });
          return Promise.resolve({ error: null }).then(resolve, reject);
        }
        if (this._op === 'update') {
          const ids = this._ids || this._eqs.filter(([col]) => col === 'id').map(([, val]) => val);
          if (this._updates && this._updates.deleted) {
            ops.deletes.push({ table, ids, soft: true });
          }
          return Promise.resolve({ error: null }).then(resolve, reject);
        }
        return Promise.resolve({ error: null }).then(resolve, reject);
      }
    };
    return query;
  }

  require('../js/app.js');
  global.window.App.init = function() {};
  global.window.Tasks = { render() { rendered.push('tasks'); } };
  global.window.BrainDump = {
    render() { rendered.push('braindump'); },
    openForm() { rendered.push('openForm'); }
  };

  require('../js/auth.js');
  global.window.SupabaseClient = {
    client: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'user-1', email: 'person@example.com' } } }
        }),
        signOut: async () => {}
      },
      from
    }
  };

  await global.window.Auth.init();
  assert.ok(global.window.Auth.getUser(), 'expected a signed-in user');

  const tasks = global.window.MJStorage.getData('mj_tasks');
  assert.deepEqual(idsOf(tasks), ['local-newer', 'local-only', 'remote-1', 'shared']);

  const byId = Object.fromEntries(tasks.map(item => [item.id, item]));
  assert.equal(byId.shared.title, 'Cloud newer');
  assert.equal(byId['local-newer'].title, 'Local newer');
  assert.equal(byId['remote-1'].title, 'Remote task');
  assert.equal(byId['deleted-local'], undefined);

  const mirrored = JSON.parse(localStorage.getItem('mj_tasks'));
  assert.deepEqual(idsOf(mirrored), idsOf(tasks));

  const idbRecord = idb.read('MyJourneyDB', 'collections', 'mj_tasks');
  assert.ok(idbRecord && Array.isArray(idbRecord.data));
  assert.deepEqual(idsOf(idbRecord.data), idsOf(tasks));

  const taskUploads = ops.upserts.filter(op => op.table === 'tasks');
  assert.deepEqual(taskUploads.map(op => op.ids.slice().sort()), [['local-newer', 'local-only']]);
  assert.ok(ops.deletes.some(op => op.table === 'tasks' && op.ids.includes('deleted-local')));
  assert.equal(global.window.MJStorage.getTombstones('mj_tasks')['deleted-local'], undefined);

  assert.deepEqual(rendered, ['tasks']);
  assert.equal(queryAllCount, 0);

  const upsertsAfterMerge = ops.upserts.length;
  global.window.MJStorage.setLocalData('mj_tasks', global.window.MJStorage.getData('mj_tasks'));
  assert.equal(ops.upserts.length, upsertsAfterMerge);

  global.window.MJStorage.updateItem('mj_tasks', 'local-only', { title: 'Edited local' });
  await new Promise(resolve => setTimeout(resolve, 0));
  const afterSave = global.window.MJStorage.getData('mj_tasks');
  assert.ok(afterSave.some(item => item.id === 'remote-1'));
  assert.ok(afterSave.some(item => item.id === 'local-only' && item.title === 'Edited local'));
  assert.ok(ops.upserts.length > upsertsAfterMerge);
  assert.equal(ops.deletes.some(op => op.ids.includes('remote-1')), false);

  navigatorMock.onLine = false;
  const offline = await global.window.Auth.syncBidirectional();
  assert.equal(offline.success, false);
  assert.ok(global.window.MJStorage.getData('mj_tasks').some(item => item.id === 'remote-1'));
});
