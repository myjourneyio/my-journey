const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function classList(initial) {
  const names = new Set(initial || []);
  return {
    contains(name) { return names.has(name); },
    add(...list) { list.forEach((name) => names.add(name)); },
    remove(...list) { list.forEach((name) => names.delete(name)); },
    toggle(name, force) {
      if (force === true) names.add(name);
      else if (force === false) names.delete(name);
      else if (names.has(name)) names.delete(name);
      else names.add(name);
      return names.has(name);
    }
  };
}

function matches(el, selector) {
  const sel = String(selector || '').trim();
  if (!sel || !el) return false;
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) return sel.slice(1).split('.').every((name) => el.classList && el.classList.contains(name));
  return String(el.tagName || '').toLowerCase() === sel.toLowerCase();
}

function makeElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: '',
    classList: classList(),
    dataset: {},
    style: {},
    attrs: {},
    children: [],
    parentElement: null,
    value: '',
    scrollHeight: 24,
    _listeners: {},
    setAttribute(name, value) {
      const key = String(name).toLowerCase();
      this.attrs[key] = String(value);
      if (key === 'id') this.id = String(value);
      if (key === 'class') this.classList = classList(String(value).split(/\s+/).filter(Boolean));
      if (key === 'checked') this.checked = true;
      if (key.startsWith('data-')) {
        const dataKey = key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[dataKey] = String(value);
      }
    },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, String(name).toLowerCase()) ? this.attrs[String(name).toLowerCase()] : null; },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        node.children.forEach((child) => {
          if (matches(child, selector)) out.push(child);
          walk(child);
        });
      };
      walk(this);
      return out;
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matches(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!this._listeners[type]) this._listeners[type] = [];
      this._listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      const list = this._listeners[type] || [];
      this._listeners[type] = list.filter((item) => item !== fn);
    },
    focus() { activeElement = this; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  };
  return el;
}

let activeElement = null;

const VOID_TAGS = new Set(['input', 'br', 'img', 'hr', 'meta', 'link']);

function parseInto(html, rootEl) {
  const stack = [rootEl];
  let i = 0;
  const source = String(html || '');
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt === -1) {
      const text = source.slice(i);
      if (text && stack[stack.length - 1].tagName === 'TEXTAREA') stack[stack.length - 1].value += text;
      break;
    }
    if (lt > i && stack[stack.length - 1].tagName === 'TEXTAREA') {
      stack[stack.length - 1].value += source.slice(i, lt);
    }
    if (source.startsWith('</', lt)) {
      const gt = source.indexOf('>', lt);
      stack.pop();
      i = gt + 1;
      continue;
    }
    const gt = source.indexOf('>', lt);
    if (gt === -1) break;
    const raw = source.slice(lt + 1, gt).trim();
    const selfClose = raw.endsWith('/');
    const body = selfClose ? raw.slice(0, -1).trim() : raw;
    const space = body.search(/\s/);
    const tag = (space === -1 ? body : body.slice(0, space)).toLowerCase();
    const attrPart = space === -1 ? '' : body.slice(space + 1);
    const el = makeElement(tag);
    const attrRe = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*"([^"]*)")?/g;
    let match;
    while ((match = attrRe.exec(attrPart))) el.setAttribute(match[1], match[2] == null ? '' : match[2]);
    stack[stack.length - 1].appendChild(el);
    if (!selfClose && !VOID_TAGS.has(tag)) stack.push(el);
    i = gt + 1;
  }
}

function emit(el, type, extra) {
  const event = Object.assign({
    type,
    target: el,
    bubbles: true,
    defaultPrevented: false,
    pointerId: 1,
    pointerType: 'mouse',
    clientX: 0,
    clientY: 0,
    altKey: false,
    key: '',
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; }
  }, extra || {});
  event.target = (extra && extra.target) || el;
  const path = [];
  let cur = event.target;
  while (cur) {
    path.push(cur);
    cur = cur.parentElement;
  }
  if (!path.includes(el)) path.push(el);
  for (const node of path) {
    const list = (node._listeners && node._listeners[type]) || [];
    list.slice().forEach((fn) => fn(event));
    if (event.stopped) break;
  }
  return event;
}

