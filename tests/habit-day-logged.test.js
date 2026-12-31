/**
 * A habit day counts as logged wherever it was recorded.
 *
 * The streak counted a day in entries OR history, while the grid, today's state
 * and the toggle read only entries. An imported habit therefore showed a streak
 * with empty cells, and unchecking a cell could not remove the completion the
 * streak was counting.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

function loadStorage() {
  const store = {};
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    key: (i) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; }
  };
  class CustomEventStub {
    constructor(type, params) { this.type = type; this.detail = (params && params.detail) || null; }
  }
  const window = {
    localStorage,
    indexedDB: undefined,
    navigator: {},
    CustomEvent: CustomEventStub,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {}
  };
  const sandbox = {
    window,
    document: { createElement: () => ({ innerHTML: '', content: { querySelectorAll: () => [] } }) },
    localStorage,
    navigator: window.navigator,
    CustomEvent: CustomEventStub,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Promise
  };
  window.window = window;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'storage.js'), 'utf8'), sandbox);
  return window.MJStorage;
}

const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
};

test('a day recorded in history counts as logged', () => {
  const Storage = loadStorage();
  const habit = { entries: {}, history: { [day(0)]: true } };

  assert.equal(Storage.isHabitDayLogged(habit, day(0)), true);
});

test('a day recorded in entries counts as logged', () => {
  const Storage = loadStorage();
  const habit = { entries: { [day(0)]: true }, history: {} };

  assert.equal(Storage.isHabitDayLogged(habit, day(0)), true);
});

test('a day in neither is not logged', () => {
  const Storage = loadStorage();
  const habit = { entries: { [day(1)]: true }, history: { [day(2)]: true } };

  assert.equal(Storage.isHabitDayLogged(habit, day(0)), false);
});

test('the streak and the day check agree for a history-only habit', () => {
  const Storage = loadStorage();
  const habit = { entries: {}, history: { [day(0)]: true, [day(1)]: true, [day(2)]: true } };

  assert.equal(Storage.calculateHabitStreak(habit, new Date()), 3, 'the streak counts them');
  assert.equal(Storage.isHabitDayLogged(habit, day(0)), true, 'and today reads as logged');
  assert.equal(Storage.isHabitDayLogged(habit, day(2)), true, 'including the oldest one');
});

test('a plain entries map still works', () => {
  const Storage = loadStorage();
  const entries = { [day(0)]: true, [day(1)]: true };

  assert.equal(Storage.isHabitDayLogged(entries, day(0)), true);
  assert.equal(Storage.calculateHabitStreak(entries, new Date()), 2);
});

test('the grid and the toggle read the same rule as the streak', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'progress.js'), 'utf8');
  assert.ok(source.includes('const isCompleted = habitDayLogged(h, dateStr);'),
    'grid cells must use the shared rule');
  assert.ok(source.includes('const isNowCompleted = !habitDayLogged(habit, dateStr);'),
    'the toggle must decide from the shared rule');
  assert.ok(source.includes('delete history[dateStr];'),
    'unchecking must clear a day that came from history too');
});
