'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function makeClassList(initial) {
  const set = new Set(initial || []);
  return {
    contains(name) { return set.has(name); },
    add(...items) { items.forEach(n => n && set.add(n)); },
    remove(...items) { items.forEach(n => set.delete(n)); },
    toggle(name, force) {
      if (force === true) set.add(name);
      else if (force === false) set.delete(name);
      else if (set.has(name)) set.delete(name);
      else set.add(name);
      return set.has(name);
    }
  };
}

function createMobileNavSandbox(options = {}) {
  const styleProps = {};
  const styleObservers = [];
  const docListeners = {};
  const winListeners = {};
  const vvListeners = {};
  const timers = [];

  class FakeMutationObserver {
    constructor(cb) {
      this._cb = cb;
      styleObservers.push(this);
    }
    observe() {}
    disconnect() {}
    trigger() {
      this._cb([]);
    }
  }

  const documentElement = {
    dataset: options.dataset || {},
    classList: makeClassList(),
    style: {
      setProperty(k, v) { styleProps[k] = String(v); },
      getPropertyValue(k) { return Object.prototype.hasOwnProperty.call(styleProps, k) ? styleProps[k] : ''; }
    },
    getAttribute(k) { return k === 'dir' ? 'ltr' : null; }
  };

  const tabBar = {
    id: 'mobile-tab-bar',
    classList: makeClassList(),
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  let fabTabIndex = null;
  const mobFab = {
    id: 'mobile-fab', classList: makeClassList(), addEventListener() {},
    set tabIndex(value) { fabTabIndex = String(value); },
    getAttribute(name) { return name === 'tabindex' ? fabTabIndex : null; },
    removeAttribute(name) { if (name === 'tabindex') fabTabIndex = null; }
  };
  const sheet = {
    id: 'modal-view-braindump',
    classList: makeClassList(),
    _children: [],
    appendChild(el) { this._children.push(el); el.parentNode = this; }
  };

  const createdEls = {};
  const documentMock = {
    documentElement,
    body: { classList: makeClassList(), dataset: {}, appendChild() {} },
    activeElement: null,
    getElementById(id) {
      if (id === 'mobile-tab-bar') return tabBar;
      if (id === 'mobile-fab') return mobFab;
      if (id === 'modal-view-braindump') return sheet;
      if (id === 'mj-kb-debug') return createdEls['mj-kb-debug'] || null;
      return null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement(tag) {
      const el = {
        tagName: String(tag || 'div').toUpperCase(),
        style: {},
        attrs: {},
        textContent: '',
        setAttribute(k, v) {
          this.attrs[k] = String(v);
          if (k === 'id') {
            this.id = String(v);
            createdEls[this.id] = this;
          }
        }
      };
      return el;
    },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener() {}
  };

  const vv = {
    height: options.vvHeight != null ? options.vvHeight : 844,
    offsetTop: options.offsetTop || 0,
    addEventListener(type, fn) {
      if (!vvListeners[type]) vvListeners[type] = [];
      vvListeners[type].push(fn);
    }
  };

  const windowMock = {
    innerWidth: 412,
    innerHeight: options.innerHeight != null ? options.innerHeight : 844,
    document: documentMock,
    visualViewport: vv,
    localStorage: {
      getItem(k) { return k === 'mj_debug_kb' && options.debugKb ? '1' : null; }
    },
    matchMedia() { return { matches: false, addEventListener() {}, addListener() {} }; },
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener() {}
  };
  if (options.capacitor) {
    windowMock.Capacitor = options.capacitor;
  }
  windowMock.window = windowMock;

  const sandbox = {
    window: windowMock,
    document: documentMock,
    localStorage: windowMock.localStorage,
    MutationObserver: FakeMutationObserver,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout(fn, delay) {
      const id = timers.length + 1;
      timers.push({ id, fn, delay, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const t = timers.find(item => item.id === id);
      if (t) t.cleared = true;
    },
    Promise,
    Map,
    Set,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readRel('js/mobile-nav.js'), sandbox, { filename: path.join(ROOT, 'js/mobile-nav.js') });
  sandbox.window.MobileNav.init();

  return {
    MobileNav: sandbox.window.MobileNav,
    root: documentElement,
    body: documentMock.body,
    styleProps,
    tabBar,
    fab: mobFab,
    vv,
    windowMock,
    createdEls,
    triggerStyleMutation() {
      styleObservers.forEach(obs => obs.trigger());
    },
    triggerVv(type) {
      (vvListeners[type] || []).forEach(fn => fn());
    }
  };
}

function createCaretScrollHarness(options = {}) {
  const styleProps = {};
  const styleObservers = [];
  const activeObservers = new Set();
  const vvListeners = {};
  const quillHandlers = {};
  const rootListeners = {};

  class FakeMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this.disconnectedCount = 0;
      styleObservers.push(this);
    }
    observe() {
      activeObservers.add(this);
    }
    disconnect() {
      this.disconnectedCount += 1;
      activeObservers.delete(this);
    }
    trigger() {
      if (activeObservers.has(this)) {
        this._cb([]);
      }
    }
  }

  let capturedQuill = null;
  let caretBottomInEditor = options.caretBottomInEditor != null ? options.caretBottomInEditor : 600;
  let selection = { index: 42, length: 0 };

  const scroller = {
    scrollTop: 0,
    getBoundingClientRect() {
      return options.scrollerRect || { top: 80, bottom: 788, left: 0, right: 412, height: 708, width: 412 };
    }
  };

  const footerEl = {
    offsetHeight: 56,
    getBoundingClientRect() {
      if (options.noFooterRect) return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
      const kb = parseFloat(styleProps['--kb-inset'] || '0') || 0;
      const top = (options.innerHeight || 844) - 56 - kb;
      return { top, bottom: top + 56, left: 0, right: 412, height: 56, width: 412 };
    }
  };

  const editorContainer = {
    addEventListener() {},
    scrollTop: 0,
    scrollLeft: 0
  };

  const modalAttrs = {};
  const modal = {
    id: 'modal-view-braindump',
    dataset: { isNew: 'false', type: 'note' },
    attrs: modalAttrs,
    classList: makeClassList(options.initialModalClasses || ['modal-overlay', 'active']),
    style: {},
    setAttribute(k, v) { modalAttrs[k] = String(v); },
    querySelector(sel) {
      if (sel === '.ql-toolbar') return null;
      if (sel === '#view-braindump-title') return { value: 'Note' };
      if (sel === '#view-braindump-editor-container') return editorContainer;
      if (sel === '.modal-body') return scroller;
      return null;
    }
  };

  const createMenuListeners = {};
  const createMenu = {
    id: 'mobile-create-menu',
    classList: makeClassList(['mobile-create-menu']),
    style: {},
    addEventListener(type, fn) {
      if (!createMenuListeners[type]) createMenuListeners[type] = [];
      createMenuListeners[type].push(fn);
    }
  };

  const documentMock = {
    body: { classList: makeClassList(), dataset: {} },
    documentElement: {
      dataset: {},
      classList: makeClassList(),
      getAttribute() { return 'ltr'; },
      style: {
        setProperty(k, v) { styleProps[k] = String(v); },
        getPropertyValue(k) { return Object.prototype.hasOwnProperty.call(styleProps, k) ? styleProps[k] : ''; }
      }
    },
    getElementById(id) {
      if (id === 'modal-view-braindump') return modal;
      if (id === 'mobile-create-menu') return options.withMobileNav ? createMenu : null;
      if (id === 'view-braindump-editor-container') return editorContainer;
      if (id === 'view-braindump-checklist-container') return { style: {} };
      if (id === 'view-braindump-ai-toolbar') return { style: {} };
      if (id === 'view-braindump-related') return { style: {} };
      if (id === 'view-braindump-related-list') return { innerHTML: '' };
      if (id === 'view-braindump-date') return { textContent: '' };
      if (id === 'view-braindump-editor') return { innerHTML: '' };
      return null;
    },
    querySelector(sel) {
      if (sel === '#modal-view-braindump .modal-body') return scroller;
      if (sel === '#modal-view-braindump .note-sheet-footer') return footerEl;
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };

  const vv = {
    height: options.vvHeight != null ? options.vvHeight : 844,
    offsetTop: 0,
    addEventListener(type, fn) {
      if (!vvListeners[type]) vvListeners[type] = [];
      vvListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!vvListeners[type]) return;
      vvListeners[type] = vvListeners[type].filter(f => f !== fn);
    }
  };

  const windowMock = {
    innerWidth: 412,
    innerHeight: options.innerHeight != null ? options.innerHeight : 844,
    document: documentMock,
    visualViewport: vv,
    localStorage: {
      getItem() { return null; },
      setItem() {}
    },
    matchMedia() { return { matches: false, addEventListener() {}, addListener() {} }; },
    escapeHTML(s) { return String(s == null ? '' : s); },
    sanitizeHTML(s) { return String(s == null ? '' : s); },
    addEventListener() {},
    removeEventListener() {},
    MJStorage: {
      getItem() {
        return {
          id: 'note-1',
          type: 'note',
          title: 'Long Note',
          text: '<p>Body</p>',
          color: '#FFF9C4',
          createdAt: '2026-01-01T00:00:00.000Z',
          folder: ''
        };
      },
      updateItem() {}
    },
    App: { openModal() {}, closeModal() {} }
  };

  windowMock.Quill = function FakeQuill(selector, opts) {
    capturedQuill = {
      selector,
      opts,
      scrollingContainer: scroller,
      container: {
        getBoundingClientRect() {
          return { top: 80 - scroller.scrollTop, bottom: 788 - scroller.scrollTop, left: 0, right: 412, height: 708, width: 412 };
        }
      },
      root: {
        innerHTML: '<p>Body</p>',
        setAttribute() {},
        addEventListener(type, fn) {
          if (!rootListeners[type]) rootListeners[type] = [];
          rootListeners[type].push(fn);
        },
        querySelector() { return null; }
      },
      hasFocus() { return true; },
      getSelection() { return selection; },
      getBounds() { return { top: caretBottomInEditor - 20, bottom: caretBottomInEditor, left: 0, right: 10, height: 20, width: 2 }; },
      on(evt, fn) {
        if (!quillHandlers[evt]) quillHandlers[evt] = [];
        quillHandlers[evt].push(fn);
      }
    };
    return capturedQuill;
  };
  windowMock.window = windowMock;

  const sandbox = {
    window: windowMock,
    document: documentMock,
    localStorage: windowMock.localStorage,
    Quill: windowMock.Quill,
    MutationObserver: FakeMutationObserver,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout,
    clearTimeout,
    Promise,
    Map,
    Set,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readRel('js/braindump.js'), sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
  if (options.withMobileNav) {
    vm.runInContext(readRel('js/mobile-nav.js'), sandbox, { filename: path.join(ROOT, 'js/mobile-nav.js') });
    sandbox.window.MobileNav.init();
  } else {
    sandbox.window.BrainDump.openThoughtModal('note-1');
  }

  return {
    scroller,
    styleProps,
    vv,
    styleObservers,
    activeObservers,
    vvListeners,
    modal,
    createMenuListeners,
    App: windowMock.App,
    BrainDump: sandbox.window.BrainDump,
    MobileNav: sandbox.window.MobileNav,
    openNote(id = 'note-1') {
      sandbox.window.BrainDump.openThoughtModal(id);
    },
    closeNote() {
      sandbox.window.BrainDump.onModalClosed();
    },
    triggerTextChange() {
      (quillHandlers['text-change'] || []).forEach(fn => fn({}, {}, 'user'));
    },
    triggerStyleMutation() {
      styleObservers.forEach(obs => obs.trigger());
    },
    setCaretBottom(val) {
      caretBottomInEditor = val;
    }
  };
}

describe('Keyboard-synced note footer and editor', () => {
  test('MainActivity registers WindowInsetsAnimationCompat.Callback (DISPATCH_MODE_STOP) and suppresses IME padding', () => {
    const java = readRel('android/app/src/main/java/com/myjourney/app/MainActivity.java');
    assert.match(java, /WindowInsetsAnimationCompat\.Callback\s*\(\s*WindowInsetsAnimationCompat\.Callback\.DISPATCH_MODE_STOP\s*\)/);
    assert.match(java, /public\s+WindowInsetsCompat\s+onProgress\s*\(/);
    assert.match(java, /public\s+void\s+onEnd\s*\(/);
    assert.match(java, /setOnApplyWindowInsetsListener\s*\(\s*decorView/);
    assert.match(java, /WindowInsetsCompat\.Type\.ime\(\)/);
    assert.match(java, /WindowInsetsCompat\.Type\.navigationBars\(\)/);
    assert.match(java, /\.setInsets\(\s*WindowInsetsCompat\.Type\.ime\(\)\s*,\s*Insets\.NONE\s*\)/);
    assert.match(java, /\.setVisible\(\s*WindowInsetsCompat\.Type\.ime\(\)\s*,\s*false\s*\)/);
    assert.equal(java.includes("document.documentElement.style.setProperty('--kb-inset','"), true);
    assert.equal(java.includes('v.setPadding(\n                systemBarsInsets.left') || java.includes('systemBarsInsets.bottom'), true);
    assert.equal(java.includes('keyboardVisible ? imeInsets.bottom'), false);
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    assert.equal(emojiRegex.test(java), false, 'MainActivity.java must not contain emojis');
  });

  test('Note sheet CSS moves footer with --kb-inset transform, removes resting +56px gap and transitions, and keeps other screens usable', () => {
    const mobileCss = readRel('css/mobile.css');
    const componentsCss = readRel('css/components.css');
    const sectionsCss = readRel('css/sections.css');

    assert.match(mobileCss, /\.note-sheet-footer\s*\{[^}]*transform:\s*translateY\(calc\(-1\s*\*\s*var\(--kb-inset,\s*0px\)\)\)/ms);
    assert.match(mobileCss, /\.note-sheet-footer\s*\{[^}]*transition:\s*none\s*!important/ms);
    assert.match(mobileCss, /#modal-view-braindump\s+\.braindump-view-modal-content\s*\{[^}]*height:\s*100dvh\s*!important/ms);
    assert.match(mobileCss, /#modal-view-braindump\s+\.braindump-view-modal-content\s*\{[^}]*transition:\s*none\s*!important/ms);
    assert.equal(/#modal-view-braindump\s+\.braindump-view-modal-content\s*\{[^}]*var\(--vvh/ms.test(mobileCss), false);
    assert.match(mobileCss, /#modal-view-braindump\s+\.modal-body\s*\{[^}]*padding-bottom:\s*var\(--kb-inset,\s*0px\)\s*!important/ms);
    assert.equal(/#modal-view-braindump\s+\.modal-body\s*\{[^}]*\+\s*56px/ms.test(mobileCss), false);
    assert.match(mobileCss, /#note-actions-sheet\s*\{[^}]*transform:\s*translateY\(calc\(-1\s*\*\s*var\(--kb-inset,\s*0px\)\)\)/ms);
    assert.match(mobileCss, /body\.kb-open\s+\.main-content\s*\{[^}]*padding-bottom:\s*calc\([^}]*var\(--kb-inset,\s*0px\)\)/ms);
    assert.match(mobileCss, /body\.kb-open\s+\.modal-overlay:not\(#modal-view-braindump\):not\(#modal-settings\):not\(\.search-overlay\):not\(#quick-capture-sheet\)\s*\{[^}]*padding-bottom:\s*calc\(1\.5rem\s*\+\s*var\(--kb-inset,\s*0px\)\)/ms);

    const totalReducedMotion = [componentsCss, mobileCss, sectionsCss]
      .map(src => (src.match(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/g) || []).length)
      .reduce((a, b) => a + b, 0);
    assert.equal(totalReducedMotion, 3);
  });

  test('MobileNav updates --vvh and body.kb-open from native --kb-inset for other screens without clobbering native --kb-inset, and preserves PWA fallback', () => {
    // 1. Native Android: WebView does not shrink, native sets --kb-inset per frame
    const native = createMobileNavSandbox({
      innerHeight: 844,
      vvHeight: 844,
      debugKb: true,
      capacitor: {
        isNativePlatform() { return true; },
        getPlatform() { return 'android'; }
      }
    });

    assert.equal(native.styleProps['--kb-inset'], '0px');
    assert.equal(native.styleProps['--vvh'], '844px');
    assert.equal(native.root.classList.contains('kb-open'), false);
    assert.equal(native.body.classList.contains('kb-open'), false);

    // Native pushes frame 140px -> --vvh updates cleanly above keyboard and .kb-open sets on html + body
    native.root.style.setProperty('--kb-inset', '140px');
    native.triggerStyleMutation();
    assert.equal(native.styleProps['--vvh'], '704px');
    assert.equal(native.root.classList.contains('kb-open'), true);
    assert.equal(native.body.classList.contains('kb-open'), true);
    assert.equal(native.tabBar.classList.contains('keyboard-open'), true);
    assert.equal(native.fab.getAttribute('tabindex'), '-1');
    assert.equal(native.createdEls['mj-kb-debug'].textContent.includes('--kb-inset: 140px'), true);
    assert.equal(native.createdEls['mj-kb-debug'].style.bottom, 'calc(8px + var(--kb-inset, 0px))');

    // A visualViewport resize event on Android does NOT overwrite native --kb-inset back to 0px
    native.triggerVv('resize');
    assert.equal(native.styleProps['--kb-inset'], '140px');
    assert.equal(native.styleProps['--vvh'], '704px');
    assert.equal(native.root.classList.contains('kb-open'), true);

    // Native pushes 0px on keyboard close -> restores --vvh to 844px
    native.root.style.setProperty('--kb-inset', '0px');
    native.triggerStyleMutation();
    assert.equal(native.styleProps['--vvh'], '844px');
    assert.equal(native.root.classList.contains('kb-open'), false);
    assert.equal(native.body.classList.contains('kb-open'), false);
    assert.equal(native.tabBar.classList.contains('keyboard-open'), false);
    assert.equal(native.fab.getAttribute('tabindex'), null);
    assert.equal(native.createdEls['mj-kb-debug'].textContent.includes('--kb-inset: 0px'), true);

    // 2. Web PWA fallback (non-native, vv shrunk like iOS Safari)
    const pwa = createMobileNavSandbox({
      innerHeight: 844,
      vvHeight: 844
    });
    assert.equal(pwa.styleProps['--kb-inset'], '0px');
    pwa.vv.height = 544;
    pwa.triggerVv('resize');
    assert.equal(pwa.styleProps['--kb-inset'], '300px');
    assert.equal(pwa.styleProps['--vvh'], '544px');
    assert.equal(pwa.root.classList.contains('kb-open'), true);
    assert.equal(pwa.body.classList.contains('kb-open'), true);
  });

  test('J2 caret-above-keyboard scrolls cleanly and disconnects prior MutationObserver across opens and closes', () => {
    const h = createCaretScrollHarness({
      innerHeight: 844,
      vvHeight: 844,
      caretBottomInEditor: 520 // viewport y = 80 + 520 = 600 (behind raised footer top at 488)
    });

    assert.equal(h.activeObservers.size, 1);
    assert.equal(h.vvListeners.resize.length, 1);

    // Keyboard opens smoothly to 300px via native --kb-inset without shrinking vv.height
    h.styleProps['--kb-inset'] = '300px';
    h.triggerStyleMutation();
    // Footer top at 844 - 56 - 300 = 488; limit = 488 - 8 = 480; caret at 600 -> scrollTop advances by 120
    assert.equal(h.scroller.scrollTop, 120);

    // Re-opening multiple notes disconnects prior observers instead of leaking
    h.openNote('note-1');
    h.openNote('note-1');
    assert.equal(h.styleObservers.length, 3);
    assert.equal(h.activeObservers.size, 1);
    assert.equal(h.styleObservers[0].disconnectedCount, 1);
    assert.equal(h.styleObservers[1].disconnectedCount, 1);
    assert.equal(h.vvListeners.resize.length, 1);

    // Closing the note modal disconnects active observer and removes resize listener
    h.closeNote();
    assert.equal(h.activeObservers.size, 0);
    assert.equal(h.styleObservers[2].disconnectedCount, 1);
    assert.equal(h.vvListeners.resize.length, 0);

    // Works again cleanly after keyboard closes and modal reopens
    h.styleProps['--kb-inset'] = '0px';
    h.scroller.scrollTop = 0;
    h.openNote('note-1');
    assert.equal(h.activeObservers.size, 1);
    h.styleProps['--kb-inset'] = '300px';
    h.triggerStyleMutation();
    assert.equal(h.scroller.scrollTop, 120);

    // Also verify App.closeModal('modal-view-braindump') triggers BrainDump.onModalClosed()
    const appSrc = readRel('js/app.js');
    assert.match(appSrc, /id\s*===\s*'modal-view-braindump'[\s\S]*?window\.BrainDump\.onModalClosed/);

    // Works with fallback when footerEl has zero getBoundingClientRect (unit/headless stubs)
    const hFallback = createCaretScrollHarness({
      innerHeight: 844,
      vvHeight: 844,
      caretBottomInEditor: 520,
      noFooterRect: true
    });
    hFallback.styleProps['--kb-inset'] = '300px';
    hFallback.triggerTextChange();
    assert.equal(hFallback.scroller.scrollTop, 120);
  });

  test('J2 handoffCardMenuToModal cleanup runs onModalClosed when closing #modal-view-braindump and never throws', () => {
    const h = createCaretScrollHarness({
      innerHeight: 844,
      vvHeight: 844,
      caretBottomInEditor: 520
    });
    assert.equal(h.activeObservers.size, 1);
    assert.equal(h.vvListeners.resize.length, 1);
    assert.equal(h.modal.classList.contains('active'), true);

    let capturedCloseFn = null;
    h.App.hasLayer = (id) => id === 'note-card-menu';
    h.App.replaceLayer = (oldId, newId, closeFn) => {
      assert.equal(oldId, 'note-card-menu');
      assert.equal(newId, 'modal-view-braindump');
      capturedCloseFn = closeFn;
    };

    h.BrainDump.handoffCardMenuToModal('modal-view-braindump');
    assert.equal(typeof capturedCloseFn, 'function');

    capturedCloseFn();
    assert.equal(h.activeObservers.size, 0);
    assert.equal(h.vvListeners.resize.length, 0);
    assert.equal(h.modal.classList.contains('active'), false);

    // Guarded even if onModalClosed throws
    h.modal.classList.add('active');
    h.BrainDump.onModalClosed = () => { throw new Error('cleanup failure'); };
    assert.doesNotThrow(() => capturedCloseFn());
    assert.equal(h.modal.classList.contains('active'), false);
  });

  test('MobileNav closeNoteFallback saves dirty edits, removes active, and clears caret keyboard observer and resize listener safely', () => {
    const h = createCaretScrollHarness({
      innerHeight: 844,
      vvHeight: 844,
      caretBottomInEditor: 520,
      withMobileNav: true,
      initialModalClasses: ['modal-overlay']
    });

    const baselineObservers = h.activeObservers.size;
    const baselineResize = (h.vvListeners.resize || []).length;
    let commitCalls = 0;
    const origCommit = h.BrainDump.commitModalIfDirty;
    h.BrainDump.commitModalIfDirty = (...args) => {
      commitCalls += 1;
      return origCommit(...args);
    };

    let closeNoteFallback = null;
    h.App.openModal = (id) => {
      if (id === 'modal-view-braindump') {
        h.modal.classList.add('active');
      }
    };
    h.App.replaceLayer = (oldId, newId, closeFn) => {
      assert.equal(oldId, 'create-menu');
      assert.equal(newId, 'modal-view-braindump');
      closeNoteFallback = closeFn;
    };

    const clickHandlers = h.createMenuListeners.click || [];
    assert.equal(clickHandlers.length, 1);
    clickHandlers[0]({
      target: {
        closest(sel) {
          return sel === '.create-menu-item' ? { dataset: { action: 'note' } } : null;
        }
      }
    });

    assert.equal(typeof closeNoteFallback, 'function');
    assert.equal(h.modal.classList.contains('active'), true);
    assert.equal(h.activeObservers.size, baselineObservers + 1);
    assert.equal(h.vvListeners.resize.length, baselineResize + 1);

    // Running closeNoteFallback saves edits, removes active, and disconnects caret keyboard observer + listener
    closeNoteFallback();
    assert.equal(commitCalls, 1);
    assert.equal(h.modal.classList.contains('active'), false);
    assert.equal(h.modal.attrs['aria-hidden'], 'true');
    assert.equal(h.activeObservers.size, baselineObservers);
    assert.equal(h.vvListeners.resize.length, baselineResize);

    // Guarded when BrainDump.onModalClosed throws or is absent
    h.modal.classList.add('active');
    h.BrainDump.onModalClosed = () => { throw new Error('cleanup failure'); };
    assert.doesNotThrow(() => closeNoteFallback());
    assert.equal(commitCalls, 2);
    assert.equal(h.modal.classList.contains('active'), false);

    h.modal.classList.add('active');
    delete h.BrainDump.onModalClosed;
    assert.doesNotThrow(() => closeNoteFallback());
    assert.equal(h.modal.classList.contains('active'), false);
  });

  test('sw.js CACHE_NAME is bumped to my-journey-v596 and touched files contain zero emojis', () => {
    const sw = readRel('sw.js');
    assert.match(sw, /const\s+CACHE_NAME\s*=\s*'my-journey-v596'/);
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    [
      'android/app/src/main/java/com/myjourney/app/MainActivity.java',
      'css/mobile.css',
      'js/ai-assistant.js',
      'js/app.js',
      'js/i18n.js',
      'js/mobile-nav.js',
      'js/braindump.js',
      'locales/en.json',
      'locales/ar.json',
      'sw.js',
      'tests/keyboard-sync.test.js',
      'tests/notes-bin.test.js',
      'tests/ui-polish-ai-signup.test.js'
    ].forEach(rel => {
      assert.equal(emojiRegex.test(readRel(rel)), false, `${rel} must contain zero emojis`);
    });
  });
});
