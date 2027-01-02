'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('U02 CSS: onboarding aligns to top on short viewports, scrolls vertically, respects safe areas, and supports wrapped font scaling', () => {
  const compCss = readRel('css/components.css');
  const secCss = readRel('css/sections.css');

  const authScreenMatch = compCss.match(/\.auth-screen\s*\{([^}]+)\}/);
  assert.ok(authScreenMatch, 'css/components.css must define .auth-screen');
  const authScreen = authScreenMatch[1];
  assert.match(authScreen, /top:\s*0;\s*right:\s*0;\s*bottom:\s*0;\s*left:\s*0;\s*inset:\s*0;/s);
  assert.match(authScreen, /flex-direction:\s*column;/);
  assert.match(authScreen, /justify-content:\s*flex-start;/);
  assert.match(authScreen, /overflow-y:\s*auto;/);
  assert.match(authScreen, /overflow-x:\s*hidden;/);
  assert.match(authScreen, /env\(safe-area-inset-top,\s*0px\)/);
  assert.match(authScreen, /env\(safe-area-inset-bottom,\s*0px\)/);
  assert.match(authScreen, /var\(--kb-inset,\s*0px\)/);

  const authCardMatch = compCss.match(/\.auth-card\s*\{([^}]+)\}/);
  assert.ok(authCardMatch, 'css/components.css must define .auth-card');
  assert.match(authCardMatch[1], /margin:\s*auto;/);
  assert.match(authCardMatch[1], /flex-shrink:\s*0;/);

  // Compact short/narrow media rules keep heading + choices + actions clean without clipping
  assert.match(compCss, /@media\s*\(max-width:\s*360px\),\s*\(max-height:\s*640px\)\s*\{/);
  assert.match(secCss, /@media\s*\(max-height:\s*640px\)\s*\{[^}]*\.auth-card\s*\{[^}]*margin:\s*0 auto;/s);
  assert.match(secCss, /@media\s*\(max-width:\s*360px\),\s*\(max-height:\s*640px\)\s*\{[^}]*\.auth-card\s*\{[^}]*padding:\s*1\.25rem\s*!important;/s);
  assert.match(compCss, /#focus-limit-note:empty\s*\{[^}]*min-height:\s*0;[^}]*height:\s*0;/s);

  assert.match(compCss, /\.onboard-choice-list\s*\{[^}]*display: grid;[^}]*grid-gap: 0\.45rem;\s*gap: 0\.45rem;/);
  assert.match(compCss, /#onboard-theme-group\s*\{[^}]*grid-template-columns: repeat\(3,/);

  // Wrapped enlarged fonts stay usable without button clipping
  const choiceMatch = compCss.match(/\n\.onboard-choice\s*\{([^}]+)\}/);
  assert.ok(choiceMatch);
  assert.match(choiceMatch[1], /min-height:\s*44px;/);
  assert.match(choiceMatch[1], /white-space:\s*normal;/);
  const btnMatch = compCss.match(/\.auth-btn\s*\{([^}]+)\}/);
  assert.ok(btnMatch);
  assert.match(btnMatch[1], /min-height:\s*44px;/);
  assert.match(btnMatch[1], /white-space:\s*normal;/);
});

