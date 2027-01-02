/**
 * Mobile UI fixes test suite.
 * Covers the fixes for the phone-screenshot issues:
 * 1. A plain note whose lines are all "[ ]"/"[x]" markers opens as an interactive checklist.
 * 2. A mixed note (markers plus prose) still opens as a plain note.
 * 3. Scrollable chip/tab rows keep full-width items (flex-shrink: 0) instead of clipping text.
 * 4. Toasts lift above an open modal's footer bar.
 * 5. The goal sheet milestones header is laid out with flex (no overlap with AI Action Planner).
 * 6. The optional pitfalls field uses the primary accent, not the red secondary accent.
 * 7. The goal details panel has no duplicated date input (the due chip owns the date).
 * 8. "Desktop" notification wording is device-neutral in all four i18n places.
 * 9. Zero emojis in the touched files.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

// Same minimal browser-like mock style as tests/checklist-notes.test.js
function createMockWindow() {
  const mockStorage = {
    _data: {
      mj_braindump: [],
      mj_goals: [],
      mj_tasks: [],
      mj_events: [],
      mj_journal: [],
      mj_habits: [],
      mj_folders: []
    },
    generateId() {
      return 'gen_' + Math.random().toString(36).substring(2, 9);
    },
    getData(key) {
      return this._data[key] || [];
    },
    getItem(key, id) {
      const list = this._data[key] || [];
      return list.find(item => item.id === id) || null;
    },
    addItem(key, item) {
      const id = item.id || this.generateId();
      const stored = { ...item, id, createdAt: new Date().toISOString() };
      if (!this._data[key]) this._data[key] = [];
      this._data[key].push(stored);
      return stored;
    },
    updateItem(key, id, updates) {
      const list = this._data[key] || [];
      const idx = list.findIndex(item => item.id === id);
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...updates, updatedAt: new Date().toISOString() };
        return list[idx];
      }
      return null;
    },
    deleteItem(key, id) {
      const list = this._data[key] || [];
      this._data[key] = list.filter(item => item.id !== id);
    },
    getAllItems() {
      return { ...this._data };
    }
  };

  return {
    MJStorage: mockStorage,
    escapeHTML(str) {
      return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
    sanitizeHTML(str) {
      return String(str || '');
    },
    I18n: {
      t(key, params) {
        if (key === 'braindump.checklist_progress') {
          return `${params?.done ?? 0}/${params?.total ?? 0}`;
        }
        return key;
      }
    },
    App: {
      showToast() {},
      confirmDelete(cb) { if (cb) cb(); },
      openModal() {},
      closeModal() {}
    }
  };
}

function createMockDocument() {
  return {
    getElementById(id) {
      if (id === 'modal-view-braindump') {
        return {
          dataset: {},
          querySelector(sel) {
            if (sel === '#view-braindump-title') return { value: '' };
            return null;
          },
          querySelectorAll() { return []; }
        };
      }
      if (id === 'view-braindump-editor-container') return { style: {} };
      if (id === 'view-braindump-checklist-container') return { style: {}, innerHTML: '' };
      if (id === 'view-braindump-ai-toolbar') return { style: {} };
      if (id === 'modal-convert-type-btn') return { setAttribute() {}, querySelector() { return null; } };
      if (id === 'modal-convert-type-label') { return { textContent: '', setAttribute() {} }; }
      return null;
    }
  };
}

function withMockWindow(fn) {
  const mockWin = createMockWindow();
  mockWin.document = createMockDocument();
  const globalBackup = global.window;
  global.window = mockWin;
  try {
    eval(read('js/braindump.js'));
    fn(mockWin, mockWin.BrainDump);
  } finally {
    global.window = globalBackup;
  }
}

test('note whose lines are all [ ]/[x] markers converts to a checklist on open', () => {
  withMockWindow((mockWin, bd) => {
    const note = mockWin.MJStorage.addItem('mj_braindump', {
      title: 'Groceries',
      type: 'note',
      text: '[ ] Apples\n[x] Oranges\n[ ] '
    });

    bd.openThoughtModal(note.id);

    const updated = mockWin.MJStorage.getItem('mj_braindump', note.id);
    assert.equal(updated.type, 'checklist');
    assert.ok(Array.isArray(updated.items));
    assert.equal(updated.items.length, 3);
    assert.equal(updated.items[0].text, 'Apples');
    assert.equal(updated.items[0].completed, false);
    assert.equal(updated.items[2].completed, true);
  });
});

test('note mixing [ ] markers with prose stays a plain note', () => {
  withMockWindow((mockWin, bd) => {
    const note = mockWin.MJStorage.addItem('mj_braindump', {
      title: 'Mixed',
      type: 'note',
      text: '[ ] Milk\nRemember to call Sam'
    });

    bd.openThoughtModal(note.id);

    const updated = mockWin.MJStorage.getItem('mj_braindump', note.id);
    assert.equal(updated.type, 'note');
    assert.ok(!Array.isArray(updated.items) || updated.items.length === 0);
  });
});

test('scrollable chip and tab rows keep full-width items', () => {
  const sections = read('css/sections.css');
  const pillBlocks = sections.match(/\.folder-tab-pill \{[^}]*\}/g) || [];
  assert.ok(pillBlocks.length > 0, 'folder-tab-pill rule must exist');
  assert.ok(pillBlocks.some(b => b.includes('flex-shrink: 0')), 'folder-tab-pill must not shrink (clipped chip text)');

  const components = read('css/components.css');
  assert.ok(
    /\.ai-assistant-toolbar > \.ai-toolbar-btn,[\s\S]*?flex:\s*0 0 auto;/.test(components) &&
    /@media \(max-width: 768px\) \{\s*\.ai-assistant-toolbar \{[\s\S]*?flex:\s*0 0 auto;/.test(components),
    'AI toolbar buttons must not shrink on small screens'
  );
});

test('toasts lift above an open modal footer bar', () => {
  const mobile = read('css/mobile.css');
  assert.ok(
    mobile.includes('body:has(.modal-overlay.active) .toast-container'),
    'mobile.css must raise the toast container when a modal overlay is active'
  );
});

test('goal sheet milestones header is a flex row', () => {
  const components = read('css/components.css');
  const block = components.match(/\.qc-milestones-header \{[^}]*\}/);
  assert.ok(block, 'qc-milestones-header rule must exist');
  assert.ok(block[0].includes('display: flex'), 'milestones header must use flex so the AI Action Planner button cannot overlap the title');
});

test('optional pitfalls fields use the primary accent, not the error-red secondary', () => {
  const components = read('css/components.css');
  const block = components.match(/\.qc-goal-pitfalls \{[^}]*\}/g) || [];
  const accentBlock = block.find(b => b.includes('border-inline-start'));
  assert.ok(accentBlock, 'qc-goal-pitfalls accent border rule must exist');
  assert.ok(!accentBlock.includes('var(--accent-secondary)'), 'accent border must not use the red secondary accent');

  const goals = read('js/goals.js');
  const pitfallsFieldLine = goals.split("\n").find(l => l.includes('id="goal-pitfalls"')) || "";
  assert.ok(!pitfallsFieldLine.includes("accent-secondary"), "desktop goal form pitfalls field must not use the red accent border");

  const html = read('index.html');
  assert.ok(!html.includes('id="ai-goal-plan-pitfalls" class="textarea" rows="3" style="border-left: 3px solid var(--accent-secondary)'), 'AI goal planner textarea must not use the red accent border');
});

test('goal details panel has no duplicated date input', () => {
  const qc = read('js/quick-capture.js');
  assert.ok(!qc.includes('class="input qc-goal-deadline"'), 'goal details panel must not render its own date input; the due chip owns the date');

  assert.ok(
    !qc.includes("placeholder=\"${escapeHtml(t('quick_capture.pitfalls_optional'"),
    'pitfalls placeholder must not duplicate the label text'
  );
});

test('notification wording is device-neutral in all four i18n places', () => {
  const en = JSON.parse(read('locales/en.json'));
  const ar = JSON.parse(read('locales/ar.json'));
  const i18n = read('js/i18n.js');

  assert.ok(!en['settings.notif_desktop_title'].includes('Desktop'), 'en title must not say Desktop');
  assert.ok(!en['settings.notif_desktop_desc'].includes('background tab'), 'en desc must not assume a background tab');
  assert.ok(!en['reminders.notif_test_alert_body'].includes('Desktop'), 'en test alert must not say Desktop');
  assert.ok(!ar['settings.notif_desktop_title'].includes('سطح المكتب'), 'ar title must not say desktop');
  assert.ok(!ar['settings.notif_desktop_desc'].includes('علامة تبويب خلفية'), 'ar desc must not assume a background tab');
  assert.ok(!ar['reminders.notif_test_alert_body'].includes('سطح المكتب'), 'ar test alert must not say desktop');

  assert.ok(i18n.includes(`"settings.notif_desktop_title": ${JSON.stringify(en['settings.notif_desktop_title'])}`), 'i18n.js EN dict must match en.json');
  assert.ok(i18n.includes(`"settings.notif_desktop_title": ${JSON.stringify(ar['settings.notif_desktop_title'])}`), 'i18n.js AR dict must match ar.json');
  assert.ok(i18n.includes(`"reminders.notif_test_alert_body": ${JSON.stringify(en['reminders.notif_test_alert_body'])}`), 'i18n.js EN dict must match en.json');
  assert.ok(i18n.includes(`"reminders.notif_test_alert_body": ${JSON.stringify(ar['reminders.notif_test_alert_body'])}`), 'i18n.js AR dict must match ar.json');
});

test('zero emojis in touched files', () => {
  const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const touched = [
    'css/components.css',
    'css/sections.css',
    'css/mobile.css',
    'js/braindump.js',
    'js/quick-capture.js',
    'js/goals.js',
    'js/settings.js',
    'js/i18n.js',
    'locales/en.json',
    'locales/ar.json',
    'index.html',
    'sw.js'
  ];
  for (const rel of touched) {
    assert.ok(!emojiRegex.test(read(rel)), `Emoji found in ${rel}`);
  }
});
