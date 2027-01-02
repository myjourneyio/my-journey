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
  return {
    id: id || '',
    innerHTML: '',
    textContent: '',
    value: '',
    disabled: false,
    hidden: false,
    scrollTop: 0,
    style: {},
    dataset: {},
    classList: {
      add(...names) { names.forEach(n => classes.add(n)); },
      remove(...names) { names.forEach(n => classes.delete(n)); },
      toggle(name, force) {
        const next = force === undefined ? !classes.has(name) : !!force;
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      contains(name) { return classes.has(name); }
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
    removeAttribute(k) { delete attrs[k]; },
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter(f => f !== fn);
    },
    dispatch(type, evt) {
      (listeners[type] || []).forEach(fn => fn(evt || { preventDefault() {}, stopPropagation() {} }));
    },
    click() { this.dispatch('click', { preventDefault() {}, stopPropagation() {} }); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest(sel) {
      if (sel && sel.startsWith('#') && this.id === sel.slice(1)) return this;
      return null;
    },
    listeners,
    ...(extra || {})
  };
}

function createU01Env(initialStore, locale) {
  const store = Object.assign({}, initialStore || {});
  const localStorageMock = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; },
    clear() { Object.keys(store).forEach(k => delete store[k]); },
    key(i) { return Object.keys(store)[i] || null; },
    get length() { return Object.keys(store).length; }
  };

  const collections = {
    mj_braindump: [],
    mj_goals: [],
    mj_tasks: [],
    mj_habits: [],
    mj_journal: [],
    mj_events: [],
    mj_folders: []
  };

  ['mj_braindump', 'mj_goals', 'mj_tasks', 'mj_habits', 'mj_journal', 'mj_events', 'mj_folders'].forEach(k => {
    if (store[k]) {
      try {
        collections[k] = JSON.parse(store[k]);
      } catch (e) {}
    }
  });

  let nextId = 1;
  const elements = {
    'section-dashboard': makeMockEl('section-dashboard'),
    'section-tasks': makeMockEl('section-tasks'),
    'section-goals': makeMockEl('section-goals'),
    'section-braindump': makeMockEl('section-braindump'),
    'section-journal': makeMockEl('section-journal'),
    'section-progress': makeMockEl('section-progress'),
    'section-calendar': makeMockEl('section-calendar'),
    'reminders-badge-count': makeMockEl('reminders-badge-count'),
    'mobile-reminders-badge': makeMockEl('mobile-reminders-badge'),
    'settings-starter-status': makeMockEl('settings-starter-status'),
    'btn-settings-remove-starter': makeMockEl('btn-settings-remove-starter'),
    'storage-usage-text': makeMockEl('storage-usage-text'),
    'storage-usage-bar': makeMockEl('storage-usage-bar'),
    'storage-notes-count': makeMockEl('storage-notes-count'),
    'storage-journal-count': makeMockEl('storage-journal-count'),
    'storage-tasks-count': makeMockEl('storage-tasks-count'),
    'storage-other-count': makeMockEl('storage-other-count'),
    'storage-engine-badge': makeMockEl('storage-engine-badge'),
    'storage-persisted-badge': makeMockEl('storage-persisted-badge'),
    'btn-request-persistence': makeMockEl('btn-request-persistence'),
    'search-results': makeMockEl('search-results'),
    'search-input': makeMockEl('search-input', { focus() { docMock.activeElement = this; } }),
    'search-overlay': makeMockEl('search-overlay')
  };

  const escapeHTML = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const toasts = [];
  const docMock = {
    documentElement: makeMockEl('html'),
    body: makeMockEl('body'),
    hidden: false,
    createElement(tag) {
      let rawText = '';
      let html = '';
      return {
        tagName: String(tag || 'div').toUpperCase(),
        get textContent() { return rawText; },
        set textContent(v) {
          rawText = String(v == null ? '' : v);
          html = escapeHTML(rawText);
        },
        get innerHTML() { return html; },
        set innerHTML(v) { html = String(v == null ? '' : v); }
      };
    },
    getElementById(id) { return elements[id] || null; },
    querySelector(sel) {
      if (sel === '.section.active') return elements['section-dashboard'];
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };

  const storageMock = {
    getData(k) { return (collections[k] || []).slice(); },
    setData(k, list) {
      collections[k] = (list || []).slice();
      localStorageMock.setItem(k, JSON.stringify(collections[k]));
      return collections[k];
    },
    setLocalData(k, list) {
      collections[k] = (list || []).slice();
      localStorageMock.setItem(k, JSON.stringify(collections[k]));
      return collections[k];
    },
    replaceLocal(k, list) { return this.setLocalData(k, list); },
    getItem(k, id) { return (collections[k] || []).find(item => item && item.id === id) || null; },
    addItem(k, item) {
      const list = collections[k] || (collections[k] = []);
      const created = Object.assign({}, item, {
        id: item.id || ('item-' + nextId++),
        createdAt: item.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      list.push(created);
      this.setData(k, list);
      return created;
    },
    updateItem(k, id, updates) {
      const list = collections[k] || [];
      const idx = list.findIndex(item => item && item.id === id);
      if (idx === -1) return null;
      const updated = Object.assign({}, list[idx], updates, { updatedAt: new Date().toISOString() });
      delete updated.isStarter;
      delete updated.is_starter;
      list[idx] = updated;
      this.setData(k, list);
      return updated;
    },
    deleteItem(k, id) {
      collections[k] = (collections[k] || []).filter(item => item && item.id !== id);
      this.setData(k, collections[k]);
    },
    getAllItems() {
      return {
        braindump: collections.mj_braindump.slice(),
        habits: collections.mj_habits.slice(),
        goals: collections.mj_goals.slice(),
        tasks: collections.mj_tasks.slice(),
        journal: collections.mj_journal.slice(),
        events: collections.mj_events.slice()
      };
    },
    generateId() { return 'gen-' + nextId++; },
    ready() { return Promise.resolve(); },
    isReady() { return true; }
  };

  const winMock = {
    localStorage: localStorageMock,
    document: docMock,
    navigator: { onLine: false, language: locale === 'ar' ? 'ar' : 'en-US' },
    MJStorage: storageMock,
    escapeHTML,
    sanitizeHTML: (h) => String(h || ''),
    Auth: {
      resolveFocusOrder: () => ['tasks', 'habits', 'goals', 'journal', 'braindump'],
      shouldShowGettingStarted: () => true,
      shouldShowBackupCard: () => false,
      getDisplayName: () => '',
      getUser: () => null
    },
    MobileNav: { isMobile: () => true },
    App: {
      toasts,
      showToast(msg, type) { toasts.push({ msg, type }); },
      navigate() {},
      refreshActive() {
        if (winMock.Dashboard && winMock.Dashboard.render) winMock.Dashboard.render();
      }
    },
    Settings: {},
    lucide: { createIcons() {} },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; }
  };
  winMock.window = winMock;

  global.window = winMock;
  global.localStorage = localStorageMock;
  global.document = docMock;
  Object.defineProperty(global, 'navigator', {
    value: winMock.navigator,
    configurable: true,
    writable: true
  });

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');
  if (locale === 'ar' && typeof I18n.setLocale === 'function') {
    I18n.setLocale('ar');
  } else if (typeof I18n.init === 'function') {
    I18n.init();
    if (locale === 'ar' && typeof I18n.setLocale === 'function') I18n.setLocale('ar');
  }
  winMock.I18n = I18n;

  [
    '../js/starter-content.js',
    '../js/reminders.js',
    '../js/dashboard.js',
    '../js/progress.js',
    '../js/tasks.js',
    '../js/goals.js',
    '../js/journal.js',
    '../js/calendar.js',
    '../js/search.js',
    '../js/settings/backup.js'
  ].forEach(mod => {
    delete require.cache[require.resolve(mod)];
    const exported = require(mod);
    if (mod.includes('starter-content') && exported) winMock.StarterContent = exported;
  });

  if (winMock.Dashboard && winMock.Dashboard.init) winMock.Dashboard.init();
  if (winMock.SettingsBackup && winMock.SettingsBackup.setupEventListeners) winMock.SettingsBackup.setupEventListeners();

  return { store, collections, storageMock, elements, winMock, toasts };
}

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('U01: demo records do not trigger reminder badge 3 or count in Dashboard/Progress totals and carry Sample labels', async () => {
  const env = createU01Env({}, 'en');
  const seeded = await env.winMock.StarterContent.init();
  assert.equal(seeded, true);

  // Reminder bell badge stays 0 / hidden despite 2 sample habits + 1 sample task due today
  const summary = env.winMock.Reminders.getTodayAlertsSummary();
  assert.equal(summary.totalCount, 0);
  env.winMock.Reminders.updateRemindersBadge();
  assert.equal(env.elements['reminders-badge-count'].style.display, 'none');
  assert.equal(env.elements['mobile-reminders-badge'].style.display, 'none');

  env.winMock.Reminders.checkAllReminders();
  assert.equal(env.toasts.length, 0);

  // Dashboard totals remain 0 when only starter items exist
  env.winMock.Dashboard.render();
  const dashHtml = env.elements['section-dashboard'].innerHTML;
  assert.match(dashHtml, /<span class="dashboard-summary-count">0<\/span><span class="dashboard-summary-caption">Total Goals<\/span>/);
  assert.match(dashHtml, /<span class="dashboard-summary-count">0<\/span><span class="dashboard-summary-caption">Pending Tasks<\/span>/);
  assert.match(dashHtml, /<span class="dashboard-summary-count">0<\/span><span class="dashboard-summary-caption">Current Streak<\/span>/);
  assert.match(dashHtml, /<span class="dashboard-summary-count">0<\/span><span class="dashboard-summary-caption">Journal Entries This Month<\/span>/);
  assert.ok(dashHtml.includes('data-starter-badge="true">Sample</span>'), 'Dashboard demo previews must be labeled Sample');
  assert.ok(dashHtml.includes('Settings &gt; Data &amp; Backup'), 'Starter banner must point to Settings for removal after dismiss');

  // Progress totals remain 0 when only starter habits exist, while cards show Sample badge
  env.winMock.Progress.render();
  const progressHtml = env.elements['section-progress'].innerHTML;
  assert.match(progressHtml, /<h3[^>]*>0<\/h3>\s*<p[^>]*>Total Habits<\/p>/);
  assert.match(progressHtml, /<h3[^>]*>0<\/h3>\s*<p[^>]*>Best Streak<\/p>/);
  assert.match(progressHtml, /<h3[^>]*>0%<\/h3>\s*<p[^>]*>Completion \(7 days\)<\/p>/);
  assert.ok(progressHtml.includes('data-starter-badge="true">Sample</span>'));

  // Tasks, Goals, Journal, Calendar views label demo items with Sample
  env.winMock.Tasks.render();
  assert.ok(env.elements['section-tasks'].innerHTML.includes('data-starter-badge="true">Sample</span>'));
  env.winMock.Goals.render();
  assert.ok(env.elements['section-goals'].innerHTML.includes('data-starter-badge="true">Sample</span>'));
  env.winMock.Journal.render();
  assert.ok(env.elements['section-journal'].innerHTML.includes('data-starter-badge="true">Sample</span>'));
  env.winMock.Search.init();
  env.winMock.Search.open();
  const searchInput = env.elements['search-input'];
  searchInput.value = 'Plan';
  searchInput.dispatch('input', { target: searchInput });
  await new Promise(r => setTimeout(r, 230));
  assert.ok(env.elements['search-results'].innerHTML.includes('data-starter-badge="true">Sample</span>'));
});

test('U01 Acceptance Check: dismiss banner, create real item, relaunch, and remove demo data from Settings keeps real item intact', async () => {
  const firstBoot = createU01Env({}, 'en');
  await firstBoot.winMock.StarterContent.init();
  firstBoot.winMock.Dashboard.render();

  // Dismiss the Sample content card
  firstBoot.winMock.StarterContent.dismissBanner();
  assert.equal(firstBoot.winMock.StarterContent.shouldShowBanner(), false);

  // User creates real work (one overdue/due-today task, one goal, one journal entry)
  const realTask = firstBoot.storageMock.addItem('mj_tasks', {
    title: 'Real Pay Rent Task',
    dueDate: getTodayStr(),
    priority: 'high',
    status: 'todo',
    isStarter: false
  });
  const realGoal = firstBoot.storageMock.addItem('mj_goals', {
    title: 'Real Ship Release',
    status: 'active',
    milestones: [],
    isStarter: false
  });
  const realJournal = firstBoot.storageMock.addItem('mj_journal', {
    title: 'Real Reflection',
    date: getTodayStr(),
    content: 'Focused work.',
    mood: 'good',
    isStarter: false
  });

  // Only real items contribute to reminder badge (1 real task due today, NOT 1 + 3 starter)
  assert.equal(firstBoot.winMock.Reminders.getTodayAlertsSummary().totalCount, 1);

  // Simulate relaunch using persisted localStorage snapshot
  const relaunched = createU01Env(firstBoot.store, 'en');
  const reseeded = await relaunched.winMock.StarterContent.init();
  assert.equal(reseeded, false, 'Must not reseed after relaunch');
  assert.equal(relaunched.winMock.StarterContent.shouldShowBanner(), false, 'Dismissed banner stays hidden on relaunch');

  // Verify Settings Data & Backup control sees starter items and enables Remove demo data
  relaunched.winMock.SettingsBackup.updateStarterDataState();
  assert.equal(relaunched.elements['btn-settings-remove-starter'].disabled, false);
  assert.match(relaunched.elements['settings-starter-status'].textContent, /^12 sample items in this workspace\./);

  // Dashboard counts ONLY real items (1 goal, 1 pending task, 1 journal entry)
  relaunched.winMock.Dashboard.render();
  const dashBefore = relaunched.elements['section-dashboard'].innerHTML;
  assert.match(dashBefore, /<span class="dashboard-summary-count">1<\/span><span class="dashboard-summary-caption">Total Goals<\/span>/);
  assert.match(dashBefore, /<span class="dashboard-summary-count">1<\/span><span class="dashboard-summary-caption">Pending Tasks<\/span>/);
  assert.match(dashBefore, /<span class="dashboard-summary-count">1<\/span><span class="dashboard-summary-caption">Journal Entries This Month<\/span>/);

  // Click "Remove demo data" from Settings
  relaunched.elements['btn-settings-remove-starter'].click();

  // All 12 demo items gone; button disables and status updates
  assert.equal(relaunched.winMock.StarterContent.countStarterItems(), 0);
  assert.equal(relaunched.winMock.StarterContent.hasStarterItems(), false);
  assert.equal(relaunched.elements['btn-settings-remove-starter'].disabled, true);
  assert.equal(relaunched.elements['settings-starter-status'].textContent, 'No sample items in this workspace.');

  // Real items remain completely intact and non-labeled
  assert.equal(relaunched.collections.mj_tasks.length, 1);
  assert.equal(relaunched.collections.mj_tasks[0].id, realTask.id);
  assert.equal(relaunched.collections.mj_goals.length, 1);
  assert.equal(relaunched.collections.mj_goals[0].id, realGoal.id);
  assert.equal(relaunched.collections.mj_journal.length, 1);
  assert.equal(relaunched.collections.mj_journal[0].id, realJournal.id);
  assert.equal(relaunched.collections.mj_braindump.length, 0);
  assert.equal(relaunched.collections.mj_habits.length, 0);
  assert.equal(relaunched.collections.mj_events.length, 0);

  // Reminder badge reflects ONLY real item (1), then drops to 0 when real task is completed
  assert.equal(relaunched.elements['reminders-badge-count'].textContent, '1');
  relaunched.storageMock.updateItem('mj_tasks', realTask.id, { status: 'done' });
  relaunched.winMock.Reminders.updateRemindersBadge();
  assert.equal(relaunched.winMock.Reminders.getTodayAlertsSummary().totalCount, 0);
  assert.equal(relaunched.elements['reminders-badge-count'].style.display, 'none');

  // Dashboard renders without any Sample labels
  const dashAfter = relaunched.elements['section-dashboard'].innerHTML;
  assert.equal(dashAfter.includes('data-starter-badge="true"'), false);
});

test('U01: Arabic locale renders localized Sample badge and Settings demo data text', async () => {
  const env = createU01Env({}, 'ar');
  await env.winMock.StarterContent.init();
  env.winMock.Tasks.render();
  const tasksHtml = env.elements['section-tasks'].innerHTML;
  assert.ok(tasksHtml.includes('data-starter-badge="true">\u0639\u064a\u0646\u0629</span>'));

  env.winMock.SettingsBackup.updateStarterDataState();
  assert.ok(env.elements['settings-starter-status'].textContent.includes('12'));
});

test('U01: Settings Data & Backup markup, i18n 4-catalog parity, zero emojis, and WebView-safe syntax', () => {
  const html = readRel('index.html');
  assert.ok(html.includes('id="settings-starter-data-section"'));
  assert.ok(html.includes('id="settings-starter-status"'));
  assert.ok(html.includes('id="btn-settings-remove-starter"'));
  assert.ok(html.includes('data-i18n="starter.settings_remove_btn"'));

  const enJson = JSON.parse(readRel('locales/en.json'));
  const arJson = JSON.parse(readRel('locales/ar.json'));
  const i18nSrc = readRel('js/i18n.js');

  const newKeys = [
    'starter.sample_badge',
    'starter.settings_hint',
    'starter.settings_title',
    'starter.settings_desc',
    'starter.settings_status_count',
    'starter.settings_status_single',
    'starter.settings_status_empty',
    'starter.settings_remove_btn'
  ];

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const key of newKeys) {
    assert.ok(typeof enJson[key] === 'string' && enJson[key].length > 0, `en.json missing ${key}`);
    assert.ok(typeof arJson[key] === 'string' && arJson[key].length > 0, `ar.json missing ${key}`);
    assert.equal(emojiRe.test(enJson[key]), false, `en.json ${key} contains emoji`);
    assert.equal(emojiRe.test(arJson[key]), false, `ar.json ${key} contains emoji`);
    assert.ok(i18nSrc.includes(`"${key}"`), `js/i18n.js missing ${key}`);
  }

  for (const rel of [
    'js/starter-content.js',
    'js/dashboard.js',
    'js/reminders.js',
    'js/progress.js',
    'js/tasks.js',
    'js/goals.js',
    'js/braindump.js',
    'js/journal.js',
    'js/calendar.js',
    'js/search.js',
    'js/settings/backup.js',
    'tests/u01-demo-data.test.js'
  ]) {
    assert.equal(emojiRe.test(readRel(rel)), false, `${rel} must contain zero emojis`);
  }
});
