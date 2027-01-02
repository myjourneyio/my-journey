/** Sync keeps local-only fields (no cloud column) when the cloud copy wins. */

const { test, describe } = require('node:test');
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

describe('Sync keeps fields the cloud schema cannot store', () => {
  test('cloud copy wins on equal timestamps but local-only fields survive without queueing upload', () => {
    const { auth } = setupMockEnv();
    const local = [
      { id: 'h1', name: 'Run', updatedAt: '2026-12-01T10:00:00.000Z', isChallenge: true, partner: 'Alex', challengeDays: 30 },
      { id: 'b1', text: 'Draft note', updatedAt: '2026-12-01T10:00:00.000Z', keepAsNote: true }
    ];
    const cloud = [
      { id: 'h1', name: 'Run (cloud)', updatedAt: '2026-12-01T10:00:00.000Z', entries: {} },
      { id: 'b1', text: 'Draft note (cloud)', updatedAt: '2026-12-02T10:00:00.000Z' }
    ];
    const { merged, toUpload } = auth.mergeCollections(local, cloud, {});
    const by = Object.fromEntries(merged.map(i => [i.id, i]));
    assert.equal(by.h1.name, 'Run (cloud)');
    assert.equal(by.h1.isChallenge, true);
    assert.equal(by.h1.partner, 'Alex');
    assert.equal(by.h1.challengeDays, 30);
    assert.equal(by.b1.text, 'Draft note (cloud)');
    assert.equal(by.b1.keepAsNote, true);
    assert.equal(toUpload.length, 0);
  });

  test('habit restoring only challenge fields keeps them locally and is not queued for upload', () => {
    const { auth } = setupMockEnv();
    const local = [
      { id: 'h1', name: 'Read', updatedAt: '2026-12-01T10:00:00.000Z', entries: { '2026-12-01': true }, isChallenge: true, partner: 'Sam', challengeDays: 21 }
    ];
    const cloud = [
      { id: 'h1', name: 'Read (cloud)', updatedAt: '2026-12-02T10:00:00.000Z', entries: { '2026-12-01': true } }
    ];
    const { merged, toUpload } = auth.mergeCollections(local, cloud, {}, 'habits');
    assert.equal(merged.length, 1);
    assert.equal(merged[0].name, 'Read (cloud)');
    assert.equal(merged[0].isChallenge, true);
    assert.equal(merged[0].partner, 'Sam');
    assert.equal(merged[0].challengeDays, 21);
    assert.equal(toUpload.length, 0);
  });

  test('brain dump item restoring only keepAsNote keeps it locally and is not queued for upload', () => {
    const { auth } = setupMockEnv();
    const local = [
      { id: 'b1', text: 'Meeting notes', updatedAt: '2026-12-01T10:00:00.000Z', keepAsNote: true }
    ];
    const cloud = [
      { id: 'b1', text: 'Meeting notes (cloud)', updatedAt: '2026-12-02T10:00:00.000Z' }
    ];
    const { merged, toUpload } = auth.mergeCollections(local, cloud, {}, 'braindump');
    assert.equal(merged.length, 1);
    assert.equal(merged[0].text, 'Meeting notes (cloud)');
    assert.equal(merged[0].keepAsNote, true);
    assert.equal(toUpload.length, 0);
  });

  test('cloud goal with pitfalls null keeps local pitfalls and queues item for upload', () => {
    const { auth } = setupMockEnv();
    const local = [
      { id: 'g1', title: 'Goal', updatedAt: '2026-12-01T10:00:00.000Z', pitfalls: 'Avoid skipping workouts' }
    ];
    const cloud = [
      { id: 'g1', title: 'Goal (cloud)', updatedAt: '2026-12-02T10:00:00.000Z', pitfalls: null, deleted: false }
    ];
    const { merged, toUpload } = auth.mergeCollections(local, cloud, {});
    assert.equal(merged.length, 1);
    assert.equal(merged[0].title, 'Goal (cloud)');
    assert.equal(merged[0].pitfalls, 'Avoid skipping workouts');
    assert.equal(toUpload.length, 1);
    assert.equal(toUpload[0].id, 'g1');
    assert.equal(toUpload[0].title, 'Goal (cloud)');
    assert.equal(toUpload[0].pitfalls, 'Avoid skipping workouts');
    assert.equal('deleted' in toUpload[0], false);

    const withTable = auth.mergeCollections(local, cloud, {}, 'goals');
    assert.equal(withTable.merged[0].pitfalls, 'Avoid skipping workouts');
    assert.equal(withTable.toUpload.length, 1);
    assert.equal(withTable.toUpload[0].pitfalls, 'Avoid skipping workouts');

    const undefRes = auth.mergeCollections(
      local,
      [{ id: 'g1', title: 'Goal (cloud)', updatedAt: '2026-12-02T10:00:00.000Z', pitfalls: undefined }],
      {},
      'goals'
    );
    assert.equal(undefRes.merged[0].pitfalls, 'Avoid skipping workouts');
    assert.equal(undefRes.toUpload.length, 1);
    assert.equal(undefRes.toUpload[0].pitfalls, 'Avoid skipping workouts');
  });

  test('cloud goal with cleared empty pitfalls keeps empty string and does not queue upload', () => {
    const { auth } = setupMockEnv();
    const local = [
      { id: 'g3', title: 'Goal', updatedAt: '2026-12-01T10:00:00.000Z', pitfalls: 'Old local pitfalls' }
    ];
    const cloud = [
      { id: 'g3', title: 'Goal (cloud)', updatedAt: '2026-12-02T10:00:00.000Z', pitfalls: '' }
    ];
    const { merged, toUpload } = auth.mergeCollections(local, cloud, {}, 'goals');
    assert.equal(merged.length, 1);
    assert.equal(merged[0].pitfalls, '');
    assert.equal(toUpload.length, 0);
  });

  test('null pitfalls on both sides does not re-queue item for upload', () => {
    const { auth } = setupMockEnv();
    const { merged, toUpload } = auth.mergeCollections(
      [{ id: 'g2', title: 'Goal', updatedAt: '2026-12-01T10:00:00.000Z', pitfalls: null }],
      [{ id: 'g2', title: 'Goal (cloud)', updatedAt: '2026-12-02T10:00:00.000Z', pitfalls: null }],
      {}
    );
    assert.equal(merged[0].pitfalls, null);
    assert.equal(toUpload.length, 0);
  });

  test('cloud values are never overwritten by stale local copies of the same field', () => {
    const { auth } = setupMockEnv();
    const { merged, toUpload } = auth.mergeCollections(
      [{ id: 'a', title: 'old', updatedAt: '2026-12-01T00:00:00.000Z', color: 'red', pitfalls: 'stale' }],
      [{ id: 'a', title: 'new', updatedAt: '2026-12-01T00:00:00.000Z', color: 'blue', pitfalls: 'current' }],
      {}
    );
    assert.equal(merged[0].color, 'blue');
    assert.equal(merged[0].title, 'new');
    assert.equal(merged[0].pitfalls, 'current');
    assert.equal(toUpload.length, 0);
  });

  test('items only in the cloud are returned unchanged', () => {
    const { auth } = setupMockEnv();
    const cloudItem = { id: 'z', title: 'cloud only', updatedAt: '2026-12-01T00:00:00.000Z' };
    const { merged } = auth.mergeCollections([], [cloudItem], {});
    assert.deepEqual(merged, [cloudItem]);
  });

  test('TABLE_COLUMNS.goals includes pitfalls and keeps unmigrated columns out of uploads', () => {
    const { auth } = setupMockEnv();
    const authSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'auth.js'), 'utf8');
    const goalsMatch = authSrc.match(/goals:\s*new Set\(\[([^\]]*)\]\)/);
    assert.ok(goalsMatch, 'TABLE_COLUMNS.goals must be defined in js/auth.js');
    assert.match(goalsMatch[1], /'pitfalls'/);

    const dbGoal = auth.toDbFormat('goals', { id: 'g1', title: 'Run 5k', pitfalls: 'Pacing too fast' });
    assert.equal(dbGoal.pitfalls, 'Pacing too fast');

    const dbHabit = auth.toDbFormat('habits', { id: 'h1', name: 'Run', isChallenge: true, partner: 'Alex', challengeDays: 30 });
    assert.equal('isChallenge' in dbHabit, false);
    assert.equal('is_challenge' in dbHabit, false);
    assert.equal('partner' in dbHabit, false);
    assert.equal('challengeDays' in dbHabit, false);
    assert.equal('challenge_days' in dbHabit, false);

    const dbNote = auth.toDbFormat('braindump', { id: 'b1', text: 'Note', keepAsNote: true });
    assert.equal('keepAsNote' in dbNote, false);
    assert.equal('keep_as_note' in dbNote, false);
  });

  test('sync_missing_columns migration exists with expected columns and manual note', () => {
    const dir = path.join(__dirname, '..', 'supabase', 'migrations');
    const files = fs.readdirSync(dir).filter(f => f.endsWith('_sync_missing_columns.sql'));
    assert.equal(files.length, 1, 'expected one *_sync_missing_columns.sql migration file');
    const sql = fs.readFileSync(path.join(dir, files[0]), 'utf8');

    assert.match(sql, /Not applied automatically\.\s*The owner applies this manually\./i);
    assert.match(sql, /ALTER\s+TABLE\s+(?:public\.)?goals\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+pitfalls\b/i);
    assert.match(sql, /ALTER\s+TABLE\s+(?:public\.)?habits\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+is_challenge\s+BOOLEAN\b/i);
    assert.match(sql, /ALTER\s+TABLE\s+(?:public\.)?habits\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+partner\s+TEXT\b/i);
    assert.match(sql, /ALTER\s+TABLE\s+(?:public\.)?habits\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+challenge_days\s+INT\b/i);
    assert.match(sql, /ALTER\s+TABLE\s+(?:public\.)?braindump\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+keep_as_note\s+BOOLEAN\b/i);
    assert.doesNotMatch(sql, /\p{Extended_Pictographic}/u);
  });
});