function loadChecklistApp() {
  const timers = [];
  let now = 0;
  let seq = 1;
  const updates = [];
  const toasts = [];
  const shareCalls = [];
  const notes = [];
  const docListeners = {};
  const title = makeElement('input');
  title.id = 'view-braindump-title';
  const date = makeElement('div');
  date.id = 'view-braindump-date';
  const shareBtn = makeElement('button');
  shareBtn.id = 'modal-share-braindump';
  const chk = makeElement('div');
  chk.id = 'view-braindump-checklist-container';
  Object.defineProperty(chk, 'innerHTML', {
    get() { return chk._html || ''; },
    set(html) {
      chk._html = String(html || '');
      chk.children = [];
      parseInto(chk._html, chk);
    }
  });
  const modal = makeElement('div');
  modal.id = 'modal-view-braindump';
  modal.dataset = { id: '', isNew: 'false', type: 'note', dirty: '' };
  modal.classList = classList();
  modal.appendChild(title);
  modal.appendChild(chk);
  modal.appendChild(shareBtn);
  modal.appendChild(date);
  const sectionListeners = {};
  const section = {
    id: 'section-braindump',
    classList: classList(['active']),
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener(type, fn) {
      if (!sectionListeners[type]) sectionListeners[type] = [];
      sectionListeners[type].push(fn);
    },
    style: {}
  };
  const document = {
    activeElement: null,
    documentElement: { getAttribute() { return null; }, style: {} },
    body: { dataset: {}, classList: classList() },
    visibilityState: 'visible',
    getElementById(id) {
      if (id === 'modal-view-braindump') return modal;
      if (id === 'view-braindump-checklist-container') return chk;
      if (id === 'section-braindump') return section;
      if (id === 'view-braindump-title') return title;
      if (id === 'view-braindump-date') return date;
      if (id === 'modal-share-braindump') return shareBtn;
      return null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      docListeners[type] = (docListeners[type] || []).filter((item) => item !== fn);
    }
  };
  const windowStub = {
    document,
    innerWidth: 1024,
    escapeHTML(value) { return String(value == null ? '' : value); },
    sanitizeHTML(value) { return String(value == null ? '' : value); },
    MJStorage: {
      generateId() { return 'id_' + (seq++); },
      getData() { return notes; },
      getItem(_key, id) { return notes.find((item) => item.id === id) || null; },
      updateItem(_key, id, patch) {
        updates.push({ id, patch: JSON.parse(JSON.stringify(patch)) });
        const item = notes.find((row) => row.id === id);
        if (item) Object.assign(item, patch);
        return item;
      },
      addItem(_key, item) {
        const stored = Object.assign({ id: 'id_' + (seq++) }, item);
        notes.push(stored);
        return stored;
      }
    },
    App: {
      showToast(message, type) { toasts.push({ message, type }); },
      openModal() {},
      closeModal() {}
    },
    Share: {
      openCardModal(opts) { shareCalls.push(opts); }
    },
    Folders: { getFolders() { return []; } },
    Settings: { getNoteSetting() { return undefined; } },
    addEventListener() {},
    setTimeout(fn, ms) {
      const id = seq++;
      timers.push({ id, fn, at: now + ms });
      return id;
    },
    clearTimeout(id) {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    }
  };
  windowStub.window = windowStub;
  const sandbox = {
    window: windowStub,
    document,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout: windowStub.setTimeout,
    clearTimeout: windowStub.clearTimeout,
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
    Error,
    parseInt,
    parseFloat,
    isNaN
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('js/braindump.js'), sandbox, { filename: path.join(root, 'js/braindump.js') });
  sandbox.window.BrainDump.init();
  function advance(ms) {
    now += ms;
    const due = timers.filter((timer) => timer.at <= now).sort((a, b) => a.at - b.at);
    due.forEach((timer) => {
      const index = timers.indexOf(timer);
      if (index >= 0) timers.splice(index, 1);
      timer.fn();
    });
  }
  function fireDoc(type, extra) {
    (docListeners[type] || []).slice().forEach((fn) => fn(Object.assign({
      type,
      preventDefault() {},
      stopPropagation() {},
      pointerId: 1
    }, extra || {})));
  }
  return {
    BrainDump: sandbox.window.BrainDump,
    notes,
    updates,
    toasts,
    shareCalls,
    modal,
    chk,
    title,
    section,
    advance,
    fireDoc,
    emit,
    fireSection(type, event) {
      (sectionListeners[type] || []).forEach((fn) => fn(event));
    }
  };
}

