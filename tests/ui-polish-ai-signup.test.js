const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...names) { names.forEach((n) => { if (n) set.add(n); }); },
    remove(...names) { names.forEach((n) => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) { set.delete(name); return false; }
        set.add(name); return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains(name) { return set.has(name); },
    toArray() { return Array.from(set); }
  };
}

function makeElement({ id = '', tagName = 'DIV', classes = [], attrs = {}, parent = null } = {}) {
  const listeners = new Map();
  const attributeMap = new Map(Object.entries(attrs));
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    classList: makeClassList(classes),
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    hidden: false,
    scrollTop: 0,
    scrollWidth: 320,
    clientWidth: 320,
    scrollHeight: 600,
    clientHeight: 600,
    offsetWidth: 320,
    value: '',
    checked: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    children: [],
    parentElement: parent,
    parentNode: parent,
    getAttribute(name) { return attributeMap.has(name) ? attributeMap.get(name) : null; },
    setAttribute(name, val) {
      attributeMap.set(name, String(val));
      if (name === 'id') this.id = String(val);
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(val);
      }
    },
    removeAttribute(name) {
      attributeMap.delete(name);
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete this.dataset[camel];
      }
    },
    hasAttribute(name) { return attributeMap.has(name); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((f) => f !== fn));
    },
    dispatchEvent(evt) {
      const event = typeof evt === 'string' ? { type: evt } : { ...evt };
      event.target = event.target || this;
      event.currentTarget = this;
      event.preventDefault = event.preventDefault || (() => {});
      event.stopPropagation = event.stopPropagation || (() => {});
      const fns = listeners.get(event.type) || [];
      fns.forEach((fn) => fn.call(this, event));
      return true;
    },
    click() {
      this.dispatchEvent({ type: 'click', target: this });
    },
    scrollIntoView(opts) {
      this._scrolledWith = opts;
    },
    focus() {},
    blur() {},
    closest(selector) {
      const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
      let cur = this;
      while (cur) {
        for (const sel of parts) {
          if (sel === 'button' && cur.tagName === 'BUTTON') return cur;
          if (sel === 'input' && cur.tagName === 'INPUT') return cur;
          if (sel === 'textarea' && cur.tagName === 'TEXTAREA') return cur;
          if (sel === 'select' && cur.tagName === 'SELECT') return cur;
          if (sel === 'a' && cur.tagName === 'A') return cur;
          if (sel.startsWith('#') && cur.id === sel.slice(1)) return cur;
          if (sel.startsWith('.') && cur.classList && cur.classList.contains(sel.slice(1))) return cur;
          if (sel.startsWith('[') && sel.endsWith(']')) {
            const inner = sel.slice(1, -1);
            const eq = inner.indexOf('=');
            if (eq === -1) {
              if (cur.hasAttribute(inner)) return cur;
            } else {
              const k = inner.slice(0, eq).trim();
              const v = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
              if (cur.getAttribute(k) === v) return cur;
            }
          }
        }
        cur = cur.parentElement || null;
      }
      return null;
    },
    querySelector(selector) {
      const all = this.querySelectorAll(selector);
      return all.length > 0 ? all[0] : null;
    },
    querySelectorAll(selector) {
      const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
      const found = [];
      const visit = (node) => {
        for (const child of node.children || []) {
          let matched = false;
          for (const sel of parts) {
            if (sel.startsWith('#') && child.id === sel.slice(1)) matched = true;
            else if (sel.startsWith('.') && child.classList && child.classList.contains(sel.slice(1))) matched = true;
          }
          if (matched && !found.includes(child)) found.push(child);
          visit(child);
        }
      };
      visit(this);
      return found;
    },
    appendChild(child) {
      child.parentElement = this;
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    remove() {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      }
      this.parentNode = null;
      this.parentElement = null;
    }
  };
  for (const [k, v] of attributeMap.entries()) {
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[camel] = v;
    }
  }
  if (parent) parent.appendChild(el);
  return el;
}

