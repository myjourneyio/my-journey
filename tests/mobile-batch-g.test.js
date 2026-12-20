/**
 * Mobile Batch G test suite:
 * 1. Top-left header compass logo is a button (#mobile-logo-btn) opening drawer; sidebar logo unchanged.
 * 2. js/app.js wires #mobile-logo-btn to openDrawer() and getDrawerFallbackTrigger() prefers visible mobile control.
 * 3. css/mobile.css still hides #mobile-menu-btn and enforces >=44px tap target on #mobile-logo-btn.
 * 4. First-run PermissionsSheet markup, localStorage seen flag, Allow/Not-now paths, auth-screen guard, and AndroidManifest POST_NOTIFICATIONS.
 * 5. New permissions.* i18n keys in all 4 catalogs with real Arabic and zero emojis across touched files.
 * 6. .card-actions-menu inside .braindump-card:not(.braindump-list-item) resets --text-primary and surface tokens to theme-stable aliases.
 * 7. sw.js CACHE_NAME bumped to my-journey-v595 and ASSETS precaches js/permissions-sheet.js.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach(c => set.add(c)),
    remove: (...cls) => cls.forEach(c => set.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return !!force;
    },
    contains: (c) => set.has(c)
  };
}

test('1. index.html converts mobile header compass into #mobile-logo-btn while keeping #mobile-menu-btn and sidebar logo unchanged', () => {
  const html = read('index.html');
  const headerStart = html.indexOf('id="mobile-header"');
  const headerEnd = html.indexOf('</header>', headerStart);
  assert.ok(headerStart !== -1 && headerEnd !== -1, '#mobile-header must exist');
  const headerHtml = html.slice(headerStart, headerEnd);

  assert.ok(
    /<button[^>]*id="mobile-logo-btn"[^>]*data-i18n-aria-label="nav\.open_menu"/.test(headerHtml),
    '#mobile-logo-btn must be a button with data-i18n-aria-label="nav.open_menu"'
  );
  assert.ok(headerHtml.includes('id="mobile-menu-btn"'), '#mobile-menu-btn must remain in #mobile-header');

  const sidebarStart = html.indexOf('class="sidebar-header"');
  const sidebarEnd = html.indexOf('</div>', sidebarStart);
  const sidebarHeader = html.slice(sidebarStart, sidebarEnd);
  assert.ok(sidebarHeader.includes('<span class="logo-badge">'), 'sidebar header logo must remain a span');
  assert.ok(!sidebarHeader.includes('mobile-logo-btn'), 'sidebar header must not have #mobile-logo-btn');
});

test('2. js/app.js wires #mobile-logo-btn to openDrawer and returns a visible fallback trigger on mobile', () => {
  const appSrc = read('js/app.js');
  assert.ok(appSrc.includes("getElementById('mobile-logo-btn')"), 'js/app.js must reference #mobile-logo-btn');

  const listeners = {};
  function makeBtn(id) {
    return {
      id,
      classList: makeClassList(),
      attributes: {},
      focused: false,
      setAttribute(k, v) { this.attributes[k] = String(v); },
      removeAttribute(k) { delete this.attributes[k]; },
      hasAttribute(k) { return k in this.attributes; },
      addEventListener(ev, fn) { (listeners[id] = listeners[id] || {})[ev] = fn; },
      focus() { this.focused = true; },
      closest() { return null; },
      querySelectorAll() { return []; },
      querySelector() { return null; }
    };
  }

  const sidebar = makeBtn('sidebar');
  const backdrop = makeBtn('sidebar-backdrop');
  const mobileMenuBtn = makeBtn('mobile-menu-btn');
  const mobileLogoBtn = makeBtn('mobile-logo-btn');
  const mobileTabMore = makeBtn('mobile-tab-more');
  const byId = { sidebar, 'sidebar-backdrop': backdrop, 'mobile-menu-btn': mobileMenuBtn, 'mobile-logo-btn': mobileLogoBtn, 'mobile-tab-more': mobileTabMore };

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
    setTimeout: () => 0,
    clearTimeout: () => {},
    document: {
      getElementById: (id) => byId[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      contains: () => true,
      activeElement: null,
      body: { classList: makeClassList(), dataset: {} },
      documentElement: { dataset: {}, style: { setProperty() {} } }
    },
    window: {
      innerWidth: 412,
      history: { state: null, pushState() {}, replaceState() {}, back() {} },
      location: { href: 'http://localhost/' },
      addEventListener() {}
    }
  };
  sandbox.window.window = sandbox.window;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(appSrc, sandbox, { filename: 'js/app.js' });
  const App = sandbox.window.App;
  assert.ok(App, 'window.App must load');

  // Wire sidebar nav listeners via minimal App.init dependencies or test openDrawer/closeDrawerDOM directly
  assert.ok(/const mobileLogoBtn = document\.getElementById\('mobile-logo-btn'\);[\s\S]*?openDrawer\(\)/.test(appSrc), 'setupSidebarNav must wire #mobile-logo-btn click to openDrawer()');

  // Open drawer with activeElement null -> mobile fallback focus on close must go to #mobile-logo-btn (not hidden #mobile-menu-btn)
  App.openDrawer();
  assert.ok(sidebar.classList.contains('mobile-open'), 'openDrawer must open sidebar');
  App.closeDrawerDOM();
  assert.equal(mobileLogoBtn.focused, true, 'closing drawer on mobile must focus visible #mobile-logo-btn instead of hidden #mobile-menu-btn');
  assert.equal(mobileMenuBtn.focused, false, 'hidden #mobile-menu-btn must not receive fallback focus on mobile');
});

test('3. css/mobile.css hides #mobile-menu-btn and gives #mobile-logo-btn a 44px tap target without breaking button.logo-badge', () => {
  const mobile = read('css/mobile.css');
  const layout = read('css/layout.css');

  assert.ok(/#mobile-menu-btn\s*\{\s*display:\s*none\s*!important;/.test(mobile), 'mobile.css must keep #mobile-menu-btn hidden');
  const logoRule = mobile.match(/#mobile-logo-btn\s*\{[^}]*\}/);
  assert.ok(logoRule, 'mobile.css must define #mobile-logo-btn tap target');
  assert.ok(logoRule[0].includes('min-width: 44px'), '#mobile-logo-btn must have min-width: 44px');
  assert.ok(logoRule[0].includes('min-height: 44px'), '#mobile-logo-btn must have min-height: 44px');
  assert.ok(/button\.logo-badge\s*\{[^}]*appearance:\s*none/.test(layout), 'layout.css must reset browser button styling on button.logo-badge');
});

test('4. First-run PermissionsSheet behavior, markup, and AndroidManifest POST_NOTIFICATIONS', async () => {
  const html = read('index.html');
  assert.ok(html.includes('id="modal-permissions"'), 'index.html must include #modal-permissions');
  assert.ok(html.includes('data-i18n="permissions.sheet_title"'), 'permissions modal must have title');
  assert.ok(html.includes('data-i18n="permissions.notifications_body"'), 'permissions modal must explain notifications');
  assert.ok(html.includes('id="perm-sheet-allow-btn"'), 'permissions modal must have Allow button');
  assert.ok(html.includes('id="perm-sheet-later-btn"'), 'permissions modal must have Not now button');

  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.ok(manifest.includes('android.permission.POST_NOTIFICATIONS'), 'AndroidManifest.xml must declare POST_NOTIFICATIONS');

  const permSrc = read('js/permissions-sheet.js');
  const store = {};
  const ls = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  };

  let openCount = 0;
  let closeCount = 0;
  let reqCount = 0;
  let reqResult = 'granted';
  const authScreen = {
    hidden: false,
    classList: makeClassList(['is-open']),
    style: { display: 'flex' },
    getAttribute: (a) => (a === 'aria-hidden' ? 'false' : null)
  };
  const modal = {
    id: 'modal-permissions',
    classList: makeClassList(),
    attributes: { 'aria-hidden': 'true' },
    setAttribute(k, v) { this.attributes[k] = String(v); }
  };
  const allowListeners = [];
  const laterListeners = [];
  const notifSettingsObj = { enabled: false };

  const sandbox = {
    console,
    Promise,
    JSON,
    localStorage: ls,
    document: {
      getElementById(id) {
        if (id === 'auth-screen') return authScreen;
        if (id === 'modal-permissions') return modal;
        if (id === 'perm-sheet-allow-btn') return { addEventListener: (_, fn) => allowListeners.push(fn) };
        if (id === 'perm-sheet-later-btn') return { addEventListener: (_, fn) => laterListeners.push(fn) };
        return null;
      }
    },
    window: {
      Notification: { permission: 'default' },
      Reminders: {
        requestNotificationPermission: async () => { reqCount += 1; return reqResult; }
      },
      Settings: {
        getNotificationSettings: () => notifSettingsObj
      },
      App: {
        openModal(id) {
          if (id === 'modal-permissions') {
            openCount += 1;
            modal.classList.add('active');
            modal.setAttribute('aria-hidden', 'false');
          }
        },
        closeModal(id) {
          if (id === 'modal-permissions') {
            closeCount += 1;
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
          }
        }
      }
    }
  };
  sandbox.window.Notification = sandbox.window.Notification;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(permSrc, sandbox, { filename: 'js/permissions-sheet.js' });
  const PS = sandbox.window.PermissionsSheet;

  // Must not open while #auth-screen is open, and must NOT set seen flag
  assert.equal(PS.maybeShow(), false);
  assert.equal(openCount, 0);
  assert.equal(ls.getItem(PS.SEEN_KEY), null);

  // Close auth screen -> now opens once
  authScreen.hidden = true;
  authScreen.classList.remove('is-open');
  authScreen.style.display = 'none';
  authScreen.getAttribute = (a) => (a === 'aria-hidden' ? 'true' : null);

  assert.equal(PS.maybeShow(), true);
  assert.equal(openCount, 1);

  // "Not now" dismisses without calling system prompt and marks seen
  assert.ok(laterListeners.length > 0, 'Not now listener must be attached');
  laterListeners[0]();
  assert.equal(closeCount, 1);
  assert.equal(reqCount, 0);
  assert.equal(ls.getItem(PS.SEEN_KEY), '1');

  // Re-running maybeShow with seen flag set does not reopen
  assert.equal(PS.maybeShow(), false);
  assert.equal(openCount, 1);

  // Reset seen flag, reopen, click Allow -> triggers system prompt and enables notification preference
  ls.removeItem(PS.SEEN_KEY);
  notifSettingsObj.enabled = false;
  assert.equal(PS.maybeShow(), true);
  assert.equal(openCount, 2);
  await PS.handleAllowClick();
  assert.equal(reqCount, 1);
  assert.equal(ls.getItem(PS.SEEN_KEY), '1');
  assert.equal(notifSettingsObj.enabled, true);
});

test('5. All permissions.* i18n keys exist in all 4 catalogs with real Arabic and zero emojis', () => {
  const keys = [
    'nav.open_menu',
    'permissions.sheet_title',
    'permissions.sheet_intro',
    'permissions.notifications_title',
    'permissions.notifications_body',
    'permissions.allow',
    'permissions.not_now'
  ];

  const enJson = JSON.parse(read('locales/en.json'));
  const arJson = JSON.parse(read('locales/ar.json'));

  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('js/i18n.js'), sandbox, { filename: 'js/i18n.js' });
  const enDict = sandbox.I18n.locales.en;
  const arDict = sandbox.I18n.locales.ar;

  const hasArabic = /[\u0600-\u06FF]/;
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

  for (const key of keys) {
    assert.ok(enJson[key] && enDict[key], `missing EN key ${key}`);
    assert.ok(arJson[key] && arDict[key], `missing AR key ${key}`);
    assert.equal(enJson[key], enDict[key], `EN mismatch on ${key}`);
    assert.equal(arJson[key], arDict[key], `AR mismatch on ${key}`);
    assert.ok(hasArabic.test(arJson[key]), `AR value for ${key} must contain Arabic script`);
    assert.ok(!emojiRe.test(enJson[key]) && !emojiRe.test(arJson[key]), `no emojis allowed in ${key}`);
  }

  for (const rel of ['index.html', 'js/app.js', 'js/auth.js', 'js/permissions-sheet.js', 'css/variables.css', 'css/components.css', 'css/layout.css', 'css/mobile.css', 'sw.js', 'tests/mobile-batch-g.test.js']) {
    assert.ok(!emojiRe.test(read(rel)), `Emoji found in ${rel}`);
  }
});

test('6. .card-actions-menu inside .braindump-card resets text and background tokens to theme-stable aliases', () => {
  const vars = read('css/variables.css');
  const comp = read('css/components.css');

  assert.ok(vars.includes('--app-text-primary:'), 'css/variables.css must define --app-text-primary');
  assert.ok(vars.includes('--app-bg-secondary:'), 'css/variables.css must define --app-bg-secondary');

  const resetRule = vars.match(/\.braindump-card:not\(\.braindump-list-item\)\s+\.card-actions-menu\s*\{[^}]*\}/);
  assert.ok(resetRule, 'css/variables.css must define token reset rule for .card-actions-menu inside .braindump-card');
  assert.ok(resetRule[0].includes('--text-primary: var(--app-text-primary)'), 'must reset --text-primary to --app-text-primary');
  assert.ok(resetRule[0].includes('--bg-secondary: var(--app-bg-secondary)'), 'must reset --bg-secondary to --app-bg-secondary');

  assert.ok(
    comp.includes('var(--app-text-primary') && comp.includes('var(--app-bg-secondary'),
    'css/components.css must also reinforce theme-stable contrast inside .braindump-card .card-actions-menu'
  );
});

test('7. sw.js CACHE_NAME is bumped to my-journey-v595 and ASSETS precaches js/permissions-sheet.js', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595';"), 'sw.js CACHE_NAME must be my-journey-v595');
  assert.ok(sw.includes("'./js/permissions-sheet.js'"), 'sw.js ASSETS must precache ./js/permissions-sheet.js');
});
