const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// Helper to load storage.js in an isolated context
function getStorageModule() {
  const code = fs.readFileSync(path.join(root, 'js', 'storage.js'), 'utf8');
  const mockWindow = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true
  };
  const mockGlobal = {
    window: mockWindow,
    globalThis: mockWindow,
    Date,
    String,
    Boolean,
    Object,
    Array,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  mockWindow.window = mockWindow;

  // Run in Function to bind window
  const fn = new Function('window', 'globalThis', code + '\nreturn { window, Storage: window.MJStorage, getLocalDateStr: window.getLocalDateStr, formatLocalDate: window.formatLocalDate, parseLocalDate: window.parseLocalDate };');
  return fn(mockWindow, mockGlobal);
}

test('shared local date helper exists and formats YYYY-MM-DD from local getters', () => {
  const { getLocalDateStr, formatLocalDate } = getStorageModule();

  assert.strictEqual(typeof getLocalDateStr, 'function');
  assert.strictEqual(typeof formatLocalDate, 'function');

  const now = new Date();
  const expectedYear = now.getFullYear();
  const expectedMonth = String(now.getMonth() + 1).padStart(2, '0');
  const expectedDay = String(now.getDate()).padStart(2, '0');
  const expected = `${expectedYear}-${expectedMonth}-${expectedDay}`;

  assert.strictEqual(getLocalDateStr(), expected);
  assert.strictEqual(getLocalDateStr(now), expected);
  assert.strictEqual(formatLocalDate(now), expected);
});

test('helper returns correct local date 1 second before midnight (23:59:59)', () => {
  const { getLocalDateStr } = getStorageModule();

  // Create local date at 23:59:59.999
  const lateNight = new Date(2026, 10, 15, 23, 59, 59, 999); // November 15, 2026
  assert.strictEqual(getLocalDateStr(lateNight), '2026-11-15');

  // Verify that even if UTC date differs (depending on local timezone),
  // getLocalDateStr matches the local calendar date exactly
  const localYear = lateNight.getFullYear();
  const localMonth = String(lateNight.getMonth() + 1).padStart(2, '0');
  const localDay = String(lateNight.getDate()).padStart(2, '0');
  assert.strictEqual(getLocalDateStr(lateNight), `${localYear}-${localMonth}-${localDay}`);
});

test('helper returns correct local date 1 second after midnight (00:00:01)', () => {
  const { getLocalDateStr } = getStorageModule();

  // Create local date at 00:00:01.000
  const earlyMorning = new Date(2026, 10, 16, 0, 0, 1, 0); // November 16, 2026
  assert.strictEqual(getLocalDateStr(earlyMorning), '2026-11-16');

  const localYear = earlyMorning.getFullYear();
  const localMonth = String(earlyMorning.getMonth() + 1).padStart(2, '0');
  const localDay = String(earlyMorning.getDate()).padStart(2, '0');
  assert.strictEqual(getLocalDateStr(earlyMorning), `${localYear}-${localMonth}-${localDay}`);
});

test('helper handles end of month and leap year boundaries near midnight', () => {
  const { getLocalDateStr } = getStorageModule();

  // Feb 28 on non-leap year (2026) at 23:59:59
  const feb28 = new Date(2026, 1, 28, 23, 59, 59);
  assert.strictEqual(getLocalDateStr(feb28), '2026-02-28');

  // March 1 at 00:00:00
  const mar1 = new Date(2026, 2, 1, 0, 0, 0);
  assert.strictEqual(getLocalDateStr(mar1), '2026-03-01');

  // Feb 29 on leap year (2024) at 23:59:59
  const feb29 = new Date(2024, 1, 29, 23, 59, 59);
  assert.strictEqual(getLocalDateStr(feb29), '2024-02-29');

  // Dec 31 year rollover at 23:59:59
  const dec31 = new Date(2026, 11, 31, 23, 59, 59);
  assert.strictEqual(getLocalDateStr(dec31), '2026-12-31');

  // Jan 1 next year at 00:00:00
  const jan1 = new Date(2027, 0, 1, 0, 0, 0);
  assert.strictEqual(getLocalDateStr(jan1), '2027-01-01');
});

test('helper zero-pads single-digit months and days', () => {
  const { getLocalDateStr } = getStorageModule();

  const singleDigits = new Date(2026, 3, 5, 12, 0, 0); // April 5, 2026
  assert.strictEqual(getLocalDateStr(singleDigits), '2026-04-05');
});

test('all specified modules no longer use UTC toISOString().split(T)[0] for today', () => {
  const filesToCheck = [
    'js/calendar.js',
    'js/tasks.js',
    'js/dashboard.js',
    'js/journal.js',
    'js/starter-content.js',
    'js/share.js',
    'js/reminders.js',
    'js/backup.js'
  ];

  for (const rel of filesToCheck) {
    const fullPath = path.join(root, rel);
    const content = fs.readFileSync(fullPath, 'utf8');

    assert.ok(
      !content.includes("toISOString().split('T')[0]"),
      `${rel} must not use toISOString().split('T')[0]`
    );
    assert.ok(
      !content.includes('slice(0, 10)') && !content.includes('slice(0,10)'),
      `${rel} must not use slice(0, 10)`
    );
  }
});

test('parseLocalDate gives local date and round-trips through getLocalDateStr', () => {
  const { parseLocalDate, getLocalDateStr } = getStorageModule();

  assert.strictEqual(typeof parseLocalDate, 'function');
  const d = parseLocalDate('2026-03-01');

  assert.strictEqual(d.getFullYear(), 2026);
  assert.strictEqual(d.getMonth(), 2);
  assert.strictEqual(d.getDate(), 1);

  const roundTrip = getLocalDateStr(d);
  assert.strictEqual(roundTrip, '2026-03-01');
});

test('calendar and dashboard parse date-only strings as local dates', () => {
  const calCode = fs.readFileSync(path.join(root, 'js', 'calendar.js'), 'utf8');
  assert.ok(
    calCode.includes("const parts = d.split('-');") &&
    calCode.includes("selectedDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));"),
    'js/calendar.js must parse clicked day data-date as local date'
  );

  const dashCode = fs.readFileSync(path.join(root, 'js', 'dashboard.js'), 'utf8');
  assert.ok(
    !dashCode.includes('new Date(j.date)'),
    'js/dashboard.js must not use new Date(j.date)'
  );
  assert.match(
    dashCode,
    /const day = getJournalDayKey\(j\.date\);[\s\S]*?date: day \? parseLocalDate\(day\) : null/,
    'Dashboard must parse the validated Journal day as a local date'
  );
});

test('zero emojis exist in tests/dates.test.js', () => {
  const content = fs.readFileSync(path.join(root, 'tests', 'dates.test.js'), 'utf8');
  const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  assert.strictEqual(emojiRegex.test(content), false, 'File must not contain emojis');
});
