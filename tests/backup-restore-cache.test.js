/**
 * Test suite for JSON backup restore and safety snapshot undo.
 * Verifies that restoreFromJSON and restoreSafetySnapshot write collection
 * keys via Storage.setData so that in-memory cache, IndexedDB, and localStorage
 * mirror stay consistent and do not revert on reload.
 */

const { test } = require('node:test');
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
          set oncomplete(done) { queueMicrotask(done); },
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

function setupTestEnvironment() {
  const localStorage = createLocalStorage();
  const idb = createFakeIndexedDB();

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
  global.window = {
    localStorage,
    navigator: navigatorMock,
    document: documentMock,
    indexedDB: idb.api,
    addEventListener() {},
    dispatchEvent() {},
    confirm() { return true; },
    App: {
      showToast() {},
      navigate() {}
    },
    Settings: {
      loadSettings() {},
      applySettings() {},
      updateStorageDisplay() {}
    }
  };

  if (typeof global.CustomEvent !== 'function') {
    global.CustomEvent = class CustomEvent extends Event {
      constructor(type, params = {}) {
        super(type);
        this.detail = params.detail || null;
      }
    };
  }

  delete require.cache[require.resolve('../js/storage.js')];
  delete require.cache[require.resolve('../js/backup.js')];

  require('../js/storage.js');
  require('../js/backup.js');

  return { localStorage, idb, Storage: global.window.MJStorage, Backup: global.window.Backup };
}

test('A single undated Journal Markdown export and import preserve the empty date', async () => {
  const { Backup, Storage } = setupTestEnvironment();
  const source = { id: 'undated-entry', title: 'Undated memory', createdAt: '2027-01-21T12:00:00Z', content: 'Body', mood: 'okay', tags: ['daily'] };
  Storage.setData('mj_journal', [source]);
  let blob;
  let filename;
  const createURL = URL.createObjectURL;
  const revokeURL = URL.revokeObjectURL;
  URL.createObjectURL = value => { blob = value; return 'blob:journal-test'; };
  URL.revokeObjectURL = () => {};
  document.createElement = () => ({ click() { filename = this.download; } });
  document.body = { appendChild() {}, removeChild() {} };
  try {
    Backup.exportSingleJournalMarkdown(source.id);
    assert.equal(filename, 'undated_memory.md');
    const markdown = await blob.text();
    assert.match(markdown, /^date: ""$/m);
    const inspected = Backup.inspectFile(markdown, filename);
    assert.equal(inspected.isJournal, true);
    assert.equal(inspected.frontmatter.date, '');
    assert.equal(Backup.importMarkdown(inspected, 'journal'), true);
    assert.deepEqual(Storage.getItem('mj_journal', source.id), source);
    const restored = Storage.getData('mj_journal').find(entry => entry.id !== source.id);
    assert.equal(restored.date, '');
    assert.deepEqual(restored.tags, ['daily']);
    const missingField = Backup.inspectFile('# No date field\n\nBody', 'external.md');
    Backup.importMarkdown(missingField, 'journal');
    assert.equal(Storage.getData('mj_journal').find(entry => entry.title === 'No date field').date, Storage.getLocalDateStr());
  } finally {
    URL.createObjectURL = createURL;
    URL.revokeObjectURL = revokeURL;
  }
});