test('U02 JS: transitioning to #auth-step-focus resets #auth-screen scrollTop to 0 and uses preventScroll focus', async () => {
  const store = {};
  const localStorageMock = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; }
  };

  const els = new Map();
  function makeEl(id, extra) {
    const classes = new Set();
    const listeners = {};
    const attrs = {};
    const el = {
      id,
      hidden: id !== 'auth-step-welcome',
      scrollTop: 0,
      value: '',
      textContent: '',
      style: {},
      dataset: {},
      focusCalls: [],
      classList: {
        add(...n) { n.forEach(x => classes.add(x)); },
        remove(...n) { n.forEach(x => classes.delete(x)); },
        toggle(n, f) {
          const on = f === undefined ? !classes.has(n) : !!f;
          if (on) classes.add(n); else classes.delete(n);
          return on;
        },
        contains(n) { return classes.has(n); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
      removeAttribute(k) { delete attrs[k]; },
      addEventListener(t, fn) { (listeners[t] || (listeners[t] = [])).push(fn); },
      dispatch(t, evt) { (listeners[t] || []).forEach(fn => fn(evt)); },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      focus(opts) {
        el.focusCalls.push(opts);
        if (opts === undefined || !opts || !opts.preventScroll) {
          // Simulate browser auto-scrolling when focus() lacks preventScroll: true
          const screen = els.get('auth-screen');
          if (screen) screen.scrollTop = 48;
        }
      },
      closest(sel) {
        if (sel && sel.startsWith('#') && el.id === sel.slice(1)) return el;
        if (sel === '[data-focus]' && el.dataset.focus) return el;
        if (sel === '[data-theme-choice]' && el.dataset.themeChoice) return el;
        if (sel === '#auth-step-focus' && el.dataset.focus) return els.get('auth-step-focus');
        if (sel === '#auth-step-theme' && el.dataset.themeChoice) return els.get('auth-step-theme');
        return null;
      },
      ...(extra || {})
    };
    els.set(id, el);
    return el;
  }

  ['auth-screen', 'auth-step-welcome', 'auth-step-login', 'auth-step-signup', 'auth-step-name', 'auth-step-focus', 'auth-step-theme',
   'onboard-get-started', 'onboard-name', 'onboard-name-skip', 'onboard-focus-continue', 'onboard-focus-skip', 'onboard-theme-continue',
   'focus-limit-note', 'sidebar', 'main-content'].forEach(id => makeEl(id));

  ['onboard-have-account', 'auth-email', 'show-signup', 'signup-email', 'signup-back', 'auth-back']
    .forEach(id => makeEl(id));

  const focusBtns = ['tasks', 'habits', 'goals', 'journal', 'braindump'].map(k => makeEl('focus-' + k, { dataset: { focus: k } }));
  const themeBtns = ['light', 'dark', 'system'].map(k => makeEl('theme-' + k, { dataset: { themeChoice: k } }));

  const docMock = {
    documentElement: makeEl('html'),
    body: makeEl('body'),
    getElementById(id) { return els.get(id) || null; },
    querySelector(sel) {
      const m = sel && sel.match(/data-theme-choice="([^"]+)"/);
      return m ? (themeBtns.find(b => b.dataset.themeChoice === m[1]) || null) : null;
    },
    querySelectorAll(sel) {
      if (sel === '#auth-step-focus [data-focus]') return focusBtns;
      if (sel === '#auth-step-theme [data-theme-choice]') return themeBtns;
      return [];
    },
    addEventListener() {}
  };

  global.localStorage = localStorageMock;
  Object.defineProperty(global, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
  global.document = docMock;
  global.CustomEvent = class CustomEvent { constructor(t, i) { this.type = t; this.detail = i && i.detail; } };
  global.window = {
    localStorage: localStorageMock,
    navigator: global.navigator,
    document: docMock,
    Theme: { setMode() {} },
    App: { started: false, init() { this.started = true; }, navigate() {}, showToast() {} },
    SupabaseClient: { client: null, available: false },
    addEventListener() {},
    dispatchEvent() {}
  };

  delete require.cache[require.resolve('../js/auth.js')];
  require('../js/auth.js');
  await global.window.Auth.init();

  const authScreen = els.get('auth-screen');
  const tap = (id) => authScreen.dispatch('click', {
    target: els.get(id),
    preventDefault() {},
    key: ''
  });

  const flushFocus = () => new Promise(resolve => setTimeout(resolve, 0));
  for (const [action, field] of [
    ['onboard-have-account', 'auth-email'],
    ['show-signup', 'signup-email'],
    ['onboard-get-started', 'onboard-name']
  ]) {
    authScreen.scrollTop = 75;
    tap(action);
    assert.equal(authScreen.scrollTop, 0);
    await flushFocus();
    assert.deepEqual(els.get(field).focusCalls, [undefined]);
    assert.equal(authScreen.scrollTop, 48, field + ' must retain native focus scrolling');
    if (field === 'signup-email') {
      tap('signup-back');
      tap('auth-back');
    }
  }
  assert.equal(els.get('auth-email').focusCalls.length, 1, 'skip stale login focus');

  // Advance from the scrolled Name step.
  authScreen.scrollTop = 75;
  tap('onboard-name-skip');

  assert.equal(els.get('auth-step-focus').hidden, false);
  assert.equal(authScreen.scrollTop, 0, 'showStep must reset #auth-screen scrollTop to 0');

  await flushFocus();
  assert.equal(els.get('onboard-name').focusCalls.length, 1);
  assert.equal(authScreen.scrollTop, 0, 'focusStep must preserve scrollTop === 0 with preventScroll focus');
  assert.deepEqual(els.get('focus-tasks').focusCalls[0], { preventScroll: true });

  // Selecting focus choices and tapping Continue / Skip works cleanly
  tap('focus-tasks');
  assert.equal(els.get('focus-tasks').getAttribute('aria-pressed'), 'true');
  authScreen.scrollTop = 75;
  tap('onboard-focus-continue');
  await flushFocus();
  assert.equal(authScreen.scrollTop, 0);
  assert.deepEqual(els.get('theme-system').focusCalls, [{ preventScroll: true }]);
  assert.deepEqual(themeBtns.map(btn => btn.tabIndex), [0, 0, 0]);
  assert.equal(els.get('auth-step-theme').hidden, false);

  tap('onboard-theme-continue');
  assert.equal(els.get('auth-screen').hidden, true);
  assert.equal(global.window.App.started, true);
});

test('U02 compliance: zero emojis and 3 prefers-reduced-motion blocks', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const rel of ['css/components.css', 'css/sections.css', 'js/auth.js', 'tests/u02-focus-heading.test.js']) {
    assert.equal(emojiRe.test(readRel(rel)), false, `${rel} must contain zero emojis`);
  }

  let reducedCount = 0;
  for (const f of fs.readdirSync(path.join(ROOT, 'css')).filter(n => n.endsWith('.css'))) {
    const src = readRel(path.join('css', f));
    const matches = src.match(/prefers-reduced-motion/g);
    if (matches) reducedCount += matches.length;
  }
  assert.equal(reducedCount, 3);
});
