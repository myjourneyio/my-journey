'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Habit Name uses normal Save for plain Enter without stealing other keys', () => {
  const listeners = {};
  const saved = [];
  const toastKeys = [];
  let focusCount = 0;
  const panel = { style: { display: 'block' } };
  const name = { id: 'habit-name', value: '', closest: () => null,
    focus() { focusCount++; document.activeElement = this; } };
  const swatch = { id: '', dataset: { color: '#F59E0B' }, closest: s => s === '.habit-color-circle' ? swatch : null };
  const save = { id: 'save-habit', closest: s => s === '#save-habit' ? save : null,
    classList: { contains: () => false }, click: () => listeners.click({ target: save }) };
  const container = {
    addEventListener: (type, listener) => { listeners[type] = listener; },
    querySelector: s => ({ '#habit-name': name, '#save-habit': save })[s],
    querySelectorAll: () => []
  };
  const document = { activeElement: name,
    getElementById: id => ({ 'section-progress': container, 'habit-form-panel': panel, 'habit-name': name })[id],
    startViewTransition() {} };
  const window = {
    App: { showToast: key => toastKeys.push(key) },
    MJStorage: { addItem: (key, habit) => saved.push([key, { ...habit, entries: { ...habit.entries } }]) }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/progress.js'), 'utf8'), { window, document });
  window.Progress.init();
  function enter(options) {
    let prevented = false;
    listeners.keydown({ key: 'Enter', target: name, cancelable: true, preventDefault() { prevented = true; }, ...options });
    return prevented;
  }
  assert.equal(enter(), true);
  assert.deepEqual(toastKeys, ['progress.name_required']);
  assert.deepEqual(saved, []);
  assert.equal(focusCount, 0, 'blank Name Enter does not refocus an already focused field');
  document.activeElement = save;
  name.value = '   ';
  save.click();
  assert.deepEqual(saved, []);
  assert.equal(focusCount, 1, 'explicit blank Save sends focus to Name');
  assert.equal(document.activeElement, name);
  assert.equal(name.value, '   ');
  assert.equal(panel.style.display, 'block');
  name.value = '  قراءة daily  ';
  for (const option of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'repeat', 'isComposing', 'defaultPrevented']) {
    assert.equal(enter({ [option]: true }), false, option);
  }
  assert.equal(enter({ keyCode: 229 }), false);
  assert.equal(enter({ cancelable: false }), false);
  assert.equal(enter({ target: swatch }), false);
  for (const cls of ['habit-toggle-today-btn', 'habit-cell', 'delete-habit-btn']) {
    const target = { classList: { contains: name => name === cls } };
    assert.equal(enter({ target }), false, `${cls}: initial Enter stays native`);
    assert.equal(enter({ target, key: ' ', repeat: true }), false, `${cls}: Space stays native`);
    assert.equal(enter({ target, repeat: true }), cls !== 'delete-habit-btn', `${cls}: repeat guard is scoped`);
  }
  assert.deepEqual(saved, []);
  swatch.classList = { contains: () => false };
  listeners.click({ target: swatch });
  assert.deepEqual(saved, []);
  assert.equal(enter(), true);
  assert.deepEqual(saved, [['mj_habits', { name: 'قراءة daily', color: '#F59E0B', entries: {} }]]);
  assert.deepEqual(toastKeys, ['progress.name_required', 'progress.name_required', 'progress.habit_added']);
});