test('Bulk Journal Markdown exports leave dates empty and keep same-title vault entries separate', async () => {
  const { Backup, Storage } = setupTestEnvironment();
  const JSZip = require('../vendor/jszip.min.js');
  const oldZip = global.JSZip;
  global.JSZip = window.JSZip = JSZip;
  const source = [
    { id: 'first', title: 'Undated memory', createdAt: '2027-01-21T12:00:00Z', content: 'First body' },
    { id: 'second', title: 'Undated memory', date: null, createdAt: '2027-01-22T12:00:00Z', content: 'Second body' },
    { id: 'third', title: 'Dated memory', date: '2027-03-14', content: 'Dated body' }
  ];
  Storage.setData('mj_journal', source);
  let blob;
  const createURL = URL.createObjectURL;
  const revokeURL = URL.revokeObjectURL;
  URL.createObjectURL = value => { blob = value; return 'blob:journal-test'; };
  URL.revokeObjectURL = () => {};
  document.createElement = () => ({ click() {} });
  document.body = { appendChild() {}, removeChild() {} };
  try {
    Backup.exportUnifiedMarkdown();
    const unified = await blob.text();
    assert.deepEqual(unified.split('\n').filter(line => line.includes('Undated memory')), ['### Undated memory', '### Undated memory']);
    assert.match(unified, /^### 2027-03-14 - Dated memory$/m);
    await Backup.exportMarkdownVaultZip();
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const first = await zip.file('Journal/undated_memory.md').async('string');
    const second = await zip.file('Journal/undated_memory_2.md').async('string');
    const dated = await zip.file('Journal/2027-03-14_dated_memory.md').async('string');
    assert.match(first, /^date: ""$/m);
    assert.match(first, /First body/);
    assert.match(second, /^date: ""$/m);
    assert.match(second, /Second body/);
    assert.match(dated, /^date: "2027-03-14"$/m);
    assert.deepEqual(Storage.getData('mj_journal'), source);
  } finally {
    URL.createObjectURL = createURL;
    URL.revokeObjectURL = revokeURL;
    if (oldZip === undefined) delete global.JSZip;
    else global.JSZip = oldZip;
  }
});

test('Journal Markdown import refreshes only the active Journal without navigating it again', () => {
  const { Backup, Storage } = setupTestEnvironment();
  const calls = [];
  let section = 'journal';
  document.querySelector = selector => selector === '.section.active' ? { id: `section-${section}` } : null;
  window.App.refreshActive = () => calls.push('refresh');
  window.App.navigate = id => calls.push(`navigate:${id}`);
  const markdown = title => Backup.inspectFile(`---\ntitle: "${title}"\nmood: "okay"\n---\nEntry text`, 'entry.md');
  assert.equal(Backup.importMarkdown(markdown('Imported into visible Journal'), 'journal'), true);
  assert.deepEqual(calls, ['refresh']);
  assert.equal(Storage.getData('mj_journal').length, 1);
  section = 'dashboard';
  assert.equal(Backup.importMarkdown(markdown('Imported off section'), 'journal'), true);
  assert.deepEqual(calls, ['refresh', 'navigate:dashboard']);
  section = 'journal';
  assert.equal(Backup.importMarkdown(markdown('Imported as a note'), 'braindump'), true);
  assert.deepEqual(calls, ['refresh', 'navigate:dashboard', 'navigate:journal']);
  assert.equal(Storage.getData('mj_braindump').length, 1);
});

test('Markdown import hands confirmation to App and consumes its pending file only once', () => {
  const { Backup, Storage } = setupTestEnvironment();
  const events = {};
  const opened = [];
  let active = false;
  const dialog = { querySelector() { return null; }, classList: { contains: () => active } };
  const buttons = Object.fromEntries(['btn-import-as-note', 'btn-import-as-journal'].map(id => [id, {
    addEventListener(kind, handler) { events[id] = handler; }
  }]));
  document.getElementById = id => id === 'modal-import-markdown' ? dialog : buttons[id] || null;
  window.App.openModal = id => { opened.push(id); active = true; };
  window.App.closeModal = id => { opened.push(`close:${id}`); active = false; Backup.discardMarkdownImport(); };
  const oldReader = global.FileReader;
  global.FileReader = class { readAsText(file) { this.onload({ target: { result: file.text } }); } };
  try {
    Backup.init();
    Backup.handleFileSelected({ name: 'cancelled.md', text: '# Cancelled\n\nBody' });
    assert.deepEqual(opened, ['modal-import-markdown']);
    Backup.discardMarkdownImport();
    events['btn-import-as-journal']();
    assert.equal(Storage.getData('mj_journal').length, 0);
    Backup.handleFileSelected({ name: 'kept.md', text: '# Kept\n\nBody' });
    events['btn-import-as-journal']();
    events['btn-import-as-journal']();
    assert.deepEqual(opened, ['modal-import-markdown', 'modal-import-markdown', 'close:modal-import-markdown']);
    assert.deepEqual(Storage.getData('mj_journal').map(item => item.title), ['Kept']);
  } finally {
    if (oldReader === undefined) delete global.FileReader;
    else global.FileReader = oldReader;
  }
});

test('unsupported backup versions cannot reach restore or replace undo data', async () => {
  const { Backup, Storage, localStorage } = setupTestEnvironment();
  await Storage.ready();
  const keys = Object.keys(Backup.getBackupData().data);
  const saved = Object.fromEntries(keys.map(key => [key, [{ id: key }]]));
  keys.forEach(key => Storage.setData(key, saved[key]));
  const undo = JSON.stringify({ keys: { mj_tasks: [{ id: 'prior' }] } });
  localStorage.setItem('mj_pre_restore_snapshot', undo);
  const snapshots = await Storage.listSnapshots();
  const data = { mj_tasks: [{ id: 'incoming' }] };
  for (const version of [0, 1, 3, 999, '2', '2.1.0', null, false, [2], {}]) {
    const payload = { version, data };
    const json = JSON.stringify(payload);
    assert.equal(Backup.inspectFile(json, 'input.json').valid, false);
    for (const mode of ['merge', 'overwrite']) {
      assert.equal(Backup.restoreFromJSON(payload, mode), false);
      assert.equal(Storage.importAll(json, { mode }), false);
      window.Backup = null;
      try {
        assert.equal(Storage.importAll(json, { mode }), false);
      } finally {
        window.Backup = Backup;
      }
      assert.deepEqual(Backup.getBackupData().data, saved);
      assert.equal(localStorage.getItem('mj_pre_restore_snapshot'), undo);
      assert.deepEqual(await Storage.listSnapshots(), snapshots);
      assert.equal(localStorage.getItem('starterSeeded'), null);
      assert.equal(localStorage.getItem('mj_last_restore'), null);
    }
  }
  for (const payload of [{ version: 2, data }, { version: '2.0.0', data }, { data }, data]) {
    assert.equal(Backup.inspectFile(JSON.stringify(payload), 'input.json').valid, true);
  }
  const envelope = { format: 'my-journey-encrypted-backup', version: 1 };
  assert.equal(Backup.inspectFile(JSON.stringify(envelope), 'input.mjenc').type, 'encrypted');
  envelope.version = 2;
  assert.equal(Backup.restoreFromJSON(envelope, 'overwrite'), false);
  assert.equal(localStorage.getItem('mj_pre_restore_snapshot'), undo);
  assert.deepEqual(Backup.getBackupData().data, saved);
  assert.equal(Backup.inspectFile(JSON.stringify(envelope), 'input.mjenc').valid, false);
});

test('plain JSON preview dismisses through App and consumes the current backup only once', async () => {
  const { Backup, Storage } = setupTestEnvironment();
  const events = {};
  const opened = [];
  const refreshes = [];
  let active = false;
  const dialog = { querySelector() { return null; }, classList: { contains: () => active } };
  const backupButton = { addEventListener(kind, handler) { events.confirm = handler; } };
  document.getElementById = id => ({
    'modal-restore-inspect': dialog,
    'btn-confirm-restore': backupButton,
    'restore-create-snapshot': { checked: true }
  })[id] || null;
  window.App.openModal = id => { opened.push(id); active = true; };
  window.App.closeModal = id => { opened.push(`close:${id}`); active = false; Backup.discardRestoreInspection(); };
  const oldReader = global.FileReader;
  global.FileReader = class { readAsText(file) { this.onload({ target: { result: file.text } }); } };
  window.App.refreshActive = () => refreshes.push('refresh:journal');
  window.App.navigate = id => refreshes.push(`navigate:${id}`);
  document.querySelector = selector => selector === '.section.active' ? { id: 'section-journal' } : null;
  const open = id => Backup.handleFileSelected({ name: `${id}.json`, text: JSON.stringify({ mj_journal: [{ id, title: id }] }) });
  try {
    Backup.init();
    open('cancelled');
    Backup.discardRestoreInspection();
    events.confirm();
    assert.equal(Storage.getData('mj_journal').length, 0);
    assert.equal(localStorage.getItem('mj_pre_restore_snapshot'), null);
    open('kept');
    await Promise.all([events.confirm(), events.confirm()]);
    assert.deepEqual(opened, ['modal-restore-inspect', 'modal-restore-inspect', 'close:modal-restore-inspect']);
    assert.deepEqual(Storage.getData('mj_journal').map(item => item.id), ['kept']);
    assert.deepEqual(JSON.parse(localStorage.getItem('mj_pre_restore_snapshot')).keys.mj_journal, []);
    assert.deepEqual(refreshes, ['refresh:journal']);
    Backup.restoreFromJSON({ mj_journal: [{ id: 'programmatic' }] }, 'merge', false);
    assert.deepEqual(refreshes, ['refresh:journal', 'navigate:journal']);
  } finally {
    if (oldReader === undefined) delete global.FileReader;
    else global.FileReader = oldReader;
  }
});

test('each plain JSON inspection resets only the restore controls to safe defaults', () => {
  const { Backup } = setupTestEnvironment();
  const merge = { checked: false };
  const snapshot = { checked: false };
  const controls = { 'input[name="restore-mode"][value="merge"]': merge, '#restore-create-snapshot': snapshot };
  document.getElementById = id => id === 'modal-restore-inspect' ? { querySelector: sel => controls[sel] || null } : null;
  window.App.openModal = () => {
    assert.equal(merge.checked, true);
    assert.equal(snapshot.checked, true);
  };
  const oldReader = global.FileReader;
  global.FileReader = class { readAsText(file) { this.onload({ target: { result: file.text } }); } };
  try {
    for (const name of ['first.json', 'second.json']) {
      Backup.handleFileSelected({ name, text: JSON.stringify({ mj_journal: [{ id: name }] }) });
      merge.checked = false;
      snapshot.checked = false;
      Backup.discardRestoreInspection();
      assert.equal(merge.checked, false);
      assert.equal(snapshot.checked, false);
    }
  } finally {
    if (oldReader === undefined) delete global.FileReader;
    else global.FileReader = oldReader;
  }
});

test('restoreFromJSON and restoreSafetySnapshot source no longer do raw localStorage.setItem for KEYS', () => {
  const backupSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'backup.js'), 'utf8');

  // Find restoreSafetySnapshot function body
  const snapFnStart = backupSrc.indexOf('function restoreSafetySnapshot()');
  assert.ok(snapFnStart !== -1, 'restoreSafetySnapshot function must exist');
  const snapFnEnd = backupSrc.indexOf('function inspectFile(', snapFnStart);
  assert.ok(snapFnEnd > snapFnStart);
  const snapFnBody = backupSrc.slice(snapFnStart, snapFnEnd);

  // Assert it does not call localStorage.setItem(key, ...)
  assert.equal(
    snapFnBody.includes('localStorage.setItem(key,'),
    false,
    'restoreSafetySnapshot must not write KEYS collections with raw localStorage.setItem'
  );
  assert.ok(
    snapFnBody.includes('MJStorage.setData(key,'),
    'restoreSafetySnapshot must write KEYS collections via MJStorage.setData'
  );

  // Find restoreFromJSON function body
  const restoreFnStart = backupSrc.indexOf('function restoreFromJSON(');
  assert.ok(restoreFnStart !== -1, 'restoreFromJSON function must exist');
  const restoreFnEnd = backupSrc.indexOf('function importMarkdown(', restoreFnStart);
  assert.ok(restoreFnEnd > restoreFnStart);
  const restoreFnBody = backupSrc.slice(restoreFnStart, restoreFnEnd);

  // Assert it does not call localStorage.setItem(key, ...)
  assert.equal(
    restoreFnBody.includes('localStorage.setItem(key,'),
    false,
    'restoreFromJSON must not write KEYS collections with raw localStorage.setItem'
  );
  assert.ok(
    restoreFnBody.includes('MJStorage.setData(key,'),
    'restoreFromJSON must write KEYS collections via MJStorage.setData'
  );
});

