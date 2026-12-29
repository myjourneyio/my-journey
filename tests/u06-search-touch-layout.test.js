const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Closed Search controls are hidden from keyboard traversal until the overlay opens', () => {
  const css = readRel('css/components.css');
  assert.match(css, /\.search-overlay\s*\{[^}]*visibility:\s*hidden\s*;/);
  assert.match(css, /\.search-overlay\.active\s*\{[^}]*visibility:\s*visible\s*;/);
});

function createMockElement(tag, id, attrsObj) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    id: id || '',
    parentNode: null,
    style: {},
    dataset: {},
    children,
    value: '',
    checked: false,
    title: '',
    tabIndex: 0,
    setAttribute(name, value) {
      const str = String(value);
      attrs.set(name, str);
      if (name === 'id') this.id = str;
      if (name === 'class') {
        classes.clear();
        str.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      }
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = str;
      }
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    appendChild(child) {
      child.parentNode = this;
      children.push(child);
      return child;
    },
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      for (const ch of children) {
        if (ch.contains && ch.contains(target)) return true;
      }
      return false;
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      function walk(node) {
        for (const ch of node.children || []) {
          if (matchesSimpleSelector(ch, selector)) out.push(ch);
          walk(ch);
        }
      }
      walk(this);
      return out;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      const event = Object.assign({
        type: 'event',
        target: this,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.stopped = true; }
      }, evt || {});
      const list = listeners.get(event.type) || [];
      list.forEach((fn) => fn(event));
      if (!event.stopped && this.parentNode && this.parentNode.dispatchEvent) {
        const bubbleEvt = Object.assign({}, event, {
          preventDefault() { event.preventDefault(); },
          stopPropagation() { event.stopPropagation(); }
        });
        this.parentNode.dispatchEvent(bubbleEvt);
      }
      return event;
    },
    focus() {
      if (this._ownerDoc) this._ownerDoc.activeElement = this;
      this.dispatchEvent({ type: 'focusin' });
    },
    scrollIntoView() {},
    classList: {
      add(...items) { items.forEach((c) => classes.add(c)); },
      remove(...items) { items.forEach((c) => classes.delete(c)); },
      toggle(c, force) {
        if (force === true) { classes.add(c); return true; }
        if (force === false) { classes.delete(c); return false; }
        if (classes.has(c)) { classes.delete(c); return false; }
        classes.add(c);
        return true;
      },
      contains(c) { return classes.has(c); }
    }
  };

  Object.defineProperty(el, 'innerHTML', {
    configurable: true,
    get() { return this._innerHtml || ''; },
    set(val) { this._innerHtml = String(val == null ? '' : val); }
  });

  Object.defineProperty(el, 'textContent', {
    get() { return this._text || ''; },
    set(val) {
      this._text = String(val == null ? '' : val);
      this._innerHtml = this._text;
    }
  });

  if (attrsObj) {
    Object.entries(attrsObj).forEach(([k, v]) => el.setAttribute(k, v));
  }
  return el;
}

function matchesSimpleSelector(el, selector) {
  if (!el || !selector) return false;
  const trimmed = String(selector).trim();
  if (trimmed.startsWith('.')) {
    return el.classList && trimmed.slice(1).split('.').every(name => el.classList.contains(name));
  }
  if (trimmed.startsWith('#')) {
    return el.id === trimmed.slice(1);
  }
  return el.tagName && el.tagName.toLowerCase() === trimmed.toLowerCase();
}

function parseResultCardsFromHtml(html, doc) {
  const cards = [];
  const cardRe = /<div\s+class="search-result-item"\s+data-flat-index="(\d+)"([^>]*)>([\s\S]*?)<\/div>\s*(?=<div\s+class="search-result-item"|<\/div>\s*<\/div>)/g;
  let m;
  while ((m = cardRe.exec(html)) !== null) {
    const attrsText = m[2];
    const body = m[3];
    const card = createMockElement('div', '', { class: 'search-result-item', 'data-flat-index': m[1] });
    card._ownerDoc = doc;
    if (attrsText.includes('tabindex="0"')) card.setAttribute('tabindex', '0');
    if (attrsText.includes('role="button"')) card.setAttribute('role', 'button');
    card._html = body;
    card.textContent = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    cards.push(card);
  }
  return cards;
}

