const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../js/folders.js'), 'utf8');
const key = 'mj_folders';
function harness(value) {
  const data = new Map(value === undefined ? [] : [[key, value]]);
  let writes = 0;
  const notes = [{ folder: 'Work' }, { folder: 'Other' }];
  const window = { MJStorage: { getData: () => notes, setData() {} } };
  vm.runInNewContext(source, { window, console: { warn() {}, error() {} }, localStorage: {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => { writes++; data.set(k, v); }
  } });
  return { folders: window.Folders, notes, raw: () => data.get(key), writes: () => writes };
}

test('Folder defaults still seed absent, malformed or non-array storage', () => {
  for (const v of [undefined, '{bad', '{}']) {
    const h = harness(v);
    assert.deepEqual(Array.from(h.folders.getFolders()), ['Ideas', 'Work', 'Personal']);
    assert.equal(h.writes(), 1);
  }
});

test('Deleting the last folder keeps the empty list and moves only its own notes to General', () => {
  const h = harness('["Work"]');
  h.folders.deleteFolder('Work');
  assert.equal(h.raw(), '[]');
  assert.deepEqual(Array.from(h.folders.getFolders()), []);
  assert.equal(h.writes(), 1);
  assert.deepEqual(h.notes.map(n => n.folder), ['', 'Other']);
  const reloaded = harness(h.raw());
  assert.deepEqual(Array.from(reloaded.folders.getFolders()), []);
  assert.equal(reloaded.writes(), 0);
  reloaded.folders.addFolder('New');
  assert.equal(reloaded.raw(), '["New"]');
});

