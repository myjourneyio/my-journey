/**
 * Numbers in the interface follow the interface's number format.
 *
 * The calendar drew plain digits next to a locale-formatted accessible label, and the
 * storage panel used fixed "1.5 KB" style numbers with Latin decimal points in Arabic.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadCalendar(formatNumber) {
  const window = {
    addEventListener() {},
    I18n: formatNumber ? { formatNumber, t: (k) => k } : { t: (k) => k },
    MJStorage: { getData: () => [], getItem: () => null },
    App: { showToast() {} },
    escapeHTML: (s) => String(s)
  };
  window.window = window;
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'ltr', lang: 'ar' }
  };
  const sandbox = {
    window,
    document,
    navigator: {},
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {} },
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
  return window.Calendar;
}

test('calendar numbers use the interface formatter', () => {
  const Calendar = loadCalendar((n) => 'N' + n);
  assert.equal(Calendar.calendarNumber(3), 'N3');
});

test('calendar numbers fall back to plain digits without a formatter', () => {
  const Calendar = loadCalendar(null);
  assert.equal(Calendar.calendarNumber(12), '12');
});

test('the calendar day cell and overflow count use it', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'calendar.js'), 'utf8');
  assert.ok(source.includes('<div class="calendar-day-num">${calendarNumber(d)}</div>'),
    'the visible day number is formatted');
  assert.ok(source.includes('+${calendarNumber(dayItems.length - 3)}'),
    'the overflow count is formatted');
});

test('the storage panel formats sizes and counts through the formatter', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'settings', 'backup.js'), 'utf8');
  assert.ok(source.includes('formatNumber(bytes / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 })'),
    'sizes are formatted');
  assert.ok(source.includes("count: formatNumber(notesCount)"), 'counts are formatted');
  assert.ok(source.includes('barEl.style.width = `${pctValue}%`'),
    'the progress bar keeps a plain numeric width');
});
