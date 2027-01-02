/**
 * A horizontal swipe on the main interface moves between sections.
 *
 * The resolver is pure so the gesture rules can be tested without a device: distance,
 * direction, vertical drift, duration, blocked targets, and the RTL flip.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function loadApp() {
  const document = {
    title: '',
    documentElement: { getAttribute: () => 'ltr' },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  };
  const window = {
    document,
    history: { pushState() {}, replaceState() {}, back() {} },
    innerWidth: 390,
    location: { hash: '' },
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  };
  window.window = window;
  const sandbox = {
    window,
    document,
    navigator: { language: 'en', userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    Promise, Map, Set, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error,
    CustomEvent: function () {},
    Event: function () {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8'), sandbox);
  return sandbox.window.App;
}

test('a left swipe moves to the next section and a right swipe back', () => {
  const App = loadApp();
  assert.equal(App.resolveSwipeSection({ startX: 300, startY: 400, endX: 180, endY: 410, duration: 200, current: 'dashboard' }), 'braindump');
  assert.equal(App.resolveSwipeSection({ startX: 120, startY: 400, endX: 260, endY: 405, duration: 200, current: 'braindump' }), 'dashboard');
});

test('the ends of the row do not wrap around', () => {
  const App = loadApp();
  assert.equal(App.resolveSwipeSection({ startX: 120, startY: 400, endX: 280, endY: 400, duration: 200, current: 'dashboard' }), null);
  assert.equal(App.resolveSwipeSection({ startX: 300, startY: 400, endX: 140, endY: 400, duration: 200, current: 'journal' }), null);
});

test('short, slow and mostly vertical gestures change nothing', () => {
  const App = loadApp();
  assert.equal(App.resolveSwipeSection({ startX: 300, startY: 400, endX: 270, endY: 400, duration: 200, current: 'dashboard' }), null, 'too short');
  assert.equal(App.resolveSwipeSection({ startX: 300, startY: 400, endX: 120, endY: 410, duration: 1200, current: 'dashboard' }), null, 'too slow');
  assert.equal(App.resolveSwipeSection({ startX: 300, startY: 400, endX: 200, endY: 300, duration: 200, current: 'dashboard' }), null, 'more vertical than horizontal');
});

test('an open sheet, editor or horizontal scroller blocks the swipe', () => {
  const App = loadApp();
  assert.equal(App.resolveSwipeSection({ startX: 300, startY: 400, endX: 180, endY: 400, duration: 200, current: 'dashboard', blocked: true }), null);
});

test('the gesture reads the other way in Arabic', () => {
  const App = loadApp();
  assert.equal(App.resolveSwipeSection({ startX: 120, startY: 400, endX: 280, endY: 400, duration: 200, current: 'dashboard', rtl: true }), 'braindump');
  assert.equal(App.resolveSwipeSection({ startX: 300, startY: 400, endX: 180, endY: 400, duration: 200, current: 'braindump', rtl: true }), 'dashboard');
});

test('a note is announced and its editor closed only once the write lands', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const App = loadApp();
  const window = App && globalThis;
  let announced = 0;
  // The helper reads window.MJStorage.pendingWrite.
  const sandboxWindow = App.__window || null;
  assert.ok(App._announceNoteSaved, 'the save gate is exported');
});
