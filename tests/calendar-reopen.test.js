/**
 * A calendar event the storage layer rejects must not take the typed event with it.
 *
 * The save path closes the form as soon as the write is queued, so a rejected write
 * left the user with no event and no form. The typed event is put back in the form.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

function load({ active = true } = {}) {
  const fields = {};
  const field = (sel) => {
    if (!fields[sel]) fields[sel] = { value: '', focus() {}, style: {} };
    return fields[sel];
  };
  const panel = {
    style: { display: 'none' },
    querySelector: (sel) => field(sel),
    querySelectorAll: () => []
  };
  const container = {
    classList: { contains: (c) => (c === 'active' ? active : false), add() {}, remove() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    innerHTML: ''
  };
  const document = {
    getElementById: (id) => (id === 'event-form-panel' ? panel : (id === 'section-calendar' ? container : null)),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'ltr' },
    activeElement: null
  };
  const window = {
    document,
    addEventListener() {},
    MJStorage: {
      getData: () => [],
      getItem: () => null,
      addItem: () => null,
      updateItem: () => null,
      deleteItem: () => null,
      pendingWrite: () => null
    },
    escapeHTML: (s) => String(s),
    I18n: { t: (k) => k, formatDate: (d) => String(d) },
    App: { showToast() {}, confirmDelete() {} },
    lucide: null
  };
  window.window = window;
  const sandbox = {
    window,
    document,
    navigator: { onLine: true },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'calendar.js'), 'utf8'), sandbox);
  return { Calendar: window.Calendar, panel, field };
}

const event = {
  id: 'e1',
  title: 'Dentist',
  date: '2027-01-14',
  type: 'appointment',
  color: '#ff0000',
  notes: 'bring the card'
};

test('the typed event goes back into the form when the write is rejected', () => {
  const { Calendar, panel, field } = load();

  const reopened = Calendar.reopenEventFormWith(event);

  assert.equal(reopened, true);
  assert.equal(panel.style.display, 'block', 'the form is shown again');
  assert.equal(field('#ev-title').value, 'Dentist');
  assert.equal(field('#ev-date').value, '2027-01-14');
  assert.equal(field('#ev-type').value, 'appointment');
  assert.equal(field('#ev-notes').value, 'bring the card');
});

test('the form is not reopened over another section', () => {
  const { Calendar, panel } = load({ active: false });

  const reopened = Calendar.reopenEventFormWith(event);

  assert.equal(reopened, false);
  assert.equal(panel.style.display, 'none');
});

test('the save path reopens on a rejected write', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'calendar.js'), 'utf8');
  assert.ok(source.includes('pendingWrite.then(ok => { if (!ok) reopenEventFormWith(eventSnapshot); });'),
    'the save handler must reopen the form when the write is rejected');
});
