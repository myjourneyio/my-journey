'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function createMockElement(tagName, id) {
  const listeners = new Map();
  const classes = new Set();
  const attrs = new Map();
  if (id) attrs.set('id', id);

  const el = {
    tagName: (tagName || 'div').toUpperCase(),
    id: id || '',
    dataset: {},
    style: {},
    hidden: false,
    value: '',
    textContent: '',
    innerHTML: '',
    children: [],
    parentNode: null,
    focused: false,
    attributes: attrs,
    classList: {
      add() {
        for (let i = 0; i < arguments.length; i += 1) classes.add(arguments[i]);
      },
      remove() {
        for (let i = 0; i < arguments.length; i += 1) classes.delete(arguments[i]);
      },
      toggle(cls, force) {
        if (force === undefined) {
          if (classes.has(cls)) {
            classes.delete(cls);
            return false;
          }
          classes.add(cls);
          return true;
        }
        if (force) classes.add(cls);
        else classes.delete(cls);
        return !!force;
      },
      contains(cls) {
        return classes.has(cls);
      }
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
      if (name === 'id') el.id = String(val);
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const evt = event || {};
      if (!evt.target) evt.target = el;
      if (typeof evt.preventDefault !== 'function') {
        evt.preventDefault = () => { evt.defaultPrevented = true; };
      }
      if (typeof evt.stopPropagation !== 'function') {
        evt.stopPropagation = () => { evt.propagationStopped = true; };
      }
      const list = listeners.get(evt.type) || [];
      list.forEach((fn) => fn(evt));
      return evt;
    },
    focus() {
      el.focused = true;
    },
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    contains(node) {
      for (let cur = node; cur; cur = cur.parentNode) {
        if (cur === el) return true;
      }
      return false;
    },
    closest(selector) {
      const sel = String(selector || '');
      let cur = el;
      while (cur) {
        if (sel.startsWith('#') && sel.includes(' .')) {
          const parts = sel.split(' ');
          const parentSel = parts[0];
          const childClass = parts[1].slice(1);
          if (cur.classList && cur.classList.contains(childClass)) {
            let p = cur.parentNode;
            while (p) {
              if (p.id === parentSel.slice(1)) return cur;
              p = p.parentNode;
            }
          }
        } else if (sel.startsWith('#') && cur.id === sel.slice(1)) {
          return cur;
        } else if (sel.startsWith('.') && cur.classList && cur.classList.contains(sel.slice(1))) {
          return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(selector) {
      const queue = el.children.slice();
      while (queue.length > 0) {
        const node = queue.shift();
        if (selector.startsWith('#') && node.id === selector.slice(1)) return node;
        if (selector.startsWith('.') && node.classList && node.classList.contains(selector.slice(1))) return node;
        if (Array.isArray(node.children)) queue.push.apply(queue, node.children);
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const queue = el.children.slice();
      while (queue.length > 0) {
        const node = queue.shift();
        if (selector.startsWith('#') && node.id === selector.slice(1)) out.push(node);
        else if (selector.startsWith('.') && node.classList && node.classList.contains(selector.slice(1))) out.push(node);
        if (Array.isArray(node.children)) queue.push.apply(queue, node.children);
      }
      return out;
    }
  };
  return el;
}

function setupBrainDumpHarness(initialLang, initialItems) {
  let lang = initialLang || 'en';
  const enLocale = JSON.parse(read('locales/en.json'));
  const arLocale = JSON.parse(read('locales/ar.json'));

  const lookup = (catalog, key) => {
    if (catalog && Object.prototype.hasOwnProperty.call(catalog, key)) {
      return catalog[key];
    }
    const parts = String(key || '').split('.');
    let cur = catalog;
    for (let i = 0; i < parts.length; i += 1) {
      if (!cur || typeof cur !== 'object' || !(parts[i] in cur)) return null;
      cur = cur[parts[i]];
    }
    return cur;
  };

  const elements = new Map();
  const reg = (tag, id) => {
    const el = createMockElement(tag, id);
    elements.set(id, el);
    return el;
  };

  const containerEl = reg('div', 'braindump-list');
  const modal = reg('div', 'modal-view-braindump');
  modal.classList.add('active');
  const titleEl = reg('input', 'view-braindump-title');
  const editorContainer = reg('div', 'view-braindump-editor-container');
  const editorEl = reg('div', 'view-braindump-editor');
  const qlEditorEl = createMockElement('div', '');
  qlEditorEl.classList.add('ql-editor');
  editorEl.appendChild(qlEditorEl);
  editorContainer.appendChild(editorEl);
  const chkContainer = reg('div', 'view-braindump-checklist-container');
  const chkItems = reg('div', 'view-braindump-checklist-items');
  const chkDoneSection = reg('div', 'view-braindump-ticked-section');
  const chkDoneItems = reg('div', 'view-braindump-ticked-items');
  const chkDoneCount = reg('span', 'view-braindump-ticked-count');
  chkContainer.appendChild(chkItems);
  chkContainer.appendChild(chkDoneSection);
  chkDoneSection.appendChild(chkDoneItems);
  chkDoneSection.appendChild(chkDoneCount);
  const aiToolbar = reg('div', 'view-braindump-ai-toolbar');
  aiToolbar.hidden = true;
  aiToolbar.style.display = 'none';
  const aiActionBtn = createMockElement('button', '');
  aiActionBtn.classList.add('ai-toolbar-btn');
  aiActionBtn.dataset.aiAction = 'grammar';
  aiToolbar.appendChild(aiActionBtn);

  const actionsSheet = reg('div', 'note-actions-sheet');
  actionsSheet.style.display = 'none';
  const dialog = reg('div', 'modal-note-discard');
  const confirm = reg('button', 'confirm-note-discard');
  const discardBtn = reg('button', 'modal-discard-braindump');
  const moreBtn = reg('button', 'note-more-actions-btn');
  const aiToggleBtn = reg('button', 'note-ai-toggle-btn');
  aiToggleBtn.setAttribute('aria-expanded', 'false');
  actionsSheet.appendChild(discardBtn);

  const metaStatus = reg('span', 'note-save-status');
  const dateEl = reg('span', 'view-braindump-date');
  const folderHidden = reg('input', 'view-braindump-folder');
  const folderLabel = reg('span', 'view-folder-selected-name');
  const folderMenu = reg('div', 'view-folder-dropdown-menu');
  const convertBtn = reg('button', 'modal-convert-type-btn');
  const colorPicker = reg('div', 'note-color-picker');
  const relatedBox = reg('div', 'view-braindump-related');
  const relatedList = reg('div', 'view-braindump-related-list');

  modal.appendChild(titleEl);
  modal.appendChild(dateEl);
  modal.appendChild(metaStatus);
  modal.appendChild(editorContainer);
  modal.appendChild(chkContainer);
  modal.appendChild(aiToolbar);
  modal.appendChild(actionsSheet);
  modal.appendChild(aiToggleBtn);
  modal.appendChild(moreBtn);
  modal.appendChild(folderHidden);
  modal.appendChild(folderLabel);
  modal.appendChild(folderMenu);
  modal.appendChild(convertBtn);
  modal.appendChild(colorPicker);
  modal.appendChild(relatedBox);
  modal.appendChild(relatedList);

  const docListeners = new Map();
  const mockDoc = {
    documentElement: createMockElement('html', ''),
    body: createMockElement('body', ''),
    getElementById(id) {
      return elements.get(id) || null;
    },
    querySelector(sel) {
      if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return createMockElement(tag, '');
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    }
  };
  mockDoc.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');

  const store = (initialItems || []).map((it) => Object.assign({}, it));
  const toasts = [];
  let closedCount = 0;
  let quillConfigs = [];

  function MockQuill(selector, opts) {
    quillConfigs.push({ selector, opts });
    const textChangeHandlers = [];
    let currentText = '';
    const q = {
      root: qlEditorEl,
      history: { clear() {} },
      clipboard: {
        convert(html) {
          return String(html || '');
        }
      },
      setText(txt) {
        currentText = String(txt || '');
        qlEditorEl.innerHTML = currentText;
      },
      setContents(delta) {
        currentText = String(delta || '').replace(/<[^>]*>/g, '');
        qlEditorEl.innerHTML = String(delta || '');
      },
      getText() {
        return currentText;
      },
      getSemanticHTML() {
        return currentText ? '<p>' + currentText + '</p>' : '';
      },
      update() {},
      on(evt, cb) {
        if (evt === 'text-change') textChangeHandlers.push(cb);
      },
      simulateUserInput(nextText) {
        currentText = nextText;
        qlEditorEl.innerHTML = '<p>' + nextText + '</p>';
        textChangeHandlers.forEach((cb) => cb({}, {}, 'user'));
      }
    };
    return q;
  }

  const mockWindow = {
    innerWidth: 320,
    Quill: MockQuill,
    modalQuillInstance: null,
    sanitizeHTML: (h) => String(h || ''),
    escapeHTML: (s) => String(s || ''),
    lucide: { createIcons() {} },
    I18n: {
      getLanguage: () => lang,
      setLanguage(next) {
        lang = next;
        mockDoc.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      },
      t(key, fallback) {
        const val = lookup(lang === 'ar' ? arLocale : enLocale, key);
        return typeof val === 'string' ? val : (fallback !== undefined ? fallback : key);
      },
      formatDate: () => '2026-12-17'
    },
    MJStorage: {
      getData: () => ({ mj_braindump: store.map((it) => Object.assign({}, it)) }),
      getList: (col) => (col === 'mj_braindump' ? store.map((it) => Object.assign({}, it)) : []),
      getItem: (col, id) => store.find((it) => it.id === id) || null,
      addItem: (col, item) => {
        const created = Object.assign({ id: 'bd-' + (store.length + 1), createdAt: Date.now() }, item);
        store.push(created);
        return created;
      },
      updateItem: (col, id, patch) => {
        const idx = store.findIndex((it) => it.id === id);
        if (idx === -1) return null;
        store[idx] = Object.assign({}, store[idx], patch);
        return store[idx];
      },
      deleteItem: (col, id) => {
        const idx = store.findIndex((it) => it.id === id);
        if (idx !== -1) store.splice(idx, 1);
      },
      saveData() {}
    },
    App: {
      openModal(id) {
        if (id === dialog.id) return dialog.classList.add('active');
        modal.classList.add('active');
      },
      closeModal(id) {
        if (id === dialog.id) return dialog.classList.remove('active');
        modal.classList.remove('active');
        closedCount += 1;
        window.BrainDump.commitModalIfDirty();
        window.BrainDump.onModalClosed();
      },
      showToast(message, type) {
        toasts.push({ message, type });
      }
    },
    Dashboard: { render() {} }
  };

  global.window = mockWindow;
  global.document = mockDoc;
  global.Quill = MockQuill;

  const braindumpPath = require.resolve('../js/braindump.js');
  delete require.cache[braindumpPath];
  require(braindumpPath);
  mockWindow.BrainDump.init();

  return {
    BrainDump: mockWindow.BrainDump,
    window: mockWindow,
    document: mockDoc,
    modal,
    titleEl,
    qlEditorEl,
    aiToolbar,
    aiActionBtn,
    aiToggleBtn,
    actionsSheet,
    discardBtn, dialog, confirm, moreBtn,
    discard() {
      modal.dispatchEvent({ type: 'click', target: discardBtn });
      assert.ok(dialog.classList.contains('active'));
      confirm.onclick({ detail: 0 });
    },
    metaStatus,
    store,
    toasts,
    quillConfigs,
    getClosedCount: () => closedCount,
    dispatchDocKey(key, flags = {}) {
      const evt = {
        type: 'keydown',
        key,
        ...flags,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; }
      };
      (docListeners.get('keydown') || []).forEach((fn) => fn(evt));
      return evt;
    },
    dispatchDocClick(target) {
      const evt = { type: 'click', target };
      (docListeners.get('click') || []).forEach((fn) => fn(evt));
      return evt;
    },
    setLang(next) {
      mockWindow.I18n.setLanguage(next);
    }
  };
}

let savedGlobals = null;
test.beforeEach(() => {
  savedGlobals = {
    window: global.window,
    document: global.document,
    Quill: global.Quill
  };
});

test.afterEach(() => {
  if (savedGlobals) {
    global.window = savedGlobals.window;
    global.document = savedGlobals.document;
    global.Quill = savedGlobals.Quill;
  }
});

test('U04 markup & CSS invariants: writing area framing, secondary AI drawer wrapping, and save/discard controls', () => {
  const html = read('index.html');
  const componentsCss = read('css/components.css');
  const mobileCss = read('css/mobile.css');

  assert.doesNotMatch(html, /id="modal-(?:pin|archive)-braindump"/);
  assert.match(html, /class="note-modal-header-end"[^>]*>\s*<button[^>]*data-close-modal="modal-view-braindump"/);
  assert.match(html, /class="note-modal-meta-row"[\s\S]*id="note-save-status"/);
  assert.match(html, /<button[^>]*id="note-ai-toggle-btn"[^>]*aria-expanded="false"[^>]*aria-controls="view-braindump-ai-toolbar"/);
  assert.match(html, /<button[^>]*id="modal-discard-braindump"[^>]*role="menuitem"/);
  assert.match(html, /<div class="ai-assistant-toolbar note-ai-sheet" id="view-braindump-ai-toolbar" hidden style="display: none;">/);

  const mediaMatches = mobileCss.match(/@media\s*\(max-width:\s*768px\)/g) || [];
  assert.equal(mediaMatches.length, 1, 'css/mobile.css must keep exactly one @media (max-width: 768px) wrapper');

  const cssFiles = fs.readdirSync(path.join(ROOT, 'css')).filter((f) => f.endsWith('.css'));
  let reducedMotionCount = 0;
  cssFiles.forEach((f) => {
    const matches = read(path.join('css', f)).match(/prefers-reduced-motion/g) || [];
    reducedMotionCount += matches.length;
  });
  assert.equal(reducedMotionCount, 3, 'CSS must maintain exact count of 3 prefers-reduced-motion blocks');

  const mobileAiBlock = mobileCss.match(/#modal-view-braindump #view-braindump-ai-toolbar\s*\{[\s\S]*?\}/);
  assert.ok(mobileAiBlock, 'mobile.css must style #view-braindump-ai-toolbar');
  assert.match(mobileAiBlock[0], /flex-wrap:\s*wrap !important;/);
  assert.match(mobileAiBlock[0], /white-space:\s*normal !important;/);
  assert.match(mobileAiBlock[0], /overflow-x:\s*visible !important;/);
  assert.match(mobileAiBlock[0], /translateY\(calc\(-1 \* var\(--kb-inset, 0px\)\)\)/);
  assert.doesNotMatch(mobileAiBlock[0], /nowrap/);

  assert.match(mobileCss, /#modal-view-braindump #view-braindump-editor-container[\s\S]*overflow:\s*visible !important;/);
  assert.match(mobileCss, /#modal-view-braindump #view-braindump-editor .ql-editor[\s\S]*min-height:\s*calc\(var\(--vvh, 100dvh\) - 220px\)/);
  assert.match(componentsCss, /#modal-view-braindump #view-braindump-editor .ql-editor\.ql-blank::before/);
});

test('U04 i18n 4-catalog parity, zero emojis, and WebView-66 diff syntax safety', () => {
  const enJson = JSON.parse(read('locales/en.json'));
  const arJson = JSON.parse(read('locales/ar.json'));
  const i18nSrc = read('js/i18n.js');

  const keys = [
    ['ai_assistant_label', 'AI Assistant', '\u0627\u0644\u0645\u0633\u0627\u0639\u062f \u0627\u0644\u0630\u0643\u064a'],
    ['start_writing', 'Start writing...', '\u0627\u0628\u062f\u0623 \u0627\u0644\u0643\u062a\u0627\u0628\u0629...'],
    ['unsaved_back_saves', 'Changes save on Back', '\u062a\u064f\u062d\u0641\u0638 \u0627\u0644\u062a\u063a\u064a\u064a\u0631\u0627\u062a \u0639\u0646\u062f \u0627\u0644\u0631\u062c\u0648\u0639'],
    ['discard_changes', 'Discard changes', '\u062a\u062c\u0627\u0647\u0644 \u0627\u0644\u062a\u063a\u064a\u064a\u0631\u0627\u062a'],
    ['changes_discarded', 'Changes discarded', '\u062a\u0645 \u062a\u062c\u0627\u0647\u0644 \u0627\u0644\u062a\u063a\u064a\u064a\u0631\u0627\u062a']
  ];

  keys.forEach(([k, enVal, arVal]) => {
    const fullKey = 'braindump.' + k;
    assert.equal(enJson[fullKey], enVal);
    assert.equal(arJson[fullKey], arVal);
    assert.ok(i18nSrc.includes(fullKey), 'js/i18n.js embedded catalog must include ' + fullKey);
    assert.ok(i18nSrc.includes(enVal), 'js/i18n.js embedded EN must include ' + enVal);
    assert.ok(i18nSrc.includes(arVal), 'js/i18n.js embedded AR must include ' + arVal);
  });

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  ['index.html', 'js/braindump.js', 'js/i18n.js', 'locales/en.json', 'locales/ar.json', 'css/components.css', 'css/mobile.css'].forEach((file) => {
    assert.equal(emojiRe.test(read(file)), false, file + ' must contain zero emojis');
  });

  const diffOut = execFileSync('git', ['diff', '--unified=0', '--', 'js/'], { cwd: ROOT, encoding: 'utf8' });
  const addedJsLines = diffOut
    .split(/\r?\n/)
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n');
  assert.equal(/\?\./.test(addedJsLines), false, 'Added JS lines must avoid optional chaining');
  assert.equal(/\?\?/.test(addedJsLines), false, 'Added JS lines must avoid nullish coalescing');
  assert.equal(/\|\|=/.test(addedJsLines), false, 'Added JS lines must avoid logical assignment');
});

test('U04 writing hint localizes on open and language switch EN <-> AR', () => {
  const h = setupBrainDumpHarness('en', []);
  h.BrainDump.openNewThoughtModal('note');

  assert.equal(h.quillConfigs.length, 1);
  assert.equal(h.quillConfigs[0].opts.placeholder, 'Start writing...');
  assert.equal(h.qlEditorEl.getAttribute('data-placeholder'), 'Start writing...');

  h.setLang('ar');
  h.BrainDump.openNewThoughtModal('note');
  assert.equal(h.qlEditorEl.getAttribute('data-placeholder'), '\u0627\u0628\u062f\u0623 \u0627\u0644\u0643\u062a\u0627\u0628\u0629...');

  h.setLang('en');
  h.BrainDump.openNewThoughtModal('note');
  assert.equal(h.qlEditorEl.getAttribute('data-placeholder'), 'Start writing...');
});

test('U04 AI controls stay behind secondary toggle, hide on checklists, and close on Escape/action', () => {
  const h = setupBrainDumpHarness('en', []);
  h.BrainDump.openNewThoughtModal('note');

  assert.equal(h.aiToolbar.hidden, true);
  assert.equal(h.aiToolbar.style.display, 'none');
  assert.equal(h.aiToggleBtn.hidden, false);
  assert.equal(h.aiToggleBtn.getAttribute('aria-expanded'), 'false');

  h.modal.dispatchEvent({ type: 'click', target: h.aiToggleBtn });
  assert.equal(h.aiToolbar.hidden, false);
  assert.equal(h.aiToolbar.style.display, 'flex');
  assert.equal(h.aiToolbar.classList.contains('open'), true);
  assert.equal(h.aiToggleBtn.getAttribute('aria-expanded'), 'true');

  const escEvt = h.dispatchDocKey('Escape');
  assert.equal(escEvt.defaultPrevented, true);
  assert.equal(escEvt.propagationStopped, true);
  assert.equal(h.aiToolbar.hidden, true);
  assert.equal(h.aiToggleBtn.focused, true);

  h.modal.dispatchEvent({ type: 'click', target: h.aiToggleBtn });
  assert.equal(h.aiToolbar.hidden, false);
  const actionEvt = h.modal.dispatchEvent({ type: 'click', target: h.aiActionBtn });
  assert.equal(!!actionEvt.propagationStopped, false, 'Action click must bubble to document AI delegation');
  assert.equal(h.aiToolbar.hidden, true);

  h.BrainDump.openNewThoughtModal('checklist');
  assert.equal(h.aiToggleBtn.hidden, true);
  assert.equal(h.aiToggleBtn.style.display, 'none');
  assert.equal(h.aiToolbar.hidden, true);
});

test('U04 Note panels ignore composing Escape but keep the ordinary close and focus path', () => {
  const h = setupBrainDumpHarness('en', []);
  h.BrainDump.openNewThoughtModal('note');
  for (const [button, panel] of [[h.aiToggleBtn, h.aiToolbar], [h.moreBtn, h.actionsSheet]]) {
    h.modal.dispatchEvent({ type: 'click', target: button });
    assert.ok(panel.classList.contains('open'));
    for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
      const event = h.dispatchDocKey('Escape', flags);
      assert.equal(!!event.defaultPrevented, false);
      assert.equal(!!event.propagationStopped, false);
      assert.ok(panel.classList.contains('open'));
      assert.equal(button.getAttribute('aria-expanded'), 'true');
      assert.equal(!!button.focused, false);
    }
    const event = h.dispatchDocKey('Escape');
    assert.equal(event.defaultPrevented, true);
    assert.ok(!panel.classList.contains('open'));
    assert.ok(button.focused);
    assert.ok(h.modal.classList.contains('active'));
  }
  assert.equal(h.store.length, 0);
});

test('U04 Escape dismisses Folder outside its buttons without dismissing the topmost Note', () => {
  const h = setupBrainDumpHarness('en', []);
  h.BrainDump.openNewThoughtModal('note');
  const trigger = h.document.createElement('button');
  trigger.id = 'view-folder-dropdown-trigger';
  trigger.setAttribute('aria-expanded', 'true');
  const menu = h.document.getElementById('view-folder-dropdown-menu');
  h.modal.appendChild(trigger);
  const origGet = h.document.getElementById;
  h.document.getElementById = id => id === trigger.id ? trigger : origGet(id);
  menu.classList.add('open');
  h.titleEl.value = 'Still writing';
  h.window.App.getLayers = () => [{ id: h.modal.id }, { id: 'modal-note-discard' }];
  let event = h.dispatchDocKey('Escape', { target: h.titleEl });
  assert.equal(!!event.defaultPrevented, false, 'A child modal above the Note owns Escape');
  assert.equal(menu.classList.contains('open'), true);
  h.window.App.getLayers = () => [{ id: h.modal.id }];
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
    h.dispatchDocKey('Escape', { target: h.titleEl, ...flags });
    assert.equal(menu.classList.contains('open'), true);
    assert.equal(!!trigger.focused, false);
  }
  event = h.dispatchDocKey('Escape', { target: h.titleEl });
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.propagationStopped, true);
  assert.equal(menu.classList.contains('open'), false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(trigger.focused, true);
  assert.equal(h.modal.classList.contains('active'), true);
  assert.equal(h.titleEl.value, 'Still writing');
  assert.equal(h.store.length, 0);
});

test('U04 new modal can start in a known folder without making a dirty draft', () => {
  const h = setupBrainDumpHarness('en', []);
  const { document, modal, window } = h;
  const selected = document.getElementById('view-braindump-folder');
  const menu = document.getElementById('view-folder-dropdown-menu');
  const label = document.getElementById('view-folder-selected-name');
  window.Folders = { getFolders() { return ['Ideas', 'Work', 'QA project']; } };
  h.BrainDump.openNewThoughtModal('note', 'Work');
  assert.equal(selected.value, 'Work');
  assert.equal(label.getAttribute('data-i18n'), 'folders.sug_work');
  assert.match(menu.innerHTML, /class="custom-folder-option active" aria-current="true" data-folder="Work"/);
  assert.equal(modal.dataset.dirty, '');
  assert.equal(h.BrainDump.commitModalIfDirty().saved, false);
  assert.equal(h.store.length, 0);
  h.BrainDump.openNewThoughtModal('note', 'QA project');
  assert.equal(label.textContent, 'QA project');
  assert.equal(label.getAttribute('data-i18n'), null);
  h.BrainDump.openNewThoughtModal('note', 'Missing');
  assert.equal(selected.value, '');
  h.BrainDump.openNewThoughtModal('note');
  assert.equal(selected.value, '');
});

test('U04 reopening Folder reads the latest choices and does not select or save a folder', () => {
  const h = setupBrainDumpHarness('en', []);
  h.BrainDump.openNewThoughtModal('note');
  const { document, modal, window } = h;
  const trigger = document.createElement('button');
  trigger.id = 'view-folder-dropdown-trigger';
  modal.appendChild(trigger);
  const menu = document.getElementById('view-folder-dropdown-menu');
  const selected = document.getElementById('view-braindump-folder');
  selected.value = 'Work';
  modal.dataset.dirty = 'true';
  h.titleEl.value = 'Keep writing';
  let reads = 0;
  let folders = ['Ideas', 'Work'];
  window.Folders = { getFolders() { reads++; return folders; } };
  const toggle = () => modal.dispatchEvent({ type: 'click', target: trigger });
  toggle();
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.match(menu.innerHTML, /class="custom-folder-option active" aria-current="true" data-folder="Work"/);
  assert.doesNotMatch(menu.innerHTML, /Fresh folder/);
  folders = ['Ideas', 'Work', 'Fresh folder'];
  toggle();
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(reads, 1);
  toggle();
  assert.equal(reads, 2);
  assert.match(menu.innerHTML, /data-folder="Fresh folder"/);
  assert.match(menu.innerHTML, /class="custom-folder-option active" aria-current="true" data-folder="Work"/);
  assert.equal(selected.value, 'Work');
  assert.equal(modal.dataset.dirty, 'true');
  assert.equal(h.titleEl.value, 'Keep writing');
  assert.equal(h.store.length, 0);
});

test('U04 clear Back autosave status and explicit Discard path for new and existing items (EN & AR)', () => {
  const h = setupBrainDumpHarness('ar', [
    {
      id: 'existing-1',
      title: 'Original Title',
      text: '<p>Original Body</p>',
      type: 'note',
      folder: 'Work',
      color: '#FFF9C4',
      items: [],
      createdAt: 1000
    },
    {
      id: 'chk-1',
      title: 'Groceries',
      type: 'checklist',
      folder: '',
      color: '#FFF9C4',
      items: [{ id: 'it-1', text: 'Milk', completed: false }],
      text: '[ ] Milk',
      createdAt: 2000
    }
  ]);

  h.BrainDump.openNewThoughtModal('note');
  assert.equal(h.metaStatus.textContent, '');
  h.window.modalQuillInstance.simulateUserInput('Draft note in Arabic');
  assert.equal(h.modal.dataset.dirty, 'true');
  assert.equal(h.metaStatus.textContent, '\u062a\u064f\u062d\u0641\u0638 \u0627\u0644\u062a\u063a\u064a\u064a\u0631\u0627\u062a \u0639\u0646\u062f \u0627\u0644\u0631\u062c\u0648\u0639');

  h.discard();
  assert.equal(h.store.length, 2, 'Discarding a new draft must not persist anything');
  assert.equal(h.modal.classList.contains('active'), false);
  assert.equal(h.toasts[h.toasts.length - 1].message, '\u062a\u0645 \u062a\u062c\u0627\u0647\u0644 \u0627\u0644\u062a\u063a\u064a\u064a\u0631\u0627\u062a');
  assert.equal(h.BrainDump.commitModalIfDirty().saved, false);

  h.setLang('en');
  h.BrainDump.openThoughtModal('existing-1');
  h.titleEl.value = 'Edited Temp Title';
  h.modal.dispatchEvent({ type: 'input', target: h.titleEl });
  assert.equal(h.metaStatus.textContent, 'Changes save on Back');
  h.discard();
  assert.equal(h.store[0].title, 'Original Title');
  assert.equal(h.toasts[h.toasts.length - 1].message, 'Changes discarded');

  h.BrainDump.openThoughtModal('chk-1');
  h.BrainDump.commitModalChecklist(h.modal, [{ id: 'it-1', text: 'Replaced Mid-Edit', completed: true }], { immediate: true });
  h.modal.dataset.dirty = 'true';
  h.discard();
  assert.equal(h.store[1].items[0].text, 'Milk');
  assert.equal(h.store[1].items[0].completed, false);

  h.BrainDump.openNewThoughtModal('note');
  h.titleEl.value = 'Kept Note';
  h.modal.dispatchEvent({ type: 'input', target: h.titleEl });
  h.window.modalQuillInstance.simulateUserInput('Saved on Back body');
  const res = h.BrainDump.commitModalIfDirty();
  assert.equal(res.saved, true);
  assert.equal(h.store.length, 3);
  assert.equal(h.store[2].title, 'Kept Note');
  assert.equal(h.toasts[h.toasts.length - 1].message, 'Saved');
});

test('sw.js CACHE_NAME is bumped to my-journey-v595', () => {
  const sw = read('sw.js');
  assert.match(sw, /const\s+CACHE_NAME\s*=\s*'my-journey-v595';/);
});

require('./u04-confirm.cjs')(setupBrainDumpHarness);
require('./u04-rollback.cjs')(setupBrainDumpHarness);

function editTitle() {
  const h = setupBrainDumpHarness('en', [{ id: 'n', title: 'Original', text: 'Original', type: 'note' }]);
  h.BrainDump.openThoughtModal('n');
  h.titleEl.value = 'Local';
  h.modal.dispatchEvent({ type: 'input', target: h.titleEl });
  return h;
}

for (const back of [false, true]) {
  test((back ? 'Back' : 'Save') + ' merges only the edited title', () => {
    const h = editTitle();
    const remote = { text: 'New', pinned: true, archived: true, tags: ['a'], folder: 'B', color: '#abcdef' };
    Object.assign(h.store[0], remote);
    assert.equal(back ? h.BrainDump.commitModalIfDirty().saved : h.BrainDump.saveCurrentModal(), true);
    assert.deepEqual(h.store[0], { id: 'n', type: 'note', title: 'Local', ...remote });
    h.window.modalQuillInstance.simulateUserInput('Later edit');
    assert.equal(h.BrainDump.commitModalIfDirty().blocked, true);
    assert.equal(h.store[0].text, 'New');
  });
}

test('Save and Back preserve conflicting or unavailable drafts and failed writes', () => {
  for (const change of [
    h => { h.store[0].title = 'Remote'; },
    h => { h.store[0].type = 'checklist'; },
    h => { h.store[0].binnedAt = 1; },
    h => h.store.pop(),
    h => { h.window.MJStorage.updateItem = () => null; }
  ]) {
    const h = editTitle();
    change(h);
    const before = JSON.stringify(h.store);
    assert.equal(h.BrainDump.saveCurrentModal(), false);
    assert.equal(h.BrainDump.commitModalIfDirty().blocked, true);
    assert.equal(h.titleEl.value, 'Local');
    assert.equal(h.modal.dataset.dirty, 'true');
    assert.equal(JSON.stringify(h.store), before);
    assert.equal(h.toasts.pop().type, 'error');
  }
});

test('Only explicit empty Checklist Save returns focus to the existing item', () => {
  const h = setupBrainDumpHarness('en', []);
  h.BrainDump.openNewThoughtModal('checklist');
  const container = h.modal.querySelector('#view-braindump-checklist-container');
  const row = createMockElement('textarea', '');
  row.classList.add('checklist-item-input');
  row.dataset.itemId = 'existing-row';
  row.value = '  ';
  container.appendChild(row);
  h.titleEl.value = '  ';
  let focusCalls = 0;
  row.focus = () => { focusCalls++; h.document.activeElement = row; };
  const toastCount = h.toasts.length;
  assert.equal(h.BrainDump.saveCurrentModal({ silent: true }), false);
  assert.equal(focusCalls, 0);
  assert.equal(h.toasts.length, toastCount);
  assert.equal(h.BrainDump.saveCurrentModal(), false);
  assert.equal(focusCalls, 1);
  assert.equal(h.toasts.length, toastCount + 1);
  assert.equal(h.BrainDump.saveCurrentModal(), false);
  assert.equal(focusCalls, 1, 'the focused row is not refocused');
  assert.equal(row.value, '  ');
  assert.equal(h.titleEl.value, '  ');
  assert.equal(h.store.length, 0);
});

test('Explicit empty Note Save returns focus to its body, but silent save does not', () => {
  const h = setupBrainDumpHarness('en', []);
  h.BrainDump.openNewThoughtModal('note');
  const quill = h.window.modalQuillInstance;
  quill.root.isContentEditable = true;
  quill.simulateUserInput('  ');
  h.titleEl.value = '  ';
  let focusCalls = 0;
  quill.root.focus = () => { focusCalls++; };
  const toastCount = h.toasts.length;
  assert.equal(h.BrainDump.saveCurrentModal({ silent: true }), false);
  assert.equal(focusCalls, 0);
  assert.equal(h.toasts.length, toastCount);
  assert.equal(h.BrainDump.saveCurrentModal(), false);
  assert.equal(focusCalls, 1);
  assert.equal(h.toasts.length, toastCount + 1);
  assert.equal(h.toasts.at(-1).type, 'error');
  assert.equal(h.titleEl.value, '  ');
  assert.equal(h.store.length, 0);
  quill.simulateUserInput('A new thought');
  assert.equal(h.BrainDump.saveCurrentModal(), true);
  assert.equal(h.store.length, 1);
  assert.equal(h.store[0].title, '');
});

test('ordinary edits preserve untouched blank HTML, title spacing and implicit color', () => {
  const h = setupBrainDumpHarness('en', [{ id: 'n', title: '  ', text: '<p><br></p>' }]);
  h.BrainDump.openThoughtModal('n');
  h.window.modalQuillInstance.simulateUserInput('Body');
  assert.equal(h.BrainDump.saveCurrentModal(), true);
  assert.deepEqual(h.store[0], { id: 'n', title: '  ', text: '<p>Body</p>' });
  assert.equal(h.BrainDump.commitModalIfDirty().saved, false);
});

test('checklist text and items conflict together even after a live edit', () => {
  const h = setupBrainDumpHarness('en', [{
    id: 'c', type: 'checklist', title: 'List', text: '[ ] A',
    items: [{ id: 'a', text: 'A', completed: false }]
  }]);
  h.BrainDump.openThoughtModal('c');
  h.BrainDump.commitModalChecklist(h.modal, [{ id: 'a', text: 'B', completed: true }], { immediate: true });
  h.modal.dataset.dirty = 'true';
  h.store[0].text = '[ ] C';
  h.store[0].items = [{ id: 'a', text: 'C', completed: false }];
  assert.equal(h.BrainDump.commitModalIfDirty().blocked, true);
  assert.equal(h.store[0].text, '[ ] C');
  assert.equal(h.store[0].items[0].text, 'C');
});