describe('1. Settings horizontal swipe tab navigation', () => {
  function setupSettingsEnv() {
    const tabIds = ['appearance', 'notes', 'ai', 'plan', 'notifications'];
    const modal = makeElement({ id: 'modal-settings', classes: ['modal-overlay', 'active'] });
    const nav = makeElement({ id: 'settings-nav', classes: ['settings-nav'], parent: modal });
    const content = makeElement({ id: 'settings-content', classes: ['settings-content'], parent: modal });

    const navItems = tabIds.map((id, idx) => makeElement({
      id: `nav-${id}`,
      tagName: 'BUTTON',
      classes: idx === 0 ? ['settings-nav-item', 'active'] : ['settings-nav-item'],
      attrs: { 'data-settings-tab': id },
      parent: nav
    }));

    const panes = tabIds.map((id, idx) => makeElement({
      id: `settings-pane-${id}`,
      classes: idx === 0 ? ['settings-pane', 'active'] : ['settings-pane'],
      parent: content
    }));

    const sliderEl = makeElement({ id: 'slider-inside-pane', tagName: 'INPUT', attrs: { type: 'range' }, parent: panes[0] });
    const innerHScroll = makeElement({ id: 'inner-hscroll', parent: panes[0] });
    innerHScroll.scrollWidth = 500;
    innerHScroll.clientWidth = 200;

    const allById = new Map();
    [modal, nav, content, ...navItems, ...panes, sliderEl, innerHScroll].forEach((e) => {
      if (e.id) allById.set(e.id, e);
    });

    const docEl = makeElement({ id: 'html-root', attrs: { dir: 'ltr' } });
    const bodyEl = makeElement({ id: 'body-root' });

    const store = new Map();
    const winListeners = new Map();
    const documentMock = {
      documentElement: docEl,
      body: bodyEl,
      getElementById(id) { return allById.get(id) || null; },
      querySelector(sel) {
        if (sel === '#modal-settings .settings-content' || sel === '.settings-content') return content;
        if (sel === '#modal-settings .settings-nav-item.active') return navItems.find((n) => n.classList.contains('active')) || null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '.settings-nav-item') return navItems;
        if (sel === '.settings-pane') return panes;
        return [];
      },
      addEventListener() {},
      removeEventListener() {}
    };

    const windowMock = {
      document: documentMock,
      localStorage: {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); }
      },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      dispatchEvent(evt) {
        (winListeners.get(evt.type) || []).forEach((fn) => fn(evt));
      },
      requestAnimationFrame(cb) { if (cb) cb(); },
      getComputedStyle(node) {
        if (node === innerHScroll) return { overflowX: 'auto' };
        return { overflowX: 'visible' };
      },
      App: { showToast() {}, openModal() {}, closeModal() {} },
      I18n: { t(k) { return k; } },
      Entitlements: {
        getCredits() { return { allocated: 0, available: 0, used: 0, reserved: 0, isAuthenticated: false, periodEnd: '2026-12-31T00:00:00.000Z' }; },
        isPlus() { return false; },
        formatResetDate() { return 'Jan 1'; }
      }
    };
    windowMock.window = windowMock;

    const ctx = {
      window: windowMock,
      document: documentMock,
      localStorage: windowMock.localStorage,
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout,
      requestAnimationFrame: windowMock.requestAnimationFrame,
      CustomEvent: class CustomEvent { constructor(t, init) { this.type = t; this.detail = init?.detail; } }
    };
    vm.createContext(ctx);
    vm.runInContext(readRel('js/settings.js'), ctx);
    vm.runInContext(readRel('js/settings/ai.js'), ctx);
    vm.runInContext(readRel('js/settings/billing.js'), ctx);
    ctx.window.Settings.init();

    return { ctx, docEl, bodyEl, content, navItems, panes, sliderEl, innerHScroll };
  }

  function dispatchSwipe(el, target, { x1, y1 = 100, x2, y2 = 102, move = true } = {}) {
    el.dispatchEvent({
      type: 'touchstart',
      target: target || el,
      touches: [{ clientX: x1, clientY: y1 }]
    });
    if (move) {
      const midX = x1 + Math.round((x2 - x1) * 0.5);
      el.dispatchEvent({
        type: 'touchmove',
        target: target || el,
        touches: [{ clientX: midX, clientY: Math.round((y1 + y2) * 0.5) }]
      });
    }
    el.dispatchEvent({
      type: 'touchend',
      target: target || el,
      changedTouches: [{ clientX: x2, clientY: y2 }]
    });
  }

  test('LTR finger swipe left advances tabs and sets data-settings-dir="forward"; swipe right goes back', () => {
    const { content, navItems, panes } = setupSettingsEnv();

    assert.equal(navItems[0].classList.contains('active'), true);
    assert.equal(panes[0].classList.contains('active'), true);

    // Swipe left -> next tab ('notes')
    dispatchSwipe(content, panes[0], { x1: 280, x2: 140 });
    assert.equal(navItems[1].classList.contains('active'), true);
    assert.equal(panes[1].classList.contains('active'), true);
    assert.equal(content.getAttribute('data-settings-dir'), 'forward');
    assert.ok(navItems[1]._scrolledWith, 'Active tab nav pill must be scrolled into view');

    // Swipe left again -> 'ai'
    dispatchSwipe(content, panes[1], { x1: 280, x2: 150 });
    assert.equal(navItems[2].classList.contains('active'), true);
    assert.equal(panes[2].classList.contains('active'), true);
    assert.equal(content.getAttribute('data-settings-dir'), 'forward');

    // Swipe right -> previous tab ('notes')
    dispatchSwipe(content, panes[2], { x1: 120, x2: 260 });
    assert.equal(navItems[1].classList.contains('active'), true);
    assert.equal(panes[1].classList.contains('active'), true);
    assert.equal(content.getAttribute('data-settings-dir'), 'back');
  });

  test('RTL finger swipe reverses physical swipe direction (swipe right = forward, swipe left = back)', () => {
    const { docEl, content, navItems, panes } = setupSettingsEnv();
    docEl.setAttribute('dir', 'rtl');

    dispatchSwipe(content, panes[0], { x1: 120, x2: 260 });
    assert.equal(navItems[1].classList.contains('active'), true);
    assert.equal(content.getAttribute('data-settings-dir'), 'forward');

    dispatchSwipe(content, panes[1], { x1: 260, x2: 120 });
    assert.equal(navItems[0].classList.contains('active'), true);
    assert.equal(content.getAttribute('data-settings-dir'), 'back');
  });

  test('vertical scroll, interactive inputs, horizontal-scroll children, and short jitter do NOT switch tabs', () => {
    const { content, navItems, panes, sliderEl, innerHScroll } = setupSettingsEnv();

    // Vertical scroll gesture
    dispatchSwipe(content, panes[0], { x1: 150, y1: 100, x2: 162, y2: 260 });
    assert.equal(navItems[0].classList.contains('active'), true);

    // Dragging an input/slider inside pane
    dispatchSwipe(content, sliderEl, { x1: 100, x2: 260 });
    assert.equal(navItems[0].classList.contains('active'), true);

    // Dragging a horizontally scrollable child
    dispatchSwipe(content, innerHScroll, { x1: 260, x2: 100 });
    assert.equal(navItems[0].classList.contains('active'), true);

    // Tiny tap/jitter below threshold
    dispatchSwipe(content, panes[0], { x1: 150, y1: 100, x2: 138, y2: 101 });
    assert.equal(navItems[0].classList.contains('active'), true);
  });

  test('reduced motion skips slide animation direction and drag transform while keeping swipe switching functional', () => {
    const { bodyEl, content, navItems, panes } = setupSettingsEnv();
    bodyEl.dataset.reducedMotion = 'true';

    dispatchSwipe(content, panes[0], { x1: 280, x2: 140 });
    assert.equal(navItems[1].classList.contains('active'), true);
    assert.equal(content.getAttribute('data-settings-dir'), 'none');
    assert.equal(panes[0].style.transform, '');
  });
});

