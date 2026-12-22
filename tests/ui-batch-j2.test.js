const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function classList(initial) {
  const set = new Set(initial || []);
  return {
    add(...names) { names.forEach((name) => { if (name) set.add(name); }); },
    remove(...names) { names.forEach((name) => set.delete(name)); },
    contains(name) { return set.has(name); },
    toggle(name, force) {
      const has = set.has(name);
      const next = force === undefined ? !has : !!force;
      if (next) set.add(name);
      else set.delete(name);
      return next;
    }
  };
}

function extractMediaBlock(css) {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const start = noComments.search(/@media\s*\(\s*max-width:\s*768px\s*\)/);
  assert.ok(start >= 0, 'css/mobile.css must contain a max-width: 768px block');
  const open = noComments.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < noComments.length; i++) {
    if (noComments[i] === '{') depth++;
    else if (noComments[i] === '}') {
      depth--;
      if (depth === 0) return noComments.slice(open, i + 1);
    }
  }
  assert.fail('max-width: 768px block did not close');
}

function loadBrainDump(options) {
  const opts = options || {};
  const container = {
    id: 'section-braindump',
    innerHTML: '',
    clientWidth: opts.innerWidth || 412,
    classList: classList(['section']),
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  const document = {
    getElementById(id) { return id === 'section-braindump' ? container : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
    documentElement: {
      getAttribute() { return null; },
      style: { setProperty() {}, getPropertyValue() { return ''; } },
      dataset: {}
    },
    body: { classList: classList(), dataset: {} }
  };
  const windowStub = {
    innerWidth: opts.innerWidth == null ? 412 : opts.innerWidth,
    innerHeight: opts.innerHeight || 915,
    document,
    escapeHTML(value) { return String(value == null ? '' : value); },
    sanitizeHTML(value) { return String(value == null ? '' : value); },
    addEventListener() {},
    removeEventListener() {},
    MJStorage: {
      getData() { return []; }
    }
  };
  if (opts.capacitor) windowStub.Capacitor = opts.capacitor;
  if (opts.mobileNav) windowStub.MobileNav = opts.mobileNav;
  windowStub.window = windowStub;

  const sandbox = {
    window: windowStub,
    document,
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
  return { sandbox, container, BrainDump: sandbox.window.BrainDump };
}

function assertNoComposer(html) {
  assert.equal(html.includes('id="thought-title"'), false);
  assert.equal(html.includes('id="thought-input"'), false);
  assert.equal(html.includes('braindump-keep-composer'), false);
  assert.equal(html.includes('braindump-keep-wrap'), false);
}

test('BrainDump.render hides the Keep composer on a phone and on a narrow native app', () => {
  const phone = loadBrainDump({ innerWidth: 412 });
  phone.BrainDump.render();
  assertNoComposer(phone.container.innerHTML);

  const nativePhone = loadBrainDump({
    innerWidth: 412,
    capacitor: { isNativePlatform() { return true; } },
    mobileNav: { isMobile() { return true; } }
  });
  nativePhone.BrainDump.render();
  assertNoComposer(nativePhone.container.innerHTML);
});

test('a wide native Notes tab keeps a create control once the FAB is hidden', () => {
  const native = loadBrainDump({
    innerWidth: 1280,
    capacitor: { isNativePlatform() { return true; } },
    mobileNav: { isMobile() { return false; } }
  });
  native.BrainDump.render();
  assert.equal(native.container.innerHTML.includes('id="braindump-keep-bar"'), true);
});

test('desktop web Notes render the Keep bar and not the header add buttons', () => {
  const desktop = loadBrainDump({
    innerWidth: 1280,
    mobileNav: { isMobile() { return false; } }
  });
  desktop.BrainDump.render();
  const html = desktop.container.innerHTML;
  assert.equal(html.includes('id="braindump-keep-bar"'), true);
  assert.equal(html.includes('id="add-checklist-btn"'), false);
  assert.equal(html.includes('id="toggle-form-btn"'), false);
});

test('mobile CSS keeps empty-state add buttons visible in Notes, Tasks, and Goals while expanding editor height', () => {
  const block = extractMediaBlock(readRel('css/mobile.css'));
  assert.doesNotMatch(
    block,
    /#section-braindump\s+\.empty-state-cta\s*,\s*#section-tasks\s+\.empty-state-cta\s*,\s*#section-goals\s+\.empty-state-cta\s*\{[^}]*display:\s*none\s*!important/
  );
  assert.match(block, /#modal-view-braindump\s+#view-braindump-editor-container\s*\{[^}]*overflow:\s*visible\s*!important[^}]*flex:\s*1\s+0\s+auto\s*!important/);
  assert.match(block, /#modal-view-braindump\s+#view-braindump-editor\s+\.ql-editor\s*\{[^}]*min-height:\s*calc\(var\(--vvh,\s*100dvh\)\s*-\s*220px\)/);
});

function loadCreateMenu() {
  const html = readRel('index.html');
  const start = html.indexOf('id="mobile-create-menu"');
  const end = html.indexOf('</div>', start);
  const actions = [...html.slice(start, end).matchAll(/data-action="([^"]+)"/g)].map((match) => match[1]);
  const items = actions.map((action) => ({
    dataset: { action },
    hidden: false,
    classList: classList(['create-menu-item']),
    focus() { focused = this; }
  }));
  let focused = null;
  const menu = {
    id: 'mobile-create-menu',
    classList: classList(),
    style: {},
    offsetWidth: 12,
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    querySelectorAll(sel) { return sel === '.create-menu-item' ? items : []; },
    contains() { return false; }
  };
  const fab = {
    id: 'mobile-fab',
    classList: classList(),
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    contains() { return false; },
    focus() {}
  };
  let section = 'dashboard';
  const document = {
    body: { classList: classList() },
    activeElement: null,
    getElementById(id) {
      if (id === 'mobile-create-menu') return menu;
      if (id === 'mobile-fab') return fab;
      return null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };
  const windowStub = {
    innerWidth: 412,
    innerHeight: 915,
    document,
    App: { getActiveSection() { return section; } },
    addEventListener() {},
    setAttribute() {}
  };
  windowStub.window = windowStub;
  const sandbox = {
    window: windowStub,
    document,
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
  vm.runInContext(readRel('js/mobile-nav.js'), sandbox, { filename: path.join(ROOT, 'js/mobile-nav.js') });
  return {
    MobileNav: sandbox.window.MobileNav,
    items,
    menu,
    fab,
    actions,
    setSection(next) { section = next; },
    focused() { return focused; }
  };
}

test('dashboard plus opens Note, List, Task, Goal, then Habit; Notes keeps Note and List', async () => {
  const ui = loadCreateMenu();
  assert.deepEqual(ui.actions, ['note', 'list', 'task', 'goal', 'habit']);

  ui.MobileNav.handleFabClick();
  assert.equal(ui.menu.classList.contains('active'), true);
  assert.equal(ui.fab.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(ui.items.map((item) => item.dataset.action), ['note', 'list', 'task', 'goal', 'habit']);
  ui.items.forEach((item) => assert.equal(item.hidden, false));
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(ui.focused(), ui.items[0]);

  ui.MobileNav.closeCreateMenu();
  ui.setSection('braindump');
  ui.MobileNav.handleFabClick();
  assert.equal(ui.menu.classList.contains('active'), true);
  ui.items.forEach((item) => {
    const notesOnly = item.dataset.action === 'note' || item.dataset.action === 'list';
    assert.equal(item.hidden, !notesOnly);
  });
});

test('thought title placeholder is Title and العنوان without an optional marker', () => {
  const en = JSON.parse(readRel('locales/en.json'));
  const ar = JSON.parse(readRel('locales/ar.json'));
  const sandbox = { window: {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readRel('js/i18n.js'), sandbox, { filename: path.join(ROOT, 'js/i18n.js') });
  const dicts = sandbox.I18n.locales;
  const values = [
    dicts.en['braindump.thought_title_placeholder'],
    en['braindump.thought_title_placeholder'],
    dicts.ar['braindump.thought_title_placeholder'],
    ar['braindump.thought_title_placeholder']
  ];
  assert.equal(values[0], 'Title');
  assert.equal(values[1], 'Title');
  assert.equal(values[2], 'العنوان');
  assert.equal(values[3], 'العنوان');
  values.forEach((value) => {
    assert.equal(String(value).includes('optional'), false);
    assert.equal(String(value).includes('اختياري'), false);
  });
});

function loadNoteModal() {
  const quillCalls = [];
  const selections = [];
  let focusCount = 0;
  const quill = {
    root: {
      setAttribute() {},
      innerHTML: '',
      textContent: '',
      addEventListener() {}
    },
    container: {
      getBoundingClientRect() { return { top: 0, left: 0, bottom: 40, right: 100, height: 40, width: 100 }; }
    },
    handlers: {},
    on(eventName, fn) {
      if (!this.handlers[eventName]) this.handlers[eventName] = [];
      this.handlers[eventName].push(fn);
    },
    focus() { focusCount += 1; },
    setSelection(...args) { selections.push(args); },
    getLength() { return 4; },
    getSelection() { return { index: 4, length: 0 }; },
    getBounds() { return { top: 0, bottom: 18, height: 18, left: 0, width: 0 }; },
    getText() { return ''; },
    clipboard: { convert(html) { return html; } },
    setContents() {},
    update() {},
    history: { clear() {} }
  };
  const related = { style: { display: '' } };
  const relatedList = { innerHTML: '', onclick: null };
  const editorContainer = {
    id: 'view-braindump-editor-container',
    style: {},
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; }
  };
  const chkContainer = { style: {}, innerHTML: '' };
  const modal = {
    dataset: {},
    classList: classList(),
    querySelector(sel) {
      if (sel === '#view-braindump-title') return { value: '' };
      if (sel === '#view-braindump-editor-container') return editorContainer;
      if (sel === '.modal-content') return { style: {} };
      return null;
    },
    querySelectorAll() { return []; }
  };
  const notes = {
    n1: { id: 'n1', type: 'note', title: '', text: '<p>a</p>', color: '#FFF9C4', createdAt: '2026-01-01T00:00:00.000Z', folder: '' },
    n2: { id: 'n2', type: 'note', title: '', text: '<p>b</p>', color: '#FFF9C4', createdAt: '2026-01-02T00:00:00.000Z', folder: '' },
    c1: { id: 'c1', type: 'checklist', title: '', text: '', items: [{ id: 'i1', text: 'a', completed: false }], color: '#FFF9C4', createdAt: '2026-01-03T00:00:00.000Z', folder: '' }
  };
  const relatedCalls = [];
  const document = {
    body: { dataset: {}, classList: classList() },
    documentElement: { dataset: {}, getAttribute() { return null; }, style: {} },
    getElementById(id) {
      if (id === 'modal-view-braindump') return modal;
      if (id === 'view-braindump-editor-container') return editorContainer;
      if (id === 'view-braindump-checklist-container') return chkContainer;
      if (id === 'view-braindump-ai-toolbar') return { style: {} };
      if (id === 'view-braindump-related') return related;
      if (id === 'view-braindump-related-list') return relatedList;
      if (id === 'view-braindump-date') return { textContent: '' };
      if (id === 'view-braindump-editor') return { innerHTML: '' };
      if (id === 'section-braindump') return null;
      return null;
    },
    querySelector(sel) { return sel === '#modal-view-braindump .modal-body' ? { scrollTop: 0 } : null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {}
  };
  const windowStub = {
    innerWidth: 412,
    innerHeight: 915,
    document,
    escapeHTML(value) { return String(value == null ? '' : value); },
    sanitizeHTML(value) { return String(value == null ? '' : value); },
    addEventListener() {},
    MJStorage: {
      getItem(_col, id) { return notes[id] || null; },
      updateItem() {}
    },
    AINotes: {
      findRelated(text, id) {
        let resolveRelated;
        const promise = new Promise((resolve) => { resolveRelated = resolve; });
        relatedCalls.push({ id, resolve: resolveRelated, promise });
        return promise;
      }
    },
    App: {
      getActiveSection() { return 'braindump'; },
      openModal() { modal.classList.add('active'); },
      closeModal() { modal.classList.remove('active'); }
    }
  };
  windowStub.Quill = function Quill(selector, options) {
    quillCalls.push({ selector, options });
    return quill;
  };
  windowStub.window = windowStub;
  const sandbox = {
    window: windowStub,
    document,
    Quill: windowStub.Quill,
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
  return {
    BrainDump: sandbox.window.BrainDump,
    quillCalls,
    selections,
    focusCount() { return focusCount; },
    related,
    relatedList,
    editorContainer,
    relatedCalls,
    modal
  };
}

test('note editor passes scrollingContainer and does not show a search placeholder', async () => {
  const ui = loadNoteModal();
  assert.equal(readRel('js/braindump.js').includes('Searching vault'), false);

  ui.BrainDump.openThoughtModal('n1');
  assert.equal(ui.quillCalls.length, 1);
  assert.equal(ui.quillCalls[0].options.scrollingContainer, '#modal-view-braindump .modal-body');
  assert.equal(ui.focusCount(), 0);
  assert.equal(ui.selections.length, 0);
  assert.equal(ui.related.style.display, 'none');
  assert.equal(String(ui.relatedList.innerHTML).includes('Searching vault'), false);
  assert.equal(ui.relatedCalls.length, 1);

  ui.relatedCalls[0].resolve([]);
  await ui.relatedCalls[0].promise;
  assert.equal(ui.related.style.display, 'none');

  ui.BrainDump.openThoughtModal('n2');
  assert.equal(ui.related.style.display, 'none');
  assert.equal(String(ui.relatedList.innerHTML).includes('Searching vault'), false);
  ui.relatedCalls[1].resolve([{ id: 'r1', score: 0.5, text: 'x', rawItem: { title: 'T', text: 'x' } }]);
  await ui.relatedCalls[1].promise;
  assert.equal(ui.related.style.display, 'block');
  assert.equal(ui.focusCount(), 0);

  ui.BrainDump.openThoughtModal('n1');
  ui.modal.classList.remove('active');
  ui.relatedCalls[2].resolve([{ id: 'r1', score: 0.5, text: 'x', rawItem: { title: 'Late', text: 'x' } }]);
  await ui.relatedCalls[2].promise;
  assert.equal(ui.related.style.display, 'none');
  assert.equal(ui.relatedList.innerHTML, '');

  const callsBeforeChecklist = ui.relatedCalls.length;
  ui.BrainDump.openThoughtModal('c1');
  assert.equal(ui.relatedCalls.length, callsBeforeChecklist);
  assert.equal(ui.related.style.display, 'none');
});

test('a tap under the note text moves the caret to the end and opening does not', () => {
  const ui = loadNoteModal();
  ui.BrainDump.openThoughtModal('n1');
  assert.equal(ui.focusCount(), 0);
  assert.equal(ui.selections.length, 0);
  assert.equal(typeof ui.editorContainer.listeners.pointerup, 'function');

  ui.editorContainer.listeners.pointerup({
    target: { closest(sel) { return sel === '.ql-editor' ? {} : null; } }
  });
  assert.equal(ui.focusCount(), 0);
  assert.equal(ui.selections.length, 0);

  ui.editorContainer.listeners.pointerup({
    target: { closest() { return null; } }
  });
  assert.equal(ui.focusCount(), 1);
  assert.deepEqual(ui.selections, [[4, 0, 'user']]);

  const lastLine = {
    getBoundingClientRect() { return { top: 10, bottom: 28, left: 0, right: 100, height: 18, width: 100 }; }
  };
  const editor = {
    querySelectorAll() { return [lastLine]; },
    lastElementChild: lastLine
  };
  ui.editorContainer.listeners.pointerup({
    clientY: 40,
    target: { closest(sel) { return sel === '.ql-editor' ? editor : null; } }
  });
  assert.equal(ui.focusCount(), 2);
  assert.deepEqual(ui.selections[1], [4, 0, 'user']);
});

function loadKeyboardDebug(flagOn) {
  const props = {};
  const nodes = {};
  let created = 0;
  const sheet = {
    id: 'modal-view-braindump',
    appendChild(el) {
      nodes[el.id] = el;
      el.parentNode = this;
    },
    removeChild(el) {
      delete nodes[el.id];
      el.parentNode = null;
    }
  };
  nodes['modal-view-braindump'] = sheet;
  const root = {
    style: {
      setProperty(name, value) { props[name] = value; },
      getPropertyValue(name) { return props[name] || ''; }
    },
    classList: classList()
  };
  const document = {
    documentElement: root,
    body: { classList: classList() },
    activeElement: null,
    getElementById(id) { return nodes[id] || null; },
    createElement() {
      created += 1;
      return {
        id: '',
        style: {},
        textContent: '',
        parentNode: null,
        setAttribute(name, value) { if (name === 'id') this.id = value; }
      };
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const windowStub = {
    innerWidth: 412,
    innerHeight: 800,
    document,
    localStorage: {
      getItem(key) {
        if (key === 'mj_debug_kb') return flagOn ? '1' : null;
        return null;
      }
    },
    visualViewport: {
      height: 500,
      offsetTop: 0,
      addEventListener() {}
    },
    addEventListener() {},
    matchMedia() { return { addEventListener() {}, addListener() {} }; }
  };
  windowStub.window = windowStub;
  const sandbox = {
    window: windowStub,
    document,
    localStorage: windowStub.localStorage,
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
  vm.runInContext(readRel('js/mobile-nav.js'), sandbox, { filename: path.join(ROOT, 'js/mobile-nav.js') });
  sandbox.window.MobileNav.init();
  return { document, created: () => created };
}

test('keyboard debug readout stays off unless mj_debug_kb is 1 and then shows numbers only', () => {
  const off = loadKeyboardDebug(false);
  assert.equal(off.document.getElementById('mj-kb-debug'), null);
  assert.equal(off.created(), 0);

  const on = loadKeyboardDebug(true);
  const el = on.document.getElementById('mj-kb-debug');
  assert.ok(el);
  const labels = ['visualViewport.offsetTop', 'visualViewport.height', 'innerHeight', '--kb-inset', '--vvh'];
  let rest = el.textContent;
  labels.forEach((label) => {
    assert.equal(rest.includes(label), true);
    rest = rest.split(label).join('');
  });
  assert.match(rest, /^[0-9px .:]*$/);
  assert.equal(/[A-Za-z]/.test(rest.replace(/px/g, '')), false);
});

test('sw.js CACHE_NAME is my-journey-v597', () => {
  const sw = readRel('sw.js');
  const match = sw.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(match);
  assert.equal(match[1], 'my-journey-v597');
});
