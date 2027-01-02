/** syncSetData must not overwrite newer cloud edits or resurrect cloud deletes. */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function createStorageMock(cloudRowsByTable, opts = {}) {
  const store = new Map();
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
    clear: () => store.clear()
  };
  const documentMock = {
    title: '', getElementById() { return null; }, querySelector() { return null; },
    querySelectorAll() { return []; }, addEventListener() {},
    createElement() { return { className: '', textContent: '', classList: { add() {}, remove() {} }, addEventListener() {} }; }
  };
  global.localStorage = localStorage;
  Object.defineProperty(global, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
  global.document = documentMock;
  const upserted = [];
  const from = (table) => ({
    select() { return this; },
    eq() { return this; },
    in() { return this; },
    upsert(rows) { upserted.push(...rows); return Promise.resolve({ error: null }); },
    then(resolve) {
      const rows = Array.isArray(cloudRowsByTable) ? cloudRowsByTable : (cloudRowsByTable[table] || []);
      return Promise.resolve(opts.selectError ? { data: null, error: { message: 'boom' } } : { data: rows, error: null }).then(resolve);
    }
  });
  return { localStorage, documentMock, upserted, from };
}

function setup(cloudRows, opts = {}) {
  const { localStorage, documentMock, upserted, from } = createStorageMock(cloudRows, opts);
  global.window = {
    localStorage, navigator: { onLine: true }, document: documentMock,
    MJStorage: { getData: () => [], setData() {}, setLocalData() {}, getTombstones: () => ({}) },
    App: { refreshActive() {}, showToast() {} },
    addEventListener() {}, dispatchEvent() {}, confirm() { return true; },
    SupabaseClient: { client: { from, auth: { getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'a@b.c' } } } }) } } }
  };
  if (typeof global.CustomEvent !== 'function') {
    global.CustomEvent = class CustomEvent extends Event { constructor(t, p = {}) { super(t); this.detail = p.detail || null; } };
  }
  delete require.cache[require.resolve('../js/auth.js')];
  require('../js/auth.js');
  return { auth: global.window.Auth, upserted };
}

function setupFullEnv(cloudRowsByTable, opts = {}) {
  const { localStorage, documentMock, upserted, from } = createStorageMock(cloudRowsByTable, opts);
  global.window = {
    localStorage, navigator: { onLine: true }, document: documentMock,
    App: { refreshActive() {}, showToast() {}, navigate() {} },
    Settings: { loadSettings() {}, applySettings() {}, updateStorageDisplay() {} },
    addEventListener() {}, dispatchEvent() {}, confirm() { return true; },
    SupabaseClient: { client: { from, auth: { getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'a@b.c' } } } }) } } }
  };
  if (typeof global.CustomEvent !== 'function') {
    global.CustomEvent = class CustomEvent extends Event { constructor(t, p = {}) { super(t); this.detail = p.detail || null; } };
  }
  delete require.cache[require.resolve('../js/storage.js')];
  delete require.cache[require.resolve('../js/auth.js')];
  delete require.cache[require.resolve('../js/backup.js')];
  require('../js/storage.js');
  require('../js/auth.js');
  if (opts.loadBackup !== false) {
    require('../js/backup.js');
  }
  return {
    localStorage,
    storage: global.window.MJStorage,
    auth: global.window.Auth,
    backup: global.window.Backup,
    upserted
  };
}

