/**
 * The lifecycle draft must keep edits to an existing checklist, and the restore
 * must put those rows back in the editor.
 *
 * The draft used to be captured with the "new checklist items" flag, which returns
 * the new-items list rather than the checklist on screen, so an existing checklist
 * was drafted empty. The restore then reopened the stored record, so the edits were
 * gone after the draft entry had already been deleted.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

const DRAFT_KEY = 'mj_note_draft';

const storedRecord = {
  id: 'c1',
  title: 'Trip list',
  text: '',
  type: 'checklist',
  color: '#ffffff',
  folder: '',
  courseId: '',
  createdAt: '2026-12-30T07:00:00.000Z',
  updatedAt: '2026-12-30T07:00:00.000Z',
  items: [
    { id: 'i1', text: 'passport', completed: false },
    { id: 'i2', text: 'charger', completed: false }
  ]
};

function makeInput(itemId, value) {
  return { dataset: { itemId }, value, checked: false, style: {}, classList: { add() {}, remove() {}, contains: () => false } };
}

function load({ draft = null, stored = storedRecord, inputs = [] } = {}) {
  const store = {};
  if (draft) store[DRAFT_KEY] = JSON.stringify(draft);

  const titleEl = { value: 'Trip list', style: {} };
  const folderEl = { value: '', style: {} };
  const courseEl = { value: '', style: {} };
  const checklistInputs = inputs;

  const modal = {
    id: 'modal-view-braindump',
    dataset: { id: 'c1', isNew: 'false', type: 'checklist', dirty: 'true', color: '#ffffff' },
    classList: { add() {}, remove() {}, contains: (c) => c === 'active' },
    style: {},
    setAttribute() {},
    getAttribute: () => null,
    addEventListener() {},
    querySelector(sel) {
      if (sel === '#view-braindump-title') return titleEl;
      if (sel === '#view-braindump-folder') return folderEl;
      if (sel === '#view-braindump-course') return courseEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '.checklist-item-input') return checklistInputs;
      return [];
    }
  };

  const documentHandlers = {};
  const windowHandlers = {};

  const document = {
    getElementById: (id) => (id === 'modal-view-braindump' ? modal : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, fn) { (documentHandlers[type] = documentHandlers[type] || []).push(fn); },
    removeEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }),
    body: { appendChild() {}, removeChild() {} },
    documentElement: { getAttribute: () => 'ltr' },
    hidden: false,
    visibilityState: 'visible',
    activeElement: null
  };

  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  };

  const window = {
    document,
    localStorage,
    addEventListener(type, fn) { (windowHandlers[type] = windowHandlers[type] || []).push(fn); },
    removeEventListener() {},
    navigator: { onLine: true },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1200,
    MJStorage: {
      isReady: () => false,
      getData: (k) => (k === 'mj_braindump' ? [stored] : []),
      getItem: (k, id) => (k === 'mj_braindump' && stored && stored.id === id ? stored : null),
      updateItem: () => null,
      addItem: () => ({ id: 'new' }),
      pendingWrite: () => null
    },
    sanitizeHTML: (s) => String(s),
    escapeHTML: (s) => String(s),
    I18n: { t: (k) => k },
    lucide: null
  };
  window.window = window;

  const sandbox = {
    window,
    document,
    navigator: window.navigator,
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'braindump.js'), 'utf8'), sandbox);

  return {
    BrainDump: window.BrainDump,
    store,
    titleEl,
    fireWindow(type) { (windowHandlers[type] || []).forEach((fn) => fn({})); },
    fireDocument(type) { (documentHandlers[type] || []).forEach((fn) => fn({})); }
  };
}

test('a draft of an existing checklist keeps the rows the user edited', () => {
  const env = load({
    inputs: [makeInput('i1', 'passport and visa'), makeInput('i2', 'charger')]
  });
  env.BrainDump.init();

  env.fireWindow('beforeunload');

  const raw = env.store[DRAFT_KEY];
  assert.ok(raw, 'a draft was written');
  const draft = JSON.parse(raw);
  assert.equal(draft.type, 'checklist');
  assert.deepEqual(draft.items.map((i) => i.text), ['passport and visa', 'charger'], 'the edited rows are in the draft');
});

test('restoring a draft of an existing checklist reopens it with the draft rows', () => {
  const draft = {
    id: 'c1',
    isNew: false,
    type: 'checklist',
    title: 'Trip list',
    text: '',
    plain: '',
    items: [{ id: 'i1', text: 'passport and visa', completed: false }, { id: 'i2', text: 'charger', completed: true }],
    folder: '',
    courseId: '',
    color: '#ffffff',
    updatedAt: Date.now()
  };
  const env = load({ draft });
  env.BrainDump.init();

  env.fireWindow('storage:ready');

  const snapshot = env.BrainDump._openedModalSnapshot();
  assert.ok(snapshot, 'the note was opened');
  assert.deepEqual(
    (snapshot.draftItems || []).map((i) => i.text),
    ['passport and visa', 'charger'],
    'the editor holds the draft rows, not the stored ones'
  );
});
