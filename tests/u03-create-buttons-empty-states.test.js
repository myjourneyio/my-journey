'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function makeMockEl(id, extra) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    id: id || '',
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    dataset: {},
    scrollTop: 0,
    clientWidth: 320,
    classList: {
      add(...n) { n.forEach(x => classes.add(x)); },
      remove(...n) { n.forEach(x => classes.delete(x)); },
      toggle(n, f) {
        const next = f === undefined ? !classes.has(n) : !!f;
        if (next) classes.add(n); else classes.delete(n);
        return next;
      },
      contains(n) { return classes.has(n); }
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    removeAttribute(k) { delete attrs[k]; },
    addEventListener(t, fn) { (listeners[t] || (listeners[t] = [])).push(fn); },
    removeEventListener(t, fn) {
      if (!listeners[t]) return;
      listeners[t] = listeners[t].filter(f => f !== fn);
    },
    dispatch(t, evt) { (listeners[t] || []).forEach(fn => fn(evt || { preventDefault() {}, stopPropagation() {} })); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest(sel) {
      if (sel && sel.startsWith('#') && el.id === sel.slice(1)) return el;
      return null;
    },
    focus() {},
    ...(extra || {})
  };
  return el;
}

function createU03Env(locale, width) {
  const store = {};
  const collections = {
    mj_braindump: [],
    mj_braindump_bin: [],
    mj_tasks: [],
    mj_goals: [],
    mj_habits: [],
    mj_journal: [],
    mj_events: [],
    mj_folders: []
  };
  let nextId = 1;
  const elements = {
    'section-braindump': makeMockEl('section-braindump', { clientWidth: width || 320 }),
    'section-tasks': makeMockEl('section-tasks', { clientWidth: width || 320 }),
    'section-goals': makeMockEl('section-goals', { clientWidth: width || 320 }),
    'section-journal': makeMockEl('section-journal', { clientWidth: width || 320 }),
    'section-dashboard': makeMockEl('section-dashboard', { clientWidth: width || 320 }),
    'modal-view-braindump': makeMockEl('modal-view-braindump'),
    'view-braindump-title': makeMockEl('view-braindump-title'),
    'view-braindump-editor-container': makeMockEl('view-braindump-editor-container'),
    'view-braindump-checklist-container': makeMockEl('view-braindump-checklist-container'),
    'view-braindump-ai-toolbar': makeMockEl('view-braindump-ai-toolbar'),
    'view-braindump-editor': makeMockEl('view-braindump-editor'),
    'view-braindump-related': makeMockEl('view-braindump-related'),
    'view-braindump-related-list': makeMockEl('view-braindump-related-list'),
    'view-braindump-date': makeMockEl('view-braindump-date'),
    'view-folder-dropdown-menu': makeMockEl('view-folder-dropdown-menu'),
    'view-braindump-folder': makeMockEl('view-braindump-folder'),
    'view-folder-selected-name': makeMockEl('view-folder-selected-name'),
    'main-content': makeMockEl('main-content')
  };

  elements['modal-view-braindump'].querySelector = (sel) => {
    if (sel && sel.startsWith('#')) return elements[sel.slice(1)] || null;
    return null;
  };

  const docMock = {
    documentElement: makeMockEl('html', { attributes: { dir: locale === 'ar' ? 'rtl' : 'ltr' } }),
    body: makeMockEl('body'),
    createElement(tag) {
      let rawText = '';
      let html = '';
      return {
        tagName: String(tag || 'div').toUpperCase(),
        get textContent() { return rawText; },
        set textContent(v) {
          rawText = String(v == null ? '' : v);
          html = rawText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        },
        get innerHTML() { return html; },
        set innerHTML(v) { html = String(v == null ? '' : v); }
      };
    },
    getElementById(id) { return elements[id] || null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };
  docMock.documentElement.getAttribute = (k) => (k === 'dir' ? (locale === 'ar' ? 'rtl' : 'ltr') : null);

  const storageMock = {
    getData(k) { return (collections[k] || []).slice(); },
    setData(k, list) { collections[k] = (list || []).slice(); return collections[k]; },
    addItem(k, item) {
      const list = collections[k] || (collections[k] = []);
      const created = Object.assign({}, item, { id: item.id || ('id-' + nextId++), createdAt: new Date().toISOString() });
      list.push(created);
      return created;
    },
    getItem(k, id) { return (collections[k] || []).find(i => i && i.id === id) || null; },
    generateId() { return 'id-' + nextId++; }
  };

  const openedModals = [];
  const quickCaptureCalls = [];
  const winMock = {
    innerWidth: width || 320,
    localStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem(k, v) { store[k] = String(v); },
      removeItem(k) { delete store[k]; }
    },
    document: docMock,
    navigator: { onLine: false, language: locale === 'ar' ? 'ar' : 'en-US' },
    MJStorage: storageMock,
    escapeHTML: (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;'),
    sanitizeHTML: (h) => String(h || ''),
    MobileNav: { isMobile: () => (width || 320) <= 768 },
    QuickCapture: {
      getInlineHtml: () => '',
      open(opts) { quickCaptureCalls.push(opts); },
      focusInline(kind) { quickCaptureCalls.push({ kind, inline: true }); }
    },
    App: {
      openModal(id) { openedModals.push(id); },
      showToast() {},
      navigate() {},
      withViewTransition(fn) { fn(); }
    },
    lucide: { createIcons() {} },
    addEventListener() {},
    removeEventListener() {}
  };
  winMock.window = winMock;

  global.window = winMock;
  global.localStorage = winMock.localStorage;
  global.document = docMock;
  Object.defineProperty(global, 'navigator', { value: winMock.navigator, configurable: true, writable: true });

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');
  if (locale === 'ar' && typeof I18n.setLocale === 'function') I18n.setLocale('ar');
  else if (typeof I18n.init === 'function') {
    I18n.init();
    if (locale === 'ar' && typeof I18n.setLocale === 'function') I18n.setLocale('ar');
  }
  winMock.I18n = I18n;

  ['../js/braindump.js', '../js/tasks.js', '../js/journal.js'].forEach(mod => {
    delete require.cache[require.resolve(mod)];
    require(mod);
  });
  winMock.BrainDump.init();
  winMock.Tasks.init();
  winMock.Journal.init();

  return { env: winMock, elements, collections, openedModals, quickCaptureCalls };
}

test('U03 CSS: mobile layout keeps floating + away from dashboard actions and keeps Notes/Tasks/Goals empty CTAs visible', () => {
  const mobCss = readRel('css/mobile.css');

  // Floating + clearance for Dashboard Getting started actions in LTR & RTL via logical inset padding
  assert.match(mobCss, /#section-dashboard\s+\.getting-started-item\s*\{[^}]*flex-wrap:\s*wrap;[^}]*padding-inline-end:\s*4\.5rem;/s);
  assert.match(mobCss, /#section-dashboard\s+\.getting-started-action\s*\{[^}]*margin-inline-start:\s*0;[^}]*flex-basis:\s*100%;[^}]*padding-inline-start:/s);

  // WebView 66 needs physical offsets. Modern flex gap must stay disabled.
  assert.match(mobCss, /\.getting-started-item\s*\{[^}]*\sgap: 0;\s*padding-right: 4\.5rem;/);
  assert.match(mobCss, /\[dir="rtl"\] #section-dashboard \.getting-started-item\s*\{\s*padding-right: 1rem;\s*padding-left: 4\.5rem;/);
  assert.match(mobCss, /\.getting-started-label\s*\{[^}]*padding-left: 0\.5rem;/);
  assert.match(mobCss, /\[dir="rtl"\] #section-dashboard \.getting-started-label\s*\{\s*padding-left: 0;\s*padding-right: 0\.5rem;/);
  assert.match(mobCss, /\.getting-started-action\s*\{\s*margin: 0\.2rem 0 0;[^}]*padding-left: 1\.55rem;/);
  assert.match(mobCss, /\[dir="rtl"\] #section-dashboard \.getting-started-action\s*\{\s*padding-left: 0;\s*padding-right: 1\.55rem;/);

  // Empty-state CTAs must NOT be hidden in mobile CSS
  assert.doesNotMatch(mobCss, /#section-braindump\s+\.empty-state-cta/);
  assert.doesNotMatch(mobCss, /#section-tasks\s+\.empty-state-cta/);
  assert.doesNotMatch(mobCss, /#section-goals\s+\.empty-state-cta/);
});

test('U03 Behavior at 320px EN (LTR) & AR (RTL): empty Notes/Tasks show consistent copy, visible New note & Add task buttons open forms, and Export CSV stays hidden when empty', () => {
  for (const locale of ['en', 'ar']) {
    const { env, elements, openedModals, quickCaptureCalls } = createU03Env(locale, 320);

    // 1. Empty Notes wording & direct "New note" CTA opening note modal at 320px
    env.BrainDump.render();
    const bdHtml = elements['section-braindump'].innerHTML;
    assert.ok(bdHtml.includes('class="btn btn-primary empty-state-cta"'), `${locale} Notes must render primary empty CTA`);
    assert.ok(bdHtml.includes('data-empty-action="add-thought"'));
    if (locale === 'en') {
      assert.ok(bdHtml.includes('No notes yet'));
      assert.ok(bdHtml.includes('>New note<'));
      assert.equal(bdHtml.includes('No thoughts yet'), false);
    } else {
      assert.ok(bdHtml.includes('\u0644\u0627 \u062a\u0648\u062c\u062f \u0645\u0644\u0627\u062d\u0638\u0627\u062a \u0628\u0639\u062f'));
      assert.ok(bdHtml.includes('>\u0645\u0644\u0627\u062d\u0638\u0629 \u062c\u062f\u064a\u062f\u0629<'));
    }

    const tapEmptyNoteBtn = {
      closest(sel) { return sel === '.empty-state-cta[data-empty-action="add-thought"]' ? this : null; }
    };
    elements['section-braindump'].dispatch('click', { target: tapEmptyNoteBtn, preventDefault() {} });
    assert.equal(openedModals.includes('modal-view-braindump'), true, `${locale} tapping New note at 320px must open note modal`);

    // 2. Empty Tasks hides Export CSV when 0 tasks, keeps Add task CTA visible and opens task capture
    env.Tasks.render();
    const emptyTasksHtml = elements['section-tasks'].innerHTML;
    assert.equal(emptyTasksHtml.includes('id="export-tasks-csv-btn"'), false, `${locale} must hide Export CSV with 0 tasks`);
    assert.ok(emptyTasksHtml.includes('data-empty-action="add-task"'));
    if (locale === 'en') {
      assert.ok(emptyTasksHtml.includes('>Add Task<'));
    } else {
      assert.ok(emptyTasksHtml.includes('>\u0625\u0636\u0627\u0641\u0629 \u0645\u0647\u0645\u0629<'));
    }

    const tapEmptyTaskBtn = {
      closest(sel) { return sel === '.empty-state-cta[data-empty-action="add-task"]' ? this : null; }
    };
    elements['section-tasks'].dispatch('click', { target: tapEmptyTaskBtn, preventDefault() {} });
    assert.equal(quickCaptureCalls.length, 1);
    assert.deepEqual(quickCaptureCalls[0], { kind: 'task', source: 'tasks' });

    // Once a task exists, Export CSV appears again
    env.MJStorage.addItem('mj_tasks', { title: 'Real task', status: 'todo' });
    env.Tasks.render();
    assert.ok(elements['section-tasks'].innerHTML.includes('id="export-tasks-csv-btn"'));

    // 3. Journal hides Export CSV when empty and shows when entries exist
    env.Journal.render();
    assert.equal(elements['section-journal'].innerHTML.includes('id="export-journal-csv-btn"'), false);
    env.MJStorage.addItem('mj_journal', { title: 'Entry', date: '2026-12-17', content: 'Hello', mood: 'good' });
    env.Journal.render();
    assert.ok(elements['section-journal'].innerHTML.includes('id="export-journal-csv-btn"'));
  }
});

test('U03 New note opens when the pinned filter has no matches', () => {
  for (const locale of ['en', 'ar']) {
    const { env, elements, openedModals } = createU03Env(locale, 320);
    env.MJStorage.addItem('mj_braindump', { title: 'Example', pinned: false });
    env.BrainDump.setFilter('pinned');
    const section = elements['section-braindump'];
    assert.ok(section.innerHTML.includes(env.I18n.t('braindump.no_thoughts_found')));
    assert.ok(section.innerHTML.includes(`data-empty-action="add-thought">${env.I18n.t('braindump.new_note')}</button>`));
    const target = {
      closest(sel) { return sel === '.empty-state-cta[data-empty-action="add-thought"]' ? this : null; }
    };
    section.dispatch('click', { target, preventDefault() {} });
    assert.deepEqual(openedModals, ['modal-view-braindump']);
  }
});

test('U03 i18n 4-catalog parity and zero emojis across modified U03 files', () => {
  const enJson = JSON.parse(readRel('locales/en.json'));
  const arJson = JSON.parse(readRel('locales/ar.json'));
  const i18nSrc = readRel('js/i18n.js');

  for (const key of ['braindump.new_note', 'braindump.empty_title', 'braindump.no_thoughts_found']) {
    assert.ok(typeof enJson[key] === 'string' && enJson[key].length > 0);
    assert.ok(typeof arJson[key] === 'string' && arJson[key].length > 0);
    assert.ok(i18nSrc.includes(`"${key}"`));
  }

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const rel of [
    'css/mobile.css',
    'js/braindump.js',
    'js/tasks.js',
    'js/journal.js',
    'js/i18n.js',
    'locales/en.json',
    'locales/ar.json',
    'tests/u03-create-buttons-empty-states.test.js'
  ]) {
    assert.equal(emojiRe.test(readRel(rel)), false, `${rel} must contain zero emojis`);
  }
});
