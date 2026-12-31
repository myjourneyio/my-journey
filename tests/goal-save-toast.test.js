/**
 * A goal is announced as saved only once the write has landed.
 *
 * The save path showed "Goal created" straight after addItem, while the editor
 * itself already waited for the write, so a refused write told the user the goal
 * was saved and then kept the editor open over a failure.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(pendingFactory) {
  const toasts = [];
  const inputs = {
    '#goal-title': { value: 'Goal A', hasAttribute: () => false, getAttribute: () => null, setAttribute() {}, focus() {} },
    '#goal-desc': { value: '', hasAttribute: () => false, getAttribute: () => null, setAttribute() {}, focus() {} },
    '#goal-pitfalls': { value: '', hasAttribute: () => false, getAttribute: () => null, setAttribute() {}, focus() {} },
    '#goal-cat': { value: '', hasAttribute: () => false, getAttribute: () => null, setAttribute() {}, focus() {} },
    '#goal-deadline': { value: '', hasAttribute: () => false, getAttribute: () => null, setAttribute() {}, focus() {} },
    '#goal-status': { value: 'active', hasAttribute: () => false, getAttribute: () => null, setAttribute() {}, focus() {} }
  };
  const container = {
    classList: { add() {}, remove() {}, contains: () => false },
    querySelector: (sel) => inputs[sel] || null,
    querySelectorAll: () => [],
    contains: () => true,
    addEventListener() {},
    getClientRects: () => []
  };
  const window = {
    addEventListener() {},
    innerHeight: 800,
    MJStorage: {
      getData: () => [],
      getItem: () => null,
      addItem: () => ({ id: 'goal-1' }),
      updateItem: () => null,
      generateId: () => 'gen-1',
      pendingWrite: pendingFactory
    },
    I18n: { t: (k) => k },
    escapeHTML: (value) => String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    App: { showToast: (msg, type) => toasts.push([msg, type]) }
  };
  window.window = window;
  const document = {
    getElementById: (id) => (id === 'section-goals' ? container : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'ltr' }
  };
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'goals.js'), 'utf8'), sandbox);
  return { Goals: window.Goals, toasts };
}

test('a new goal is announced only after its write lands', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const { Goals, toasts } = load(() => pending);

  Goals._saveGoalFromForm();
  assert.deepEqual(toasts, [], 'nothing is announced while the write is in flight');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.deepEqual(toasts, [['goals.goal_created', 'success']], 'the save is announced once it landed');
});

test('a refused goal write is never announced as created', async () => {
  const { Goals, toasts } = load(() => Promise.resolve(false));
  Goals._saveGoalFromForm();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(toasts, [], 'a refused write stays silent');
});
