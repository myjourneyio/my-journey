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

function loadMilestoneHarness(pendingFactory, goal) {
  const toasts = [];
  const updates = [];
  const handlers = {};
  const statusBadge = { className: 'status-badge active', textContent: 'active' };
  const card = {
    dataset: { id: 'goal-1' },
    classList: { add() {}, remove() {}, contains: () => true },
    querySelector: (sel) => (sel === '.status-badge' ? statusBadge : null),
    querySelectorAll: () => []
  };
  const checkbox = {
    checked: true,
    dataset: { id: 'ms-1' },
    classList: { contains: (name) => name === 'ms-checkbox' },
    closest: (sel) => (sel === '.goal-card' ? card : null)
  };
  const container = {
    classList: { add() {}, remove() {}, contains: () => true },
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => true,
    addEventListener: (type, handler) => { handlers[type] = handler; },
    getClientRects: () => [{ width: 10, height: 10, top: 0, bottom: 10 }]
  };
  const window = {
    addEventListener() {},
    innerHeight: 800,
    MJStorage: {
      getData: () => [goal],
      getItem: () => JSON.parse(JSON.stringify(goal)),
      addItem: () => ({ id: 'goal-1' }),
      updateItem: (collection, id, patch) => { updates.push(patch); return { id }; },
      generateId: () => 'gen-1',
      pendingWrite: pendingFactory
    },
    I18n: { t: (k) => k },
    escapeHTML: (value) => String(value == null ? '' : value),
    App: { showToast: (msg, type) => toasts.push([msg, type]), closeModal() {} }
  };
  window.window = window;
  const document = {
    getElementById: (id) => (id === 'section-goals' ? container : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'ltr' },
    activeElement: null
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
  window.Goals.init();
  return { Goals: window.Goals, toasts, updates, handlers, checkbox, statusBadge };
}

test('the last milestone celebrates only once its write lands', async () => {
  const goal = { id: 'goal-1', status: 'active', milestones: [{ id: 'ms-1', text: 'Only', completed: false }] };
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const h = loadMilestoneHarness(() => pending, goal);

  h.handlers.change({ target: h.checkbox });
  assert.deepEqual(h.toasts, [], 'nothing is celebrated while the write is in flight');
  assert.equal(h.statusBadge.className, 'status-badge active', 'and the badge has not moved yet');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.deepEqual(h.toasts, [['Goal completed! Outstanding achievement.', 'success']], 'the celebration lands with the write');
  assert.equal(h.statusBadge.className, 'status-badge completed');
});

test('a refused milestone write never celebrates the goal', async () => {
  const goal = { id: 'goal-1', status: 'active', milestones: [{ id: 'ms-1', text: 'Only', completed: false }] };
  const h = loadMilestoneHarness(() => Promise.resolve(false), goal);

  h.handlers.change({ target: h.checkbox });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(h.toasts, [], 'a refused write is not a completion');
  assert.equal(h.statusBadge.className, 'status-badge active');
});

test('applying a plan reports its tasks only after they are saved', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const { Goals, toasts } = load(() => pending);

  Goals._announcePlanApplied(3, 2);
  assert.deepEqual(toasts, [], 'nothing is announced while the task writes are in flight');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.equal(toasts.length, 1);
  assert.match(toasts[0][0], /3 milestones and 2 new tasks/);
});

test('a refused plan write does not report the plan as applied', async () => {
  const { Goals, toasts } = load(() => Promise.resolve(false));
  Goals._announcePlanApplied(3, 2);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(toasts, [], 'a refused write reports nothing');
});