describe('syncSetData last-write-wins guard', () => {
  test('stale local copy does not overwrite a newer cloud edit', async () => {
    const { auth, upserted } = setup([{ id: 'a', updated_at: '2026-12-03T10:00:00.000Z', deleted: false }]);
    await auth.init();
    await auth.syncSetData('mj_tasks', [{ id: 'a', title: 'stale', updatedAt: '2026-12-01T10:00:00.000Z' }]);
    assert.equal(upserted.length, 0);
  });

  test('deleted-on-another-device item is not resurrected by an older local copy', async () => {
    const { auth, upserted } = setup([{ id: 'a', updated_at: '2026-12-03T10:00:00.000Z', deleted: true }]);
    await auth.init();
    await auth.syncSetData('mj_braindump', [{ id: 'a', title: 'old note', updatedAt: '2026-12-01T10:00:00.000Z' }]);
    assert.equal(upserted.length, 0);
  });

  test('newer local edit and brand new items are uploaded', async () => {
    const { auth, upserted } = setup([{ id: 'a', updated_at: '2026-12-01T10:00:00.000Z', deleted: false }]);
    await auth.init();
    await auth.syncSetData('mj_tasks', [
      { id: 'a', title: 'edited', updatedAt: '2026-12-02T10:00:00.000Z' },
      { id: 'b', title: 'new', updatedAt: '2026-12-02T10:00:00.000Z' }
    ]);
    assert.deepEqual(upserted.map(r => r.id).sort(), ['a', 'b']);
    assert.ok(upserted.every(r => r.deleted === false));
  });

  test('a locally newer re-creation of a cloud-deleted item is uploaded', async () => {
    const { auth, upserted } = setup([{ id: 'a', updated_at: '2026-12-01T10:00:00.000Z', deleted: true }]);
    await auth.init();
    await auth.syncSetData('mj_tasks', [{ id: 'a', title: 'back', updatedAt: '2026-12-02T10:00:00.000Z' }]);
    assert.equal(upserted.length, 1);
  });

  test('when the cloud lookup fails nothing is uploaded blindly', async () => {
    const { auth, upserted } = setup([], { selectError: true });
    await auth.init();
    await auth.syncSetData('mj_tasks', [{ id: 'a', title: 'x', updatedAt: '2026-12-02T10:00:00.000Z' }]);
    assert.equal(upserted.length, 0);
  });

  test('items lacking updatedAt and createdAt still upload to active cloud rows intentionally', async () => {
    const { auth, upserted } = setup([{ id: 'a', updated_at: '2026-12-03T10:00:00.000Z', deleted: false }]);
    await auth.init();
    await auth.syncSetData('mj_tasks', [{ id: 'a', title: 'legacy item' }]);
    assert.equal(upserted.length, 1);
    assert.equal(upserted[0].id, 'a');

    const authSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'auth.js'), 'utf8');
    assert.match(authSrc, /Intentional:[\s\S]{0,160}if\s*\(\s*!localTime\s*\)\s*return true;/i);
  });

  test('restore from backup stamps updatedAt while keeping createdAt so restored items upload over newer cloud copy', async () => {
    const cloudRowsByTable = { tasks: [], braindump: [] };
    const { storage, auth, backup, upserted } = setupFullEnv(cloudRowsByTable);
    await auth.init();
    upserted.length = 0;

    // Cloud has newer edits and a soft-deleted note
    cloudRowsByTable.tasks = [
      { id: 't-old', title: 'Cloud newer task', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-12-03T10:00:00.000Z', deleted: false }
    ];
    cloudRowsByTable.braindump = [
      { id: 'b-old', title: 'Cloud deleted note', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-12-03T10:00:00.000Z', deleted: true }
    ];

    const backupPayload = {
      version: 2,
      data: {
        mj_tasks: [
          { id: 't-old', title: 'Restored task', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' }
        ],
        mj_braindump: [
          { id: 'b-old', title: 'Restored note', createdAt: '2026-02-01T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' }
        ]
      }
    };

    backup.restoreFromJSON(backupPayload, 'overwrite', false);
    await new Promise(resolve => setTimeout(resolve, 15));

    const restoredTask = storage.getData('mj_tasks')[0];
    const restoredNote = storage.getData('mj_braindump')[0];
    assert.equal(restoredTask.createdAt, '2026-01-01T00:00:00.000Z');
    assert.equal(restoredNote.createdAt, '2026-02-01T00:00:00.000Z');
    assert.ok(Date.parse(restoredTask.updatedAt) > Date.parse('2026-12-03T10:00:00.000Z'));
    assert.ok(Date.parse(restoredNote.updatedAt) > Date.parse('2026-12-03T10:00:00.000Z'));

    // Explicitly re-run syncSetData / filterStaleUploads check on restored data
    upserted.length = 0;
    await auth.syncSetData('mj_tasks', storage.getData('mj_tasks'));
    await auth.syncSetData('mj_braindump', storage.getData('mj_braindump'));
    assert.deepEqual(upserted.map(r => r.id).sort(), ['b-old', 't-old']);
    assert.ok(upserted.every(r => r.deleted === false));

    // Safety snapshot undo restore path also stamps updatedAt and passes upload filter
    localStorage.setItem('mj_pre_restore_snapshot', JSON.stringify({
      timestamp: '2026-12-01T09:00:00.000Z',
      keys: {
        mj_tasks: [
          { id: 't-old', title: 'Snapshot task', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-11-30T10:00:00.000Z' }
        ]
      }
    }));
    upserted.length = 0;
    assert.equal(backup.restoreSafetySnapshot(), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    const snapTask = storage.getData('mj_tasks')[0];
    assert.equal(snapTask.createdAt, '2026-01-01T00:00:00.000Z');
    assert.ok(Date.parse(snapTask.updatedAt) > Date.parse('2026-12-03T10:00:00.000Z'));
    assert.ok(upserted.some(r => r.id === 't-old'));

    // Merge mode restore also stamps incoming item and uploads over newer cloud copy
    upserted.length = 0;
    cloudRowsByTable.tasks.push({
      id: 't-merge',
      title: 'Cloud newer t-merge',
      created_at: '2026-01-05T00:00:00.000Z',
      updated_at: '2026-12-03T10:00:00.000Z',
      deleted: false
    });
    backup.restoreFromJSON({
      version: 2,
      data: {
        mj_tasks: [
          { id: 't-merge', title: 'Restored merge task', createdAt: '2026-01-05T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' }
        ]
      }
    }, 'merge', false);
    await new Promise(resolve => setTimeout(resolve, 15));
    const mergedTask = storage.getData('mj_tasks').find(t => t.id === 't-merge');
    assert.equal(mergedTask.createdAt, '2026-01-05T00:00:00.000Z');
    assert.ok(Date.parse(mergedTask.updatedAt) > Date.parse('2026-12-03T10:00:00.000Z'));
    assert.ok(upserted.some(r => r.id === 't-merge'));
  });

  test('import path stamps updatedAt while keeping createdAt so imported items upload over newer cloud copy', async () => {
    const cloudRowsByTable = { tasks: [], braindump: [] };
    const { storage, auth, upserted } = setupFullEnv(cloudRowsByTable, { loadBackup: false });
    await auth.init();
    upserted.length = 0;

    cloudRowsByTable.tasks = [
      { id: 'imp-1', title: 'Cloud newer', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-12-03T10:00:00.000Z', deleted: false }
    ];
    cloudRowsByTable.braindump = [
      { id: 'imp-2', title: 'Cloud deleted', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-12-03T10:00:00.000Z', deleted: true }
    ];

    const importPayload = JSON.stringify({
      data: {
        mj_tasks: [
          { id: 'imp-1', title: 'Imported old task', createdAt: '2026-01-10T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' }
        ],
        mj_braindump: [
          { id: 'imp-2', title: 'Imported old note', createdAt: '2026-01-15T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' }
        ]
      }
    });

    const ok = storage.importAll(importPayload, { mode: 'overwrite' });
    assert.equal(ok, true);
    await new Promise(resolve => setTimeout(resolve, 15));

    const importedTask = storage.getData('mj_tasks')[0];
    const importedNote = storage.getData('mj_braindump')[0];
    assert.equal(importedTask.createdAt, '2026-01-10T00:00:00.000Z');
    assert.equal(importedNote.createdAt, '2026-01-15T00:00:00.000Z');
    assert.ok(Date.parse(importedTask.updatedAt) > Date.parse('2026-12-03T10:00:00.000Z'));
    assert.ok(Date.parse(importedNote.updatedAt) > Date.parse('2026-12-03T10:00:00.000Z'));

    upserted.length = 0;
    await auth.syncSetData('mj_tasks', storage.getData('mj_tasks'));
    await auth.syncSetData('mj_braindump', storage.getData('mj_braindump'));
    assert.deepEqual(upserted.map(r => r.id).sort(), ['imp-1', 'imp-2']);

    // Also verify merge mode import stamps incoming item and uploads it
    upserted.length = 0;
    const mergeImport = JSON.stringify({
      data: {
        mj_tasks: [
          { id: 'imp-3', title: 'Imported merge task', createdAt: '2026-01-20T00:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' }
        ]
      }
    });
    cloudRowsByTable.tasks.push({
      id: 'imp-3',
      title: 'Cloud newer imp-3',
      created_at: '2026-01-20T00:00:00.000Z',
      updated_at: '2026-12-03T10:00:00.000Z',
      deleted: false
    });
    assert.equal(storage.importAll(mergeImport, { mode: 'merge' }), true);
    await new Promise(resolve => setTimeout(resolve, 15));
    const mergedTask = storage.getData('mj_tasks').find(t => t.id === 'imp-3');
    assert.equal(mergedTask.createdAt, '2026-01-20T00:00:00.000Z');
    assert.ok(Date.parse(mergedTask.updatedAt) > Date.parse('2026-12-03T10:00:00.000Z'));
    assert.ok(upserted.some(r => r.id === 'imp-3'));
  });

  test('merge-mode restore keeps newer local item unchanged and does not re-stamp updatedAt', async () => {
    const cloudRowsByTable = { tasks: [], braindump: [] };
    const { storage, auth, backup } = setupFullEnv(cloudRowsByTable);
    await auth.init();

    const localTask = {
      id: 't-keep',
      title: 'Newer local edit',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-12-04T10:00:00.000Z'
    };
    storage.setLocalData('mj_tasks', [localTask]);

    backup.restoreFromJSON({
      version: 2,
      data: {
        mj_tasks: [
          {
            id: 't-keep',
            title: 'Older backup copy',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-12-01T10:00:00.000Z'
          }
        ]
      }
    }, 'merge', false);

    const tasks = storage.getData('mj_tasks');
    assert.equal(tasks.length, 1);
    assert.deepEqual(tasks[0], localTask);
    assert.equal(tasks[0].title, 'Newer local edit');
    assert.equal(tasks[0].updatedAt, '2026-12-04T10:00:00.000Z');
  });
});
