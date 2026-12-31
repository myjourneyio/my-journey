/**
 * A new day must regroup the task list, including on mobile.
 *
 * The mobile list sorts tasks into Today/Overdue and Upcoming at render time, and
 * the overdue refresh used to return early on mobile and on grouped lists, so a
 * task that became due overnight stayed in Upcoming until something else rendered.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const START = Date.parse('2026-12-30T10:00:00');
const NEXT_DAY = Date.parse('2026-12-31T10:00:00');

function loose() {
  const f = function () {};
  return new Proxy(f, {
    get: (t, k) => {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k === 'length') return 0;
      if (k === 'value' || k === 'textContent' || k === 'innerHTML') return '';
      return loose();
    },
    set: () => true,
    apply: () => loose()
  });
}

function load({ mobile, grouped }) {
  let nowMs = START;
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
  }

  let writes = 0;
  const list = {
    querySelector: (sel) => (sel === '.mobile-group-items' && grouped ? {} : null),
    querySelectorAll: () => []
  };
  const container = {
    id: 'section-tasks',
    classList: { contains: (c) => c === 'active', add() {}, remove() {} },
    querySelector: (sel) => (sel === '.task-list' ? list : null),
    querySelectorAll: () => [],
    contains: () => false,
    addEventListener() {},
    style: {},
    scrollTop: 0,
    get innerHTML() { return ''; },
    set innerHTML(_v) { writes++; }
  };

  const document = {
    getElementById: (id) => (id === 'section-tasks' ? container : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => loose(),
    body: loose(),
    documentElement: { getAttribute: () => 'ltr' },
    activeElement: null,
    hidden: false
  };

  const window = {
    document,
    innerWidth: mobile ? 500 : 1200,
    addEventListener() {},
    removeEventListener() {},
    scrollX: 0,
    scrollY: 0,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    MJStorage: {
      getData: (k) => (k === 'mj_tasks' ? [{ id: 't1', title: 'Due today', status: 'todo', priority: 'medium', dueDate: '2026-12-30', createdAt: '2026-12-01T00:00:00.000Z' }] : []),
      getItem: () => null,
      updateItem: () => null,
      pendingWrite: () => null,
      generateId: () => 'new'
    },
    escapeHTML: (s) => String(s),
    I18n: { t: (k) => k, formatDate: (d) => String(d) },
    lucide: null,
    App: { showToast() {} },
    ThemedSelect: { sync() {} },
    QuickCapture: {}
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
    Date: FakeDate,
    Math,
    JSON,
    Promise,
    CustomEvent: function () {},
    Event: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'tasks.js'), 'utf8'), sandbox);

  return {
    Tasks: window.Tasks,
    writes: () => writes,
    nextDay() { nowMs = NEXT_DAY; }
  };
}

test('a new day regroups the mobile task list', () => {
  const env = load({ mobile: true, grouped: false });
  env.Tasks.init();
  env.Tasks.render();
  const before = env.writes();

  env.nextDay();
  env.Tasks.refreshDesktopOverdue();

  assert.ok(env.writes() > before, 'the list was rebuilt for the new day');
});

test('a new day regroups a grouped desktop list', () => {
  const env = load({ mobile: false, grouped: true });
  env.Tasks.init();
  env.Tasks.render();
  const before = env.writes();

  env.nextDay();
  env.Tasks.refreshDesktopOverdue();

  assert.ok(env.writes() > before, 'the grouped list was rebuilt for the new day');
});

test('the same day does not rebuild anything', () => {
  const env = load({ mobile: true, grouped: false });
  env.Tasks.init();
  env.Tasks.render();
  const before = env.writes();

  env.Tasks.refreshDesktopOverdue();

  assert.equal(env.writes(), before, 'no rebuild without a day change');
});