describe('2 & 3. Smooth Tasks/Goals add flows and list add/remove transitions', () => {
  test('App.animateListTransition respects reduced-motion and startViewTransition while executing renderFn synchronously in fallback mode', () => {
    const rendered = [];
    const doc = {
      documentElement: makeElement({}),
      body: makeElement({}),
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getElementById() { return null; }
    };
    const ctx = {
      window: { navigator: {} },
      document: doc,
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout
    };
    ctx.window.window = ctx.window;
    vm.createContext(ctx);
    vm.runInContext(readRel('js/app.js'), ctx);

    const App = ctx.window.App;
    assert.equal(typeof App.animateListTransition, 'function');

    // Fallback when startViewTransition is not present runs renderFn immediately
    App.animateListTransition('#tasks-list', () => rendered.push('fallback'));
    assert.deepEqual(rendered, ['fallback']);

    // When startViewTransition exists & reduced motion is off, invokes startViewTransition
    let vtCalled = 0;
    doc.startViewTransition = (fn) => {
      vtCalled += 1;
      fn();
    };
    App.animateListTransition('#tasks-list', () => rendered.push('vt'));
    assert.equal(vtCalled, 1);
    assert.deepEqual(rendered, ['fallback', 'vt']);

    // When reduced motion is enabled, skips startViewTransition
    doc.body.dataset.reducedMotion = 'true';
    App.animateListTransition('#tasks-list', () => rendered.push('reduced'));
    assert.equal(vtCalled, 1);
    assert.deepEqual(rendered, ['fallback', 'vt', 'reduced']);
  });

  test('Tasks and Goals expose markRecentlyAdded/withTransition and stamp item-new-appear once per newly added item', () => {
    const tasksJs = readRel('js/tasks.js');
    const goalsJs = readRel('js/goals.js');
    const qcJs = readRel('js/quick-capture.js');

    assert.ok(tasksJs.includes('markRecentlyAdded'), 'tasks.js must support markRecentlyAdded');
    assert.ok(tasksJs.includes('item-new-appear'), 'tasks.js must render .item-new-appear on new tasks');
    assert.ok(tasksJs.includes('removedId: id'), 'tasks.js must pass removedId hint on delete');

    assert.ok(goalsJs.includes('markRecentlyAdded'), 'goals.js must support markRecentlyAdded');
    assert.ok(goalsJs.includes('item-new-appear'), 'goals.js must render .item-new-appear on new goals and milestones');
    assert.ok(goalsJs.includes('removedId: id'), 'goals.js must pass removedId hint on delete');

    assert.ok(qcJs.includes('addedId: createdId'), 'quick-capture.js must pass addedId to trigger new-item animation');
    assert.ok(qcJs.includes('removedId: createdId'), 'quick-capture.js must pass removedId on Undo');
    assert.ok(qcJs.includes('bindSheetSwipe'), 'quick-capture.js must wire swipe-down dismissal for the mobile bottom sheet');
  });

  test('CSS includes smooth quick-capture/settings/list keyframes and preserves exact 3 prefers-reduced-motion blocks across css/', () => {
    const componentsCss = readRel('css/components.css');
    const layoutCss = readRel('css/layout.css');
    const mobileCss = readRel('css/mobile.css');
    const sectionsCss = readRel('css/sections.css');

    assert.ok(componentsCss.includes('@keyframes settingsPaneSlideForward'));
    assert.ok(componentsCss.includes('@keyframes settingsPaneSlideBack'));
    assert.ok(componentsCss.includes('@keyframes qcPanelReveal'));
    assert.ok(componentsCss.includes('@keyframes qcSheetRowEnter'));
    assert.ok(componentsCss.includes('data-qc-restored="true"'));
    assert.ok(layoutCss.includes('@keyframes mjListItemIn'));
    assert.ok(layoutCss.includes('@keyframes mjListItemOut'));
    assert.ok(layoutCss.includes('::view-transition-group(*)'));
    assert.ok(mobileCss.includes('.mobile-group-items:not(.collapsed)'));
    assert.ok(sectionsCss.includes('.goal-card {') && sectionsCss.includes('transition:'));

    const allCss = componentsCss + layoutCss + mobileCss + sectionsCss + readRel('css/base.css') + readRel('css/variables.css');
    const rmCount = (allCss.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/g) || []).length;
    assert.equal(rmCount, 3, 'css/ must preserve exact 3 prefers-reduced-motion blocks');
  });
});