function createIntegratedHarness(seedLocalStorage, seedIdbCollections) {
  const storageSrc = fs.readFileSync(path.join(__dirname, '../js/storage.js'), 'utf8');
  const lsData = new Map(Object.entries(seedLocalStorage || {}));
  const idbDatabases = new Map();

  if (seedIdbCollections) {
    const stores = new Map();
    const collections = new Map();
    Object.entries(seedIdbCollections).forEach(([k, v]) => {
      collections.set(k, JSON.parse(JSON.stringify(v)));
    });
    stores.set('collections', collections);
    stores.set('meta', new Map());
    stores.set('settings', new Map());
    stores.set('snapshots', new Map());
    idbDatabases.set('MyJourneyDB', { version: 1, stores });
  }

  function makeDb(record) {
    return {
      objectStoreNames: {
        contains: name => record.stores.has(name),
        get length() { return record.stores.size; },
        item: idx => Array.from(record.stores.keys())[idx] || null
      },
      createObjectStore: name => { record.stores.set(name, new Map()); return {}; },
      transaction: storeNames => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        return {
          objectStore: name => {
            if (!names.includes(name) || !record.stores.has(name)) {
              throw new Error('Missing store ' + name);
            }
            const map = record.stores.get(name);
            return {
              put: item => {
                const k = Object.prototype.hasOwnProperty.call(item, 'key') ? item.key : item.id;
                map.set(k, JSON.parse(JSON.stringify(item)));
                const req = {};
                queueMicrotask(() => { if (typeof req.onsuccess === 'function') req.onsuccess(); });
                return req;
              },
              get: k => {
                const req = {};
                queueMicrotask(() => {
                  req.result = map.has(k) ? map.get(k) : undefined;
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                return req;
              },
              getAll: () => {
                const req = {};
                queueMicrotask(() => {
                  req.result = Array.from(map.values()).map(v => JSON.parse(JSON.stringify(v)));
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                return req;
              },
              delete: k => {
                map.delete(k);
                const req = {};
                queueMicrotask(() => { if (typeof req.onsuccess === 'function') req.onsuccess(); });
                return req;
              },
              clear: () => {
                map.clear();
                const req = {};
                queueMicrotask(() => { if (typeof req.onsuccess === 'function') req.onsuccess(); });
                return req;
              }
            };
          }
        };
      }
    };
  }

  const indexedDB = {
    open(name, version) {
      let record = idbDatabases.get(name);
      if (!record) {
        record = { version: 0, stores: new Map() };
        idbDatabases.set(name, record);
      }
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        req.result = makeDb(record);
        if (record.version < version && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: req });
        }
        record.version = version;
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
      return req;
    }
  };

  const localStorage = {
    get length() { return lsData.size; },
    key: i => Array.from(lsData.keys())[i] ?? null,
    getItem: k => (lsData.has(k) ? lsData.get(k) : null),
    setItem: (k, v) => { lsData.set(k, String(v)); },
    removeItem: k => { lsData.delete(k); }
  };

  function boot() {
    class CustomEventStub {
      constructor(type, params) {
        this.type = type;
        this.detail = (params && params.detail) || null;
      }
    }
    const window = {
      localStorage,
      indexedDB,
      navigator: {},
      CustomEvent: CustomEventStub,
      dispatchEvent() {},
      addEventListener() {},
      removeEventListener() {}
    };
    const ctx = {
      window,
      document: { createElement: () => ({ innerHTML: '', content: { querySelectorAll: () => [] } }) },
      localStorage,
      indexedDB,
      navigator: window.navigator,
      CustomEvent: CustomEventStub,
      console: { log() {}, warn() {}, error() {} }
    };
    vm.runInNewContext(storageSrc, ctx);
    vm.runInNewContext(source, ctx);
    return ctx.window;
  }

  function idbFolders() {
    const db = idbDatabases.get('MyJourneyDB');
    const rec = db && db.stores.get('collections') && db.stores.get('collections').get('mj_folders');
    return rec ? rec.data.slice() : null;
  }

  return { boot, lsData, idbFolders };
}

test('Missing mj_folders is not migrated as [] and custom folders (EN + Arabic) persist to IDB across reloads', async () => {
  const h = createIntegratedHarness({}, null);
  const w1 = h.boot();
  await w1.MJStorage.ready();

  // Migration must leave missing mj_folders absent in IDB before Folders seeds defaults.
  assert.equal(h.idbFolders(), null);
  assert.equal(w1.MJStorage.hasData('mj_folders'), false);

  assert.deepEqual(Array.from(w1.Folders.getFolders()), ['Ideas', 'Work', 'Personal']);
  await new Promise(r => setTimeout(r, 15));
  assert.deepEqual(h.idbFolders(), ['Ideas', 'Work', 'Personal']);

  w1.Folders.addFolder('Reading Shelf');
  w1.Folders.addFolder('ملاحظات القراءة');
  await new Promise(r => setTimeout(r, 15));
  assert.deepEqual(h.idbFolders(), ['Ideas', 'Work', 'Personal', 'Reading Shelf', 'ملاحظات القراءة']);
  assert.equal(h.lsData.get('mj_folders'), '["Ideas","Work","Personal","Reading Shelf","ملاحظات القراءة"]');

  // Reload cleanly on same profile (even with stale empty localStorage, IDB hydrates intact).
  const w2 = h.boot();
  await w2.MJStorage.ready();
  assert.deepEqual(Array.from(w2.Folders.getFolders()), ['Ideas', 'Work', 'Personal', 'Reading Shelf', 'ملاحظات القراءة']);
});

test('Intentional empty IDB mj_folders is respected on reload and deleting the last folder persists []', async () => {
  const hEmpty = createIntegratedHarness(
    { mj_folders: '["StaleFolder"]' },
    { mj_folders: { key: 'mj_folders', data: [], updatedAt: '2026-12-20T00:00:00.000Z' } }
  );
  const wEmpty = hEmpty.boot();
  await wEmpty.MJStorage.ready();
  assert.deepEqual(Array.from(wEmpty.Folders.getFolders()), []);
  assert.equal(hEmpty.lsData.get('mj_folders'), '[]');

  const hDeleteLast = createIntegratedHarness({}, null);
  const w1 = hDeleteLast.boot();
  await w1.MJStorage.ready();
  assert.deepEqual(Array.from(w1.Folders.getFolders()), ['Ideas', 'Work', 'Personal']);
  w1.Folders.deleteFolder('Ideas');
  w1.Folders.deleteFolder('Work');
  w1.Folders.deleteFolder('Personal');
  await new Promise(r => setTimeout(r, 15));
  assert.deepEqual(hDeleteLast.idbFolders(), []);
  assert.equal(hDeleteLast.lsData.get('mj_folders'), '[]');

  const w2 = hDeleteLast.boot();
  await w2.MJStorage.ready();
  assert.deepEqual(Array.from(w2.Folders.getFolders()), []);
});

test('Early folder write before IndexedDB ready is preserved instead of overwritten by stale IDB', async () => {
  const h = createIntegratedHarness(
    { mj_folders: '["Ideas","Work"]' },
    { mj_folders: { key: 'mj_folders', data: ['Ideas', 'Work'], updatedAt: '2026-12-20T00:00:00.000Z' } }
  );
  const w1 = h.boot();
  // Write synchronously before MJStorage.ready() resolves
  w1.Folders.addFolder('Early Folder');
  await w1.MJStorage.ready();
  assert.deepEqual(Array.from(w1.Folders.getFolders()), ['Ideas', 'Work', 'Early Folder']);
  assert.deepEqual(h.idbFolders(), ['Ideas', 'Work', 'Early Folder']);
});