test('after restoreFromJSON overwrite, Storage.getData(key) equals the restored list immediately', async () => {
  const { Storage, Backup, idb, localStorage } = setupTestEnvironment();
  await Storage.ready();

  const preImportItem = {
    id: 'note-pre-1',
    title: 'Pre-existing Note',
    content: 'Initial text before restore',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
  Storage.setData('mj_braindump', [preImportItem]);

  // Verify initial state
  const initialData = Storage.getData('mj_braindump');
  assert.equal(initialData.length, 1);
  assert.equal(initialData[0].id, 'note-pre-1');

  // Restored data
  const restoredItem = {
    id: 'note-restored-1',
    title: 'Restored Note',
    content: 'Imported from backup archive',
    createdAt: '2026-02-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z'
  };

  const backupPayload = {
    version: '2.0.0',
    data: {
      mj_braindump: [restoredItem]
    }
  };

  // Perform overwrite restore
  const result = Backup.restoreFromJSON(backupPayload, 'overwrite', false);
  assert.equal(result.success, true);
  assert.equal(result.count, 1);

  // Storage.getData must immediately reflect the restored item, not the stale cache
  const afterData = Storage.getData('mj_braindump');
  assert.equal(afterData.length, 1);
  assert.equal(afterData[0].id, 'note-restored-1');
  assert.equal(afterData[0].title, 'Restored Note');

  // localStorage mirror must also be updated
  const lsData = JSON.parse(localStorage.getItem('mj_braindump'));
  assert.equal(lsData.length, 1);
  assert.equal(lsData[0].id, 'note-restored-1');

  // IndexedDB must also be updated
  await new Promise(r => setTimeout(r, 10));
  const idbRecord = idb.read('MyJourneyDB', 'collections', 'mj_braindump');
  assert.ok(idbRecord && Array.isArray(idbRecord.data));
  assert.equal(idbRecord.data[0].id, 'note-restored-1');
});

test('simulate IDB wins on init: stale cache bug vs fixed Storage.setData path', async () => {
  const { Storage, Backup, idb, localStorage } = setupTestEnvironment();
  await Storage.ready();

  const originalTask = {
    id: 'task-orig-1',
    title: 'Original Task in IndexedDB',
    status: 'todo',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
  Storage.setData('mj_tasks', [originalTask]);
  await new Promise(r => setTimeout(r, 10));

  // Verify IDB has original task
  const idbBefore = idb.read('MyJourneyDB', 'collections', 'mj_tasks');
  assert.equal(idbBefore.data[0].id, 'task-orig-1');

  const incomingTask = {
    id: 'task-imported-1',
    title: 'Imported Task from File',
    status: 'done',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z'
  };

  // Perform restore with fixed path
  Backup.restoreFromJSON({ data: { mj_tasks: [incomingTask] } }, 'overwrite', false);

  // In-memory cache is updated immediately
  const tasksNow = Storage.getData('mj_tasks');
  assert.equal(tasksNow.length, 1);
  assert.equal(tasksNow[0].id, 'task-imported-1');

  // Wait for IDB async write
  await new Promise(r => setTimeout(r, 10));

  // IndexedDB has the restored task
  const idbAfter = idb.read('MyJourneyDB', 'collections', 'mj_tasks');
  assert.equal(idbAfter.data.length, 1);
  assert.equal(idbAfter.data[0].id, 'task-imported-1');

  // Simulate page reload / Storage.init():
  // Re-initializing Storage from IndexedDB must rehydrate the restored task, not revert to original
  await Storage.init();
  const tasksAfterInit = Storage.getData('mj_tasks');
  assert.equal(tasksAfterInit.length, 1);
  assert.equal(tasksAfterInit[0].id, 'task-imported-1');
});

test('undo path: restoreSafetySnapshot updates Storage.getData back to snapshot lists', async () => {
  const { Storage, Backup, idb } = setupTestEnvironment();
  await Storage.ready();

  const initialGoal = {
    id: 'goal-snap-1',
    title: 'Initial Safety Goal',
    category: 'Personal',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
  Storage.setData('mj_goals', [initialGoal]);

  // Create safety snapshot before import
  const snapCreated = Backup.createSafetySnapshot();
  assert.equal(snapCreated, true);

  // Now overwrite with new data
  const newGoal = {
    id: 'goal-new-2',
    title: 'Overwritten Goal',
    category: 'Career',
    createdAt: '2026-02-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z'
  };
  Backup.restoreFromJSON({ data: { mj_goals: [newGoal] } }, 'overwrite', false);

  // Verify state is overwritten
  assert.equal(Storage.getData('mj_goals')[0].id, 'goal-new-2');

  // Trigger Undo via restoreSafetySnapshot
  const undoResult = Backup.restoreSafetySnapshot();
  assert.equal(undoResult, true);

  // Storage.getData must revert to initial snapshot state
  const revertedGoals = Storage.getData('mj_goals');
  assert.equal(revertedGoals.length, 1);
  assert.equal(revertedGoals[0].id, 'goal-snap-1');
  assert.equal(revertedGoals[0].title, 'Initial Safety Goal');

  // IndexedDB must also reflect reverted state
  await new Promise(r => setTimeout(r, 10));
  const idbReverted = idb.read('MyJourneyDB', 'collections', 'mj_goals');
  assert.equal(idbReverted.data[0].id, 'goal-snap-1');
});

test('Storage.importAll delegates to Backup.restoreFromJSON and updates Storage cache', async () => {
  const { Storage, idb } = setupTestEnvironment();
  await Storage.ready();

  const journalEntry = {
    id: 'journal-import-1',
    title: 'Imported Journal Entry',
    date: '2026-04-01',
    content: 'Reflective thoughts',
    createdAt: '2026-04-01T00:00:00.000Z',
    updatedAt: '2026-04-01T00:00:00.000Z'
  };

  const jsonStr = JSON.stringify({
    data: {
      mj_journal: [journalEntry]
    }
  });

  Storage.importAll(jsonStr, { mode: 'overwrite' });

  // Storage cache must have the entry
  const journalData = Storage.getData('mj_journal');
  assert.equal(journalData.length, 1);
  assert.equal(journalData[0].id, 'journal-import-1');

  // IndexedDB must have the entry
  await new Promise(r => setTimeout(r, 10));
  const idbRecord = idb.read('MyJourneyDB', 'collections', 'mj_journal');
  assert.equal(idbRecord.data[0].id, 'journal-import-1');
});


test('overwrite restore fully replaces local data: missing collections in backup are cleared', async () => {
  const { Storage, Backup, idb, localStorage } = setupTestEnvironment();
  await Storage.ready();

  const preBraindump = {
    id: 'note-pre-1',
    title: 'Pre-existing Note',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  const preTask = {
    id: 'task-pre-1',
    title: 'Pre-existing Task',
    status: 'todo',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  const preGoal = {
    id: 'goal-pre-1',
    title: 'Pre-existing Goal',
    createdAt: '2026-01-01T00:00:00.000Z'
  };

  Storage.setData('mj_braindump', [preBraindump]);
  Storage.setData('mj_tasks', [preTask]);
  Storage.setData('mj_goals', [preGoal]);
  await new Promise(r => setTimeout(r, 10));

  assert.equal(Storage.getData('mj_braindump').length, 1);
  assert.equal(Storage.getData('mj_tasks').length, 1);
  assert.equal(Storage.getData('mj_goals').length, 1);

  const incomingBraindump = {
    id: 'note-new-1',
    title: 'Restored Note',
    createdAt: '2026-05-01T00:00:00.000Z'
  };

  // Backup payload contains ONLY mj_braindump; mj_tasks and mj_goals are absent
  const backupPayload = {
    version: '2.0.0',
    data: {
      mj_braindump: [incomingBraindump]
    }
  };

  const beforeRestore = Date.now();
  const res = Backup.restoreFromJSON(backupPayload, 'overwrite', false);
  assert.equal(res.success, true);
  assert.equal(res.count, 1);

  const checkRestoredNote = (list) => {
    assert.equal(list.length, 1);
    assert.equal(list[0].id, incomingBraindump.id);
    assert.equal(list[0].title, incomingBraindump.title);
    assert.equal(list[0].createdAt, incomingBraindump.createdAt);
    assert.ok(Date.parse(list[0].updatedAt) >= beforeRestore, 'restored item updatedAt must be stamped to current time');
  };

  // In-memory cache must reflect full replacement: braindump is incoming, missing collections become []
  checkRestoredNote(Storage.getData('mj_braindump'));
  assert.deepEqual(Storage.getData('mj_tasks'), []);
  assert.deepEqual(Storage.getData('mj_goals'), []);

  // localStorage mirror must also be cleared for missing collections
  checkRestoredNote(JSON.parse(localStorage.getItem('mj_braindump')));
  assert.deepEqual(JSON.parse(localStorage.getItem('mj_tasks')), []);
  assert.deepEqual(JSON.parse(localStorage.getItem('mj_goals')), []);

  // IndexedDB records must be updated
  await new Promise(r => setTimeout(r, 10));
  const idbTasks = idb.read('MyJourneyDB', 'collections', 'mj_tasks');
  assert.deepEqual(idbTasks.data, []);
  const idbGoals = idb.read('MyJourneyDB', 'collections', 'mj_goals');
  assert.deepEqual(idbGoals.data, []);

  // Simulate reload / Storage.init(): rehydration from IDB must still keep missing collections cleared
  await Storage.init();
  assert.deepEqual(Storage.getData('mj_tasks'), []);
  assert.deepEqual(Storage.getData('mj_goals'), []);
  checkRestoredNote(Storage.getData('mj_braindump'));
});

test('merge restore preserves existing data when collections are missing in backup', async () => {
  const { Storage, Backup } = setupTestEnvironment();
  await Storage.ready();

  const existingTask = {
    id: 'task-keep-1',
    title: 'Keep this task',
    status: 'todo',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  Storage.setData('mj_tasks', [existingTask]);
  await new Promise(r => setTimeout(r, 10));

  const incomingNote = {
    id: 'note-merge-1',
    title: 'New note from merge',
    createdAt: '2026-06-01T00:00:00.000Z'
  };

  // Backup missing mj_tasks
  const backupPayload = {
    version: '2.0.0',
    data: {
      mj_braindump: [incomingNote]
    }
  };

  const beforeMerge = Date.now();
  const res = Backup.restoreFromJSON(backupPayload, 'merge', false);
  assert.equal(res.success, true);

  // mj_tasks must NOT be cleared by merge
  assert.deepEqual(Storage.getData('mj_tasks'), [existingTask]);
  // mj_braindump has incoming note with createdAt intact and updatedAt stamped
  const mergedBraindump = Storage.getData('mj_braindump');
  assert.equal(mergedBraindump.length, 1);
  assert.equal(mergedBraindump[0].id, incomingNote.id);
  assert.equal(mergedBraindump[0].title, incomingNote.title);
  assert.equal(mergedBraindump[0].createdAt, incomingNote.createdAt);
  assert.ok(Date.parse(mergedBraindump[0].updatedAt) >= beforeMerge);
});

test('overwrite restore creates safety snapshot that can undo full replacement including cleared collections', async () => {
  const { Storage, Backup } = setupTestEnvironment();
  await Storage.ready();

  const originalBraindump = {
    id: 'note-undo-orig',
    title: 'Original Braindump',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  const originalTask = {
    id: 'task-undo-orig',
    title: 'Original Task',
    status: 'todo',
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  Storage.setData('mj_braindump', [originalBraindump]);
  Storage.setData('mj_tasks', [originalTask]);

  // Overwrite restore with default saveSnapshot = true
  const incomingNote = {
    id: 'note-undo-incoming',
    title: 'Overwritten Braindump',
    createdAt: '2026-07-01T00:00:00.000Z'
  };
  Backup.restoreFromJSON({ data: { mj_braindump: [incomingNote] } }, 'overwrite', true);

  // Verify overwritten state: tasks cleared, braindump replaced
  assert.deepEqual(Storage.getData('mj_tasks'), []);
  const overwrittenNotes = Storage.getData('mj_braindump');
  assert.equal(overwrittenNotes.length, 1);
  assert.equal(overwrittenNotes[0].id, incomingNote.id);
  assert.equal(overwrittenNotes[0].createdAt, incomingNote.createdAt);

  // Undo via restoreSafetySnapshot
  const beforeUndo = Date.now();
  const undoResult = Backup.restoreSafetySnapshot();
  assert.equal(undoResult, true);

  // Both braindump and tasks must be restored to original state with updatedAt stamped
  const revertedTasks = Storage.getData('mj_tasks');
  assert.equal(revertedTasks.length, 1);
  assert.equal(revertedTasks[0].id, originalTask.id);
  assert.equal(revertedTasks[0].createdAt, originalTask.createdAt);
  assert.ok(Date.parse(revertedTasks[0].updatedAt) >= beforeUndo);

  const revertedNotes = Storage.getData('mj_braindump');
  assert.equal(revertedNotes.length, 1);
  assert.equal(revertedNotes[0].id, originalBraindump.id);
  assert.equal(revertedNotes[0].createdAt, originalBraindump.createdAt);
  assert.ok(Date.parse(revertedNotes[0].updatedAt) >= beforeUndo);
});

test('Storage.restoreSnapshot stamps updatedAt while preserving createdAt', async () => {
  const { Storage } = setupTestEnvironment();
  await Storage.ready();

  Storage.setData('mj_tasks', [{
    id: 'snap-task-1',
    title: 'Snapshot Task',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z'
  }]);
  const snap = await Storage.saveSnapshot('Older snapshot');
  Storage.setData('mj_tasks', []);

  const beforeRestore = Date.now();
  const ok = await Storage.restoreSnapshot(snap.id);
  assert.equal(ok, true);

  const restored = Storage.getData('mj_tasks');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].id, 'snap-task-1');
  assert.equal(restored[0].createdAt, '2026-01-01T00:00:00.000Z');
  assert.ok(Date.parse(restored[0].updatedAt) >= beforeRestore);
});

const PLANTED_SECRETS = {
  mj_security_settings: JSON.stringify({ hashedPin: 'planted_hash_9f8e7d6c', pinEnabled: true }),
  mj_ai_settings: JSON.stringify({ mode: 'byok', provider: 'openai', apiKey: 'sk-planted-secret-api-key-12345' }),
  mj_pin_device_salt: 'planted_device_salt_abc',
  mj_pin_lockout_until: '1999999999999',
  mj_pin_failed_attempts: '4',
  mj_pin_lock_notice_seen: '1',
  mj_ai_remote_consent: 'true',
  mj_user_entitlement: JSON.stringify({ plan: 'plus', source: 'planted' }),
  mj_pending_offline_sync: JSON.stringify([{ op: 'planted_sync' }]),
  mj_notified_reminders: JSON.stringify({ planted: true }),
  mj_search_cache: JSON.stringify({ planted: true }),
  mj_ai_cache: JSON.stringify({ planted: true }),
  app_pin_hash: 'planted_legacy_app_pin_hash',
  'sb-nikgaqbtuahtncbujgsn-auth-token': JSON.stringify({ access_token: 'sb_planted_access_token', refresh_token: 'sb_planted_refresh_token' }),
  'supabase.auth.token': 'planted_legacy_sb_token'
};

function seedDeviceWithSecretsAndSafeSettings(localStorage) {
  localStorage.setItem('mj_theme', 'dark');
  localStorage.setItem('mj_ui_settings', JSON.stringify({ compactCards: true }));
  localStorage.setItem('mj_note_settings', JSON.stringify({ fontSize: 'large' }));
  localStorage.setItem('mj_notification_settings', JSON.stringify({ enabled: true }));
  localStorage.setItem('mj_accessibility_settings', JSON.stringify({ reducedMotion: true }));
  localStorage.setItem('mj_locale', 'ar');
  localStorage.setItem('mj_language', 'ar');
  localStorage.setItem('mj_plugins_config', JSON.stringify({ weatherEnabled: true }));
  localStorage.setItem('mj_display_name', 'Sam');
  localStorage.setItem('mj_onboarding_complete', '1');
  localStorage.setItem('mj_onboarding_done', 'true');
  localStorage.setItem('mj_onboarding_focus_mode', 'custom');
  localStorage.setItem('mj_onboarding_focus', JSON.stringify(['notes', 'tasks']));
  for (const [k, v] of Object.entries(PLANTED_SECRETS)) {
    localStorage.setItem(k, v);
  }
}

function assertNoSecretsInPayload(serialized, parsedObj, label) {
  assert.equal(serialized.includes('planted_hash_9f8e7d6c'), false, `${label}: must omit planted hashedPin`);
  assert.equal(serialized.includes('sk-planted-secret-api-key-12345'), false, `${label}: must omit planted apiKey`);
  assert.equal(serialized.includes('planted_device_salt_abc'), false, `${label}: must omit planted device salt`);
  assert.equal(serialized.includes('planted_legacy_app_pin_hash'), false, `${label}: must omit app_pin_* value`);
  assert.equal(serialized.includes('sb_planted_access_token'), false, `${label}: must omit Supabase access token`);
  assert.equal(serialized.includes('sb_planted_refresh_token'), false, `${label}: must omit Supabase refresh token`);
  assert.equal(serialized.includes('planted_legacy_sb_token'), false, `${label}: must omit legacy Supabase token`);

  const nested = parsedObj.settings || parsedObj.keys || {};
  for (const deniedKey of Object.keys(PLANTED_SECRETS)) {
    assert.equal(Object.prototype.hasOwnProperty.call(nested, deniedKey), false, `${label}: nested settings must omit ${deniedKey}`);
    assert.equal(Object.prototype.hasOwnProperty.call(parsedObj, deniedKey), false, `${label}: top-level must omit ${deniedKey}`);
  }
}

test('getBackupData, exportJSON, and Storage.exportAll (with & without Backup) omit all denied keys and secret values', async () => {
  const { Storage, Backup, localStorage } = setupTestEnvironment();
  await Storage.ready();
  seedDeviceWithSecretsAndSafeSettings(localStorage);

  // 1. Backup.getBackupData()
  const backupData = Backup.getBackupData();
  assertNoSecretsInPayload(JSON.stringify(backupData), backupData, 'Backup.getBackupData');
  assert.equal(backupData.settings.mj_theme, 'dark');
  assert.equal(backupData.mj_theme, 'dark');
  assert.equal(backupData.settings.mj_locale, 'ar');
  assert.equal(backupData.settings.mj_language, 'ar');
  assert.equal(backupData.mj_locale, 'ar');
  assert.equal(backupData.mj_language, 'ar');
  assert.equal(backupData.settings.mj_plugins_config, JSON.stringify({ weatherEnabled: true }));
  assert.equal(backupData.settings.mj_display_name, 'Sam');
  assert.equal(backupData.settings.mj_onboarding_complete, '1');

  // 2. Backup.exportJSON() captured via Blob / createObjectURL
  let capturedJsonText = '';
  const origBlob = global.Blob;
  const origUrl = global.URL;
  const origDocBody = global.document.body;
  const origCreateEl = global.document.createElement;
  global.Blob = class MockBlob {
    constructor(parts) {
      capturedJsonText = parts.join('');
    }
  };
  global.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} };
  global.document.body = { appendChild() {}, removeChild() {} };
  global.document.createElement = () => ({ href: '', download: '', click() {} });
  try {
    Backup.exportJSON();
  } finally {
    global.Blob = origBlob;
    global.URL = origUrl;
    global.document.body = origDocBody;
    global.document.createElement = origCreateEl;
  }
  const parsedExportJson = JSON.parse(capturedJsonText);
  assertNoSecretsInPayload(capturedJsonText, parsedExportJson, 'Backup.exportJSON');
  assert.equal(parsedExportJson.settings.mj_theme, 'dark');

  // 3. Storage.exportAll() delegating to Backup
  const exportAllViaBackup = Storage.exportAll();
  assertNoSecretsInPayload(exportAllViaBackup, JSON.parse(exportAllViaBackup), 'Storage.exportAll via Backup');

  // 4. Storage.exportAll() standalone fallback when Backup is not loaded
  delete global.window.Backup;
  const exportAllStandalone = Storage.exportAll();
  const parsedStandalone = JSON.parse(exportAllStandalone);
  assertNoSecretsInPayload(exportAllStandalone, parsedStandalone, 'Storage.exportAll fallback');
  assert.equal(parsedStandalone.settings.mj_theme, 'dark');
  assert.equal(parsedStandalone.mj_theme, 'dark');
});

test('saveSnapshot and createSafetySnapshot do not write PIN hashes, salts, API keys, or session tokens', async () => {
  const { Storage, Backup, idb, localStorage } = setupTestEnvironment();
  await Storage.ready();
  seedDeviceWithSecretsAndSafeSettings(localStorage);

  const idbSnap = await Storage.saveSnapshot('Manual test snapshot');
  assertNoSecretsInPayload(JSON.stringify(idbSnap), idbSnap, 'Storage.saveSnapshot');
  assert.equal(idbSnap.settings.mj_theme, 'dark');
  assert.equal(idbSnap.settings.mj_locale, 'ar');
  assert.equal(idbSnap.settings.mj_language, 'ar');

  const ok = Backup.createSafetySnapshot();
  assert.equal(ok, true);

  // Check localStorage pre-restore safety snapshot
  const lsSnapRaw = localStorage.getItem('mj_pre_restore_snapshot');
  assert.ok(lsSnapRaw);
  const lsSnap = JSON.parse(lsSnapRaw);
  assertNoSecretsInPayload(lsSnapRaw, lsSnap, 'mj_pre_restore_snapshot');
  assert.equal(lsSnap.keys.mj_theme, 'dark');
  assert.equal(lsSnap.keys.mj_locale, 'ar');
  assert.equal(lsSnap.keys.mj_language, 'ar');

  // Flush microtask for Backup -> Storage.saveSnapshot IndexedDB write and inspect all IndexedDB snapshots
  await new Promise(resolve => setTimeout(resolve, 10));
  const allIdbSnaps = await Storage.listSnapshots();
  assert.ok(allIdbSnaps.length >= 2);
  for (const s of allIdbSnaps) {
    assertNoSecretsInPayload(JSON.stringify(s), s, 'IndexedDB snapshot');
  }
  assert.equal(Boolean(idb), true);
});

test('Restoring backups or snapshots containing secrets leaves existing PIN hash, salt, lockout, API key, and tokens intact', async () => {
  const { Storage, Backup, localStorage } = setupTestEnvironment();
  await Storage.ready();

  // Seed current device secrets (must remain untouched after every restore path)
  const DEVICE_SEC = JSON.stringify({ hashedPin: 'current_device_pin_hash_keep', pinEnabled: true });
  const DEVICE_AI = JSON.stringify({ mode: 'byok', provider: 'openai', apiKey: 'sk-current-device-key-keep' });
  const DEVICE_SALT = 'current_device_salt_keep';
  const DEVICE_LOCKOUT = '1777777777777';
  const DEVICE_ATTEMPTS = '2';
  const DEVICE_APP_PIN = 'current_legacy_app_pin_keep';
  const DEVICE_SB = JSON.stringify({ access_token: 'current_sb_access_keep' });
  const DEVICE_ENTITLEMENT = JSON.stringify({ plan: 'free', source: 'server' });

  localStorage.setItem('mj_theme', 'light');
  localStorage.setItem('mj_locale', 'en');
  localStorage.setItem('mj_language', 'en');
  localStorage.setItem('mj_security_settings', DEVICE_SEC);
  localStorage.setItem('mj_ai_settings', DEVICE_AI);
  localStorage.setItem('mj_pin_device_salt', DEVICE_SALT);
  localStorage.setItem('mj_pin_lockout_until', DEVICE_LOCKOUT);
  localStorage.setItem('mj_pin_failed_attempts', DEVICE_ATTEMPTS);
  localStorage.setItem('mj_user_entitlement', DEVICE_ENTITLEMENT);
  localStorage.setItem('app_pin_hash', DEVICE_APP_PIN);
  localStorage.setItem('sb-nikgaqbtuahtncbujgsn-auth-token', DEVICE_SB);

  const assertDeviceSecretsIntact = (stage) => {
    assert.equal(localStorage.getItem('mj_security_settings'), DEVICE_SEC, `${stage}: mj_security_settings must not be overwritten`);
    assert.equal(localStorage.getItem('mj_ai_settings'), DEVICE_AI, `${stage}: mj_ai_settings must not be overwritten`);
    assert.equal(localStorage.getItem('mj_pin_device_salt'), DEVICE_SALT, `${stage}: mj_pin_device_salt must not be overwritten`);
    assert.equal(localStorage.getItem('mj_pin_lockout_until'), DEVICE_LOCKOUT, `${stage}: lockout must not be overwritten`);
    assert.equal(localStorage.getItem('mj_pin_failed_attempts'), DEVICE_ATTEMPTS, `${stage}: failed attempts must not be overwritten`);
    assert.equal(localStorage.getItem('mj_user_entitlement'), DEVICE_ENTITLEMENT, `${stage}: mj_user_entitlement must not be overwritten`);
    assert.equal(localStorage.getItem('app_pin_hash'), DEVICE_APP_PIN, `${stage}: app_pin_hash must not be overwritten`);
    assert.equal(localStorage.getItem('sb-nikgaqbtuahtncbujgsn-auth-token'), DEVICE_SB, `${stage}: sb token must not be overwritten`);
  };

  const incomingMaliciousBackup = {
    version: 2,
    data: { mj_tasks: [{ id: 't-safe', title: 'Safe task', createdAt: '2026-01-01T00:00:00.000Z' }] },
    settings: {
      mj_theme: 'dark',
      mj_locale: 'ar',
      mj_language: 'ar',
      mj_display_name: 'Nadia',
      mj_onboarding_complete: '1',
      mj_onboarding_done: 'true',
      mj_onboarding_focus_mode: 'custom',
      mj_onboarding_focus: JSON.stringify(['journal']),
      mj_plugins_config: JSON.stringify({ weatherEnabled: true }),
      mj_security_settings: PLANTED_SECRETS.mj_security_settings,
      mj_ai_settings: PLANTED_SECRETS.mj_ai_settings,
      mj_pin_device_salt: PLANTED_SECRETS.mj_pin_device_salt,
      mj_pin_lockout_until: PLANTED_SECRETS.mj_pin_lockout_until,
      mj_pin_failed_attempts: PLANTED_SECRETS.mj_pin_failed_attempts,
      mj_pin_lock_notice_seen: PLANTED_SECRETS.mj_pin_lock_notice_seen,
      mj_user_entitlement: PLANTED_SECRETS.mj_user_entitlement,
      app_pin_hash: PLANTED_SECRETS.app_pin_hash,
      'sb-nikgaqbtuahtncbujgsn-auth-token': PLANTED_SECRETS['sb-nikgaqbtuahtncbujgsn-auth-token']
    },
    mj_security_settings: PLANTED_SECRETS.mj_security_settings,
    mj_ai_settings: PLANTED_SECRETS.mj_ai_settings,
    mj_pin_device_salt: PLANTED_SECRETS.mj_pin_device_salt,
    mj_user_entitlement: PLANTED_SECRETS.mj_user_entitlement,
    'sb-nikgaqbtuahtncbujgsn-auth-token': PLANTED_SECRETS['sb-nikgaqbtuahtncbujgsn-auth-token']
  };

  // 1. Backup.restoreFromJSON ignores denied keys at nested & top levels while applying locale/safe prefs
  const r1 = Backup.restoreFromJSON(incomingMaliciousBackup, 'overwrite', false);
  assert.equal(r1.success, true);
  assert.equal(localStorage.getItem('mj_theme'), 'dark', 'Allowlisted safe setting should restore');
  assert.equal(localStorage.getItem('mj_locale'), 'ar', 'mj_locale should restore');
  assert.equal(localStorage.getItem('mj_language'), 'ar', 'mj_language should restore');
  assert.equal(localStorage.getItem('mj_display_name'), 'Nadia', 'mj_display_name should restore');
  assert.equal(localStorage.getItem('mj_plugins_config'), JSON.stringify({ weatherEnabled: true }));
  assertDeviceSecretsIntact('Backup.restoreFromJSON');

  // 2. Backup.restoreSafetySnapshot ignores denied keys even if present in legacy snapshot, restores locale
  localStorage.setItem('mj_theme', 'light');
  localStorage.setItem('mj_locale', 'en');
  localStorage.setItem('mj_language', 'en');
  localStorage.setItem('mj_pre_restore_snapshot', JSON.stringify({
    timestamp: '2026-01-01T00:00:00.000Z',
    keys: {
      mj_tasks: [],
      mj_theme: 'system',
      mj_locale: 'ar',
      mj_language: 'ar',
      mj_security_settings: PLANTED_SECRETS.mj_security_settings,
      mj_ai_settings: PLANTED_SECRETS.mj_ai_settings,
      mj_pin_device_salt: PLANTED_SECRETS.mj_pin_device_salt,
      mj_user_entitlement: PLANTED_SECRETS.mj_user_entitlement,
      'sb-nikgaqbtuahtncbujgsn-auth-token': PLANTED_SECRETS['sb-nikgaqbtuahtncbujgsn-auth-token']
    }
  }));
  const r2 = Backup.restoreSafetySnapshot();
  assert.equal(r2, true);
  assert.equal(localStorage.getItem('mj_theme'), 'system');
  assert.equal(localStorage.getItem('mj_locale'), 'ar');
  assert.equal(localStorage.getItem('mj_language'), 'ar');
  assertDeviceSecretsIntact('Backup.restoreSafetySnapshot');

  // 3. Storage.restoreSnapshot ignores denied keys in pre-existing IndexedDB snapshots and restores locale
  localStorage.setItem('mj_locale', 'en');
  localStorage.setItem('mj_language', 'en');
  const fakeDbReq = global.window.indexedDB.open('MyJourneyDB', 1);
  const fakeDb = await new Promise((resolve) => {
    fakeDbReq.onsuccess = (e) => resolve(e.target.result);
  });
  await new Promise((resolve) => {
    const putReq = fakeDb.transaction(['snapshots'], 'readwrite').objectStore('snapshots').put({
      id: 'snap_legacy_with_secrets',
      name: 'Legacy snapshot',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: { mj_tasks: [{ id: 't-snap', title: 'From snap' }] },
      settings: {
        mj_theme: 'light',
        mj_locale: 'ar',
        mj_language: 'ar',
        mj_security_settings: PLANTED_SECRETS.mj_security_settings,
        mj_ai_settings: PLANTED_SECRETS.mj_ai_settings,
        mj_pin_device_salt: PLANTED_SECRETS.mj_pin_device_salt,
        mj_user_entitlement: PLANTED_SECRETS.mj_user_entitlement,
        app_pin_hash: PLANTED_SECRETS.app_pin_hash
      }
    });
    putReq.onsuccess = resolve;
  });
  const r3 = await Storage.restoreSnapshot('snap_legacy_with_secrets');
  assert.equal(r3, true);
  assert.equal(localStorage.getItem('mj_theme'), 'light');
  assert.equal(localStorage.getItem('mj_locale'), 'ar');
  assert.equal(localStorage.getItem('mj_language'), 'ar');
  assertDeviceSecretsIntact('Storage.restoreSnapshot');

  // 4. Storage.importAll standalone fallback without Backup applies locale (even top-level legacy) and ignores denied keys
  delete global.window.Backup;
  localStorage.setItem('mj_locale', 'en');
  localStorage.setItem('mj_language', 'en');
  const legacyTopLevelBackup = {
    version: 2,
    data: { mj_tasks: [{ id: 't-top', title: 'Top-level settings test' }] },
    mj_theme: 'dark',
    mj_locale: 'ar',
    mj_language: 'ar',
    mj_security_settings: PLANTED_SECRETS.mj_security_settings,
    mj_ai_settings: PLANTED_SECRETS.mj_ai_settings,
    mj_pin_device_salt: PLANTED_SECRETS.mj_pin_device_salt,
    mj_user_entitlement: PLANTED_SECRETS.mj_user_entitlement
  };
  const r4 = Storage.importAll(JSON.stringify(legacyTopLevelBackup), { mode: 'overwrite' });
  assert.equal(r4, true);
  assert.equal(localStorage.getItem('mj_theme'), 'dark');
  assert.equal(localStorage.getItem('mj_locale'), 'ar');
  assert.equal(localStorage.getItem('mj_language'), 'ar');
  assertDeviceSecretsIntact('Storage.importAll fallback');
});

test('Allowlist matches identical fallback list in backup.js and does not match isBackupDeniedKey', async () => {
  const { Storage } = setupTestEnvironment();
  await Storage.ready();
  const backupSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'backup.js'), 'utf8');
  const match = backupSrc.match(/const\s+FALLBACK_SETTINGS_KEYS\s*=\s*Object\.freeze\((\[[\s\S]*?\])\)/);
  assert.ok(match, 'FALLBACK_SETTINGS_KEYS must be defined in js/backup.js');
  const fallbackList = Function(`"use strict"; return (${match[1]});`)();
  assert.deepEqual([...Storage.BACKUP_SETTINGS_ALLOWLIST], fallbackList);
  for (const allowedKey of Storage.BACKUP_SETTINGS_ALLOWLIST) {
    assert.equal(Storage.isBackupDeniedKey(allowedKey), false, `${allowedKey} must never match isBackupDeniedKey`);
    assert.equal(Storage.isBackupSettingAllowed(allowedKey), true, `${allowedKey} must be allowed`);
  }
  assert.ok(Storage.BACKUP_SETTINGS_ALLOWLIST.includes('mj_locale'));
  assert.ok(Storage.BACKUP_SETTINGS_ALLOWLIST.includes('mj_language'));
  assert.equal(Storage.isBackupDeniedKey('mj_user_entitlement'), true);
});

test('Zero emojis across storage.js, backup.js, and backup-restore-cache.test.js', () => {
  const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of ['js/storage.js', 'js/backup.js', 'tests/backup-restore-cache.test.js']) {
    const content = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.equal(emojiRegex.test(content), false, `${rel} must contain zero emojis`);
  }
});

test('a refused restore keeps the safety snapshot and reports it', () => {
  const { Backup, localStorage } = setupTestEnvironment();
  const toasts = [];
  global.window.App.showToast = (m, kind) => toasts.push({ m, kind });

  localStorage.setItem('mj_pre_restore_snapshot', JSON.stringify({
    keys: { mj_braindump: [{ id: 'n1', title: 'Only copy', content: 'text' }] }
  }));

  const realState = global.window.MJStorage.writeState;
  const realPending = global.window.MJStorage.pendingWrite;
  global.window.MJStorage.writeState = () => ({ failing: true, quota: false, count: 1 });
  global.window.MJStorage.pendingWrite = () => null;
  let ok;
  try {
    ok = Backup.restoreSafetySnapshot();
  } finally {
    global.window.MJStorage.writeState = realState;
    global.window.MJStorage.pendingWrite = realPending;
  }

  assert.equal(ok, false, 'the restore is reported as not done');
  assert.ok(localStorage.getItem('mj_pre_restore_snapshot'), 'the safety snapshot is kept');
  assert.ok(toasts.some(t => t.kind === 'error'), 'the failure is reported');
  assert.ok(!toasts.some(t => t.kind === 'success'), 'no reverted message');
});

test('a restore that lands clears the snapshot and says so', () => {
  const { Backup, localStorage } = setupTestEnvironment();
  const toasts = [];
  global.window.App.showToast = (m, kind) => toasts.push({ m, kind });

  localStorage.setItem('mj_pre_restore_snapshot', JSON.stringify({
    keys: { mj_braindump: [{ id: 'n2', title: 'Back again', content: 'text' }] }
  }));

  const ok = Backup.restoreSafetySnapshot();

  assert.equal(ok, true);
  assert.equal(localStorage.getItem('mj_pre_restore_snapshot'), null, 'the snapshot is cleared');
  assert.ok(toasts.some(t => t.kind === 'success'));
});

test('a merge restore counts only the rows it actually applied', async () => {
  const { Storage, Backup } = setupTestEnvironment();
  await Storage.ready();
  Storage.setData('mj_braindump', [
    { id: 'n1', title: 'Local wins', content: 'kept', updatedAt: '2027-05-01T00:00:00.000Z' }
  ]);

  const parsed = {
    version: 2,
    data: {
      mj_braindump: [
        { id: 'n1', title: 'Stale backup row', content: 'loses', updatedAt: '2026-01-01T00:00:00.000Z' },
        { title: 'Row without an id' },
        { id: 'n2', title: 'New row', content: 'applied', updatedAt: '2027-06-01T00:00:00.000Z' }
      ]
    }
  };

  const res = Backup.restoreFromJSON(parsed, 'merge', false);

  assert.equal(res.count, 1, 'only the new row was applied');
  const stored = Storage.getData('mj_braindump');
  assert.equal(stored.length, 2);
  assert.equal(stored.find(n => n.id === 'n1').content, 'kept', 'the newer local row is untouched');
});

test('a CSV import counts only the tasks that were stored', async () => {
  const { Storage, Backup } = setupTestEnvironment();
  await Storage.ready();
  const before = (Storage.getData('mj_tasks') || []).length;

  const csv = 'title,status\nReal task,todo\n,todo\nAnother real one,done\n';
  const count = Backup.importTasksFromCSV(csv);

  assert.equal(count, 2, 'the row without a title is not counted');
  assert.equal((Storage.getData('mj_tasks') || []).length, before + 2);
});

test('a partially malformed import is rejected instead of half applied', async () => {
  const { Storage } = setupTestEnvironment();
  await Storage.ready();
  Storage.setData('mj_tasks', [{ id: 't1', title: 'Keep me', updatedAt: '2027-01-01T00:00:00.000Z' }]);

  const realBackup = global.window.Backup;
  delete global.window.Backup;
  let ok;
  try {
    ok = Storage.importAll(JSON.stringify({ version: 2, data: { mj_tasks: [], mj_journal: 'not a list' } }));
  } finally {
    global.window.Backup = realBackup;
  }

  assert.equal(ok, false, 'the import is refused');
  assert.equal(Storage.getData('mj_tasks').length, 1, 'the valid collection is not overwritten');
  assert.equal(Storage.getData('mj_tasks')[0].title, 'Keep me');
});

test('a backup that holds only courses is recognised as a workspace', () => {
  const { Backup } = setupTestEnvironment();
  const payload = JSON.stringify({
    version: 2,
    data: { mj_courses: [{ id: 'c1', title: 'Algebra' }] }
  });

  const inspected = Backup.inspectFile(payload, 'courses-only.json');

  assert.equal(inspected.valid, true, 'a courses-only backup is restorable');
  assert.equal(inspected.counts.courses, 1, 'and the count is reported');
});

test('exported stats count courses', async () => {
  const { Storage, Backup } = setupTestEnvironment();
  await Storage.ready();
  Storage.setData('mj_courses', [{ id: 'c1', title: 'Algebra' }]);

  const backup = Backup.getBackupData();

  assert.equal(backup.stats.courses, 1, 'courses appear in the exported statistics');
});

test('a safety snapshot that could not be saved does not leave the older one for Undo', async () => {
  const { Backup, Storage, localStorage } = setupTestEnvironment();
  const SNAPSHOT_KEY = 'mj_pre_restore_snapshot';

  // An earlier restore left a snapshot behind.
  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
    timestamp: '2026-01-01T00:00:00.000Z',
    keys: { mj_braindump: [{ id: 'older-note', title: 'Older note' }] }
  }));
  Storage.setData('mj_braindump', [{ id: 'current-note', title: 'Current note' }]);

  // This restore cannot write its own snapshot (quota, private mode, and so on).
  const realSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => {
    if (key === SNAPSHOT_KEY) throw new Error('QuotaExceededError');
    realSetItem(key, value);
  };

  try {
    Backup.createSafetySnapshot();
  } finally {
    localStorage.setItem = realSetItem;
  }

  assert.equal(localStorage.getItem(SNAPSHOT_KEY), null,
    'the older snapshot must not survive a failed write');
  assert.equal(Backup.getSafetySnapshot(), null, 'no undo is offered');
  assert.equal(Backup.restoreSafetySnapshot(), false, 'Undo must not revert to an older workspace');
  assert.deepEqual(Storage.getData('mj_braindump'), [{ id: 'current-note', title: 'Current note' }],
    'the workspace is left exactly as it was');
});

