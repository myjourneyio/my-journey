/**
 * A goal is only complete when every milestone is done.
 *
 * The completion decision used the rounded display percentage, so 199 of 200
 * milestones read as 100% and the goal was marked completed and celebrated while
 * one milestone was still unchecked.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

function load() {
  const window = {
    addEventListener() {},
    MJStorage: { getData: () => [], getItem: () => null, updateItem: () => null, pendingWrite: () => null },
    I18n: { t: (k) => k },
    App: { showToast() {} }
  };
  window.window = window;
  const document = {
    getElementById: () => null,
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
  return window.Goals;
}

function milestones(doneCount, total) {
  return Array.from({ length: total }, (_, i) => ({ id: 'm' + i, text: 'm' + i, completed: i < doneCount }));
}

test('199 of 200 milestones is not complete and does not display 100%', () => {
  const Goals = load();
  const state = Goals.milestoneCompletion({ milestones: milestones(199, 200) });

  assert.equal(state.allDone, false, 'one milestone is still unchecked');
  assert.equal(state.percent, 99, 'the display does not claim 100%');
});

test('every milestone done is complete at 100%', () => {
  const Goals = load();
  const state = Goals.milestoneCompletion({ milestones: milestones(3, 3) });

  assert.equal(state.allDone, true);
  assert.equal(state.percent, 100);
});

test('a goal with no milestones is not complete', () => {
  const Goals = load();
  const state = Goals.milestoneCompletion({ milestones: [] });

  assert.equal(state.allDone, false);
  assert.equal(state.percent, 0);
});

test('ordinary rounding is kept below the top', () => {
  const Goals = load();
  assert.equal(Goals.milestoneCompletion({ milestones: milestones(2, 3) }).percent, 67);
  assert.equal(Goals.milestoneCompletion({ milestones: milestones(1, 3) }).percent, 33);
});
