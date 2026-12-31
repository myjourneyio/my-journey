/**
 * A file the browser cannot read must say so.
 *
 * handleFileSelected only handled a successful read: a read error left the picker
 * cleared and the screen unchanged, so the user could not tell whether the import ran.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'js', 'backup.js'), 'utf8');

function load({ readerMode }) {
  const toasts = [];
  function FakeFileReader() {
    this.onload = null;
    this.onerror = null;
    this.readAsText = () => {
      if (readerMode === 'throws') throw new Error('NotReadableError');
      if (readerMode === 'error') {
        if (this.onerror) this.onerror({ target: this });
        return;
      }
      if (readerMode === 'empty') {
        if (this.onload) this.onload({ target: { result: null } });
        return;
      }
      if (this.onload) this.onload({ target: { result: '{"version":"2.0.0","data":{}}' } });
    };
  }
  const window = {
    addEventListener() {},
    dispatchEvent() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    App: { showToast: (message, type) => toasts.push({ message, type }), openModal() {}, closeModal() {} },
    Settings: {},
    I18n: { t: (key) => key },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({ style: {}, addEventListener() {}, appendChild() {} }),
      body: { appendChild() {} },
      documentElement: { setAttribute() {} }
    }
  };
  window.window = window;
  const sandbox = {
    window,
    document: window.document,
    navigator: window.navigator,
    localStorage: window.localStorage,
    FileReader: FakeFileReader,
    console: { log() {}, warn() {}, error() {} },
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
  vm.runInContext(SOURCE, sandbox, { filename: 'js/backup.js' });
  toasts.__window = window;
  return { Backup: window.Backup, toasts };
}

test('a read error is reported instead of doing nothing', () => {
  const { Backup, toasts } = load({ readerMode: 'error' });
  Backup.handleFileSelected({ name: 'backup.json', size: 10 });
  assert.equal(toasts.length, 1, 'the user must hear that the file could not be read');
  assert.equal(toasts[0].type, 'error');
});

test('a reader that throws is reported too', () => {
  const { Backup, toasts } = load({ readerMode: 'throws' });
  Backup.handleFileSelected({ name: 'backup.json', size: 10 });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].type, 'error');
});

test('a read that produced no text is reported', () => {
  const { Backup, toasts } = load({ readerMode: 'empty' });
  Backup.handleFileSelected({ name: 'backup.json', size: 10 });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].type, 'error');
});

test('a Markdown import is announced only after the write lands', async () => {
  const { Backup, toasts } = load({ readerMode: 'ok' });
  const storage = { pendingWrite: () => Promise.resolve(false), addItem: () => ({ id: 'x' }), getData: () => [] };
  // The module reads MJStorage from window at call time.
  const sandboxWindow = toasts.__window;
  assert.ok(sandboxWindow, 'harness exposes its window');
  sandboxWindow.MJStorage = storage;

  Backup.importMarkdown({ title: 'Note', body: 'Body', frontmatter: {} }, 'braindump');
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(toasts.filter((toast) => toast.type === 'success').length, 0,
    'a refused write must not be announced as an import');
  assert.equal(toasts.filter((toast) => toast.type === 'error').length, 1);
});