test('an overwrite restore tells the cloud about the items it removed', async () => {
  const { Backup, Storage } = setupTestEnvironment();
  Storage.setData('mj_braindump', [
    { id: 'keep-me', title: 'Kept' },
    { id: 'drop-me', title: 'Removed by the overwrite' }
  ]);

  const deleted = [];
  global.window.Auth = {
    getUser: () => ({ id: 'user-1' }),
    syncSetData: () => {},
    syncDelete: (key, id) => deleted.push([key, id])
  };

  try {
    const result = Backup.restoreFromJSON({
      version: '2.0.0',
      data: { mj_braindump: [{ id: 'keep-me', title: 'Kept' }] }
    }, 'overwrite', false);

    assert.equal(result.success, true);
    assert.deepEqual(Storage.getData('mj_braindump').map((item) => item.id), ['keep-me'],
      'the overwrite still replaces the collection');
    assert.deepEqual(deleted, [['mj_braindump', 'drop-me']],
      'the removed item must be deleted in the cloud, not left for the next merge to bring back');

    const tombstones = JSON.parse(global.localStorage.getItem('mj_deleted_ids') || '{}');
    assert.ok(tombstones.mj_braindump && tombstones.mj_braindump['drop-me'],
      'a tombstone must protect the removal from a later merge');
    assert.ok(!(tombstones.mj_braindump && tombstones.mj_braindump['keep-me']));
  } finally {
    delete global.window.Auth;
  }
});

