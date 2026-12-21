/**
 * Notes options batch H:
 * 1. White dots on a dark translucent chip for the mobile grid .card-more-btn.
 * 2. Dots stay on the physical right (and the Pinned badge on the left) in RTL.
 * 3. computeCardMenuPosition keeps the menu inside the safe band between header and tab bar.
 * 4. Menu is portaled with a high z-index, closes on scroll and on render().
 * 5. sw.js CACHE_NAME bumped to my-journey-v596.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function loadBrainDump() {
  const src = read('js/braindump.js');
  const sandbox = {
    window: { innerWidth: 412, innerHeight: 915, escapeHTML: (x) => String(x) },
    document: undefined,
    console
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.window.BrainDump;
}

const rect = (top, height, right, width = 44) => ({
  top, bottom: top + height, left: right - width, right, width, height
});

test('computeCardMenuPosition is exported', () => {
  const BD = loadBrainDump();
  assert.equal(typeof BD.computeCardMenuPosition, 'function');
});

test('opens downward when there is room above the bottom safe line', () => {
  const { computeCardMenuPosition: pos } = loadBrainDump();
  const r = pos({ btnRect: rect(200, 44, 400), menuWidth: 200, menuHeight: 196, viewW: 412, viewH: 915, topSafe: 100, bottomSafe: 800 });
  assert.equal(r.openUp, false);
  assert.equal(r.top, 248);
  assert.equal(r.maxHeight, null);
});

test('opens upward when below is too tight but above has room', () => {
  const { computeCardMenuPosition: pos } = loadBrainDump();
  const r = pos({ btnRect: rect(700, 44, 400), menuWidth: 200, menuHeight: 196, viewW: 412, viewH: 915, topSafe: 100, bottomSafe: 800 });
  assert.equal(r.openUp, true);
  assert.equal(r.top, 700 - 4 - 196);
});

test('clamps inside the band when neither side fits', () => {
  const { computeCardMenuPosition: pos } = loadBrainDump();
  const r = pos({ btnRect: rect(160, 44, 400), menuWidth: 200, menuHeight: 196, viewW: 412, viewH: 500, topSafe: 120, bottomSafe: 330 });
  assert.ok(r.top >= 120, 'top stays below topSafe');
  assert.ok(r.top + 196 <= 330 || r.maxHeight, 'bottom stays above bottomSafe');
  if (!r.maxHeight) assert.ok(r.top + 196 <= 330);
});

test('uses maxHeight when the menu is taller than the band', () => {
  const { computeCardMenuPosition: pos } = loadBrainDump();
  const r = pos({ btnRect: rect(200, 44, 400), menuWidth: 200, menuHeight: 196, viewW: 412, viewH: 400, topSafe: 100, bottomSafe: 250 });
  assert.equal(r.maxHeight, 150);
  assert.equal(r.top, 100);
});

test('never lands in the tab bar band even if raw innerHeight has room', () => {
  const { computeCardMenuPosition: pos } = loadBrainDump();
  const viewH = 915;
  const bottomSafe = viewH - 56 - 34;
  const r = pos({ btnRect: rect(760, 44, 400), menuWidth: 200, menuHeight: 196, viewW: 412, viewH, topSafe: 112, bottomSafe });
  assert.ok(r.top + 196 <= bottomSafe, 'menu bottom above tab bar');
  assert.ok(r.top >= 112);
});

test('horizontal clamp keeps the menu inside the side margin', () => {
  const { computeCardMenuPosition: pos } = loadBrainDump();
  const edge = pos({ btnRect: rect(200, 44, 412), menuWidth: 200, menuHeight: 196, viewW: 412, viewH: 915, topSafe: 100, bottomSafe: 800 });
  assert.equal(edge.left, 412 - 8 - 200);
  const leftEdge = pos({ btnRect: rect(200, 44, 60, 44), menuWidth: 200, menuHeight: 196, viewW: 412, viewH: 915, topSafe: 100, bottomSafe: 800 });
  assert.equal(leftEdge.left, 8);
});

test('menu aligns to the button right edge (no rtl branch)', () => {
  const { computeCardMenuPosition: pos } = loadBrainDump();
  const r = pos({ btnRect: rect(200, 44, 380), menuWidth: 200, menuHeight: 196, viewW: 412, viewH: 915, topSafe: 100, bottomSafe: 800, rtl: true });
  assert.equal(r.left + 200, 380);
  assert.ok(!/rtl\s*\?\s*btnRect\.left/.test(read('js/braindump.js')));
});

test('RTL: dots and top-row gutter use physical right', () => {
  const css = read('css/mobile.css');
  assert.match(css, /\.braindump-card-actions\s*\{[^}]*right:\s*0;[^}]*left:\s*auto/m);
  assert.ok(!/\.braindump-card-actions\s*\{[^}]*inset-inline-end:\s*0/m.test(css));
  assert.match(css, /\.braindump-card-top\s*\{\s*direction:\s*ltr;/m);
  assert.match(css, /\.braindump-card:not\(\.braindump-bin-card\)\s*>\s*\.braindump-card-top\s*\{[^}]*min-height:\s*calc\(44px\s*-\s*0\.75rem\);[^}]*padding-right:\s*48px/m);
  assert.match(css, /\.braindump-bin-card > div:last-child\s*\{\s*padding-right:\s*48px/m);
});

test('chip: dark translucent circle behind white !important icon', () => {
  const css = read('css/mobile.css');
  assert.match(css, /\.card-more-btn\s*\{[^}]*color:\s*#ffffff\s*!important/m);
  const chip = css.match(/\.card-more-btn::before\s*\{([^}]*)\}/m);
  assert.ok(chip, 'chip rule exists');
  assert.match(chip[1], /background:\s*rgba\(0,\s*0,\s*0,\s*0\.5\)/);
  assert.match(chip[1], /border-radius:\s*50%/);
  assert.match(css, /\.card-more-btn:focus-visible\s*\{[^}]*outline:\s*2px solid/m);
  assert.match(css, /\.card-more-btn i\s*\{[^}]*color:\s*#ffffff\s*!important/m);
  assert.ok(!/\.braindump-card:not\(\.braindump-list-item\)\s*\{[^}]*--text-primary:\s*#fff/m.test(read('css/variables.css')));
});

test('menu is portaled above the tab bar, FAB and header', () => {
  const js = read('js/braindump.js');
  assert.match(js, /document\.body\.appendChild\(menu\)/);
  assert.match(js, /menu\.style\.zIndex = '120'/);
  assert.match(js, /card\.style\.animation = 'none'/);
  assert.match(js, /document\.addEventListener\('scroll', cardMenuScrollClose, true\)/);
  assert.match(js, /closeCardMenu\(\{ restoreFocus: false \}\);\s*container\.innerHTML = html;/);
});

function makeClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c), remove: (c) => set.delete(c),
    contains: (c) => set.has(c), toggle: (c) => (set.has(c) ? set.delete(c) : set.add(c))
  };
}

// Builds a fake DOM where the card options menu lives on document.body (portaled),
// outside #section-braindump, and returns the registered container click handler.
function loadWithPortaledMenu() {
  const src = read('js/braindump.js');
  const listeners = {};
  const state = { storageReads: [], menuHidden: false };
  const menu = {
    hidden: false,
    classList: makeClassList(),
    style: {},
    dataset: {},
    contains: () => false,
    setAttribute() {},
    removeAttribute() {}
  };
  Object.defineProperty(menu, 'hidden', {
    get: () => state.menuHidden,
    set: (v) => { state.menuHidden = !!v; }
  });
  const modal = { classList: makeClassList(), dataset: {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {} };
  const container = {
    id: 'section-braindump',
    innerHTML: '',
    classList: makeClassList(),
    dataset: {},
    addEventListener(ev, fn) { listeners[ev] = fn; },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const document = {
    getElementById: (id) => (id === 'section-braindump' ? container : id === 'modal-view-braindump' ? modal : null),
    querySelector: (sel) => (sel === '.card-actions-menu:not([hidden])' && !state.menuHidden ? menu : null),
    querySelectorAll: (sel) => (sel === '.card-actions-menu' ? [menu] : []),
    addEventListener() {},
    removeEventListener() {},
    body: { appendChild() {}, classList: makeClassList() },
    documentElement: { dataset: {}, style: { setProperty() {} } },
    activeElement: null
  };
  const window = {
    innerWidth: 412,
    innerHeight: 915,
    escapeHTML: (x) => String(x),
    addEventListener() {},
    MJStorage: {
      getItem: (...a) => { state.storageReads.push(a); return null; },
      getItems: () => [],
      updateItem() {}
    }
  };
  window.window = window;
  const sandbox = { window, document, console, setTimeout: () => 0, clearTimeout() {} };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  sandbox.window.BrainDump.init();
  assert.equal(typeof listeners.click, 'function', 'container click handler registered');
  const cardTarget = (id) => {
    const card = { dataset: { id } };
    const target = {
      closest: (sel) => (sel === '.braindump-card' ? card : null)
    };
    return { target, preventDefault() {}, stopPropagation() {} };
  };
  return { click: (id) => listeners.click.call(container, cardTarget(id)), state, modal };
}

test('open card menu on document.body: clicking a card only closes the menu', () => {
  const { click, state, modal } = loadWithPortaledMenu();
  click('note-1');
  assert.equal(state.menuHidden, true, 'menu is closed');
  assert.equal(state.storageReads.length, 0, 'note editor lookup was not started');
  assert.ok(!modal.classList.contains('active'), 'modal-view-braindump is not opened');
});

test('open card menu on document.body: clicking a different card only closes the menu', () => {
  const { click, state, modal } = loadWithPortaledMenu();
  click('note-2');
  assert.equal(state.menuHidden, true, 'menu is closed');
  assert.equal(state.storageReads.length, 0, 'note editor lookup was not started');
  assert.ok(!modal.classList.contains('active'), 'modal-view-braindump is not opened');
});

test('with no open menu, clicking a card still opens the note editor', () => {
  const { click, state } = loadWithPortaledMenu();
  state.menuHidden = true;
  click('note-1');
  assert.equal(state.storageReads.length, 1, 'openThoughtModal ran');
});

test('card click handler uses findOpenCardMenu, not container.querySelector, for the open menu', () => {
  assert.ok(!/container\.querySelector\('\.card-actions-menu/.test(read('js/braindump.js')));
});

test('sw.js cache name is bumped', () => {
  assert.match(read('sw.js'), /CACHE_NAME = 'my-journey-v596'/);
});

test('no emoji in changed files', () => {
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const f of ['js/braindump.js', 'css/mobile.css', 'tests/notes-options-batch-h.test.js']) {
    assert.ok(!emoji.test(read(f)), f + ' has an emoji');
  }
});
