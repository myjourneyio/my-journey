/**
 * An imported due date the app cannot read must not become a false due date.
 *
 * The calendar skips a value it cannot parse, and the task list compares the raw
 * string against today, so "12/31/2027" sorted before "2026-..." and the task was
 * shown as overdue more than a year early. Imported dates are normalised, and an
 * unreadable value is dropped rather than stored.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

function load() {
  const added = [];
  const window = {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    addEventListener() {},
    dispatchEvent() {},
    confirm: () => true,
    App: { showToast() {}, navigate() {} },
    MJStorage: {
      getData: () => [],
      setData: () => null,
      addItem: (key, item) => { added.push({ key, item }); return { ...item, id: 'id' + added.length }; },
      generateId: () => 'gen',
      writeState: () => ({ failing: false, quota: false, count: 0 })
    },
    I18n: { t: (k) => k }
  };
  window.window = window;
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ className: '', textContent: '', classList: { add() {}, remove() {} }, addEventListener() {} })
  };
  const sandbox = {
    window,
    document,
    navigator: window.navigator,
    localStorage: window.localStorage,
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'backup.js'), 'utf8'), sandbox);
  return { Backup: window.Backup, added };
}

test('a US-style date is stored as the app date format', () => {
  const { Backup } = load();
  assert.equal(Backup.normalizeImportedDate('12/31/2027'), '2027-12-31');
  assert.equal(Backup.normalizeImportedDate('1/5/2027'), '2027-01-05');
});

test('an ISO date passes through', () => {
  const { Backup } = load();
  assert.equal(Backup.normalizeImportedDate('2027-12-31'), '2027-12-31');
});

test('an unreadable date is dropped instead of stored', () => {
  const { Backup } = load();
  assert.equal(Backup.normalizeImportedDate('sometime next year'), '');
  assert.equal(Backup.normalizeImportedDate('2027-13-45'), '');
  assert.equal(Backup.normalizeImportedDate(''), '');
});

test('the CSV import stores the normalised date, not the raw one', () => {
  const { Backup, added } = load();
  const csv = 'title,description,status,priority,dueDate,category\nCall supplier,,todo,high,12/31/2027,work\n';

  const count = Backup.importTasksFromCSV(csv);

  assert.equal(count, 1);
  assert.equal(added.length, 1);
  assert.equal(added[0].item.dueDate, '2027-12-31', 'a readable date is normalised');
});

test('an unreadable CSV date does not become a false due date', () => {
  const { Backup, added } = load();
  const csv = 'title,dueDate\nCall supplier,next spring\n';

  Backup.importTasksFromCSV(csv);

  assert.equal(added[0].item.dueDate, '', 'nothing is stored that the app would read as overdue');
});