function createSearchHarness(options = {}) {
  const I18n = require(path.join(ROOT, 'js', 'i18n.js'));
  const locale = options.locale || 'en';
  I18n.setLocale(locale, false);

  const docListeners = new Map();
  const winListeners = new Map();
  const navigationCalls = [];
  const modalOpens = [];
  const openLayers = [];
  let activeSection = 'dashboard';

  const docRoot = createMockElement('html');
  docRoot.dir = locale === 'ar' ? 'rtl' : 'ltr';
  docRoot.setAttribute('dir', docRoot.dir);

  const docBody = createMockElement('body');
  docBody.dir = docRoot.dir;
  docBody.setAttribute('dir', docRoot.dir);

  const byId = new Map();
  function reg(el) {
    el._ownerDoc = doc;
    if (el.id) byId.set(el.id, el);
    return el;
  }

  const doc = {
    documentElement: docRoot,
    body: docBody,
    activeElement: null,
    getElementById(id) { return byId.get(id) || null; },
    querySelectorAll(sel) { return docBody.querySelectorAll(sel); },
    querySelector(sel) { return docBody.querySelector(sel); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchKeydown(keyInit) {
      const event = Object.assign({
        type: 'keydown',
        key: '',
        ctrlKey: false,
        metaKey: false,
        target: doc.activeElement || docBody,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.stopped = true; }
      }, keyInit || {});
      if (doc.activeElement && doc.activeElement.dispatchEvent) {
        doc.activeElement.dispatchEvent(event);
      }
      if (!event.stopped) {
        (docListeners.get('keydown') || []).forEach((fn) => fn(event));
      }
      return event;
    }
  };

  docBody._ownerDoc = doc;
  const mobileSearchBtn = reg(createMockElement('button', 'mobile-search-btn', { type: 'button' }));
  const searchBtn = reg(createMockElement('button', 'search-btn', { type: 'button' }));
  const overlay = reg(createMockElement('div', 'search-overlay', { class: 'search-overlay' }));
  const container = reg(createMockElement('div', '', { class: 'search-container' }));
  const searchInput = reg(createMockElement('input', 'search-input', { class: 'search-input' }));
  const searchClose = reg(createMockElement('button', 'search-close', { class: 'search-close' }));
  const pillsContainer = reg(createMockElement('div', 'search-filter-pills', { class: 'search-filter-pills', role: 'tablist' }));
  const aiToggle = reg(createMockElement('input', 'ai-search-toggle'));
  const aiStatus = reg(createMockElement('span', 'ai-search-status'));
  const searchResults = reg(createMockElement('div', 'search-results', { class: 'search-results' }));

  const filterDefs = [
    ['all', 'All'],
    ['braindump', 'Notes'],
    ['habits', 'Habits'],
    ['goals', 'Goals'],
    ['projects', 'Projects'],
    ['tasks', 'Tasks'],
    ['journal', 'Journal']
  ];
  const pills = filterDefs.map(([f, label], idx) => {
    const pill = reg(createMockElement('button', '', {
      class: idx === 0 ? 'search-filter-pill active' : 'search-filter-pill',
      'data-filter': f,
      role: 'tab',
      'aria-selected': idx === 0 ? 'true' : 'false'
    }));
    pill.textContent = label;
    pillsContainer.appendChild(pill);
    return pill;
  });

  Object.defineProperty(searchResults, 'innerHTML', {
    get() { return this._html || ''; },
    set(val) {
      this._html = String(val || '');
      this.children.length = 0;
      parseResultCardsFromHtml(this._html, doc).forEach((card) => this.appendChild(card));
    }
  });

  docBody.appendChild(mobileSearchBtn);
  docBody.appendChild(searchBtn);
  docBody.appendChild(overlay);
  overlay.appendChild(container);
  container.appendChild(searchInput);
  container.appendChild(searchClose);
  container.appendChild(pillsContainer);
  container.appendChild(aiToggle);
  container.appendChild(aiStatus);
  container.appendChild(searchResults);

  const timers = [];
  const sampleData = options.data || {
    braindump: [{ id: 'n1', title: 'Alpha Plan Note', text: '<p>plan milestone alpha</p>' }],
    habits: [{ id: 'h1', name: 'Alpha Morning Run', streak: 4 }],
    goals: [{ id: 'g1', title: 'Alpha Goal', description: 'alpha goal desc', category: 'Career' }],
    tasks: [{ id: 't1', title: 'Alpha Task', description: 'alpha task desc', priority: 'high' }],
    journal: [{ id: 'j1', title: 'Alpha Reflection', content: 'alpha journal reflection', mood: 'good' }],
    events: [{ id: 'e1', title: 'Alpha Event', notes: 'alpha schedule', date: '2026-12-18' }]
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    parseInt,
    isNaN,
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout() {},
    document: doc,
    window: null
  };

  const win = {
    innerWidth: options.innerWidth || 320,
    I18n,
    MobileNav: {
      isMobile() { return win.innerWidth <= 768; }
    },
    MJStorage: {
      getAllItems() { return sampleData; }
    },
    App: {
      getScrollBehavior() { return 'auto'; },
      getActiveSection() { return activeSection; },
      openLayer(id, closeFn) {
        if (!openLayers.find((l) => l.id === id)) openLayers.push({ id, close: closeFn });
      },
      closeLayer(id) {
        const idx = openLayers.findIndex((l) => l.id === id);
        if (idx === -1) return false;
        const [layer] = openLayers.splice(idx, 1);
        if (layer.close) layer.close();
        return true;
      },
      getLayers() { return openLayers.slice(); },
      navigate(sec, opts) {
        activeSection = sec;
        navigationCalls.push({ sec, opts });
      }
    },
    BrainDump: {
      openThoughtModal(id) { modalOpens.push(id); }
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    getComputedStyle(el) {
      return { direction: docRoot.dir === 'rtl' ? 'rtl' : 'ltr' };
    }
  };
  sandbox.window = win;
  sandbox.globalThis = sandbox;
  win.document = doc;

  if (options.withTasks) vm.runInNewContext(readRel('js/tasks.js'), sandbox, { filename: 'js/tasks.js' });
  if (options.withGoals) vm.runInNewContext(readRel('js/goals.js'), sandbox, { filename: 'js/goals.js' });
  if (options.withBrainDump) vm.runInNewContext(readRel('js/braindump.js'), sandbox, { filename: 'js/braindump.js' });
  if (options.withCalendar) vm.runInNewContext(readRel('js/calendar.js'), sandbox, { filename: 'js/calendar.js' });
  vm.runInNewContext(readRel('js/search.js'), sandbox, { filename: 'js/search.js' });
  win.Search.init();

  function flushTimers() {
    while (timers.length > 0) {
      const fn = timers.shift();
      fn();
    }
  }

  return {
    I18n,
    Search: win.Search,
    window: win,
    document: doc,
    overlay,
    searchBtn,
    searchInput,
    searchClose,
    mobileSearchBtn,
    pillsContainer,
    pills,
    searchResults,
    navigationCalls,
    modalOpens,
    flushTimers,
    setDir(dir) {
      docRoot.dir = dir;
      docRoot.setAttribute('dir', dir);
      docBody.dir = dir;
      docBody.setAttribute('dir', dir);
    }
  };
}

describe('U06: Search in touch layout and physical keyboard navigation', () => {
  test('HTML & CSS wrap filter pills without clipping, hide keyboard hint in touch/narrow layouts, add focus rings, and contain zero emojis', () => {
    const html = readRel('index.html');
    const compCss = readRel('css/components.css');
    const mobileCss = readRel('css/mobile.css');

    // No inline overflow-x clipping on search filter container
    assert.ok(
      /<div class="search-filter-pills" id="search-filter-pills" role="tablist" aria-label="Filter search categories" data-i18n-aria-label="search.filter_pills_aria">/.test(html),
      'index.html #search-filter-pills must rely on CSS classes instead of inline overflow-x: auto'
    );
    assert.match(html, /id="search-input"[^>]*aria-label="Search workspace" data-i18n-aria-label="search.input_aria" role="searchbox">/);
    assert.ok(html.includes('margin-inline-end: 0.75rem;'), 'Search input icon must use logical margin-inline-end');
    assert.ok(html.includes('class="search-meta-row"'), 'Semantic search & hint row must use .search-meta-row');
    assert.match(html, /class="search-header-controls">[\s\S]*?id="search-filter-pills"[\s\S]*?class="search-meta-row"/);
    assert.match(mobileCss, /\.search-header-controls\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
    assert.match(mobileCss, /\.search-header\s*>\s*div:first-child\s*\{[^}]*flex:\s*0\s+0\s+auto;/);
    assert.ok(html.includes('id="search-keyboard-hint" class="search-keyboard-hint"'), 'Keyboard hint must expose .search-keyboard-hint hook');

    // components.css: wrap pills, hide hint on touch primary pointers, and provide visible focus outlines
    const compPills = compCss.match(/\.search-filter-pills\s*\{[^}]*\}/);
    assert.ok(compPills && compPills[0].includes('flex-wrap: wrap'), 'css/components.css .search-filter-pills must wrap cleanly');
    assert.ok(
      /@media\s*\(\s*hover:\s*none\s*\),\s*\(\s*pointer:\s*coarse\s*\)\s*\{[\s\S]*?\.search-keyboard-hint\s*\{\s*display:\s*none;\s*\}/m.test(compCss),
      'css/components.css must hide .search-keyboard-hint on touch devices'
    );
    assert.match(compCss, /\.search-input:focus\s*\{[^}]*outline:\s*2px solid var\(--accent-primary\)\s*;/,
      'Search input focus ring must also work when :focus-visible is unavailable');
    assert.ok(compCss.includes('.search-filter-pill:focus-visible'), 'Filter pills must have a visible keyboard focus ring');
    assert.ok(compCss.includes('.search-result-item:focus-visible'), 'Search result items must have a visible keyboard focus ring');

    // mobile.css: full wrapping at <= 768px (covering 320px previews), 44px hit targets, hidden hint, and min-height: 0 scrolling
    const mobPills = mobileCss.match(/\.search-filter-pills\s*\{[^}]*\}/);
    assert.ok(mobPills && mobPills[0].includes('flex-wrap: wrap !important;') && mobPills[0].includes('overflow-x: visible !important;'),
      'css/mobile.css .search-filter-pills must wrap cleanly with visible overflow on narrow screens');
    assert.match(mobPills[0], /gap: 0 !important;/);
    assert.match(mobPills[0], /padding: 4px 0;/);
    assert.doesNotMatch(mobPills[0], /padding-(inline|block)/);
    const pillBox = mobileCss.match(/\.search-filter-pill\s*\{[^}]*\}/)[0];
    for (const rule of ['min-width: 44px;', 'min-height: 44px;', 'margin: 3px;', 'flex: none;', 'max-width: calc(100% - 6px);']) {
      assert.ok(pillBox.includes(rule), rule);
    }
    assert.doesNotMatch(compCss + mobileCss, /\.search-filter-pill::?(before|after)/);
    for (const state of ['focus', 'focus-visible']) {
      const selectors = ['filter-pill', 'close', 'result-item'].map(name => '.search-' + name + ':' + state);
      assert.ok(compCss.includes(selectors.join(',\n') + ' {\n  outline: 2px solid var(--accent-primary);'));
    }
    assert.ok(
      /\.search-keyboard-hint\s*\{\s*display:\s*none\s*!important;\s*\}/m.test(mobileCss),
      'css/mobile.css must hide .search-keyboard-hint in mobile/narrow touch layout'
    );
    const mobResults = mobileCss.match(/\.search-results\s*\{[^}]*\}/);
    assert.ok(mobResults && mobResults[0].includes('min-height: 0;'), 'Mobile .search-results must keep min-height: 0 for flexible scrolling');

    // Verify zero new prefers-reduced-motion blocks and zero emojis
    const reducedCount = [compCss, mobileCss, readRel('css/layout.css'), readRel('css/sections.css'), readRel('css/variables.css')]
      .map((css) => (css.match(/prefers-reduced-motion/g) || []).length)
      .reduce((a, b) => a + b, 0);
    assert.strictEqual(reducedCount, 3, 'CSS must keep exact 3 prefers-reduced-motion blocks');

    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    ['index.html', 'css/components.css', 'css/mobile.css', 'js/search.js', 'sw.js', 'tests/u06-search-touch-layout.test.js'].forEach((file) => {
      assert.strictEqual(emojiRegex.test(readRel(file)), false, `${file} must contain zero emojis`);
    });
  });

  test('Touch user at 320px in English and RTL can reach and select every filter, filter results, and open a result', () => {
    for (const locale of ['en', 'ar']) {
      const h = createSearchHarness({
        locale,
        innerWidth: 320,
        data: {
          braindump: [{ id: 'n1', title: locale === 'ar' ? 'خطة ألفا' : 'Alpha Note', text: 'details' }],
          habits: [{ id: 'h1', name: locale === 'ar' ? 'ألفا جري' : 'Alpha Habit', streak: 3 }],
          goals: [{ id: 'g1', title: locale === 'ar' ? 'ألفا هدف' : 'Alpha Goal', description: 'work', category: 'Project Alpha' }],
          tasks: [{ id: 't1', title: locale === 'ar' ? 'ألفا مهمة' : 'Alpha Task', description: 'urgent', priority: 'high' }],
          journal: [{ id: 'j1', title: locale === 'ar' ? 'ألفا يومية' : 'Alpha Journal', content: 'reflection', mood: 'great' }],
          events: []
        }
      });

      h.mobileSearchBtn.focus();
      h.Search.open();
      h.flushTimers();

      assert.strictEqual(h.overlay.classList.contains('active'), true);
      assert.strictEqual(h.searchInput.placeholder, locale === 'ar' ? 'بحث' : 'Search');

      h.searchInput.value = locale === 'ar' ? 'ألفا' : 'Alpha';
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();

      assert.strictEqual(h.pills.length, 7, 'All 7 filter pills must exist');
      for (const pill of h.pills) {
        pill.dispatchEvent({ type: 'click' });
        assert.strictEqual(pill.classList.contains('active'), true, `${locale}: ${pill.dataset.filter} pill must activate on tap`);
        assert.strictEqual(pill.getAttribute('aria-selected'), 'true', `${locale}: ${pill.dataset.filter} aria-selected must update`);
        h.pills.filter((other) => other !== pill).forEach((other) => {
          assert.strictEqual(other.classList.contains('active'), false);
          assert.strictEqual(other.getAttribute('aria-selected'), 'false');
        });
      }

      // Select Tasks filter and open the resulting item
      const tasksPill = h.pills.find((p) => p.dataset.filter === 'tasks');
      tasksPill.dispatchEvent({ type: 'click' });
      const cards = h.searchResults.querySelectorAll('.search-result-item');
      assert.strictEqual(cards.length, 1, `${locale}: selecting tasks filter must show only the matching task`);

      cards[0].dispatchEvent({ type: 'click' });
      assert.strictEqual(h.overlay.classList.contains('active'), false);
      assert.strictEqual(h.navigationCalls[0].sec, 'tasks');
    }
  });

  test('Keyword search highlights padded literal queries and shows a late match without changing input', () => {
    const phrase = 'Cash + flow';
    const input = '  cash + flow  ';
    const h = createSearchHarness({ data: { braindump: [
      { id: 'n1', title: `${phrase} review`, text: '' },
      { id: 'n2', title: 'Monthly report', text: `${'Earlier context. '.repeat(12)}${phrase} due tomorrow` },
      { id: 'n3', title: 'Cash flow', text: '' }
    ] } });
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = input;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.equal(h.searchInput.value, input);
    assert.equal(h.searchResults.querySelectorAll('.search-result-item').length, 2);
    assert.equal((h.searchResults.innerHTML.match(/>Cash \+ flow<\/mark>/g) || []).length, 2);
    assert.match(h.searchResults.innerHTML, /<\/mark> due tomorrow/);
  });

  test('Keyword Notes decode serialized body text once while checklists stay literal', () => {
    const h = createSearchHarness({ data: { braindump: [
      { id: 'n1', title: 'Accounts', tags: ['project'], text: '<p>Budget&nbsp;R&amp;D needs &lt; 3 &gt; 1 &amp;lt;</p>' },
      { id: 'n2', type: 'checklist', title: 'Checks', text: '[ ] QA &lt;', items: [{ text: 'QA &lt;' }] }
    ] } });
    h.Search.open();
    h.flushTimers();
    const enter = query => {
      h.searchInput.value = query;
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();
      return h.searchResults.innerHTML;
    };
    const rich = enter('Budget R&D');
    assert.equal(h.searchResults.querySelectorAll('.search-result-item').length, 2);
    assert.equal((rich.match(/>Budget R&amp;D<\/mark>/g) || []).length, 2);
    assert.equal((rich.match(/needs &lt; 3 &gt; 1 &amp;lt;/g) || []).length, 2);
    assert.equal(h.Search.search('R&amp;D').counts.all, 0);
    const list = enter('QA &lt;');
    assert.match(list, />QA &amp;lt;<\/mark>/);
    assert.equal(h.Search.search('QA <').counts.all, 0);
  });

  test('Keyword search uses the first matching checklist row, and all rows for a title-only match', () => {
    const h = createSearchHarness({ data: { braindump: [{
      id: 'inventory', type: 'checklist', title: 'Stockroom',
      items: [{ text: 'Count boxes' }, { text: 'Audit INVENTORY' }, { text: 'Audit inventory again' }]
    }] } });
    h.Search.open();
    h.flushTimers();
    const enter = query => {
      h.searchInput.value = query;
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();
      assert.equal(h.searchResults.querySelectorAll('.search-result-item').length, 1);
      return h.searchResults.innerHTML;
    };
    const matchedRow = enter('  audit Inventory  ');
    assert.match(matchedRow, />Audit INVENTORY<\/mark>/);
    assert.doesNotMatch(matchedRow, /Count boxes|again/);
    const matchedTitle = enter('Stockroom');
    assert.match(matchedTitle, />Stockroom<\/mark>/);
    assert.match(matchedTitle, /Count boxes Audit INVENTORY Audit inventory again/);
  });

  test('Plain keyword excerpts keep comparison signs, exact hit text and normalized whitespace', () => {
    const body = 'If stock < 6,\n  reorder for > 3 desks & keep &lt; literal';
    const h = createSearchHarness({ data: {
      tasks: [{ id: 'task', title: 'Task', description: body }],
      journal: [{ id: 'entry', title: 'Journal', content: body }],
      goals: [{ id: 'goal', title: 'Project stock', description: body }],
      events: [{ id: 'event', title: 'Event', notes: body }],
      braindump: [{ id: 'list', type: 'checklist', title: 'Checklist', items: [{ text: body }] }]
    } });
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'reorder';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.equal(h.searchResults.querySelectorAll('.search-result-item').length, 6);
    assert.equal((h.searchResults.innerHTML.match(/If stock &lt; 6, <mark[^>]+>reorder<\/mark> for &gt; 3 desks &amp; keep &amp;lt; literal/g) || []).length, 6);
  });

  test('Calendar keyword lookup matches localized type names and keeps earlier raw matches', () => {
    const types = ['event', 'deadline', 'reminder'];
    const events = types.map(type => ({ id: type, title: 'Record', notes: '', type })).concat([
      { id: 'legacy', title: 'Old item', type: 'Follow-up' }, { id: 'missing', title: 'Only title', notes: 'Signed papers' }
    ]);
    for (const locale of ['en', 'ar']) {
      const h = createSearchHarness({ locale, data: { events } });
      const ids = value => {
        const result = h.Search.search(value);
        return Array.from(result.groups.find(group => group.key === 'events')?.items || [], item => item.id);
      };
      for (const type of types) {
        assert.deepEqual(ids(h.I18n.t(`calendar.type_${type}`)), [type]);
        assert.deepEqual(ids(type), [type]);
      }
      assert.deepEqual(ids('follow-up'), ['legacy']);
      assert.deepEqual(ids('signed papers'), ['missing']);
      assert.deepEqual(ids('calendar.type_'), []);
    }
  });

  test('Journal keyword matching accepts localized and raw moods without changing fallback badges', () => {
    const moods = ['great', 'good', 'okay', 'bad', 'awful'];
    const journal = moods.map(mood => ({ id: mood, title: 'Entry', mood })).concat([
      { id: 'legacy', title: 'Old item', mood: 'Rested' }, { id: 'missing', title: 'Only title' }
    ]);
    for (const locale of ['en', 'ar']) {
      const h = createSearchHarness({ locale, data: { journal } });
      const ids = value => {
        const result = h.Search.search(value);
        return Array.from(result.groups.find(group => group.key === 'journal')?.items || [], item => item.id);
      };
      for (const mood of moods) {
        const label = h.I18n.t(`journal.mood_${mood}`);
        assert.deepEqual(ids(label), [mood]);
        assert.deepEqual(ids(mood), [mood]);
      }
      assert.deepEqual(ids('rested'), ['legacy']);
      assert.deepEqual(ids('only title'), ['missing']);
      h.Search.open();
      h.flushTimers();
      h.searchInput.value = 'only title';
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();
      assert.doesNotMatch(h.searchResults.innerHTML, /search-meta-pill/);
    }
  });

  test('Goal keyword category matches card labels without changing Project eligibility', () => {
    const rows = [
      { id: 'work', title: 'Pack', category: 'Work' }, { id: 'other', title: 'Buy', category: 'Health' },
      { id: 'custom', title: 'File', category: 'Workshop bench' }, { id: 'none', title: 'Post' },
      { id: 'project', title: 'Project archive', category: 'Work' }
    ];
    const ids = (h, value, key) => Array.from(h.Search.search(value).groups.find(group => group.key === key)?.items || [], item => item.id);
    const h = createSearchHarness({ locale: 'ar', data: { goals: rows }, withGoals: true });
    const work = h.window.Goals.getCategoryLabel('Work');
    assert.equal(work, h.I18n.t('categories.work'));
    assert.deepEqual(ids(h, work, 'goals'), ['work', 'project']);
    assert.deepEqual(ids(h, work, 'projects'), ['project']);
    assert.deepEqual(ids(h, 'work', 'projects'), ['project']);
    assert.deepEqual(ids(h, 'work', 'goals'), ['work', 'custom', 'project']);
    assert.deepEqual(ids(h, 'workshop bench', 'goals'), ['custom']);
    assert.deepEqual(ids(h, 'post', 'goals'), ['none']);
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'Pack';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.ok(h.searchResults.innerHTML.includes(`search-wrap-label">${work}</span>`));
  });

  test('Task keyword category matching uses the real card label and keeps raw and custom text', () => {
    const rows = [
      { id: 'work', title: 'Pack', category: ' WoRk ' }, { id: 'health', title: 'Buy', category: 'Health' },
      { id: 'custom', title: 'File', category: 'Workshop bench' }, { id: 'none', title: 'Post' }
    ];
    const ids = (h, value) => Array.from(h.Search.search(value).groups.find(group => group.key === 'tasks')?.items || [], item => item.id);
    const opts = { locale: 'ar', data: { tasks: rows } };
    const h = createSearchHarness({ ...opts, withTasks: true });
    const work = h.window.Tasks.getCategoryLabel(rows[0].category);
    assert.equal(work, h.I18n.t('categories.work'));
    assert.deepEqual(ids(h, work), ['work']);
    assert.deepEqual(ids(h, 'work'), ['work', 'custom']);
    assert.deepEqual(ids(h, 'workshop bench'), ['custom']);
    assert.deepEqual(ids(h, h.I18n.t('categories.health')), ['health']);
    assert.deepEqual(ids(h, 'post'), ['none']);
    assert.deepEqual(ids(createSearchHarness(opts), 'work'), ['work', 'custom']);
  });

  test('Task keyword matching uses current localized priority labels and keeps raw keys', () => {
    const rows = [{ id: 'h', title: 'Pack', priority: 'high' }, { id: 'l', title: 'Sell', priority: 'low' },
      { id: 'm', title: 'Post', priority: 'medium' }, { id: 'legacy', title: 'Draft', priority: 'urgent' },
      { id: 'none', title: 'File' }];
    for (const locale of ['en', 'ar']) {
      const h = createSearchHarness({ locale, data: { tasks: rows } });
      const ids = value => {
        const result = h.Search.search(value);
        return Array.from(result.groups.find(group => group.key === 'tasks')?.items || [], item => item.id);
      };
      for (const [priority, id] of [['high', 'h'], ['low', 'l'], ['medium', 'm']]) {
        const label = h.I18n.t(`tasks.priority_${priority}`);
        assert.deepEqual(ids(label), [id]);
        assert.deepEqual(ids(priority), [id]);
      }
      assert.deepEqual(ids('urgent'), ['legacy']);
      assert.deepEqual(ids(h.I18n.t('search.task')), []);
      assert.deepEqual(ids(locale === 'ar' ? 'High Priority' : 'أولوية مرتفعة'), []);
    }
  });

  test('Journal search activation reveals the exact entry after section navigation', () => {
    const h = createSearchHarness({ data: { journal: [
      { id: 'older', title: 'The same title', content: 'Return the library books' },
      { id: 'newer', title: 'The same title', content: 'Sort the desk' }
    ] } });
    const calls = [];
    h.window.Journal = { revealEntry(id) { calls.push([h.window.App.getActiveSection(), id]); } };
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'library';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const card = h.searchResults.querySelectorAll('.search-result-item')[0];
    card.dispatchEvent({ type: 'click' });
    assert.deepEqual(calls, [['journal', 'older']]);
    assert.equal(h.navigationCalls.length, 1);
    assert.equal(h.navigationCalls[0].opts.replaceHistory, true);
  });

  test('Calendar keyword activation hands off the exact saved date after navigating', () => {
    const h = createSearchHarness({ data: { events: [
      { id: 'meeting', title: 'Library review', notes: '', date: '2027-03-14' }
    ] } });
    const selections = [];
    h.window.Calendar = {
      showEventDate(date) { selections.push([h.window.App.getActiveSection(), date]); },
      revealKeywordEvent(id, restore) { selections.push([h.window.App.getActiveSection(), id, restore]); }
    };
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'Library';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const card = h.searchResults.querySelectorAll('.search-result-item')[0];
    card.dispatchEvent({ type: 'click' });
    assert.deepEqual(selections, [['calendar', '2027-03-14'], ['calendar', 'meeting', false]]);
    assert.equal(h.navigationCalls.length, 1);
    assert.equal(h.navigationCalls[0].sec, 'calendar');
    assert.equal(h.navigationCalls[0].opts.replaceHistory, true);
  });

  test('Goal keyword cards show the first matching detail without changing title and category fallbacks', () => {
    const h = createSearchHarness({ data: { goals: [
      { id: 'goal', title: 'Archive plan', category: 'Records', description: 'Sort the box',
        pitfalls: 'Avoid moisture by the box', milestones: [
          { text: 'Scan < receipts' }, { text: 'Scan folders' }, { title: 'Store digitized copies' }
        ] }
    ] } });
    h.Search.open();
    h.flushTimers();
    function query(value) {
      h.searchInput.value = value;
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();
      return h.searchResults.innerHTML;
    }
    assert.match(query('  MOISTURE  '), /Avoid <mark[^>]*>moisture<\/mark> by the box/);
    const milestone = query('scan');
    assert.match(milestone, /<mark[^>]*>Scan<\/mark> &lt; receipts/);
    assert.doesNotMatch(milestone, /Scan folders/);
    assert.match(query('digitized'), /Store <mark[^>]*>digitized<\/mark> copies/);
    assert.match(query('box'), /Sort the <mark[^>]*>box<\/mark>/);
    assert.match(query('Archive'), /Sort the box/);
    assert.match(query('Records'), /Sort the box/);
  });

  test('Rich keyword Note text keeps inline words together and structural boundaries separate', () => {
    const h = createSearchHarness({ data: { braindump: [
      { id: 'note', type: 'note', title: 'Accounts', tags: ['project'],
        text: '<p>in<strong>ven</strong><span style="color: red">t</span>ory</p><p>Daily <em>report</em><br>March</p><ul><li>first</li><li>second</li></ul>' },
      { id: 'legacy', title: 'Legacy', text: '<p>inven<a title="2 > 1">tory</a> summary</p>' }
    ] } });
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'inventory';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const html = h.searchResults.innerHTML;
    assert.equal(h.searchResults.querySelectorAll('.search-result-item').length, 3);
    assert.equal((html.match(/>inventory<\/mark>/g) || []).length, 3);
    assert.equal((html.match(/<\/mark> Daily report March first second/g) || []).length, 2);
    assert.match(html, /<\/mark> summary/);
    assert.equal(h.Search.search('oryDaily').counts.all, 0);
    assert.equal(h.Search.search('firstsecond').counts.all, 0);
  });

  test('Snippet clipping preserves an emoji at each cut without changing ordinary limits', () => {
    const box = '\uD83D\uDCE6';
    const prefix = 'A'.repeat(129);
    const beforeTerm = 'L'.repeat(44);
    const afterTerm = 'R'.repeat(94);
    const h = createSearchHarness({ data: { tasks: [
      { id: 'tail', title: 'Tail', description: prefix + box + 'end' },
      { id: 'exact', title: 'Exact', description: prefix + box },
      { id: 'ordinary', title: 'Ordinary', description: prefix + 'BCD' },
      { id: 'middle', title: 'Middle', description: `earlier${box}${beforeTerm}findme${afterTerm}${box}later` }
    ] } });
    h.Search.open();
    h.flushTimers();
    const snippet = query => {
      h.searchInput.value = query;
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();
      return h.searchResults.innerHTML.match(/class="search-result-snippet"[^>]*>(.*?)<\/div>/s)[1];
    };
    assert.equal(snippet('Tail'), prefix + box + '...');
    assert.equal(snippet('Exact'), prefix + box);
    assert.equal(snippet('Ordinary'), prefix + 'B...');
    assert.equal(snippet('findme').replace(/<mark[^>]*>|<\/mark>/g, ''), `... ${box}${beforeTerm}findme${afterTerm}${box} ...`);
  });

  test('Semantic result activation keeps provider type, with field inference only as fallback', async () => {
    const cases = [
      [{ type: 'goal', rawItem: { id: 'goal', title: 'Goal', description: 'Goal body' } }, 'goals'],
      [{ type: 'task', rawItem: { id: 'task', title: 'Task', description: 'Task body' } }, 'tasks'],
      [{ type: 'journal', rawItem: { id: 'entry', title: 'Entry', content: 'Journal body' } }, 'journal'],
      [{ type: 'braindump', rawItem: { id: 'note', title: 'Note', text: 'Note body' } }, 'braindump'],
      [{ rawItem: { id: 'fallback', title: 'Untyped note', text: 'Note body' } }, 'braindump']
    ];
    for (const [entry, destination] of cases) {
      const h = createSearchHarness();
      h.window.AISearch = { isReady: true, search: async () => [entry] };
      h.Search.open();
      h.flushTimers();
      h.document.getElementById('ai-search-toggle').checked = true;
      h.searchInput.value = 'semantic query';
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();
      await new Promise(resolve => setImmediate(resolve));
      const cards = h.searchResults.querySelectorAll('.search-result-item');
      assert.equal(cards.length, 1);
      cards[0].dispatchEvent({ type: 'click' });
      h.flushTimers();
      assert.equal(h.navigationCalls[0].sec, destination);
      assert.equal(h.navigationCalls[0].opts.replaceHistory, true);
      assert.equal(h.overlay.classList.contains('active'), false);
      assert.deepEqual(h.modalOpens, destination === 'braindump' ? [entry.rawItem.id] : []);
    }
  });

  test('Failed semantic search falls back only for the current request', async () => {
    const h = createSearchHarness();
    const pending = [];
    h.window.AISearch = { isReady: true, search: query => new Promise((resolve, reject) => {
      pending.push({ query, resolve, reject });
    }) };
    const settled = () => new Promise(resolve => setImmediate(resolve));
    const enter = query => {
      h.searchInput.value = query;
      h.searchInput.dispatchEvent({ type: 'input' });
      h.flushTimers();
    };
    h.Search.open();
    h.flushTimers();
    h.document.getElementById('ai-search-toggle').checked = true;
    enter('Alpha');
    pending[0].reject(new Error('test inference failure'));
    await settled();
    assert.ok(h.searchResults.querySelectorAll('.search-result-item').length > 0);
    assert.match(h.searchResults.innerHTML, /<mark[^>]+>Alpha<\/mark>/);
    assert.doesNotMatch(h.searchResults.innerHTML, /loader-2/);

    enter('Old query');
    enter('New query');
    pending[2].resolve([{ type: 'task', rawItem: { id: 'semantic', title: 'New semantic result' } }]);
    await settled();
    const newest = h.searchResults.innerHTML;
    assert.match(newest, /New semantic result/);
    pending[1].reject(new Error('obsolete query'));
    await settled();
    assert.equal(h.searchResults.innerHTML, newest);

    enter('Changed filter');
    h.Search.setFilter('braindump');
    pending[4].resolve([{ type: 'braindump', rawItem: { id: 'note', title: 'New filter result' } }]);
    await settled();
    const latestFilter = h.searchResults.innerHTML;
    assert.match(latestFilter, /New filter result/);
    pending[3].reject(new Error('obsolete filter'));
    await settled();
    assert.equal(h.searchResults.innerHTML, latestFilter);

    enter('Then close');
    h.Search.close();
    h.Search.open();
    h.flushTimers();
    const reopened = h.searchResults.innerHTML;
    pending[5].reject(new Error('obsolete overlay'));
    await settled();
    assert.equal(h.searchResults.innerHTML, reopened);
  });

  test('Focused Search openers ignore held Enter after Close returns focus', () => {
    const h = createSearchHarness({ innerWidth: 320 });
    for (const opener of [h.searchBtn, h.mobileSearchBtn]) {
      const send = (key, options) => opener.dispatchEvent({ type: 'keydown', key, ...options });
      opener.focus();
      opener.dispatchEvent({ type: 'click' });
      assert.equal(h.document.activeElement, h.searchInput, 'Search must receive the first key before timers run');
      h.flushTimers();
      h.searchClose.focus();
      h.searchClose.dispatchEvent({ type: 'click' });
      h.flushTimers();
      assert.equal(h.overlay.classList.contains('active'), false);
      assert.equal(h.document.activeElement, opener);
      assert.equal(send('Enter', { repeat: true }).defaultPrevented, true);
      assert.equal(send('Enter').defaultPrevented, false);
      assert.equal(send(' ', { repeat: true }).defaultPrevented, false);
      assert.equal(send('Enter', { repeat: true, isComposing: true }).defaultPrevented, false);
      assert.equal(send('Enter', { repeat: true, keyCode: 229 }).defaultPrevented, false);
      h.searchInput.focus();
      assert.equal(send('Enter', { repeat: true }).defaultPrevented, false);
    }
  });

  test('Search shortcut preserves another layer, current Search text, and previously handled keys', () => {
    const h = createSearchHarness({ locale: 'en', innerWidth: 320 });
    const app = h.window.App;
    h.searchBtn.focus();
    h.document.dispatchKeydown({ key: 'k', ctrlKey: true, defaultPrevented: true });
    h.flushTimers();
    assert.equal(h.overlay.classList.contains('active'), false);
    for (const id of ['modal-settings', 'quick-capture', 'themed-select']) {
      app.openLayer(id, () => {});
      const ignored = h.document.dispatchKeydown({ key: 'k', ctrlKey: true });
      h.flushTimers();
      assert.equal(ignored.defaultPrevented, true);
      assert.equal(h.overlay.classList.contains('active'), false);
      assert.equal(h.document.activeElement, h.searchBtn);
      assert.equal(app.getLayers().length, 1);
      app.closeLayer(id);
    }
    app.openLayer('drawer', () => {});
    h.document.dispatchKeydown({ key: 'k', metaKey: true });
    assert.equal(h.document.activeElement, h.searchInput, 'Search must receive the first key before timers run');
    h.flushTimers();
    assert.equal(h.document.activeElement, h.searchInput);
    h.searchInput.value = 'Keep this';
    h.document.dispatchKeydown({ key: 'K', ctrlKey: true });
    h.flushTimers();
    assert.equal(h.searchInput.value, 'Keep this');
    assert.equal(app.getLayers().filter(layer => layer.id === 'search').length, 1);
  });

  test('Document Search commands ignore composing or already-handled keys', () => {
    const h = createSearchHarness();
    const shortcuts = [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }];
    h.searchBtn.focus();
    for (const flags of shortcuts) {
      assert.equal(h.document.dispatchKeydown({ key: 'k', ctrlKey: true, ...flags }).defaultPrevented, !!flags.defaultPrevented);
      assert.equal(h.overlay.classList.contains('active'), false);
    }
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'Alpha';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const cards = h.searchResults.querySelectorAll('.search-result-item');
    assert.ok(cards.length > 1);
    for (const flags of shortcuts) {
      assert.equal(h.document.dispatchKeydown({ key: 'ArrowDown', ...flags }).defaultPrevented, !!flags.defaultPrevented);
      assert.ok(cards.every(card => !card.classList.contains('keyboard-selected')));
    }
    h.document.dispatchKeydown({ key: 'ArrowDown' });
    for (const flags of shortcuts) {
      for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape']) {
        assert.equal(h.document.dispatchKeydown({ key, ...flags }).defaultPrevented, !!flags.defaultPrevented);
        assert.equal(cards[0].classList.contains('keyboard-selected'), true);
        assert.equal(h.overlay.classList.contains('active'), true);
        assert.equal(h.document.activeElement, h.searchInput);
        assert.equal(h.navigationCalls.length, 0);
      }
    }
    h.document.dispatchKeydown({ key: 'Escape' });
    assert.equal(h.overlay.classList.contains('active'), false);
    assert.equal(h.document.activeElement, h.searchBtn);
  });

  test('Physical keyboard navigation supports Ctrl+K, LTR & RTL arrow/Home/End filter navigation, Enter on filters/results, and Escape focus restore', () => {
    const h = createSearchHarness({ locale: 'en', innerWidth: 320 });

    // 1. Open via Ctrl+K shortcut even at 320px
    h.searchBtn.focus();
    const openEvt = h.document.dispatchKeydown({ key: 'k', ctrlKey: true });
    assert.strictEqual(openEvt.defaultPrevented, true);
    h.flushTimers();
    assert.strictEqual(h.overlay.classList.contains('active'), true);
    assert.strictEqual(h.document.activeElement, h.searchInput);

    h.searchInput.value = 'Alpha';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();

    // 2. Navigate filters in LTR with ArrowRight / ArrowLeft / End / Home
    h.pills[0].focus();
    h.document.dispatchKeydown({ key: 'ArrowRight' });
    assert.strictEqual(h.document.activeElement, h.pills[1]);
    assert.strictEqual(h.pills[1].getAttribute('aria-selected'), 'true');
    assert.strictEqual(h.searchResults.querySelectorAll('.search-result-item').length, 1, 'Notes filter must render 1 note');

    h.document.dispatchKeydown({ key: 'End' });
    assert.strictEqual(h.document.activeElement, h.pills[6]);
    assert.strictEqual(h.pills[6].dataset.filter, 'journal');

    h.document.dispatchKeydown({ key: 'Home' });
    assert.strictEqual(h.document.activeElement, h.pills[0]);
    assert.strictEqual(h.pills[0].dataset.filter, 'all');

    // 3. Switch to RTL (Arabic direction) and verify ArrowLeft advances and ArrowRight moves back
    h.setDir('rtl');
    h.pills[0].focus();
    h.document.dispatchKeydown({ key: 'ArrowLeft' });
    assert.strictEqual(h.document.activeElement, h.pills[1], 'In RTL, ArrowLeft moves to next filter pill');
    h.document.dispatchKeydown({ key: 'ArrowRight' });
    assert.strictEqual(h.document.activeElement, h.pills[0], 'In RTL, ArrowRight returns to previous filter pill');
    h.setDir('ltr');

    // 4. ArrowDown from input + Enter opens highlighted result and avoids yanking focus back to #search-btn
    h.searchInput.focus();
    h.document.dispatchKeydown({ key: 'ArrowDown' });
    assert.strictEqual(h.document.activeElement, h.searchInput);
    const cards = h.searchResults.querySelectorAll('.search-result-item');
    assert.strictEqual(cards[0].classList.contains('keyboard-selected'), true);
    assert.strictEqual(cards[0].getAttribute('tabindex'), '0');
    assert.strictEqual(cards[0].getAttribute('role'), 'button');

    // Moving focus to a filter pill and pressing Enter must NOT open the stale result
    h.pills[4].focus();
    assert.equal(h.document.dispatchKeydown({ key: 'Enter' }).defaultPrevented, false);
    assert.strictEqual(cards[0].classList.contains('keyboard-selected'), false);
    assert.strictEqual(h.navigationCalls.length, 0, 'Enter on a focused filter pill must not activate a search result');

    // ArrowDown while on a filter pill moves highlight and focus to the first result card, so Enter opens it
    h.document.dispatchKeydown({ key: 'ArrowDown' });
    const filteredCards = h.searchResults.querySelectorAll('.search-result-item');
    assert.strictEqual(h.document.activeElement, filteredCards[0]);
    h.document.dispatchKeydown({ key: 'Enter' });
    assert.strictEqual(h.overlay.classList.contains('active'), false);
    assert.strictEqual(h.navigationCalls.length, 1);
    assert.notStrictEqual(h.document.activeElement, h.searchBtn, 'Opening a result must not restore focus back to search trigger button');

    // 5. Clearing input resets stale pill counts, and Escape restores focus to trigger button
    h.searchBtn.focus();
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'Alpha';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.ok(h.pills[0].innerHTML.includes('pill-count'));

    h.searchInput.value = '';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.strictEqual(h.pills[0].textContent, 'All', 'Clearing query must clear stale counts on filter pills');
    assert.strictEqual(h.pills[0].innerHTML.includes('pill-count'), false, 'Clearing query must remove pill-count badge markup');

    h.document.dispatchKeydown({ key: 'Escape' });
    assert.strictEqual(h.overlay.classList.contains('active'), false);
    assert.strictEqual(h.document.activeElement, h.searchBtn, 'Escape must restore focus to prior trigger button');
  });

  test('Tab focus reanchors arrows and Enter opens the focused result once', () => {
    const h = createSearchHarness();
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'Alpha';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const cards = h.searchResults.querySelectorAll('.search-result-item');
    h.document.dispatchKeydown({ key: 'ArrowDown' });
    cards[2].focus();
    assert.equal(cards[0].classList.contains('keyboard-selected'), false);
    assert.equal(cards[2].classList.contains('keyboard-selected'), true);
    h.document.dispatchKeydown({ key: 'ArrowUp' });
    assert.equal(h.document.activeElement, cards[1]);
    h.document.dispatchKeydown({ key: 'Enter' });
    assert.equal(h.navigationCalls.length, 1);
    assert.equal(h.navigationCalls[0].sec, 'progress');
  });

  test('Input arrows retain typing focus and Enter routes to the highlighted item', () => {
    const h = createSearchHarness();
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'Alpha';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp']) {
      h.document.dispatchKeydown({ key });
      assert.equal(h.document.activeElement, h.searchInput);
    }
    assert.equal(h.document.dispatchKeydown({ key: 'Enter' }).defaultPrevented, true);
    assert.equal(h.navigationCalls.length, 1);
    assert.equal(h.navigationCalls[0].sec, 'progress');
  });

  test('Localized model startup stays visible until ready or failed', () => {
    for (const locale of ['en', 'ar']) {
      for (const end of ['ready', 'failed']) {
        const h = createSearchHarness({ locale });
        const status = h.document.getElementById('ai-search-status');
        const toggle = h.document.getElementById('ai-search-toggle');
        let report;
        h.window.AISearch = { initModel(progress, callback) { report = callback; } };
        toggle.checked = true;
        toggle.dispatchEvent({ type: 'change' });
        const started = h.I18n.t('search.ai_model_downloading');
        report(started);
        h.flushTimers();
        assert.equal(status.textContent, started);
        assert.equal(status.style.display, 'inline');
        const message = h.I18n.t('search.ai_model_' + end);
        report(message);
        assert.equal(status.textContent, message);
        h.flushTimers();
        assert.equal(status.style.display, 'none');
      }
    }
  });

  test('Service worker CACHE_NAME is bumped to my-journey-v603', () => {
    const sw = readRel('sw.js');
    assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v603';"));
  });
});