test('a CSV import waits for the write before it reports the tasks as imported', async () => {
  const { Backup, Storage } = setupTestEnvironment();
  const toasts = [];
  const realShowToast = global.window.App.showToast;
  global.window.App.showToast = (message, type) => toasts.push({ message, type });

  const realPendingWrite = global.window.MJStorage.pendingWrite;
  global.window.MJStorage.pendingWrite = () => Promise.resolve(false);

  try {
    const csv = 'title,status\nBuy milk,todo\nWalk the dog,todo\n';
    const count = Backup.importTasksFromCSV(csv);
    assert.equal(count, 2, 'the count still reports the rows that were built');
    await new Promise((resolve) => setTimeout(resolve, 10));

    const messages = toasts.map((toast) => toast.message);
    assert.ok(!messages.includes('Successfully imported 2 tasks from CSV'),
      'a refused write must not be reported as a successful import');
    assert.ok(messages.includes('Failed to import data'), 'the failure has to be said out loud');
    assert.equal(toasts.find((toast) => toast.message === 'Failed to import data').type, 'error');
  } finally {
    global.window.App.showToast = realShowToast;
    global.window.MJStorage.pendingWrite = realPendingWrite;
  }
});

test('a CSV import still confirms success once the write lands', async () => {
  const { Backup } = setupTestEnvironment();
  const toasts = [];
  const realShowToast = global.window.App.showToast;
  global.window.App.showToast = (message, type) => toasts.push({ message, type });
  const realPendingWrite = global.window.MJStorage.pendingWrite;
  global.window.MJStorage.pendingWrite = () => Promise.resolve(true);

  try {
    Backup.importTasksFromCSV('title,status\nBuy milk,todo\n');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(toasts.some((toast) => toast.type === 'success' && /imported/i.test(toast.message)),
      'a committed import still confirms');
  } finally {
    global.window.App.showToast = realShowToast;
    global.window.MJStorage.pendingWrite = realPendingWrite;
  }
});

