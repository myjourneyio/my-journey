'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function calendarHarness({ renderClose = false } = {}) {
  const listeners = {};
  const fields = {};
  const saved = [];
  const messages = [];
  let focus;
  const focusCalls = [];
  for (const [id, value] of Object.entries({
    'ev-title': '', 'ev-date': '', 'ev-type': 'event',
    'ev-color': '#5B7FFF', 'ev-notes': 'Draft notes'
  })) {
    fields[id] = { id, value, focus() { focus = this; focusCalls.push(this.id); }, closest() { return null; } };
  }
  const container = {
    addEventListener(type, listener) { listeners[type] = listener; },
    querySelector(selector) { return fields[selector.slice(1)]; }
  };
  const save = fields['save-event'] = {
    id: 'save-event',
    closest(selector) { return selector === '#save-event' ? this : null; },
    click() { listeners.click({ target: this, detail: 0 }); },
    tap() { focus = this; listeners.click({ target: this, detail: 1 }); }
  };
  const document = {
    getElementById(id) { return id === 'section-calendar' ? container : fields[id]; },
    get activeElement() { return focus; },
    startViewTransition(update) { if (renderClose) update(); }
  };
  const window = {
    I18n: { t: key => 'translated:' + key },
    App: { showToast: (text, type) => messages.push([text, type]) },
    escapeHTML: value => String(value),
    MJStorage: {
      addItem(collection, record) {
        saved.push([collection, { ...record }]);
        return { ...record, id: 'saved-event' };
      },
      getData(collection) {
        return saved.filter(([name]) => name === collection).map(([, item]) => ({ ...item, id: 'saved-event' }));
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/calendar.js'), 'utf8'), { window, document });
  window.Calendar.init();
  function enter(id, options) {
    let prevented = false;
    listeners.keydown({ key: 'Enter', target: fields[id], preventDefault() { prevented = true; }, ...options });
    return prevented;
  }
  return { container, fields, saved, messages, focusCalls, get focus() { return focus; }, save, enter };
}

test('Calendar title Enter shares Save validation and exact persistence', () => {
  const h = calendarHarness();
  assert.equal(h.enter('ev-title'), true);
  assert.deepEqual(h.messages.pop(), ['translated:calendar.title_required', 'error']);
  h.fields['ev-title'].value = '  لقاء QA  ';
  assert.equal(h.enter('ev-title'), true);
  assert.deepEqual(h.messages.pop(), ['translated:calendar.date_required', 'error']);
  assert.equal(h.focus, h.fields['ev-date']);
  assert.equal(h.fields['ev-title'].value, '  لقاء QA  ');
  assert.deepEqual(h.saved, []);
  h.fields['ev-date'].value = '2026-12-19';
  assert.equal(h.enter('ev-title'), true);
  assert.deepEqual(h.saved, [['mj_events', { title: 'لقاء QA', date: '2026-12-19', type: 'event', color: '#5B7FFF', notes: 'Draft notes' }]]);
  assert.deepEqual(h.messages.pop(), ['translated:calendar.event_saved', 'success']);
});

test('Explicit Calendar Save with a blank title returns to Title without changing the draft', () => {
  const h = calendarHarness();
  h.fields['ev-title'].value = '  ';
  h.fields['ev-type'].value = 'reminder';
  h.fields['ev-color'].value = '#228844';
  h.save.tap();
  assert.equal(h.focus, h.fields['ev-title']);
  assert.deepEqual(h.focusCalls, ['ev-title']);
  assert.deepEqual(h.messages.pop(), ['translated:calendar.title_required', 'error']);
  assert.equal(h.fields['ev-title'].value, '  ');
  assert.equal(h.fields['ev-date'].value, '');
  assert.equal(h.fields['ev-type'].value, 'reminder');
  assert.equal(h.fields['ev-color'].value, '#228844');
  assert.equal(h.fields['ev-notes'].value, 'Draft notes');
  h.enter('ev-title');
  assert.deepEqual(h.focusCalls, ['ev-title'], 'do not replace correct focus on Title Enter');
  assert.deepEqual(h.saved, []);
});

test('Calendar does not intercept modified, repeated, composing or non-title Enter', () => {
  const h = calendarHarness();
  h.fields['ev-title'].value = 'Ready';
  h.fields['ev-date'].value = '2026-12-19';
  for (const option of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'repeat', 'isComposing', 'defaultPrevented']) {
    assert.equal(h.enter('ev-title', { [option]: true }), false, option);
  }
  assert.equal(h.enter('ev-title', { keyCode: 229 }), false);
  for (const id of ['ev-date', 'ev-type', 'ev-color', 'ev-notes']) assert.equal(h.enter(id), false, id);
  assert.deepEqual(h.saved, []);
  assert.deepEqual(h.messages, []);
  h.save.click();
  assert.equal(h.saved.length, 1);
});


test('Calendar save selects the stored civil date and shows the new event in the existing close render', () => {
  const h = calendarHarness({ renderClose: true });
  h.fields['ev-title'].value = 'Library review';
  h.fields['ev-date'].value = '2031-01-03';
  assert.equal(h.enter('ev-title'), true);
  assert.equal(h.saved.length, 1);
  assert.match(h.container.innerHTML, /calendar-day [^"\n]*selected[^"\n]*" data-date="2031-01-03"/);
  assert.match(h.container.innerHTML, /January 2031/);
  assert.match(h.container.innerHTML, /class="event-item"[^>]*>[\s\S]*Library review/);
});