test('Project keyword search keeps finding goals and tagged notes without optional metadata', () => {
  const { Search, I18n } = createSearchHarness({ data: {
    goals: [
      { id: 'g1', title: 'Weekend Project Plan', category: '' },
      { id: 'g2', title: 'Weekend Project with Category', category: 'Work' },
      { id: 'g3', title: 'Weekend Ordinary Goal', category: '' }
    ],
    braindump: [
      { id: 'n1', title: 'Weekend design', tags: ['project'], folder: '' },
      { id: 'n2', title: 'Weekend designs in a folder', folder: 'Projects' },
      { id: 'n3', title: 'Weekend Ordinary Note', tags: [], folder: '' }
    ]
  } });
  const result = Search.search('Weekend');
  const projects = result.groups.find(group => group.key === 'projects').items;
  assert.deepEqual(Array.from(projects, ({ id, projectSource, displayCategory }) => [id, projectSource, displayCategory]), [
    ['g1', 'goal', I18n.t('search.project')],
    ['g2', 'goal', 'Work'],
    ['n1', 'note', I18n.t('search.filter_projects')],
    ['n2', 'note', 'Projects']
  ]);
  assert.equal(result.counts.goals, 3);
  assert.equal(result.counts.braindump, 3);
  assert.equal(result.counts.projects, 4);
});