test('a settings write that fails does not hide a restore that already happened', async () => {
  const { Backup, Storage, localStorage } = setupTestEnvironment();
  Storage.setData('mj_braindump', []);

  // The restored collections commit, then the saved settings cannot be written.
  const realSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => {
    if (key === 'mj_theme') throw new Error('QuotaExceededError');
    realSetItem(key, value);
  };

  let result;
  try {
    result = Backup.restoreFromJSON({
      version: '2.0.0',
      data: { mj_braindump: [{ id: 'restored-note', title: 'Restored' }] },
      settings: { mj_theme: 'dark' }
    }, 'overwrite', false);
  } finally {
    localStorage.setItem = realSetItem;
  }

  assert.equal(result && result.success, true, 'the restore is reported even though a setting could not be saved');
  assert.deepEqual(Storage.getData('mj_braindump').map((item) => item.id), ['restored-note']);
});

test('a tombstone the device would not store still protects the deletion this session', async () => {
  const { Storage, localStorage } = setupTestEnvironment();
  Storage.setData('mj_braindump', [{ id: 'doomed-note', title: 'Delete me' }]);

  const realSetItem = localStorage.setItem.bind(localStorage);
  localStorage.setItem = (key, value) => {
    if (key === 'mj_deleted_ids') throw new Error('QuotaExceededError');
    realSetItem(key, value);
  };

  try {
    Storage.deleteItem('mj_braindump', 'doomed-note');
  } finally {
    localStorage.setItem = realSetItem;
  }

  assert.equal(localStorage.getItem('mj_deleted_ids'), null, 'the record really was not stored');
  const tombstones = Storage.getTombstones('mj_braindump');
  assert.ok(tombstones['doomed-note'],
    'the merge must still know the note was deleted, or the cloud copy comes back');
  assert.deepEqual(Storage.getData('mj_braindump'), [], 'and the note is gone locally');
});
