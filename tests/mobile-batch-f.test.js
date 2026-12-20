/**
 * Mobile Batch F test suite:
 * 1. Dashboard getting-started checklist ignores isStarter items (behavior + static).
 * 2. CSS getting-started-mark has outlined unchecked state and ::after checkmark.
 * 3. Folder pills (.add-folder-pill, .folder-tabs-strip > *) have flex-shrink: 0.
 * 4. AI toolbar has non-media flex: 0 0 auto guard and 768px mobile block.
 * 5. Scroll-row items in mobile.css 44px list keep flex-shrink: 0 / flex: 0 0 auto.
 * 6. js/boot.js purges/unregisters SW on native Capacitor with sessionStorage guard.
 * 7. js/reminders.js testMobilePushReadiness uses getRegistration() instead of ready.
 * 8. sw.js CACHE_NAME is bumped to my-journey-v595.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('1. Dashboard gettingStartedHtml ignores isStarter items (static + behavior)', () => {
  const src = read('js/dashboard.js');
  assert.ok(!src.includes('const done = list.length > 0;'), 'must not count starter items as done');
  assert.ok(src.includes('entry.isStarter !== true'), 'must check entry.isStarter !== true');

  const data = {
    mj_tasks: [{ id: 's1', title: 'Sample task', isStarter: true }],
    mj_habits: [{ id: 's2', name: 'Sample habit', isStarter: true }],
    mj_goals: [{ id: 's3', title: 'Sample goal', isStarter: true }],
    mj_journal: [{ id: 's4', title: 'Sample journal', isStarter: true }],
    mj_braindump: [{ id: 's5', title: 'Sample note', isStarter: true }]
  };

  let renderedHtml = '';
  const container = {
    set innerHTML(val) { renderedHtml = String(val); },
    get innerHTML() { return renderedHtml; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener() {}
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Set,
    Map,
    document: {
      getElementById(id) {
        if (id === 'section-dashboard') return container;
        return null;
      },
      querySelector() { return null; },
      querySelectorAll() { return []; }
    },
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {}
    },
    window: null
  };
  sandbox.window = {
    MJStorage: {
      getData(key) { return data[key] || []; }
    },
    Auth: {
      shouldShowGettingStarted() { return true; },
      getCurrentUser() { return null; }
    },
    I18n: {
      t(key, fallback) { return fallback || key; },
      formatDate(d) { return String(d); }
    },
    escapeHTML(s) {
      return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
    sanitizeHTML(s) {
      return String(s || '');
    },
    App: {
      getScrollBehavior() { return 'auto'; }
    },
    lucide: { createIcons() {} }
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(src, sandbox, { filename: 'js/dashboard.js' });
  sandbox.window.Dashboard.render();

  assert.ok(renderedHtml.includes('getting-started-item'), 'getting started list must render');
  assert.ok(!renderedHtml.includes('getting-started-item is-done'), 'starter-only items must not mark any row as is-done');

  data.mj_tasks.push({ id: 'u1', title: 'Real user task' });
  sandbox.window.Dashboard.render();

  assert.ok(
    /getting-started-item is-done" data-navigate="tasks"/.test(renderedHtml),
    'non-starter task must mark the Tasks row as is-done'
  );
});

test('2. css/components.css styles outlined getting-started-mark and ::after checkmark', () => {
  const comp = read('css/components.css');
  const markRule = comp.match(/\.getting-started-mark\s*\{[^}]*\}/);
  assert.ok(markRule, '.getting-started-mark rule must exist');
  assert.ok(markRule[0].includes('border:'), 'unchecked mark must have a border');
  assert.ok(markRule[0].includes('background: transparent'), 'unchecked mark must have transparent background');

  const afterRule = comp.match(/\.getting-started-item\.is-done\s+\.getting-started-mark::after\s*\{[^}]*\}/);
  assert.ok(afterRule, '.getting-started-item.is-done .getting-started-mark::after must exist');
  assert.ok(afterRule[0].includes('content:'), 'checkmark ::after must define content');
});

test('3. css/sections.css prevents .add-folder-pill and .folder-tabs-strip children from shrinking', () => {
  const sec = read('css/sections.css');
  const addPill = sec.match(/\.add-folder-pill\s*\{[^}]*\}/);
  assert.ok(addPill, '.add-folder-pill rule must exist');
  assert.ok(addPill[0].includes('flex-shrink: 0'), '.add-folder-pill must set flex-shrink: 0');
  assert.ok(
    /\.folder-tabs-strip\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/.test(sec),
    '.folder-tabs-strip > * must set flex-shrink: 0'
  );
});

test('4. css/components.css guards AI toolbar buttons outside media queries and widens mobile block to 768px', () => {
  const comp = read('css/components.css');
  assert.ok(
    /\.ai-assistant-toolbar\s*>\s*\.ai-toolbar-btn,\s*\.ai-assistant-toolbar\s*>\s*\.ai-toolbar-label\s*\{[^}]*flex:\s*0 0 auto/.test(comp),
    'non-media .ai-assistant-toolbar > .ai-toolbar-btn must set flex: 0 0 auto'
  );
  assert.ok(
    /@media \(max-width: 768px\) \{\s*\.ai-assistant-toolbar \{/.test(comp),
    '.ai-assistant-toolbar mobile block must use @media (max-width: 768px)'
  );
});

test('5. Horizontal scroll-row items in mobile.css 44px list keep flex-shrink: 0 or flex: 0 0 auto', () => {
  const mobile = read('css/mobile.css');
  const combined = read('css/sections.css') + '\n' + read('css/components.css');
  const blockMatch = mobile.match(/12\. Mobile Touch Targets[\s\S]*?\.onboard-skip\s*\{[^}]*min-height:\s*44px\s*!important;/);
  assert.ok(blockMatch, 'mobile.css 44px touch target selector list must exist');

  for (const sel of ['.folder-tab-pill', '.add-folder-pill', '.ai-toolbar-btn']) {
    assert.ok(blockMatch[0].includes(sel), `${sel} expected in mobile.css touch-target list`);
    const re = new RegExp(`(?:^|\\n)[^@\\n]*\\${sel}[^{]*\\{[^}]*(?:flex-shrink:\\s*0|flex:\\s*0 0 auto)`);
    assert.ok(re.test(combined), `${sel} must have non-media flex-shrink: 0 or flex: 0 0 auto`);
  }
});

test('6. js/boot.js registers sw.js only on web and purges stale SW on native Capacitor', () => {
  const boot = read('js/boot.js');
  assert.ok(boot.includes('isNativePlatform'), 'boot.js must detect native Capacitor platform');
  assert.ok(boot.includes('getRegistrations'), 'boot.js must call getRegistrations on native');
  assert.ok(boot.includes('unregister'), 'boot.js must unregister stale service workers on native');
  assert.ok(boot.includes('mj_sw_purged'), 'reload must be guarded by sessionStorage flag');
});

test('7. js/reminders.js testMobilePushReadiness uses getRegistration() instead of serviceWorker.ready', () => {
  const rem = read('js/reminders.js');
  const fnMatch = rem.match(/async function testMobilePushReadiness\(\)[\s\S]*?\n  \}/);
  assert.ok(fnMatch, 'testMobilePushReadiness must exist');
  assert.ok(fnMatch[0].includes('getRegistration()'), 'must call getRegistration()');
  assert.ok(!fnMatch[0].includes('serviceWorker.ready'), 'must not await serviceWorker.ready');
});

test('8. sw.js CACHE_NAME is bumped to my-journey-v595', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595';"), 'sw.js CACHE_NAME must be my-journey-v595');
});