test('Project keyword Goal results use the localized Goal category and preserve exact source semantics', () => {
  const { Search, I18n } = createSearchHarness({ locale: 'ar', withGoals: true, data: {
    goals: [
      { id: 'g1', title: 'Trail map', category: 'Projects' },
      { id: 'g2', title: 'Trail project outline' },
      { id: 'g3', title: 'Trail project review', category: 'Field team' },
      { id: 'g4', title: 'Trail routine', category: 'Work' }
    ],
    braindump: [{ id: 'n1', title: 'Trail sketch', folder: 'Projects' }]
  } });
  const label = I18n.t('categories.projects');
  assert.notEqual(label, 'Projects');
  const pairs = query => Array.from(Search.search(query).groups.find(group => group.key === 'projects')?.items || [],
    item => [item.id, item.projectSource, item.displayCategory]);
  assert.deepEqual(pairs(label), [['g1', 'goal', label]]);
  assert.deepEqual(pairs('Projects'), [['g1', 'goal', label]]);
  assert.deepEqual(pairs('Trail'), [
    ['g1', 'goal', label], ['g2', 'goal', I18n.t('search.project')],
    ['g3', 'goal', 'Field team'], ['n1', 'note', 'Projects']
  ]);
  assert.deepEqual(pairs(I18n.t('categories.work')), []);
});