describe('4. No AI credits if not signed up ("Sign up to try this feature")', () => {
  test('Settings AI and Plan panes show 0 credits, Guest badge, and "Sign up to try this feature" when signed out, and update on auth change', () => {
    const els = {};
    const ids = [
      'ai-settings-plan-badge', 'ai-settings-quota-count', 'ai-settings-quota-bar', 'ai-settings-quota-reset', 'btn-ai-signup',
      'plan-status-badge', 'plan-status-title', 'plan-status-desc', 'plan-credits-count', 'plan-credits-bar', 'plan-reset-date',
      'plan-upgrade-box', 'btn-plan-signup'
    ];
    ids.forEach((id) => {
      els[id] = makeElement({ id, classes: id.startsWith('btn-') ? ['btn'] : [] });
    });

    const store = new Map();
    const winListeners = new Map();
    let signedInUser = null;
    let signUpOpened = 0;
    const closedModals = [];
    const toasts = [];

    const docMock = {
      documentElement: makeElement({ attrs: { dir: 'ltr' } }),
      body: makeElement({}),
      getElementById(id) { return els[id] || null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {}
    };

    const windowMock = {
      document: docMock,
      localStorage: {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); }
      },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      dispatchEvent(evt) {
        (winListeners.get(evt.type) || []).forEach((fn) => fn(evt));
      },
      Auth: {
        getUser() { return signedInUser; },
        openSignUp() { signUpOpened += 1; },
        openSignIn() {}
      },
      App: {
        showToast(msg, type, opts) { toasts.push({ msg, type, opts }); },
        closeModal(id) { closedModals.push(id); },
        openModal() {}
      }
    };
    windowMock.window = windowMock;

    const ctx = Object.assign({}, windowMock, {
      document: docMock,
      localStorage: windowMock.localStorage,
      navigator: { onLine: true },
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout,
      CustomEvent: class CustomEvent { constructor(t, init) { this.type = t; this.detail = init?.detail; } }
    });
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(readRel('js/i18n.js'), ctx);
    ctx.window.I18n.init();
    vm.runInContext(readRel('js/entitlements.js'), ctx);
    vm.runInContext(readRel('js/settings/ai.js'), ctx);
    vm.runInContext(readRel('js/settings/billing.js'), ctx);

    ctx.window.SettingsAI.setupEventListeners();
    ctx.window.SettingsBilling.setupEventListeners();
    ctx.window.Entitlements.init();
    ctx.window.SettingsBilling.updatePlanDisplay();

    // Signed out assertions
    assert.equal(els['ai-settings-plan-badge'].textContent, 'Guest');
    assert.equal(els['ai-settings-quota-count'].textContent, '0 / 0 credits');
    assert.equal(els['ai-settings-quota-bar'].style.width, '0%');
    assert.equal(els['ai-settings-quota-reset'].textContent, 'Sign up to try this feature');
    assert.equal(els['btn-ai-signup'].hidden, false);

    assert.equal(els['plan-status-badge'].textContent, 'Guest');
    assert.equal(els['plan-credits-count'].textContent, '0 of 0 credits available');
    assert.equal(els['plan-credits-bar'].style.width, '0%');
    assert.equal(els['plan-reset-date'].textContent, 'Sign up to try this feature');
    assert.equal(els['btn-plan-signup'].hidden, false);
    assert.ok(els['plan-status-desc'].textContent.includes('Sign up'));

    // Clicking Sign up closes Settings and opens Auth signup
    els['btn-ai-signup'].click();
    assert.equal(signUpOpened, 1);
    assert.equal(closedModals[0], 'modal-settings');

    // Now simulate signing in -> updates to Free (5 / 5) and hides Sign up CTAs
    signedInUser = { id: 'user-new-1' };
    ctx.window.Entitlements.refresh();
    ctx.window.dispatchEvent(new ctx.CustomEvent('myjourney:auth-changed'));

    assert.equal(els['ai-settings-plan-badge'].textContent, 'Free');
    assert.equal(els['ai-settings-quota-count'].textContent, '5 / 5 credits');
    assert.equal(els['btn-ai-signup'].hidden, true);
    assert.equal(els['plan-credits-count'].textContent, '5 of 5 credits available');
    assert.equal(els['btn-plan-signup'].hidden, true);
  });

  test('AIProvider blocks Cloud mode toggle and unauthenticated Ask Notes / Gateway with "Sign up to try this feature" + clickable CTA', async () => {
    const modeSelect = makeElement({ id: 'ai-mode-select', tagName: 'SELECT' });
    modeSelect.value = 'local';
    const byokPanel = makeElement({ id: 'byok-settings-panel' });
    const allowRemote = makeElement({ id: 'ai-allow-remote', tagName: 'INPUT' });
    const map = {
      'ai-mode-select': modeSelect,
      'byok-settings-panel': byokPanel,
      'ai-allow-remote': allowRemote
    };

    const toasts = [];
    const store = new Map();
    let openedSignUp = 0;

    const documentMock = {
      documentElement: makeElement({ attrs: { dir: 'ltr' } }),
      body: makeElement({}),
      getElementById(id) { return map[id] || null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {}
    };

    const windowMock = {
      document: documentMock,
      localStorage: {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); }
      },
      addEventListener() {},
      dispatchEvent() {},
      Auth: {
        getUser() { return null; },
        openSignUp() { openedSignUp += 1; }
      },
      App: {
        showToast(msg, type, opts) { toasts.push({ msg, type, opts }); },
        closeModal() {}
      },
      SupabaseClient: {
        client: {
          auth: {
            getSession: async () => ({ data: { session: null } })
          }
        }
      }
    };
    windowMock.window = windowMock;

    const ctx = Object.assign({}, windowMock, {
      document: documentMock,
      localStorage: windowMock.localStorage,
      navigator: { onLine: true },
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout
    });
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(readRel('js/i18n.js'), ctx);
    ctx.window.I18n.init();
    vm.runInContext(readRel('js/ai-provider.js'), ctx);

    ctx.window.AIProvider.initUI();

    // Selecting 'cloud' in Settings while signed out keeps 'local' and prompts Sign up
    modeSelect.value = 'cloud';
    modeSelect.dispatchEvent({ type: 'change', target: modeSelect });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(ctx.window.AIProvider.getSettings().mode, 'local');
    assert.equal(modeSelect.value, 'local');
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0].msg, 'Sign up to try this feature');
    assert.equal(toasts[0].opts.actionLabel, 'Sign up');
    toasts[0].opts.onAction();
    assert.equal(openedSignUp, 1);

    // Calling askNotes while signed out rejects with Sign up message
    await assert.rejects(async () => {
      await ctx.window.AIProvider.askNotes('What did I write?');
    }, (err) => err && err.requiresAuth === true && err.message.includes('Sign up to try this feature'));
  });

  test('AIAssistant shows at most one sign-in toast per requiresAuth attempt across runAction and public wrappers', async () => {
    const toasts = [];
    const store = new Map([
      ['mj_ai_settings', JSON.stringify({ mode: 'cloud', allowRemote: true, autoMetadata: false, apiKey: '' })]
    ]);
    const viewModal = makeElement({ id: 'modal-view-braindump', classes: ['active'] });
    let validNoteEditor = false;

    const documentMock = {
      documentElement: makeElement({ attrs: { dir: 'ltr' } }),
      body: makeElement({}),
      getElementById(id) {
        if (id === 'modal-view-braindump') return viewModal;
        if (id === 'view-braindump-title') return { value: 'Sample Note' };
        return null;
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {}
    };

    const windowMock = {
      document: documentMock,
      localStorage: {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); }
      },
      addEventListener() {},
      dispatchEvent() {},
      Auth: {
        getUser() { return null; },
        openSignUp() {}
      },
      App: {
        showToast(msg, type, opts) { toasts.push({ msg, type, opts }); },
        closeModal() {}
      },
      modalQuillInstance: {
        getSelection() { return null; },
        getText() { return 'Draft text for AI assistance'; }
      },
      BrainDump: {
        captureWritingReview(quill) {
          return validNoteEditor && quill === windowMock.modalQuillInstance ? () => validNoteEditor : null;
        }
      }
    };
    windowMock.window = windowMock;

    const ctx = Object.assign({}, windowMock, {
      document: documentMock,
      localStorage: windowMock.localStorage,
      navigator: { onLine: true },
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout
    });
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(readRel('js/i18n.js'), ctx);
    ctx.window.I18n.init();
    vm.runInContext(readRel('js/ai-provider.js'), ctx);
    vm.runInContext(readRel('js/ai-assistant.js'), ctx);

    const AIAssistant = ctx.window.AIAssistant;
    const wrappers = ['correctGrammar', 'refineVoice', 'summarize', 'expand', 'extractTasks', 'organizeBrainDump'];
    for (const method of wrappers) {
      toasts.length = 0;
      AIAssistant[method]('Sample text', () => {});
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(toasts.length, 1, `${method} must emit exactly 1 toast on requiresAuth, got ${toasts.length}`);
      assert.equal(toasts[0].msg, 'Sign up to try this feature');
      assert.equal(toasts[0].type, 'warning');
    }

    toasts.length = 0;
    await AIAssistant.runAction('grammar');
    assert.equal(toasts.length, 0, 'an invalid source must not dispatch a writing request');
    validNoteEditor = true;
    await AIAssistant.runAction('grammar');
    const authToasts = toasts.filter((item) => item.type !== 'info');
    assert.equal(authToasts.length, 1, 'runAction must emit only 1 non-info toast on requiresAuth');
    assert.equal(authToasts[0].msg, 'Sign up to try this feature');
    assert.equal(authToasts[0].type, 'warning');
  });

  test('4-catalog i18n parity, zero emojis in changed files/locales, and sw.js CACHE_NAME is my-journey-v595', () => {
    const enJson = JSON.parse(readRel('locales/en.json'));
    const arJson = JSON.parse(readRel('locales/ar.json'));
    const i18nSrc = readRel('js/i18n.js');

    const newKeys = [
      'settings.ai_plan_guest',
      'settings.ai_signup_prompt',
      'settings.ai_signup_cta',
      'settings.plan_guest_desc'
    ];
    for (const k of newKeys) {
      assert.ok(enJson[k], `locales/en.json missing ${k}`);
      assert.ok(arJson[k], `locales/ar.json missing ${k}`);
      assert.notEqual(arJson[k], enJson[k], `locales/ar.json must have real Arabic for ${k}`);
      assert.ok(i18nSrc.includes(`"${k}": "${enJson[k]}"`), `js/i18n.js EN missing ${k}`);
      assert.ok(i18nSrc.includes(`"${k}": "${arJson[k]}"`), `js/i18n.js AR missing ${k}`);
    }

    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    const touchedFiles = [
      'js/settings.js',
      'js/settings/ai.js',
      'js/settings/billing.js',
      'js/entitlements.js',
      'js/ai-provider.js',
      'js/ai-assistant.js',
      'js/auth.js',
      'js/tasks.js',
      'js/goals.js',
      'js/quick-capture.js',
      'js/app.js',
      'css/components.css',
      'css/layout.css',
      'css/sections.css',
      'css/mobile.css',
      'locales/en.json',
      'locales/ar.json',
      'js/i18n.js',
      'tests/ui-polish-ai-signup.test.js'
    ];
    for (const f of touchedFiles) {
      const content = readRel(f);
      assert.equal(emojiRe.test(content), false, `Zero emojis allowed in ${f}`);
    }

    const swSrc = readRel('sw.js');
    assert.ok(swSrc.includes("const CACHE_NAME = 'my-journey-v595';"));
  });
});
