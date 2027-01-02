/**
 * Keep-style note masonry and RTL toast placement.
 * Distribution uses shortest-column packing. List view stays one column.
 * Toasts in Arabic use the toast-rtl class and slide from inline-start.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function loadBrainDump() {
  const sandbox = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    document: {
      getElementById() { return null; },
      addEventListener() {},
      removeEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      documentElement: {
        getAttribute() { return 'ltr'; },
        setAttribute() {}
      }
    },
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {}
    },
    navigator: { language: 'en-US', languages: ['en-US'] },
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Promise,
    Error,
    RegExp
  });
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'braindump.js'), 'utf8'), sandbox, { filename: 'js/braindump.js' });
  return sandbox.BrainDump;
}

function columnCardIndexes(html) {
  const columns = [];
  const colRe = /<div class="braindump-masonry-col"[^>]*>/g;
  const starts = [];
  let match;
  while ((match = colRe.exec(html))) starts.push(match.index);
  starts.forEach((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : html.length;
    const slice = html.slice(start, end);
    const ids = [];
    const idRe = /data-masonry-index="(\d+)"/g;
    let idMatch;
    while ((idMatch = idRe.exec(slice))) ids.push(Number(idMatch[1]));
    columns.push(ids);
  });
  return columns;
}

test('cards pack into the shortest column using fake heights', () => {
  const BrainDump = loadBrainDump();
  const heights = [80, 100, 50, 40, 200];
  assert.deepEqual(BrainDump.distributeMasonry(heights, 2), [[0, 2, 4], [1, 3]]);

  const cards = heights.map((_, index) => `<div class="braindump-card" data-masonry-index="${index}"></div>`);
  const width = 800;
  assert.equal(BrainDump.masonryColumnCount(width), 2);
  const html = BrainDump.buildMasonryMarkup(cards, {
    width,
    heights,
    minCol: 280,
    gap: 24,
    mobileMax: 768,
    narrowMax: 300
  });
  assert.deepEqual(columnCardIndexes(html), [[0, 2, 4], [1, 3]]);
  html.split('braindump-masonry-col').slice(1).forEach((slice) => {
    const indexes = [...slice.matchAll(/data-masonry-index="(\d+)"/g)].map(m => Number(m[1]));
    const sorted = indexes.slice().sort((a, b) => a - b);
    assert.deepEqual(indexes, sorted, 'DOM order inside a column follows distribution order');
  });

  assert.deepEqual(
    BrainDump.distributeMasonry([0, 0, 0, 0], 2),
    [[0, 2], [1, 3]],
    'unknown heights alternate across columns until real heights exist'
  );
});

test('column count follows width: one below 300px, two on mobile, auto on desktop', () => {
  const BrainDump = loadBrainDump();
  assert.equal(BrainDump.masonryColumnCount(0), 1);
  assert.equal(BrainDump.masonryColumnCount(299), 1);
  assert.equal(BrainDump.masonryColumnCount(300), 2);
  assert.equal(BrainDump.masonryColumnCount(767), 2);
  assert.equal(BrainDump.masonryColumnCount(768), 2);
  assert.equal(BrainDump.masonryColumnCount(900), 3);
  assert.equal(BrainDump.masonryColumnCount(1200), 4);
  assert.equal(BrainDump.masonryColumnCount(1400, { minCol: 240, gap: 12 }), 5);
});

test('RTL mirrors the visual columns while keeping source order in the DOM', () => {
  const BrainDump = loadBrainDump();
  const logical = BrainDump.distributeMasonry([80, 100, 50, 40], 2);
  const visualLtr = BrainDump.mirrorMasonryColumns(logical);
  assert.deepEqual(logical, [[0, 2], [1, 3]]);
  assert.equal(visualLtr[visualLtr.length - 1][0], 0, 'item 1 is the top card of the rightmost column in RTL');

  const cards = [0, 1, 2, 3].map(index => `<div class="braindump-card" data-masonry-index="${index}"></div>`);
  const html = BrainDump.buildMasonryMarkup(cards, { width: 420, rtl: true, heights: [80, 100, 50, 40] });
  assert.match(html, /data-masonry-rtl="true"/);
  assert.ok(html.indexOf('data-masonry-col="0"') < html.indexOf('data-masonry-col="1"'));
  assert.deepEqual(columnCardIndexes(html), logical, 'DOM column order stays start-to-end so dir=rtl places column 0 on the right');
});

test('list view stays a single column and empty state is not split into columns', () => {
  const BrainDump = loadBrainDump();
  const list = BrainDump.buildMasonryMarkup(
    ['<div class="braindump-card braindump-list-item" data-id="a"></div>'],
    { viewMode: 'list', width: 1200, heights: [400, 20] }
  );
  assert.match(list, /braindump-list-view/);
  assert.equal(list.includes('braindump-masonry-col'), false);
  assert.equal(list.includes('braindump-masonry'), false);

  const empty = BrainDump.buildMasonryMarkup([], {
    viewMode: 'grid',
    width: 1200,
    emptyHtml: '<p class="empty-state">No thoughts found.</p>'
  });
  assert.match(empty, /empty-state/);
  assert.equal(empty.includes('braindump-masonry-col'), false);
});

test('rendered notes keep pinned and others as separate masonry sections', () => {
  const notes = [
    { id: 'p', title: 'Pinned note', text: 'short', color: '#FFF9C4', pinned: true, archived: false, createdAt: '2026-02-02T00:00:00.000Z', folder: '' },
    { id: 'o', title: 'Other note', text: 'tall', color: '#B3E5FC', pinned: false, archived: false, createdAt: '2026-01-01T00:00:00.000Z', folder: '' }
  ];
  const section = {
    _html: '',
    clientWidth: 0,
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {}
  };
  Object.defineProperty(section, 'innerHTML', {
    set(value) { section._html = String(value); },
    get() { return section._html; }
  });
  const attrs = { dir: 'ltr', lang: 'en' };
  const document = {
    documentElement: {
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; },
      setAttribute(name, value) { attrs[name] = String(value); }
    },
    getElementById(id) { return id === 'section-braindump' ? section : null; },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const sandbox = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    document,
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {}
    },
    navigator: { language: 'en-US', languages: ['en-US'] },
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Promise,
    Error,
    RegExp
  });
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.innerWidth = 400;
  sandbox.escapeHTML = (value) => String(value ?? '');
  sandbox.sanitizeHTML = (value) => String(value ?? '');
  sandbox.lucide = { createIcons() {} };
  sandbox.MJStorage = { getData() { return notes; } };
  sandbox.Settings = {
    getNoteSetting(key) {
      if (key === 'defaultView') return 'grid';
      if (key === 'showPreview') return false;
      if (key === 'showTimestamps') return false;
      return undefined;
    }
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'i18n.js'), 'utf8'), sandbox, { filename: 'js/i18n.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'braindump.js'), 'utf8'), sandbox, { filename: 'js/braindump.js' });
  sandbox.BrainDump.render();
  assert.match(section._html, /braindump-section-heading/);
  assert.match(section._html, />Pinned</);
  assert.match(section._html, />Others</);
  assert.equal((section._html.match(/braindump-masonry-col/g) || []).length >= 2, true);
  const pinnedAt = section._html.indexOf('data-id="p"');
  const otherAt = section._html.indexOf('data-id="o"');
  assert.ok(pinnedAt > -1 && pinnedAt < otherAt, 'pinned section stays ahead of others');

  sandbox.Settings = {
    getNoteSetting(key) {
      if (key === 'defaultView') return 'list';
      if (key === 'showPreview') return false;
      if (key === 'showTimestamps') return false;
      return undefined;
    }
  };
  sandbox.BrainDump.render();
  assert.match(section._html, /braindump-list-view/);
  assert.equal(section._html.includes('braindump-masonry-col'), false, 'list view is not packed into masonry columns');
});

test('Arabic toasts use toast-rtl and sit on inline-start above the tab bar', () => {
  const components = fs.readFileSync(path.join(ROOT, 'css', 'components.css'), 'utf8');
  const mobile = fs.readFileSync(path.join(ROOT, 'css', 'mobile.css'), 'utf8');
  assert.match(components, /\.toast-container\s*\{[^}]*inset-inline-start:\s*24px/);
  assert.match(components, /\.toast\.toast-rtl\s*\{[^}]*transform:\s*translateX\(120%\)/);
  assert.match(components, /\.toast\.toast-rtl\.show\s*\{[^}]*transform:\s*translateX\(0\)/);
  assert.match(
    mobile,
    /\.toast-container,\s*\.toast-container\.toast-inline-start\s*\{[^}]*bottom:\s*calc\(56px \+ env\(safe-area-inset-bottom, 0px\) \+ 12px\)\s*!important;[^}]*inset-inline-start:\s*12px\s*!important;[^}]*z-index:\s*2100\s*!important/m
  );

  function element() {
    const classes = new Set();
    const node = {
      textContent: '',
      style: {},
      offsetWidth: 12,
      children: [],
      parentNode: null,
      appendChild(child) {
        child.parentNode = node;
        node.children.push(child);
        return child;
      },
      addEventListener() {}
    };
    Object.defineProperty(node, 'className', {
      get() { return [...classes].join(' '); },
      set(value) {
        classes.clear();
        String(value || '').split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
      }
    });
    node.classList = {
      add(...names) { names.forEach(name => name && classes.add(name)); },
      remove(...names) { names.forEach(name => classes.delete(name)); },
      toggle(name, force) {
        const has = classes.has(name);
        const on = force === undefined ? !has : !!force;
        if (on) classes.add(name);
        else classes.delete(name);
        return on;
      },
      contains(name) { return classes.has(name); }
    };
    return node;
  }

  const attrs = { dir: 'rtl' };
  const container = element();
  container.id = 'toast-container';
  const document = {
    documentElement: {
      getAttribute(name) { return attrs[name] || null; }
    },
    getElementById(id) { return id === 'toast-container' ? container : null; },
    createElement() { return element(); },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const sandbox = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    document,
    navigator: { language: 'ar' }
  });
  sandbox.window = sandbox;
  sandbox.global = sandbox;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8'), sandbox, { filename: 'js/app.js' });
  sandbox.App.showToast('Saved', 'success');
  const toast = container.children[0];
  assert.ok(toast, 'showToast appends a toast');
  assert.equal(container.classList.contains('toast-inline-start'), true);
  assert.equal(container.classList.contains('toast-rtl'), true);
  assert.ok(toast.className.split(/\s+/).includes('toast-rtl'), 'RTL toast carries the toast-rtl position class');
  assert.equal(toast.textContent, 'Saved');

  attrs.dir = 'ltr';
  sandbox.App.showToast('Saved', 'info');
  const ltrToast = container.children[1];
  assert.equal(ltrToast.className.split(/\s+/).includes('toast-rtl'), false);
});

test('only desktop live note grid cards wrap their badge and keep direct actions together', () => {
  const css = fs.readFileSync(path.join(ROOT, 'css', 'sections.css'), 'utf8');
  const card = '#section-braindump .braindump-masonry-col > .braindump-card:not(.braindump-bin-card):not(.braindump-list-item) > .braindump-card-top';
  const at = css.indexOf(card + ' {');
  assert.ok(at > 0);
  assert.match(css.slice(css.lastIndexOf('@media', at), at), /^@media \(min-width: 769px\) \{[^}]*$/);
  assert.match(css.slice(at + card.length), /^\s*\{\s*flex-wrap: wrap;\s*\}/);
  const actions = card + ' > .braindump-card-actions';
  assert.ok(css.includes(actions + ' {\n    flex-shrink: 0;'));
});
