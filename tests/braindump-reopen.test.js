/**
 * A save the storage layer rejects must not take the user's text with it.
 *
 * The editor closes as soon as the write is queued, so a rejected write used to
 * leave nothing behind: no record and no editor. The content that was typed is
 * now kept and the editor is reopened with it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load({ storedItem = null, openModal = null } = {}) {
  const titleInput = { value: '', style: {} };
  const modal = {
    id: 'modal-view-braindump',
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false },
    style: {},
    setAttribute() {},
    getAttribute: () => null,
    querySelector: (sel) => (sel === '#view-braindump-title' ? titleInput : null),
    querySelectorAll: () => [],
    addEventListener() {}
  };

  const document = {
    getElementById: (id) => (id === 'modal-view-braindump' ? modal : null),
    querySelector: () => openModal,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }),
    body: { appendChild() {}, removeChild() {} },
    documentElement: { getAttribute: () => 'ltr' },
    hidden: false,
    activeElement: null
  };

  const window = {
    document,
    addEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    MJStorage: {
      getData: () => [],
      getItem: () => storedItem,
      updateItem: () => null,
      pendingWrite: () => null,
      addItem: () => ({ id: 'n1' })
    },
    sanitizeHTML: (s) => String(s),
    escapeHTML: (s) => String(s),
    I18n: { t: (k) => k }
  };
  window.window = window;

  const sandbox = {
    window,
    document,
    navigator: window.navigator,
    console: { log() {}, warn() {}, error() {} },
    localStorage: window.localStorage,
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
  return { BrainDump: window.BrainDump, titleInput, modal };
}

const snapshot = {
  id: 'n1',
  title: 'What I typed',
  text: '<p>the body I typed</p>',
  type: 'note',
  color: '#fff',
  folder: '',
  tags: []
};

test('the editor reopens with the typed content when the record is gone', () => {
  const { BrainDump, titleInput, modal } = load({ storedItem: null });

  const reopened = BrainDump.reopenAfterFailedWrite('n1', snapshot);

  assert.equal(reopened, true);
  assert.equal(titleInput.value, 'What I typed', 'the typed title is back in the editor');
  assert.equal(modal.dataset.dirty, 'true', 'the editor is marked unsaved so the retry saves it');
});

test('the editor does not reopen when another modal is open', () => {
  const { BrainDump, titleInput } = load({ storedItem: null, openModal: { id: 'modal-other' } });

  const reopened = BrainDump.reopenAfterFailedWrite('n1', snapshot);

  assert.equal(reopened, false);
  assert.equal(titleInput.value, '', 'nothing is opened behind the other modal');
});

test('the editor does not reopen when the record did survive', () => {
  const { BrainDump, titleInput } = load({ storedItem: { id: 'n1', title: 'Saved copy', type: 'note', text: '' } });

  const reopened = BrainDump.reopenAfterFailedWrite('n1', snapshot);

  assert.equal(reopened, false);
  assert.equal(titleInput.value, '', 'the stored record is left to the normal open path');
});

test('a snapshot can open the editor even when storage has nothing for it', () => {
  const { BrainDump, titleInput } = load({ storedItem: null });

  BrainDump.openThoughtModal('n1', snapshot);

  assert.equal(titleInput.value, 'What I typed');
});