test('Notes keyword search uses the real editor folder label without losing raw or custom matching', () => {
  const rows = [
    { id: 'note', title: 'Arrival map', folder: 'Personal', type: 'note' },
    { id: 'check', title: 'Supply chart', folder: 'Personal', type: 'checklist', items: [{ text: 'refill bottles' }] },
    { id: 'custom', title: 'Rooms', folder: '<Field notes>', type: 'note' },
    { id: 'none', title: 'Sketch pad', type: 'note' }
  ];
  const h = createSearchHarness({ locale: 'ar', withBrainDump: true, data: { braindump: rows } });
  const ids = query => Array.from(h.Search.search(query).groups.find(group => group.key === 'braindump')?.items || [], item => item.id);
  const label = h.window.BrainDump.getFolderLabel('Personal');
  assert.equal(label, h.I18n.t('folders.sug_personal'));
  assert.notEqual(label, 'Personal');
  assert.deepEqual(ids(label), ['note', 'check']);
  assert.deepEqual(ids('personal'), ['note', 'check']);
  assert.deepEqual(ids('refill bottles'), ['check']);
  assert.deepEqual(ids('field notes'), ['custom']);
  assert.deepEqual(ids('Sketch pad'), ['none']);
  h.Search.open();
  h.flushTimers();
  function render(query) {
    h.searchInput.value = query;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    return h.searchResults.innerHTML;
  }
  assert.ok(render('Arrival map').includes(`search-wrap-label">${label}</span>`));
  assert.match(render('Rooms'), /search-wrap-label">&lt;Field notes&gt;<\/span>/);
  assert.doesNotMatch(render('Sketch pad'), /search-wrap-pill/);
});


test('Project keyword Note badges use the editor folder label without changing what matches', () => {
  const { Search, I18n, window } = createSearchHarness({ locale: 'ar', withBrainDump: true, data: {
    braindump: [
      { id: 'localized', title: 'Trail sketch', text: 'Spare map', folder: 'Projects' },
      { id: 'custom', title: 'Trail inventory', folder: 'Field projects' },
      { id: 'fallback', title: 'Trail notes', tags: ['project'] },
      { id: 'ordinary', title: 'Trail schedule', folder: 'Personal' }
    ]
  } });
  const pairs = query => Array.from(Search.search(query).groups.find(group => group.key === 'projects')?.items || [],
    item => [item.id, item.projectSource, item.displayCategory]);
  const label = window.BrainDump.getFolderLabel('Projects');
  assert.equal(label, I18n.t('folders.sug_projects'));
  assert.notEqual(label, 'Projects');
  assert.deepEqual(pairs('Trail'), [
    ['localized', 'note', label], ['custom', 'note', 'Field projects'],
    ['fallback', 'note', I18n.t('search.filter_projects')]
  ]);
  assert.deepEqual(pairs('spare map'), [['localized', 'note', label]]);
  assert.deepEqual(pairs(label), []);
  assert.deepEqual(pairs('Projects'), []);
});


test('Calendar keyword date badges format the same local day as Calendar and retain safe fallbacks', () => {
  const rows = [
    { id: 'local', title: 'Civil meeting', date: '2027-03-14' },
    { id: 'legacy', title: 'Timed meeting', date: '2027-03-14T02:00:00Z' },
    { id: 'invalid', title: 'Invalid meeting', date: '2027-02-30' },
    { id: 'literal', title: 'Imported meeting', date: '<date>' },
    { id: 'missing', title: 'Undated meeting' }
  ];
  const h = createSearchHarness({ locale: 'ar', withCalendar: true, data: { events: rows } });
  const localLabel = h.I18n.formatDate(new Date(2027, 2, 14));
  const timedLabel = h.I18n.formatDate(new Date(rows[1].date));
  assert.notEqual(localLabel, rows[0].date);
  assert.equal(h.window.Calendar.getDateLabel(rows[0].date), localLabel);
  assert.equal(h.window.Calendar.getDateLabel(rows[1].date), timedLabel);
  h.Search.open();
  h.flushTimers();
  function render(query) {
    h.searchInput.value = query;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    return h.searchResults.innerHTML;
  }
  assert.ok(render('Civil meeting').includes(`class="search-meta-pill" dir="auto">${localLabel}</span>`));
  assert.ok(render('Timed meeting').includes(`class="search-meta-pill" dir="auto">${timedLabel}</span>`));
  assert.match(render('Invalid meeting'), /2027-02-30/);
  assert.match(render('Imported meeting'), /&lt;date&gt;/);
  assert.doesNotMatch(render('Undated meeting'), /search-meta-pill/);
  assert.equal(h.Search.search(localLabel).counts.events, 0);
  assert.equal(rows[0].date, '2027-03-14');
  delete h.window.Calendar;
  assert.match(render('Civil meeting'), /2027-03-14/);
});


test('Project checklist excerpts use the first matching row while preserving legacy and non-checklist previews', () => {
  const h = createSearchHarness({ data: { braindump: [
    { id: 'inventory', type: 'checklist', title: 'Stockroom', folder: 'Projects',
      text: '[ ] Count boxes [ ] Audit INVENTORY [ ] Audit inventory again',
      items: [{ text: 'Count boxes' }, { text: 'Audit INVENTORY' }, { text: 'Audit inventory again' }] },
    { id: 'empty', type: 'checklist', title: 'Legacy list', folder: 'Projects', text: 'Legacy preview', items: [] },
    { id: 'ordinary', type: 'note', title: 'Budget plan', folder: 'Projects', text: 'Plain budget preview' }
  ] } });
  h.Search.open();
  h.flushTimers();
  function render(query) {
    h.searchInput.value = query;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.equal(h.searchResults.querySelectorAll('.search-result-item').length, 2);
    return h.searchResults.innerHTML;
  }
  const row = render('  audit Inventory  ');
  assert.equal((row.match(/>Audit INVENTORY<\/mark>/g) || []).length, 2);
  assert.doesNotMatch(row, /Count boxes|inventory again|\[ \]/);
  const title = render('Stockroom');
  assert.equal((title.match(/Count boxes Audit INVENTORY Audit inventory again/g) || []).length, 2);
  assert.equal((render('Legacy list').match(/Legacy preview/g) || []).length, 2);
  assert.equal((render('Budget plan').match(/Plain budget preview/g) || []).length, 2);
});


test('The Projects filter finds and previews details only for Goals that are already eligible', () => {
  const h = createSearchHarness({ data: { goals: [
    { id: 'goal', title: 'Archive plan', description: 'Sort the box',
      pitfalls: 'Avoid moisture by the box', milestones: [
        { text: 'Scan < receipts' }, { text: 'Scan folders' }, { title: 'Store digitized copies' }
      ] },
    { id: 'ordinary', title: 'File receipts', milestones: [{ text: 'Scan later' }] }
  ], braindump: [{ id: 'note', title: 'Supply note', folder: 'Projects', text: 'Ordinary note preview' }] } });
  const ids = (query, key) => Array.from(h.Search.search(query).groups.find(g => g.key === key)?.items || [], i => i.id);
  assert.deepEqual(ids('scan', 'goals'), ['goal', 'ordinary']);
  assert.deepEqual(ids('scan', 'projects'), ['goal']);
  assert.deepEqual(ids('moisture', 'projects'), ['goal']);
  assert.deepEqual(ids('digitized', 'projects'), ['goal']);
  assert.deepEqual(ids('Ordinary note preview', 'projects'), ['note']);
  h.Search.open();
  h.flushTimers();
  function render(query) {
    h.searchInput.value = query;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    return h.searchResults.innerHTML;
  }
  assert.equal((render('  MOISTURE  ').match(/Avoid <mark[^>]*>moisture<\/mark> by the box/g) || []).length, 2);
  const scan = render('scan');
  assert.equal((scan.match(/<mark[^>]*>Scan<\/mark> &lt; receipts/g) || []).length, 2);
  assert.doesNotMatch(scan, /Scan folders/);
  assert.equal((render('digitized').match(/Store <mark[^>]*>digitized<\/mark> copies/g) || []).length, 2);
  assert.equal((render('Archive').match(/Sort the box/g) || []).length, 2);
  assert.equal((render('box').match(/Sort the <mark[^>]*>box<\/mark>/g) || []).length, 2);
});


test('Keyword Goals and goal-backed Project activation pass only the exact Goal ID after navigation', () => {
  for (const [resultIndex, same] of [[0, false], [1, false], [0, true], [1, true]]) {
    const h = createSearchHarness({ data: {
      goals: [{ id: 'exact', title: 'Project compass', status: 'completed' }],
      braindump: [{ id: 'irrelevant', title: 'Unrelated', folder: 'Projects' }]
    } });
    const calls = [];
    h.window.Goals = { revealKeywordGoal(id, restore) { calls.push([id, h.window.App.getActiveSection(), restore]); } };
    if (same) {
      h.window.App.navigate('goals');
      h.window.history = { state: { mj: 'layer', id: 'search' } };
    }
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'compass';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const cards = h.searchResults.querySelectorAll('.search-result-item');
    assert.equal(cards.length, 2);
    cards[resultIndex].dispatchEvent({ type: 'click' });
    assert.deepEqual(calls, [['exact', 'goals', same]]);
    assert.equal(h.navigationCalls.length, same ? 2 : 1);
  }
});

test('Keyword Task activation forwards the exact ID after ordinary navigation', () => {
  const h = createSearchHarness({ data: { tasks: [
    { id: 'exact-task', title: 'Confirm after lunch', status: 'done' },
    { id: 'other-task', title: 'Start before lunch', status: 'todo' }
  ] } });
  const calls = [];
  h.window.Tasks = { revealKeywordTask(id) { calls.push([id, h.window.App.getActiveSection()]); } };
  h.Search.open();
  h.flushTimers();
  h.searchInput.value = 'confirm after';
  h.searchInput.dispatchEvent({ type: 'input' });
  h.flushTimers();
  const cards = h.searchResults.querySelectorAll('.search-result-item');
  assert.equal(cards.length, 1);
  cards[0].dispatchEvent({ type: 'click' });
  assert.deepEqual(calls, [['exact-task', 'tasks']]);
  assert.equal(h.navigationCalls.length, 1);
});

test('Keyword Habit activation forwards the exact ID and whether Search closes on Progress', () => {
  for (const same of [false, true]) {
    const h = createSearchHarness({ data: { habits: [
      { id: 'inventory', name: 'Check inventory' }, { id: 'other-habit', name: 'Read a chapter' }
    ] } });
    const calls = [];
    h.window.Progress = { revealKeywordHabit(id, restore) { calls.push([id, h.window.App.getActiveSection(), restore]); } };
    if (same) {
      h.window.App.navigate('progress');
      h.window.history = { state: { mj: 'layer', id: 'search' } };
    }
    h.Search.open();
    h.flushTimers();
    h.searchInput.value = 'inventory';
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const cards = h.searchResults.querySelectorAll('.search-result-item');
    assert.equal(cards.length, 1);
    cards[0].dispatchEvent({ type: 'click' });
    assert.deepEqual(calls, [['inventory', 'progress', same]]);
    assert.equal(h.navigationCalls.length, same ? 2 : 1);
  }
});

test('keyword Search ignores unsupported optional Goal fields while keeping valid labels and records intact', () => {
  const goals = [
    { id: 'legacy', title: 'Inventory review', category: 'Work', description: 42, pitfalls: ['Ignored object text'], milestones: { text: 'Ignored milestone container' } },
    { id: 'visible', title: 'Library Project', category: 'Projects', pitfalls: 'Avoid moisture', milestones: [null, { text: 42, title: 'Box archive' }, { text: 'Sort labels' }] }
  ];
  const before = JSON.stringify(goals);
  const h = createSearchHarness({ data: { goals } });
  const ids = (query, key) => Array.from(h.Search.search(query).groups.find(group => group.key === key)?.items || [], item => item.id);
  const render = query => {
    h.searchInput.value = query;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    return h.searchResults.innerHTML;
  };
  for (const key of ['goals', 'projects']) {
    assert.deepEqual(ids('moisture', key), ['visible']);
    assert.deepEqual(ids('box archive', key), ['visible']);
    assert.deepEqual(ids('sort labels', key), ['visible']);
    assert.deepEqual(ids('ignored', key), []);
  }
  assert.deepEqual(ids('inventory review', 'goals'), ['legacy']);
  assert.deepEqual(ids('inventory review', 'projects'), []);
  h.Search.open();
  h.flushTimers();
  assert.equal((render('box archive').match(/>Box archive<\/mark>/g) || []).length, 2);
  assert.doesNotMatch(render('inventory review'), /search-result-snippet|Ignored object text/);
  assert.equal(JSON.stringify(goals), before);
});

test('Journal keyword previews show the first matching tag only when title and body do not match', () => {
  const entries = [{ id: 'entry', title: 'Evening reflection', content: 'Return books to the shelf',
    mood: 'great', tags: ['Unrelated', 'Inventory <new>', 'Inventory again', 'books', 'reflection'] }];
  const h = createSearchHarness({ data: { journal: entries } });
  h.Search.open();
  h.flushTimers();
  const render = query => {
    h.searchInput.value = query;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.equal(h.searchResults.querySelectorAll('.search-result-item').length, 1);
    return h.searchResults.innerHTML;
  };
  const tagPreview = render('  INVENTORY  ');
  assert.match(tagPreview, /#<mark[^>]*>Inventory<\/mark> &lt;new&gt;/);
  assert.doesNotMatch(tagPreview, /Inventory again|<new>|Return books/);
  assert.match(render('Books'), /Return <mark[^>]*>books<\/mark> to the shelf/);
  assert.match(render('reflection'), /Return books to the shelf/);
  assert.match(render('great'), /Return books to the shelf/);
  assert.deepEqual(entries[0].tags, ['Unrelated', 'Inventory <new>', 'Inventory again', 'books', 'reflection']);
});

test('Journal keyword Search finds the exact displayed hashtag without changing ordinary literal search', () => {
  const journal = [
    { id: 'tags', title: 'Evening entry', content: 'Some other content', tags: ['Inventory', 'مخزون'] },
    { id: 'body', title: 'Another entry', content: 'Literal #inven in the body', tags: ['Elsewhere'] }
  ];
  const h = createSearchHarness({ data: { journal, goals: [{ id: 'goal', title: 'Goal', category: 'Inventory' }] } });
  const ids = (query, key) => Array.from(h.Search.search(query).groups.find(group => group.key === key)?.items || [], item => item.id);
  assert.deepEqual(ids(' #INVENTORY ', 'journal'), ['tags']);
  assert.deepEqual(ids('#مخزون', 'journal'), ['tags']);
  assert.deepEqual(ids('#inventory', 'goals'), []);
  assert.deepEqual(ids('#', 'journal'), ['body']);
  assert.deepEqual(ids('#inven', 'journal'), ['body']);
  assert.deepEqual(ids('inventory', 'journal'), ['tags']);
  h.Search.open();
  h.flushTimers();
  for (const text of ['#INVENTORY', '#مخزون']) {
    h.searchInput.value = text;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    assert.match(h.searchResults.innerHTML, new RegExp('>' + text + '</mark>', 'i'));
    assert.doesNotMatch(h.searchResults.innerHTML, /Some other content/);
  }
});

test('Task due labels match Calendar for civil days and supported timestamps without guessing invalid dates', () => {
  const h = createSearchHarness({ locale: 'ar', withTasks: true, withCalendar: true });
  const label = h.window.Tasks.getDueDateLabel;
  const date = '2027-03-14';
  const expected = h.I18n.formatDate(new Date(2027, 2, 14));
  assert.equal(label(date), expected);
  assert.notEqual(label(date), h.I18n.formatDate(new Date(2027, 2, 13)));
  const timestamp = '2027-03-14T02:00:00Z';
  assert.equal(label(timestamp), h.I18n.formatDate(new Date(timestamp)));
  assert.equal(label(timestamp), h.window.Calendar.getDateLabel(timestamp));
  for (const value of ['2027-02-30', '2027-03-14Tnot-a-time', 'March 14, 2027', '<invalid date>', '']) {
    assert.equal(label(value), value);
  }
  delete h.window.Calendar;
  assert.equal(label(date), date);
  assert.equal(label(timestamp), timestamp);
});

test('Task due dates sort by Calendar day, using the original instant comparison for ties and fallback', () => {
  const h = createSearchHarness({ withTasks: true });
  const civil = { dueDate: '2027-03-14' };
  const prior = { dueDate: '2027-03-14T02:00:00Z' };
  const later = { dueDate: '2027-03-14T18:00:00Z' };
  const future = { dueDate: '2027-03-15' };
  const loose = { dueDate: 'March 13, 2027 09:00:00 GMT' };
  const days = { [civil.dueDate]: '2027-03-14', [prior.dueDate]: '2027-03-13', [later.dueDate]: '2027-03-14', [future.dueDate]: '2027-03-15' };
  h.window.Calendar = { getCalendarDateKey: value => days[value] || null };
  const compare = h.window.Tasks.compareTaskDueDates;
  assert.deepEqual([civil, later, future, prior].sort(compare), [prior, civil, later, future]);
  assert.equal(compare(civil, later), new Date(civil.dueDate) - new Date(later.dueDate));
  assert.equal(compare(loose, prior), new Date(loose.dueDate) - new Date(prior.dueDate));
  delete h.window.Calendar;
  assert.deepEqual([civil, later, future, prior].sort(compare), [civil, prior, later, future]);
});

test('Arabic keyword matches preserve literal marks, group order and source spelling', () => {
  const plain = 'هذا درس مهم';
  const marked = 'هَٰذَا دَرْسٌ مُهِمٌّ';
  const prefix = 'قَ'.repeat(160);
  const data = {
    braindump: [
      { id: 'QA-rich', title: 'QA-rich', folder: 'project', text: '<p>' + prefix + ' <b>هَٰذَا</b> دَرْسٌ مُهِمٌّ &lt;QA&gt;</p>' },
      { id: 'QA-list', type: 'checklist', title: 'QA-list', items: [{ text: 'QA-other' }, { text: plain }] }
    ],
    habits: [{ id: 'QA-habit', name: 'QA-' + marked }],
    goals: [{ id: 'QA-goal', title: 'QA-project', description: 'QA-other', milestones: [{ text: plain }] }],
    tasks: [{ id: 'QA-task', title: 'QA-task', description: '\u064e' + marked + ' / ' + plain }],
    journal: [{ id: 'QA-tag', title: 'QA-tag', tags: [marked] }, { id: 'QA-entry', title: 'QA-entry', content: plain }],
    events: [{ id: 'QA-event', title: 'QA-event', notes: marked }]
  };
  const before = JSON.stringify(data);
  const h = createSearchHarness({ data, locale: 'ar' });
  h.Search.open();
  h.flushTimers();
  const ids = query => Array.from(h.Search.search(query).groups,
    g => [g.key, ...Array.from(g.items, item => item.id)]);
  for (const query of [plain, marked]) {
    assert.deepEqual(ids(query), [
      ['braindump', 'QA-rich', 'QA-list'], ['habits', 'QA-habit'], ['goals', 'QA-goal'],
      ['projects', 'QA-goal', 'QA-rich'], ['tasks', 'QA-task'],
      ['journal', 'QA-tag', 'QA-entry'], ['events', 'QA-event']
    ]);
    h.searchInput.value = query;
    h.searchInput.dispatchEvent({ type: 'input' });
    h.flushTimers();
    const html = h.searchResults.innerHTML;
    assert.equal((html.match(/>هَٰذَا دَرْسٌ مُهِمٌّ<\/mark>/g) || []).length, 6);
    assert.equal((html.match(/>هذا درس مهم<\/mark>/g) || []).length, 5);
    assert.match(html, /<\/mark> &lt;QA&gt;/);
    assert.doesNotMatch(html, /<QA>/);
  }
  assert.deepEqual(ids('#' + plain), [['journal', 'QA-tag']]);
  assert.deepEqual(ids('هذا درس مفيد'), []);
  assert.deepEqual(ids('ًٌٍَُِّْٰ'), []);
  assert.equal(JSON.stringify(data), before);
});
