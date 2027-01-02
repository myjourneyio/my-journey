/**
 * A capture that failed to save must not graft its details onto the next one.
 *
 * The recovery path restored the old description, goal fields, category and dates
 * unconditionally while protecting only the title, so a user who had already
 * started typing a new capture ended up with the previous capture's details
 * attached to the new title.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loose() {
  const f = function () {};
  return new Proxy(f, {
    get: (t, k) => {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k === 'length') return 0;
      if (k === 'value' || k === 'textContent' || k === 'innerHTML') return '';
      if (k === 'classList') return loose();
      return loose();
    },
    set: () => true,
    apply: () => loose()
  });
}

function load() {
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    createElement: () => loose(),
    body: loose(),
    documentElement: loose(),
    hidden: false,
    activeElement: null
  };
  const window = {
    document,
    addEventListener() {},
    removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  };
  window.window = window;
  const sandbox = {
    window,
    document,
    navigator: window.navigator,
    console: { log() {}, warn() {}, error() {} },
    localStorage: window.localStorage,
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'quick-capture.js'), 'utf8'), sandbox);
  return window.QuickCapture;
}

const savedState = {
  title: 'Call supplier',
  desc: 'ask about the invoice',
  goalDesc: 'ship it',
  goalPitfalls: 'time',
  goalCat: 'work',
  goalDeadline: '2027-01-15',
  milestones: [],
  category: 'work',
  dueDate: '2026-12-31',
  dateMode: 'exact',
  dateCleared: false,
  parsedDateMatch: null,
  ignoredRanges: [],
  priority: 'high'
};

function newContext(title, desc) {
  return {
    kind: 'task',
    refs: {
      titleInput: { value: title },
      descInput: { value: desc },
      goalDesc: { value: '' },
      goalPitfalls: { value: '' },
      goalCat: { value: '' },
      goalDeadline: { value: '' },
      milestonesContainer: null
    },
    category: '',
    dueDate: '',
    dateMode: 'none',
    dateCleared: false,
    parsedDateMatch: null,
    ignoredRanges: [],
    priority: 'medium'
  };
}

test('a new capture keeps its own details when an earlier save fails', () => {
  const QuickCapture = load();
  const ctx = newContext('New idea', 'my own words');

  QuickCapture._restoreComposerAfterFailedSave(ctx, savedState);

  assert.equal(ctx.refs.titleInput.value, 'New idea', 'the new title is untouched');
  assert.equal(ctx.refs.descInput.value, 'my own words', 'the new description is untouched');
  assert.equal(ctx.category, '', 'the old category is not attached');
  assert.equal(ctx.dueDate, '', 'the old date is not attached');
  assert.equal(ctx.priority, 'medium', 'the old priority is not attached');
});

test('an untouched composer gets the failed capture back', () => {
  const QuickCapture = load();
  const ctx = newContext('', '');

  QuickCapture._restoreComposerAfterFailedSave(ctx, savedState);

  assert.equal(ctx.refs.titleInput.value, 'Call supplier');
  assert.equal(ctx.refs.descInput.value, 'ask about the invoice');
  assert.equal(ctx.category, 'work');
  assert.equal(ctx.dueDate, '2026-12-31');
  assert.equal(ctx.priority, 'high');
});

test('a composer still holding the failed capture is restored too', () => {
  const QuickCapture = load();
  const ctx = newContext('Call supplier', 'ask about the invoice');

  QuickCapture._restoreComposerAfterFailedSave(ctx, savedState);

  assert.equal(ctx.category, 'work');
  assert.equal(ctx.dueDate, '2026-12-31');
});
