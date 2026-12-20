/**
 * Offline-first onboarding.
 * A fresh install finishes welcome, name, focus, and theme with the network
 * off, lands in the app, and never calls entitlement or billing endpoints.
 */

const assert = require('assert');
const fs = require('fs');

const store = {};
const localStorageMock = {
  getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem(k, v) { store[k] = String(v); },
  removeItem(k) { delete store[k]; }
};

const elements = new Map();

function makeEl(id) {
  const classes = new Set();
  const el = {
    id: id || '',
    hidden: true,
    style: {},
    dataset: {},
    value: '',
    textContent: '',
    disabled: false,
    attributes: {},
    listeners: {},
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, on) {
        const force = on === undefined ? !classes.has(c) : !!on;
        if (force) classes.add(c); else classes.delete(c);
      },
      contains(c) { return classes.has(c); }
    },
    addEventListener(type, fn) {
      (el.listeners[type] || (el.listeners[type] = [])).push(fn);
    },
    dispatch(type, event) {
      (el.listeners[type] || []).forEach(fn => fn(event));
    },
    setAttribute(name, value) { el.attributes[name] = String(value); },
    getAttribute(name) { return el.attributes[name]; },
    removeAttribute(name) { delete el.attributes[name]; },
    focus() { el.focused = true; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  el.closest = (sel) => {
    if (sel && sel.startsWith('#') && el.id === sel.slice(1)) return el;
    if (sel === '[data-focus]' && el.dataset.focus) return el;
    if (sel === '[data-theme-choice]' && el.dataset.themeChoice) return el;
    if (sel === '#auth-step-focus' && el.dataset.focus) return { id: 'auth-step-focus' };
    if (sel === '#auth-step-theme' && el.dataset.themeChoice) return { id: 'auth-step-theme' };
    return null;
  };
  if (id) elements.set(id, el);
  return el;
}

function byId(id) {
  if (!elements.has(id)) makeEl(id);
  return elements.get(id);
}

['tasks', 'habits', 'goals', 'journal', 'braindump'].forEach(id => {
  const el = makeEl('focus-' + id);
  el.dataset.focus = id;
});
['light', 'dark', 'system'].forEach(id => {
  const el = makeEl('theme-' + id);
  el.dataset.themeChoice = id;
});

const focusButtons = ['tasks', 'habits', 'goals', 'journal', 'braindump'].map(id => byId('focus-' + id));
const themeButtons = ['light', 'dark', 'system'].map(id => byId('theme-' + id));

const documentMock = {
  documentElement: makeEl('html'),
  body: makeEl('body'),
  getElementById: byId,
  querySelector(sel) {
    const themeMatch = sel && sel.match(/data-theme-choice="([^"]+)"/);
    if (themeMatch) return themeButtons.find(btn => btn.dataset.themeChoice === themeMatch[1]) || null;
    return null;
  },
  querySelectorAll(sel) {
    if (sel === '#auth-step-focus [data-focus]') return focusButtons;
    if (sel === '#auth-step-theme [data-theme-choice]') return themeButtons;
    return [];
  },
  addEventListener() {}
};

global.localStorage = localStorageMock;
global.navigator = { onLine: false };
global.document = documentMock;
global.CustomEvent = global.CustomEvent || class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init && init.detail; }
};
global.window = {
  localStorage: localStorageMock,
  navigator: global.navigator,
  document: documentMock,
  documentElement: documentMock.documentElement,
  addEventListener() {},
  dispatchEvent() {},
  App: {
    started: false,
    init() { this.started = true; },
    navigate() {},
    showToast() {}
  },
  Theme: {
    mode: 'system',
    setMode(mode) {
      this.mode = mode;
      localStorage.setItem('mj_theme', mode);
    },
    getMode() { return this.mode; }
  },
  SupabaseClient: { client: null, available: false }
};
global.window.document = documentMock;

let entitlementCalls = 0;
let billingCalls = 0;
global.fetch = function() {
  billingCalls += 1;
  throw new Error('billing endpoint called without a session');
};

require('../js/entitlements.js');
require('../js/billing.js');
require('../js/storage.js');
require('../js/auth.js');

const Auth = global.window.Auth;
const Entitlements = global.window.Entitlements;
const Billing = global.window.Billing;
const Storage = global.window.MJStorage;

let passed = 0;
let total = 0;
let chain = Promise.resolve();

function it(name, fn) {
  total++;
  chain = chain.then(() => Promise.resolve().then(fn)).then(() => {
    console.log(`[PASS] ${name}`);
    passed++;
  }).catch(err => {
    console.error(`[FAIL] ${name}:`, err && err.message ? err.message : err);
    process.exitCode = 1;
  });
}

function click(id) {
  const target = byId(id);
  byId('auth-screen').dispatch('click', { target, preventDefault() {}, key: '' });
}

console.log('--- Running offline onboarding tests ---');

