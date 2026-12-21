const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeFakeElement(id) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const el = {
    id: id || '',
    hidden: false,
    disabled: false,
    style: {},
    dataset: {},
    textContent: '',
    innerHTML: '',
    value: '',
    title: '',
    setAttribute(name, value) {
      const str = String(value);
      attrs.set(name, str);
      if (name === 'class') {
        classes.clear();
        str.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      } else if (name === 'title') {
        this.title = str;
      }
    },
    getAttribute(name) {
      if (name === 'class') return Array.from(classes).join(' ');
      if (name === 'title') return this.title || attrs.get('title') || null;
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, evt) {
      const list = listeners.get(type) || [];
      list.forEach((fn) => fn(evt));
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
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
  Object.defineProperty(el, 'className', {
    get() { return Array.from(classes).join(' '); },
    set(val) {
      classes.clear();
      String(val || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
    }
  });
  return el;
}

describe('U05: Mixed-language drawer, brand consistency, Arabic audit, RTL & large fonts', () => {
  test('4-catalog parity, consistent Arabic branding ("رحلتي"), and zero emojis', () => {
    const enJson = JSON.parse(readRel('locales/en.json'));
    const arJson = JSON.parse(readRel('locales/ar.json'));
    const I18n = require(path.join(ROOT, 'js', 'i18n.js'));

    const expectedKeys = [
      'nav.sidebar_aria',
      'nav.main_nav_aria',
      'onboarding.focus_group_aria',
      'onboarding.theme_group_aria',
      'search.input_aria',
      'search.filter_pills_aria',
      'search.ai_model_downloading',
      'search.ai_model_unavailable',
      'search.ai_model_indexing',
      'search.ai_model_ready',
      'search.ai_model_failed',
      'settings.select_language_aria',
      'braindump.fix_grammar_tip',
      'braindump.refine_voice_tip',
      'braindump.summarize_tip',
      'braindump.expand_idea_tip',
      'braindump.extract_tasks_tip',
      'braindump.organize_note_tip'
    ];

    I18n.setLocale('en', false);
    assert.strictEqual(I18n.t('onboarding.app_title'), 'My Journey');
    assert.strictEqual(I18n.t('lock.title'), 'My Journey');
    assert.strictEqual(I18n.t('settings.about_app_name'), 'My Journey');

    I18n.setLocale('ar', false);
    assert.strictEqual(I18n.t('onboarding.app_title'), 'رحلتي');
    assert.strictEqual(I18n.t('lock.title'), 'رحلتي');
    assert.strictEqual(I18n.t('settings.about_app_name'), 'رحلتي');
    assert.strictEqual(I18n.t('settings.invite_share_title'), 'رحلتي');
    assert.strictEqual(I18n.t('sync.saved_on_device'), 'محفوظ على هذا الجهاز');
    assert.ok(!arJson['settings.about_faq_a1'].includes('ماي جورني'));
    assert.ok(!arJson['settings.about_faq_q2'].includes('ماي جورني'));
    assert.ok(!arJson['settings.about_feedback_desc'].includes('ماي جورني'));
    assert.ok(!arJson['settings.plan_plus_name'].includes('ماي جورني'));
    assert.ok(!arJson['paywall.title'].includes('My Journey'));

    const arabicCharRegex = /[\u0600-\u06FF]/;
    for (const key of expectedKeys) {
      assert.ok(enJson[key], `en.json missing ${key}`);
      assert.ok(arJson[key], `ar.json missing ${key}`);
      assert.notStrictEqual(arJson[key], enJson[key], `${key} must be translated in AR`);
      assert.ok(arabicCharRegex.test(arJson[key]), `${key} in AR must contain Arabic characters`);
      I18n.setLocale('en', false);
      assert.strictEqual(I18n.t(key), enJson[key], `Embedded EN mismatch for ${key}`);
      I18n.setLocale('ar', false);
      assert.strictEqual(I18n.t(key), arJson[key], `Embedded AR mismatch for ${key}`);
    }

    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    const auditedFiles = [
      'index.html',
      'js/auth.js',
      'js/ai-search.js',
      'js/search.js',
      'js/share.js',
      'js/settings/account.js',
      'js/i18n.js',
      'css/layout.css',
      'css/components.css',
      'css/mobile.css',
      'locales/en.json',
      'locales/ar.json',
      'tests/u05-mixed-language-drawer.test.js'
    ];
    for (const file of auditedFiles) {
      assert.strictEqual(emojiRegex.test(readRel(file)), false, `Zero emojis allowed in ${file}`);
    }
  });

  test('Auth sync status uses localized Arabic status, attributes, and locale-change updates without English fallbacks', () => {
    const elements = new Map([
      ['sync-status-indicator', makeFakeElement('sync-status-indicator')],
      ['sync-status-dot', makeFakeElement('sync-status-dot')],
      ['sync-status-text', makeFakeElement('sync-status-text')],
      ['sync-status-icon', makeFakeElement('sync-status-icon')],
      ['sync-main-icon', makeFakeElement('sync-main-icon')],
      ['auth-screen', makeFakeElement('auth-screen')],
      ['auth-card', makeFakeElement('auth-card')],
      ['onboard-welcome-title', makeFakeElement('onboard-welcome-title')],
      ['sidebar-logo-text', makeFakeElement('sidebar-logo-text')],
      ['mobile-logo-text', makeFakeElement('mobile-logo-text')],
      ['share-card-brand', makeFakeElement('share-card-brand')]
    ]);

    elements.get('onboard-welcome-title').setAttribute('data-i18n', 'onboarding.app_title');
    elements.get('sidebar-logo-text').setAttribute('data-i18n', 'onboarding.app_title');
    elements.get('mobile-logo-text').setAttribute('data-i18n', 'onboarding.app_title');
    elements.get('share-card-brand').setAttribute('data-i18n', 'onboarding.app_title');
    elements.get('sync-status-text').setAttribute('data-i18n', 'nav.saved_device');
    elements.get('sync-status-indicator').setAttribute('data-i18n-title', 'sync.tooltip_saved_on_device');
    elements.get('sync-status-indicator').setAttribute('data-i18n-aria', 'sync.aria_saved_on_device');

    const storageData = new Map([['mj_locale', 'ar'], ['mj_language', 'ar']]);
    const localStorageMock = {
      getItem(k) { return storageData.has(k) ? storageData.get(k) : null; },
      setItem(k, v) { storageData.set(k, String(v)); },
      removeItem(k) { storageData.delete(k); }
    };

    const windowListeners = new Map();
    const docRoot = makeFakeElement('html');
    const docBody = makeFakeElement('body');

    function queryAll(selector) {
      if (selector === '[data-i18n]') {
        return Array.from(elements.values()).filter((el) => el.getAttribute('data-i18n'));
      }
      if (selector === '[data-i18n-title]') {
        return Array.from(elements.values()).filter((el) => el.getAttribute('data-i18n-title'));
      }
      if (selector === '[data-i18n-aria-label], [data-i18n-aria]') {
        return Array.from(elements.values()).filter((el) => el.getAttribute('data-i18n-aria-label') || el.getAttribute('data-i18n-aria'));
      }
      return [];
    }

    const context = {
      console,
      setTimeout,
      clearTimeout,
      Date,
      Math,
      JSON,
      Array,
      Object,
      Set,
      Map,
      Promise,
      Error,
      localStorage: localStorageMock,
      navigator: { onLine: true, language: 'ar-EG', languages: ['ar-EG'] },
      CustomEvent: function CustomEvent(name, init) {
        this.type = name;
        this.detail = (init && init.detail) || {};
      },
      document: {
        documentElement: docRoot,
        body: docBody,
        getElementById(id) { return elements.get(id) || null; },
        querySelectorAll: queryAll,
        querySelector() { return null; },
        addEventListener() {},
        removeEventListener() {}
      },
      window: null
    };
    context.window = context;
    context.globalThis = context;
    context.addEventListener = function(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    };
    context.dispatchEvent = function(evt) {
      const list = windowListeners.get(evt.type) || [];
      list.forEach((fn) => fn(evt));
    };

    vm.runInNewContext(readRel('js/i18n.js'), context, { filename: 'js/i18n.js' });
    const auth = readRel('js/auth.js').replace('    init,', '    init, showSyncingChangesState, resetLogoutDialogText,');
    vm.runInNewContext(auth, context, { filename: 'js/auth.js' });

    assert.strictEqual(elements.get('onboard-welcome-title').textContent, 'رحلتي');
    assert.strictEqual(elements.get('sidebar-logo-text').textContent, 'رحلتي');
    assert.strictEqual(elements.get('mobile-logo-text').textContent, 'رحلتي');
    assert.strictEqual(elements.get('share-card-brand').textContent, 'رحلتي');

    return context.Auth.init().then(() => {
      const textEl = elements.get('sync-status-text');
      const indicatorEl = elements.get('sync-status-indicator');

      assert.strictEqual(textEl.textContent, 'محفوظ على هذا الجهاز');
      assert.notStrictEqual(textEl.textContent, 'Saved on this device');
      assert.strictEqual(indicatorEl.title, 'محفوظ على هذا الجهاز. الحساب اختياري.');
      assert.strictEqual(indicatorEl.getAttribute('aria-label'), 'حالة المزامنة: محفوظ على هذا الجهاز.');
      assert.strictEqual(textEl.getAttribute('data-i18n'), 'sync.saved_on_device');

      context.Auth.updateSyncStatus('offline');
      assert.strictEqual(textEl.textContent, 'غير متصل • محفوظ على هذا الجهاز');
      assert.strictEqual(textEl.getAttribute('data-i18n'), 'sync.offline_saved');
      assert.strictEqual(indicatorEl.getAttribute('aria-label'), 'حالة المزامنة: العمل دون اتصال. الملاحظات محفوظة على هذا الجهاز.');

      context.Auth.updateSyncStatus('online');
      assert.strictEqual(textEl.textContent, 'متصل • متزامن');
      assert.strictEqual(textEl.getAttribute('data-i18n'), 'sync.online_synced');

      context.I18n.setLocale('en', true);
      assert.strictEqual(textEl.textContent, 'Online • Synced');
      assert.strictEqual(elements.get('sidebar-logo-text').textContent, 'My Journey');

      context.I18n.setLocale('ar', true);
      assert.strictEqual(textEl.textContent, 'متصل • متزامن');
      assert.strictEqual(elements.get('sidebar-logo-text').textContent, 'رحلتي');

      context.I18n.setLocale('en', true);
      const desc = makeFakeElement('logout-dialog-desc');
      const keep = makeFakeElement('logout-keep-btn');
      elements.set('logout-dialog-desc', desc);
      elements.set('logout-keep-btn', keep);
      const spinner = elements.get('sync-status-icon');
      context.Auth.showSyncingChangesState();
      for (const locale of ['en', 'ar', 'en']) {
        context.I18n.setLocale(locale, true);
        const catalog = JSON.parse(readRel('locales/' + locale + '.json'));
        assert.strictEqual(textEl.getAttribute('data-i18n'), 'logout.syncing_changes');
        for (const el of [textEl, desc, keep]) {
          assert.strictEqual(el.textContent, catalog['logout.syncing_changes']);
        }
        assert.strictEqual(indicatorEl.title, catalog['sync.tooltip_syncing']);
        assert.strictEqual(indicatorEl.getAttribute('aria-label'), catalog['sync.aria_syncing']);
        assert.ok(spinner.classList.contains('spin'));
        assert.strictEqual(keep.disabled, true);
      }
      context.Auth.resetLogoutDialogText();
      context.Auth.updateSyncStatus('error', 'Opaque failure');
      context.I18n.setLocale('ar', true);
      assert.strictEqual(textEl.textContent, 'Opaque failure');
      assert.strictEqual(desc.textContent, context.I18n.t('logout.desc'));
      assert.strictEqual(keep.textContent, context.I18n.t('logout.keep_btn'));
    });
  });

  test('auth.js, ai-search.js, and share.js avoid hardcoded English status/brand strings', () => {
    const authSrc = readRel('js/auth.js');
    assert.strictEqual(/updateSyncStatus\(\s*['"][^'"]+['"]\s*,\s*['"](?:Saved on this device|Offline[^'"]*|Syncing\.\.\.|Online[^'"]*)['"]/.test(authSrc), false,
      'auth.js must not pass hardcoded English sync status literals into updateSyncStatus');

    const aiSearchSrc = readRel('js/ai-search.js');
    assert.ok(aiSearchSrc.includes("t('search.ai_model_downloading'"), 'ai-search.js must localize downloading status');
    assert.ok(aiSearchSrc.includes("t('search.ai_model_unavailable'"), 'ai-search.js must localize unavailable status');
    assert.ok(aiSearchSrc.includes("t('search.ai_model_indexing'"), 'ai-search.js must localize indexing status');
    assert.ok(aiSearchSrc.includes("t('search.ai_model_ready'"), 'ai-search.js must localize ready status');
    assert.ok(aiSearchSrc.includes("t('search.ai_model_failed'"), 'ai-search.js must localize failed status');

    const searchSrc = readRel('js/search.js');
    assert.ok(searchSrc.includes("t('search.ai_model_ready'"), 'search.js must check localized AI ready status');
    assert.ok(searchSrc.includes('flex-wrap: wrap'), 'search.js result rows/headers must wrap at large font sizes');
    assert.ok(searchSrc.includes('overflow-wrap: anywhere'), 'search.js titles must wrap cleanly');

    const shareSrc = readRel('js/share.js');
    assert.ok(shareSrc.includes("shareT('onboarding.app_title', 'My Journey')"), 'share.js must use localized app_title on canvas');

    const settingsAccSrc = readRel('js/settings/account.js');
    assert.ok(settingsAccSrc.includes("t('settings.sync_local_active')"), 'settings/account.js must localize sync_local_active');
    assert.ok(settingsAccSrc.includes("t('sync.saved_on_device_toast')"), 'settings/account.js must localize saved_on_device_toast');
  });

  test('HTML accessibility, branding consistency, RTL properties, and theme contrast across onboarding, drawer, editor, and search', () => {
    const html = readRel('index.html');

    // Consistent branding hooks
    assert.ok(html.includes('<h1 id="onboard-welcome-title" class="onboard-title" data-i18n="onboarding.app_title">My Journey</h1>'));
    assert.ok(html.includes('<h1 class="logo-text" data-i18n="onboarding.app_title">My Journey</h1>'), 'Sidebar drawer logo-text must bind onboarding.app_title');
    assert.ok(html.includes('<h1 class="logo-text" style="font-size: 1.25rem; margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" data-i18n="onboarding.app_title">My Journey</h1>'),
      'Mobile header logo-text must bind onboarding.app_title with truncation guard');
    assert.ok(html.includes('<span id="share-card-brand" data-i18n="onboarding.app_title">My Journey</span>'), 'Share card brand must bind onboarding.app_title');

    // Onboarding mixed-script inputs & accessible group labels
    assert.ok(html.includes('id="auth-email" class="input" dir="auto"'));
    assert.ok(html.includes('id="auth-password" class="input" dir="auto"'));
    assert.ok(html.includes('id="signup-email" class="input" dir="auto"'));
    assert.ok(html.includes('id="signup-password" class="input" dir="auto"'));
    assert.ok(html.includes('data-i18n-aria-label="onboarding.focus_group_aria"'));
    assert.ok(html.includes('data-i18n-aria-label="onboarding.theme_group_aria"'));

    // Drawer & header accessibility + RTL badges
    assert.ok(html.includes('id="sidebar" style="display: none;" aria-label="Application Sidebar" data-i18n-aria-label="nav.sidebar_aria"'));
    assert.ok(html.includes('id="sidebar-nav" aria-label="Main Navigation" data-i18n-aria-label="nav.main_nav_aria"'));
    assert.ok(html.includes('data-i18n-title="sync.tooltip_saved_on_device" data-i18n-aria="sync.aria_saved_on_device"'));
    assert.ok(html.includes('id="reminders-badge-count" style="display: none; position: absolute; inset-inline-end: 12px;'));
    assert.ok(html.includes('id="mobile-header" aria-label="Mobile Navigation" data-i18n-aria-label="mobile.navigation"'));
    assert.ok(html.includes('id="mobile-reminders-badge" style="display: none; position: absolute; inset-inline-end: 2px;'));
    assert.ok(html.includes('id="setting-language" class="select" aria-label="Select language" data-i18n-aria-label="settings.select_language_aria"'));

    // Search & Note editor accessibility, RTL & dark/light border token
    assert.ok(html.includes('id="search-overlay" role="dialog" aria-modal="true" aria-label="Universal Search" data-i18n-aria-label="search.universal_title"'));
    assert.ok(html.includes('data-i18n-aria-label="search.input_aria"'));
    assert.ok(html.includes('data-i18n-aria-label="search.filter_pills_aria"'));
    assert.ok(html.includes('margin-inline-end: 0.75rem;'));
    assert.ok(html.includes('data-i18n-title="braindump.fix_grammar_tip"'));
    assert.ok(html.includes('data-i18n-title="braindump.organize_note_tip"'));
    assert.ok(html.includes('id="view-braindump-related" style="margin-top: 1.5rem; display: none; padding-top: 1rem; border-top: 1px solid var(--border);"'));
  });

  test('CSS supports RTL alignment, dark/light contrast, large Android font wrapping/scrolling, and structural invariants', () => {
    const layoutCss = readRel('css/layout.css');
    const componentsCss = readRel('css/components.css');
    const mobileCss = readRel('css/mobile.css');

    assert.ok(layoutCss.includes('[dir="rtl"] .sync-icon-wrapper .sync-status-dot'), 'Sync dot must flip in RTL');
    assert.ok(layoutCss.includes('.sidebar:not(.collapsed) .nav-item'), 'Expanded sidebar/drawer nav items must allow wrapping');
    assert.ok(layoutCss.includes('.sidebar.mobile-open') && layoutCss.includes('overflow-y: auto'), 'Mobile drawer must scroll cleanly at large font sizes');

    assert.ok(componentsCss.includes('.auth-screen') && componentsCss.includes('overflow-y: auto'), 'Onboarding must scroll vertically when large fonts overflow');
    assert.ok(componentsCss.includes('overflow-wrap: anywhere'), 'Onboarding choice buttons must wrap long Arabic labels');

    assert.ok(mobileCss.includes('min-height: calc(56px + env(safe-area-inset-bottom, 0px))'), 'Bottom tab bar must grow with large fonts');
    assert.ok(mobileCss.includes('border: 1px solid var(--border-strong);'), 'Note color dot must remain visible in dark & light themes');
    assert.ok(mobileCss.includes('margin-inline-end: 8px !important;'), 'Note editor Quill toolbar formats must use logical margin');
    assert.ok(mobileCss.includes('#view-folder-dropdown-container'), 'Note editor folder trigger must truncate without pushing Save off-screen');

    // Reduced-motion block count invariant across all CSS files remains 3
    const reducedCount = [componentsCss, layoutCss, mobileCss, readRel('css/sections.css'), readRel('css/variables.css')]
      .map((css) => (css.match(/prefers-reduced-motion/g) || []).length)
      .reduce((a, b) => a + b, 0);
    assert.strictEqual(reducedCount, 3, 'CSS must keep exact 3 prefers-reduced-motion blocks');
  });

  test('Service worker CACHE_NAME is bumped to my-journey-v596', () => {
    const sw = readRel('sw.js');
    assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v596';"));
  });
});