test('renderModalChecklist uses growing textareas, stored order, and no reorder controls', () => {
  const ui = loadChecklistApp();
  ui.notes.push({
    id: 'c1',
    type: 'checklist',
    title: 'Pack',
    text: '',
    items: [
      { id: 'b', text: 'Boots', completed: true },
      { id: 'a', text: 'Apple', completed: false },
      { id: 'c', text: 'Coat', completed: true }
    ],
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  ui.BrainDump.renderModalChecklist('c1');
  const html = ui.chk.innerHTML;
  const textareas = ui.chk.querySelectorAll('.checklist-item-input');
  assert.equal(textareas.length, 3);
  textareas.forEach((node) => assert.equal(node.tagName, 'TEXTAREA'));
  assert.ok(html.indexOf('data-item-id="b"') < html.indexOf('data-item-id="a"'));
  assert.ok(html.indexOf('data-item-id="a"') < html.indexOf('data-item-id="c"'));
  assert.equal(html.includes('checklist-ticked-toggle'), false);
  const handles = ui.chk.querySelectorAll('.checklist-drag-handle');
  assert.equal(handles.length, 3);
  handles.forEach((handle) => {
    assert.equal(handle.tagName, 'BUTTON');
    assert.equal(handle.getAttribute('aria-label'), 'Drag to reorder');
  });
  assert.equal(html.includes('move-item-up-btn'), false);
  assert.equal(html.includes('move-item-down-btn'), false);
  assert.equal(html.includes('modal-toggle-reorder-btn'), false);
  assert.equal(ui.chk.querySelector('#modal-add-checklist-item') != null, true);
});

test('only the Completed items button cancels repeated Enter', () => {
  const ui = loadChecklistApp();
  for (const cls of ['checklist-ticked-toggle', 'checklist-item-check']) {
    const button = makeElement('button');
    button.setAttribute('class', cls);
    ui.modal.appendChild(button);
    assert.equal(ui.emit(button, 'keydown', { key: 'Enter', repeat: false }).defaultPrevented, false);
    assert.equal(ui.emit(button, 'keydown', { key: ' ', repeat: true }).defaultPrevented, false);
    assert.equal(ui.emit(button, 'keydown', { key: 'Enter', repeat: true }).defaultPrevented,
      cls === 'checklist-ticked-toggle');
  }
});

test('the checklist container is not its own scroller', () => {
  const html = read('index.html');
  const inline = html.match(/id="view-braindump-checklist-container"[^>]*>/)[0];
  assert.equal(inline.includes('overflow-y: auto'), false);
  assert.match(inline, /overflow:\s*visible/);
  assert.match(inline, /flex:\s*0\s+0\s+auto/);
  const mobile = read('css/mobile.css');
  const rule = mobile.match(/#modal-view-braindump\s+#view-braindump-checklist-container\s*\{[^}]*\}/)[0];
  assert.equal(rule.includes('overflow-y: auto'), false);
  assert.match(rule, /overflow:\s*visible/);
});

test('drag helper reorders inside one group and ignores a short touch or a cancel', () => {
  const ui = loadChecklistApp();
  const list = makeElement('div');
  const rows = [];
  function addRow(id, completed) {
    const row = makeElement('div');
    row.classList = classList(completed ? ['braindump-checklist-item', 'is-completed'] : ['braindump-checklist-item']);
    row.dataset.itemId = id;
    row.getBoundingClientRect = () => ({ height: 48, top: 0, bottom: 48, left: 0, right: 100 });
    const handle = makeElement('button');
    handle.classList = classList(['checklist-drag-handle']);
    handle.dataset.itemId = id;
    handle.setPointerCapture = () => {};
    row.appendChild(handle);
    list.appendChild(row);
    rows.push({ row, handle });
  }
  ['a', 'b', 'c'].forEach((id) => addRow(id, false));
  ['d', 'e'].forEach((id) => addRow(id, true));
  const drops = [];
  ui.BrainDump.createChecklistDrag(list, { onDrop(order) { drops.push(order.slice()); } });

  emit(rows[0].handle, 'pointerdown', { pointerType: 'mouse', clientX: 0, clientY: 0, pointerId: 1 });
  ui.fireDoc('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 5, pointerId: 1 });
  ui.fireDoc('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 65, pointerId: 1 });
  ui.fireDoc('pointerup', { pointerType: 'mouse', clientX: 0, clientY: 65, pointerId: 1 });
  assert.equal(drops.length, 1);
  assert.equal(drops[0].join(','), 'b,a,c,d,e');

  drops.length = 0;
  emit(rows[0].handle, 'pointerdown', { pointerType: 'touch', clientX: 0, clientY: 0, pointerId: 2 });
  ui.advance(100);
  ui.fireDoc('pointermove', { pointerType: 'touch', clientX: 0, clientY: 20, pointerId: 2 });
  ui.fireDoc('pointerup', { pointerType: 'touch', pointerId: 2, clientX: 0, clientY: 20 });
  assert.equal(drops.length, 0);

  emit(rows[0].handle, 'pointerdown', { pointerType: 'touch', clientX: 0, clientY: 0, pointerId: 3 });
  ui.advance(200);
  assert.equal(rows[0].row.classList.contains('is-dragging'), true);
  ui.fireDoc('pointermove', { pointerType: 'touch', clientX: 0, clientY: 60, pointerId: 3 });
  ui.fireDoc('pointerup', { pointerType: 'touch', clientX: 0, clientY: 60, pointerId: 3 });
  assert.equal(drops.length, 1);

  drops.length = 0;
  emit(rows[0].handle, 'pointerdown', { pointerType: 'mouse', clientX: 0, clientY: 0, pointerId: 4 });
  ui.fireDoc('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 5, pointerId: 4 });
  ui.fireDoc('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 5000, pointerId: 4 });
  ui.fireDoc('pointerup', { pointerType: 'mouse', clientX: 0, clientY: 5000, pointerId: 4 });
  assert.equal(drops.length, 1);
  const order = drops[0];
  assert.ok(order.indexOf('a') < order.indexOf('d'));
  assert.equal(order.slice(-2).join(','), 'd,e');

  drops.length = 0;
  emit(rows[0].handle, 'pointerdown', { pointerType: 'mouse', clientX: 0, clientY: 0, pointerId: 5 });
  ui.fireDoc('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 70, pointerId: 5 });
  ui.fireDoc('pointercancel', { pointerType: 'mouse', pointerId: 5, clientX: 0, clientY: 70 });
  assert.equal(drops.length, 0);
});

test('Alt+ArrowDown moves a checklist item one step and keeps focus', () => {
  const ui = loadChecklistApp();
  ui.notes.push({
    id: 'c1',
    type: 'checklist',
    title: 'List',
    text: '',
    items: [
      { id: 'a', text: 'Alpha', completed: false },
      { id: 'b', text: 'Beta', completed: false }
    ],
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  ui.BrainDump.openThoughtModal('c1');
  const handle = ui.chk.querySelectorAll('.checklist-drag-handle')[0];
  emit(handle, 'keydown', { key: 'ArrowDown', altKey: true });
  const stored = ui.notes[0].items.map((item) => item.id);
  assert.equal(stored.join(','), 'b,a');
  assert.equal(activeElement.dataset.itemId, 'a');
  assert.equal(activeElement.classList.contains('checklist-drag-handle'), true);
});

test('checklist typing is debounced, blur flushes, and a toggle keeps the other row', () => {
  const ui = loadChecklistApp();
  ui.notes.push({
    id: 'c1',
    type: 'checklist',
    title: 'List',
    text: '',
    items: [
      { id: 'a', text: 'Alpha', completed: false },
      { id: 'b', text: 'Beta', completed: false }
    ],
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  ui.BrainDump.openThoughtModal('c1');
  const inputs = () => ui.chk.querySelectorAll('.checklist-item-input');
  const before = ui.updates.length;
  for (let i = 0; i < 10; i++) {
    inputs()[0].value = 'Alpha ' + i;
    emit(inputs()[0], 'input');
  }
  ui.advance(300);
  assert.equal(ui.updates.length, before);
  ui.advance(100);
  assert.equal(ui.updates.length, before + 1);
  assert.equal(ui.notes[0].items[0].text, 'Alpha 9');

  inputs()[1].value = 'Beta live';
  emit(inputs()[1], 'input');
  emit(inputs()[1], 'focusout');
  const afterBlur = ui.updates.length;
  assert.equal(afterBlur, before + 2);
  ui.advance(400);
  assert.equal(ui.updates.length, afterBlur);
  assert.equal(ui.notes[0].items[1].text, 'Beta live');

  inputs()[1].value = 'Beta still here';
  emit(inputs()[1], 'input');
  const box = ui.chk.querySelectorAll('.checklist-item-check')[0];
  emit(box, 'click');
  const saved = ui.notes[0].items;
  const beta = saved.find((item) => item.id === 'b');
  const alpha = saved.find((item) => item.id === 'a');
  assert.equal(beta.text, 'Beta still here');
  assert.equal(alpha.completed, true);
  assert.equal(ui.chk.querySelectorAll('.checklist-item-input').find((node) => node.dataset.itemId === 'b').value, 'Beta still here');
});

test('pasting three lines creates three checklist items in order', () => {
  const ui = loadChecklistApp();
  ui.notes.push({
    id: 'c1',
    type: 'checklist',
    title: 'List',
    text: '',
    items: [{ id: 'a', text: '', completed: false }],
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  ui.BrainDump.openThoughtModal('c1');
  const input = ui.chk.querySelector('.checklist-item-input');
  input.value = '';
  input.selectionStart = 0;
  input.selectionEnd = 0;
  emit(input, 'paste', {
    clipboardData: { getData() { return 'One\nTwo\nThree'; } }
  });
  assert.equal(ui.notes[0].items.map((item) => item.text).join(','), 'One,Two,Three');
});

test('grid checklist preview shows unticked rows and the ticked count', () => {
  const ui = loadChecklistApp();
  ui.notes.push({
    id: 'c1',
    type: 'checklist',
    title: 'Groceries',
    text: '[ ] Milk',
    color: '#FFF9C4',
    pinned: false,
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { id: 'a', text: 'Milk', completed: false },
      { id: 'b', text: 'Bread', completed: false },
      { id: 'c', text: 'Eggs', completed: false },
      { id: 'd', text: 'Tea', completed: true },
      { id: 'e', text: 'Rice', completed: true }
    ]
  });
  ui.BrainDump.render();
  const html = ui.section.innerHTML;
  assert.equal((html.match(/bd-check-preview-row/g) || []).length, 3);
  assert.equal(html.includes('[x]'), false);
  assert.equal(html.includes('[ ]'), false);
  assert.match(html, /\+ 2 ticked items/);
});

test('in-note share passes live checklist edits and an empty checklist does not open a card', () => {
  const ui = loadChecklistApp();
  ui.notes.push({
    id: 'c1',
    type: 'checklist',
    title: 'Groceries',
    text: '[ ] Milk',
    createdAt: '2026-01-02T00:00:00.000Z',
    items: [
      { id: 'a', text: 'Milk', completed: false },
      { id: 'b', text: 'Bread', completed: true }
    ]
  });
  ui.notes.push({
    id: 'empty',
    type: 'checklist',
    title: '',
    text: '',
    createdAt: '2026-01-03T00:00:00.000Z',
    items: [{ id: 'z', text: '', completed: false }]
  });
  ui.BrainDump.openThoughtModal('c1');
  const live = ui.chk.querySelectorAll('.checklist-item-input').find((node) => node.dataset.itemId === 'a');
  live.value = 'Oat milk';
  emit(ui.modal.querySelector('#modal-share-braindump'), 'click');
  assert.equal(ui.shareCalls.length, 1);
  assert.equal(ui.shareCalls[0].items.find((item) => item.text === 'Oat milk') != null, true);
  assert.equal(ui.shareCalls[0].items.find((item) => item.text === 'Bread').completed, true);

  ui.shareCalls.length = 0;
  ui.BrainDump.openThoughtModal('empty');
  emit(ui.modal.querySelector('#modal-share-braindump'), 'click');
  assert.equal(ui.shareCalls.length, 0);
  assert.equal(ui.toasts.some((toast) => toast.message === 'Note cannot be empty'), true);
});

test('grid share passes stored checklist items', () => {
  const ui = loadChecklistApp();
  ui.notes.push({
    id: 'c1',
    type: 'checklist',
    title: 'Groceries',
    text: '[ ] Milk\n[x] Bread',
    createdAt: '2026-01-02T00:00:00.000Z',
    items: [
      { id: 'a', text: 'Milk', completed: false },
      { id: 'b', text: 'Bread', completed: true }
    ]
  });
  ui.BrainDump.render();
  const target = {
    closest(sel) {
      if (sel === '.share-card-btn') return target;
      if (sel === '.braindump-card') return { dataset: { id: 'c1' } };
      return null;
    }
  };
  ui.fireSection('click', { target, stopPropagation() {}, preventDefault() {} });
  assert.equal(ui.shareCalls.length, 1);
  assert.equal(ui.shareCalls[0].items.map((item) => item.text).join(','), 'Milk,Bread');
  assert.equal(ui.shareCalls[0].items[1].completed, true);
});

test('Share.openCardModal renders checklist rows, keeps newlines, and does not date undated Journal cards', () => {
  const store = { mj_soul_seed: 'seed' };
  const textEl = { innerHTML: '', textContent: '' };
  const dateEl = { textContent: '' };
  const document = {
    getElementById(id) {
      if (id === 'share-card-text') return textEl;
      if (id === 'share-card-title') return { textContent: '', style: {} };
      if (id === 'share-card-date') return dateEl;
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  const windowStub = {
    document,
    App: { openModal() {} },
    addEventListener() {}
  };
  windowStub.window = windowStub;
  const sandbox = {
    window: windowStub,
    document,
    localStorage: {
      getItem(key) { return store[key] || null; },
      setItem(key, value) { store[key] = String(value); }
    },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout,
    clearTimeout,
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
  vm.runInContext(read('js/share.js'), sandbox, { filename: path.join(root, 'js/share.js') });
  sandbox.window.Share.openCardModal({
    title: 'List',
    items: [
      { text: 'Milk', completed: false },
      { text: 'Bread', completed: true }
    ]
  });
  assert.equal((textEl.innerHTML.match(/share-card-check-row/g) || []).length, 2);
  assert.match(textEl.innerHTML, /Milk/);
  assert.match(textEl.innerHTML, /is-ticked/);
  const ctx = { measureText(value) { return { width: String(value).length * 8 }; } };
  assert.equal(sandbox.window.Share.wrapTextLines(ctx, 'alpha beta\ngamma', 1000).join('|'), 'alpha beta|gamma');
  const today = dateEl.textContent;
  assert.ok(today, 'normal Note cards still get their existing date default');
  for (const dateValue of [undefined, null, '']) {
    sandbox.window.Share.openCardModal({ title: 'Undated entry', dateOnly: true, dateValue });
    assert.equal(dateEl.textContent, '');
  }
  sandbox.window.Share.openCardModal({ title: 'Dated entry', dateOnly: true, dateValue: '2027-03-14' });
  assert.equal(dateEl.textContent, new Date('2027-03-14').toLocaleDateString(undefined, {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  }));
  sandbox.window.Share.openCardModal({ title: 'Override', date: 'Approved caption date', dateOnly: true, dateValue: null });
  assert.equal(dateEl.textContent, 'Approved caption date');
});

test('new checklist i18n keys exist in both catalogs with Arabic text', () => {
  const en = JSON.parse(read('locales/en.json'));
  const ar = JSON.parse(read('locales/ar.json'));
  const sandbox = { window: {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('js/i18n.js'), sandbox, { filename: path.join(root, 'js/i18n.js') });
  const dicts = sandbox.I18n.locales;
  const keys = [
    'braindump.drag_to_reorder',
    'braindump.ticked_items_count',
    'braindump.ticked_items_header',
    'braindump.list_item',
    'braindump.share_more_items'
  ];
  keys.forEach((key) => {
    assert.equal(typeof dicts.en[key], 'string');
    assert.equal(typeof dicts.ar[key], 'string');
    assert.equal(typeof en[key], 'string');
    assert.equal(typeof ar[key], 'string');
    assert.match(dicts.ar[key], /[\u0600-\u06FF]/);
    assert.match(ar[key], /[\u0600-\u06FF]/);
  });
});

test('sw.js CACHE_NAME is my-journey-v612', () => {
  const sw = read('sw.js');
  const match = sw.match(/const CACHE_NAME = '([^']+)'/);
  assert.equal(match[1], 'my-journey-v612');
});