const html = fs.readFileSync('index.html', 'utf8');
const authJs = fs.readFileSync('js/auth.js', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const css = fs.readFileSync('css/components.css', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

const queue = [];

queue.push(it('Welcome copy, Skip controls, and Sync entry are in the page', () => {
  assert.ok(html.includes('>My Journey</h1>'), 'Playfair title text');
  assert.ok(html.includes('font-family: "Playfair Display"') || css.includes('"Playfair Display"'), 'Playfair Display is used for the title');
  assert.ok(html.includes('Notes, tasks, habits and goals in one private place. Works offline, no account needed.'));
  assert.ok(html.includes('>Get started</button>'));
  assert.ok(html.includes('>I already have an account</a>'));
  assert.ok(html.includes('>What should we call you?</h2>'));
  assert.ok(html.includes('id="onboard-name-skip"'));
  assert.ok(html.includes('id="onboard-focus-skip"'));
  assert.ok(!html.includes('tabindex="-1" id="onboard-name-skip"'));
  assert.ok(html.includes('Tasks</span>'));
  assert.ok(html.includes('Habits</span>'));
  assert.ok(html.includes('Goals</span>'));
  assert.ok(html.includes('Journal</span>'));
  assert.ok(html.includes('Brain Dump</span>'));
  assert.ok(html.includes('data-theme-choice="system" aria-checked="true"'));
  assert.ok(html.includes('data-settings-tab="sync"'));
  assert.ok(html.includes('>Sync</span>'));
  assert.ok(html.includes('id="settings-open-sign-in"'));
  const dashboard = fs.readFileSync('js/dashboard.js', 'utf8');
  assert.ok(dashboard.includes('>Getting started</h3>'));
  assert.ok(dashboard.includes('Back up and sync across devices'));
  assert.ok(css.includes('.auth-screen button:focus-visible'));
  assert.ok(css.includes('[dir="rtl"] .onboard-choice'));
  assert.ok(css.includes('[dir="rtl"] .getting-started-item'));
  assert.ok(css.includes('margin-inline-start: auto'));
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595'"));
  assert.ok(!appJs.includes('Welcome to My Journey!'), 'silent signup journal entry is gone');
  assert.ok(!authJs.includes('data: { name'), 'display name is not sent to the account');
}));

queue.push(it('Fresh install with the network off finishes onboarding without a sign-in gate', async () => {
  Entitlements.init();
  assert.strictEqual(Entitlements.getPlan(), 'free');
  await Auth.init();

  assert.strictEqual(byId('auth-step-welcome').hidden, false);
  assert.strictEqual(byId('auth-step-login').hidden, true);
  assert.strictEqual(global.window.App.started, false);
  const dialogName = () => byId('auth-screen').getAttribute('aria-labelledby');
  assert.strictEqual(dialogName(), 'onboard-welcome-title');
  click('onboard-have-account');
  assert.strictEqual(dialogName(), 'auth-title');
  click('show-signup');
  assert.strictEqual(dialogName(), 'onboard-signup-heading');
  click('signup-back');
  assert.strictEqual(dialogName(), 'auth-title');
  click('auth-back');
  assert.strictEqual(dialogName(), 'onboard-welcome-title');

  click('onboard-get-started');
  assert.strictEqual(dialogName(), 'onboard-name-heading');
  assert.strictEqual(byId('auth-step-name').hidden, false);
  assert.strictEqual(byId('onboard-name-skip').disabled, false);

  const name = byId('onboard-name');
  name.value = 'Composition in progress';
  const continueButton = byId('onboard-name-continue');
  const oldClick = continueButton.click;
  let continueCount = 0;
  continueButton.click = () => { continueCount++; };
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
    let preventCount = 0;
    byId('auth-screen').dispatch('keydown', {
      key: 'Enter', target: name, preventDefault() { preventCount++; }, ...flags
    });
    assert.strictEqual(preventCount, 0);
    assert.strictEqual(continueCount, 0);
    assert.strictEqual(localStorage.getItem('mj_display_name'), null);
    assert.strictEqual(byId('auth-step-name').hidden, false);
  }
  continueButton.click = oldClick;


  click('onboard-name-skip');
  assert.strictEqual(dialogName(), 'onboard-focus-heading');
  assert.strictEqual(localStorage.getItem('mj_display_name'), null);

  click('focus-goals');
  click('focus-tasks');
  click('focus-journal');
  click('focus-braindump');
  click('onboard-focus-continue');
  assert.strictEqual(dialogName(), 'onboard-theme-heading');
  assert.strictEqual(byId('auth-step-theme').hidden, false);
  assert.strictEqual(byId('theme-system').getAttribute('aria-checked'), 'true');

  click('onboard-theme-continue');

  assert.strictEqual(global.window.App.started, true);
  assert.strictEqual(byId('auth-screen').hidden, true);
  assert.strictEqual(byId('auth-step-login').hidden, true);
  assert.strictEqual(localStorage.getItem('mj_onboarding_complete'), '1');
  assert.strictEqual(localStorage.getItem('mj_theme'), 'system');
  assert.deepStrictEqual(Auth.resolveFocusOrder(), ['goals', 'tasks', 'journal']);
  assert.strictEqual(Entitlements.getPlan(), 'free');
  assert.strictEqual(Entitlements.isPlus(), false);
  assert.strictEqual(Entitlements.hasFeature('notes'), true);
  assert.strictEqual(Entitlements.hasFeature('tasks'), true);
  assert.strictEqual(Entitlements.hasFeature('habits'), true);
  assert.strictEqual(Entitlements.hasFeature('goals'), true);
  assert.strictEqual(Entitlements.hasFeature('journal'), true);
  assert.strictEqual(Storage.getData('mj_journal').length, 0);
}));

queue.push(it('Skipped focus orders all five checklist modules', () => {
  localStorage.setItem('mj_onboarding_focus_mode', 'all');
  localStorage.removeItem('mj_onboarding_focus');
  assert.deepStrictEqual(
    Auth.resolveFocusOrder(),
    ['tasks', 'habits', 'goals', 'journal', 'braindump']
  );
}));

queue.push(it('Core modules create, edit, and delete with no sign-in and no endpoint calls', async () => {
  window.SupabaseClient.client = {
    from() {
      entitlementCalls += 1;
      throw new Error('entitlement endpoint called');
    },
    auth: { getSession: async () => ({ data: { session: null } }) }
  };

  const modules = [
    ['mj_tasks', { title: 'Task one', status: 'todo' }, { title: 'Task edited' }],
    ['mj_habits', { name: 'Water', color: '#10B981', entries: {} }, { name: 'Water edited' }],
    ['mj_goals', { title: 'Goal one', status: 'active', milestones: [] }, { title: 'Goal edited' }],
    ['mj_journal', { title: 'Day', date: '2026-10-27', content: 'Private', mood: 'calm' }, { title: 'Day edited' }],
    ['mj_braindump', { title: 'Thought', text: 'Kept on device' }, { title: 'Thought edited' }]
  ];

  for (const [key, created, edited] of modules) {
    const item = Storage.addItem(key, created);
    assert.ok(item.id, key + ' created');
    const updated = Storage.updateItem(key, item.id, edited);
    assert.strictEqual(updated.title || updated.name, edited.title || edited.name);
    Storage.deleteItem(key, item.id);
    assert.strictEqual(Storage.getItem(key, item.id), null);
  }

  assert.strictEqual(Auth.getUser(), null);
  assert.strictEqual(entitlementCalls, 0);

  Storage.addItem('mj_tasks', { title: 'One', status: 'todo' });
  Storage.addItem('mj_tasks', { title: 'Two', status: 'todo' });
  Storage.addItem('mj_habits', { name: 'Three', entries: {} });
  assert.strictEqual(Auth.shouldShowBackupCard(), true);
  localStorage.setItem('mj_backup_card_dismissed', '1');
  assert.strictEqual(Auth.shouldShowBackupCard(), false);

  await Entitlements.refresh();
  assert.strictEqual(entitlementCalls, 0);
  assert.strictEqual(Entitlements.getPlan(), 'free');

  await Billing.purchase('plus_monthly');
  assert.strictEqual(billingCalls, 0);
}));

queue.push(it('Signing in later merges local and account rows once', () => {
  const local = [
    { id: 'a', title: 'only local', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'b', title: 'duplicate local', updatedAt: '2026-05-01T00:00:00.000Z' },
    { id: 'b', title: 'local newer', updatedAt: '2026-06-01T00:00:00.000Z' }
  ];
  const cloud = [
    { id: 'b', title: 'cloud older', updatedAt: '2026-02-01T00:00:00.000Z' },
    { id: 'c', title: 'only cloud', updatedAt: '2026-03-01T00:00:00.000Z' }
  ];
  const merged = Auth.mergeCollections(local, cloud, {});
  const ids = merged.merged.map(item => item.id).sort();
  assert.deepStrictEqual(ids, ['a', 'b', 'c']);
  assert.strictEqual(merged.merged.find(item => item.id === 'b').title, 'local newer');
  assert.strictEqual(merged.toUpload.filter(item => item.id === 'b').length, 1);
  assert.ok(merged.toUpload.find(item => item.id === 'a'));
  assert.ok(!merged.toUpload.find(item => item.id === 'c'));

  const deleted = Auth.mergeCollections(local, cloud, { b: Date.now() });
  assert.ok(!deleted.merged.find(item => item.id === 'b'));
  assert.ok(deleted.merged.find(item => item.id === 'a'));
  assert.ok(deleted.merged.find(item => item.id === 'c'));
  assert.deepStrictEqual(deleted.toDelete, ['b']);
}));

chain.then(() => {
  console.log(`\nOnboarding results: ${passed}/${total} passed.`);
  if (passed !== total) process.exitCode = 1;
});
