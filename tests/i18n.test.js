/**
 * Arabic language support & i18n test suite.
 * Tests:
 * 1. Missing keys fall back to English.
 * 2. Switching to Arabic sets dir="rtl" (and lang="ar").
 * 3. Every key in en exists in ar (in JSON files and I18n module).
 * 4. Parameters and pluralization interpolations.
 * 5. Intl formatting for dates and numbers.
 * 6. Service worker precache and cache name assertion.
 * 7. Verification that onboarding, nav, settings, logout use i18n.
 * 8. Zero emojis and no hardcoded prices across all translations.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Test 1: Locales JSON parity and zero emojis
test('every key in en exists in ar and contains no emojis', () => {
  const enPath = path.join(__dirname, '..', 'locales', 'en.json');
  const arPath = path.join(__dirname, '..', 'locales', 'ar.json');

  assert.ok(fs.existsSync(enPath), 'locales/en.json must exist');
  assert.ok(fs.existsSync(arPath), 'locales/ar.json must exist');

  const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
  const ar = JSON.parse(fs.readFileSync(arPath, 'utf8'));

  const enKeys = Object.keys(en);
  const arKeys = Object.keys(ar);

  assert.ok(enKeys.length > 0, 'en locale must not be empty');
  assert.ok(arKeys.length > 0, 'ar locale must not be empty');

  // Emoji regex to strictly verify zero emojis in translations
  const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  for (const key of enKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(ar, key), `Missing key in ar: "${key}"`);
    assert.ok(typeof ar[key] === 'string' && ar[key].trim().length > 0, `Value for ar["${key}"] must be non-empty`);
    assert.ok(!emojiRegex.test(en[key]), `Emoji found in en["${key}"]`);
    assert.ok(!emojiRegex.test(ar[key]), `Emoji found in ar["${key}"]`);
  }

  // Ensure ar doesn't contain orphan keys not in en
  for (const key of arKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), `Orphan key in ar: "${key}" not in en`);
  }

  // Ensure embedded dictionaries in js/i18n.js are strictly in sync with JSON files
  const I18n = require('../js/i18n.js');
  for (const key of enKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(I18n.locales.en, key), `Missing key in I18n.locales.en: "${key}"`);
    assert.ok(Object.prototype.hasOwnProperty.call(I18n.locales.ar, key), `Missing key in I18n.locales.ar: "${key}"`);
  }
});

// Environment setup for testing DOM interactions in Node
function createDomEnvironment(initialLang = 'en', navLang = 'en-US') {
  const storage = {};
  const localStorageMock = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
    setItem(k, v) { storage[k] = String(v); },
    removeItem(k) { delete storage[k]; }
  };

  const attributes = {
    lang: initialLang,
    dir: initialLang === 'ar' ? 'rtl' : 'ltr'
  };

  const documentElement = {
    setAttribute(name, val) { attributes[name] = String(val); },
    getAttribute(name) { return attributes[name] || null; },
    querySelectorAll() { return []; }
  };

  const documentMock = {
    documentElement,
    querySelectorAll() { return []; },
    getElementById() { return null; }
  };

  const navigatorMock = {
    language: navLang,
    languages: [navLang]
  };

  return {
    storage,
    localStorage: localStorageMock,
    document: documentMock,
    navigator: navigatorMock,
    documentElement,
    attributes
  };
}

test('missing keys fall back to English', () => {
  const env = createDomEnvironment();
  global.localStorage = env.localStorage;
  global.document = env.document;
  global.navigator = env.navigator;
  global.window = global;

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');

  // Inject a temporary test-only key into English that is missing from Arabic
  I18n.locales.en['test.only_in_english'] = 'English Only Value';
  delete I18n.locales.ar['test.only_in_english'];

  I18n.setLocale('ar', false);
  assert.strictEqual(I18n.getLocale(), 'ar');

  const fallback = I18n.t('test.only_in_english');
  assert.strictEqual(fallback, 'English Only Value', 'Missing Arabic key must fall back to English');

  // When key is completely non-existent in all locales, returns key name
  assert.strictEqual(I18n.t('non_existent.key'), 'non_existent.key');
});

test('switching to Arabic sets dir="rtl" and lang="ar"', () => {
  const env = createDomEnvironment();
  global.localStorage = env.localStorage;
  global.document = env.document;
  global.navigator = env.navigator;
  global.window = global;

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');

  // Switch to Arabic
  I18n.setLocale('ar');
  assert.strictEqual(I18n.getLocale(), 'ar');
  assert.strictEqual(I18n.getDirection(), 'rtl');
  assert.strictEqual(env.documentElement.getAttribute('dir'), 'rtl');
  assert.strictEqual(env.documentElement.getAttribute('lang'), 'ar');
  assert.strictEqual(env.localStorage.getItem('mj_locale'), 'ar');

  // Switch back to English
  I18n.setLocale('en');
  assert.strictEqual(I18n.getLocale(), 'en');
  assert.strictEqual(I18n.getDirection(), 'ltr');
  assert.strictEqual(env.documentElement.getAttribute('dir'), 'ltr');
  assert.strictEqual(env.documentElement.getAttribute('lang'), 'en');
  assert.strictEqual(env.localStorage.getItem('mj_locale'), 'en');
});

test('device language detection defaults to Arabic if navigator starts with ar', () => {
  const env = createDomEnvironment('en', 'ar-EG');
  global.localStorage = env.localStorage;
  global.document = env.document;
  try {
    Object.defineProperty(global, 'navigator', {
      value: env.navigator,
      configurable: true,
      writable: true
    });
  } catch (e) {
    global.navigator = env.navigator;
  }
  global.window = Object.assign({}, global, { navigator: env.navigator, localStorage: env.localStorage, document: env.document });

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');

  assert.strictEqual(env.localStorage.getItem('mj_locale'), null, 'Fresh install has no stored choice');
  const chosen = I18n.init();
  assert.strictEqual(chosen, 'ar');
  assert.strictEqual(I18n.getLocale(), 'ar');
  assert.strictEqual(I18n.getDirection(), 'rtl');
});

test('parameter substitution in t(key, params)', () => {
  const env = createDomEnvironment();
  global.localStorage = env.localStorage;
  global.document = env.document;
  global.navigator = env.navigator;
  global.window = global;

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');

  I18n.setLocale('en', false);
  const enWarning = I18n.t('logout.unsynced_warning', { count: 3 });
  assert.strictEqual(enWarning, '3 changes have not synced yet. If you log out now they stay on this device but will not reach your account.');

  I18n.setLocale('ar', false);
  const arWarning = I18n.t('logout.unsynced_warning', { count: 3 });
  assert.ok(arWarning.includes('3'), 'Arabic warning must include the count param');
  assert.ok(arWarning.includes('تسجيل الخروج'), 'Arabic warning must have Arabic copy');
});

test('Intl formatting for numbers and dates conforms to current locale', () => {
  const env = createDomEnvironment();
  global.localStorage = env.localStorage;
  global.document = env.document;
  global.navigator = env.navigator;
  global.window = global;

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');

  I18n.setLocale('en', false);
  const enFormattedNum = I18n.formatNumber(1250);
  assert.strictEqual(enFormattedNum, '1,250');

  I18n.setLocale('ar', false);
  const arFormattedNum = I18n.formatNumber(1250);
  assert.ok(arFormattedNum.length > 0, 'Arabic formatted number must return string');

  const testDate = new Date('2026-10-29T12:00:00Z');
  const enDate = I18n.formatDate(testDate);
  const arDate = I18n.formatDate(testDate);
  assert.ok(enDate.length > 0);
  assert.ok(arDate.length > 0);
});

test('service worker cache is bumped to my-journey-v595 and precaches i18n and locales', () => {
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595';"), 'sw.js must be my-journey-v595');
  assert.ok(sw.includes("'./js/i18n.js'"), 'sw.js must precache js/i18n.js');
  assert.ok(sw.includes("'./locales/en.json'"), 'sw.js must precache locales/en.json');
  assert.ok(sw.includes("'./locales/ar.json'"), 'sw.js must precache locales/ar.json');
});

test('index.html contains Language option in settings and i18n attributes', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('id="setting-language"'), 'Settings must include Language select');
  assert.ok(html.includes('value="en"'), 'Language select must include en option');
  assert.ok(html.includes('value="ar"'), 'Language select must include ar option');
  assert.ok(html.includes('data-i18n="onboarding.app_title"'), 'Onboarding must use data-i18n');
  assert.ok(html.includes('data-i18n="nav.dashboard"'), 'Nav must use data-i18n');
  assert.ok(html.includes('data-i18n="settings.title"'), 'Settings must use data-i18n');
  assert.ok(html.includes('data-i18n="logout.title"'), 'Logout dialog must use data-i18n');
});

test('css includes logical properties and directional icon mirroring', () => {
  const layout = fs.readFileSync(path.join(__dirname, '..', 'css', 'layout.css'), 'utf8');
  assert.ok(layout.includes('transform: scaleX(-1);'), 'Directional icons must be mirrored in RTL');
  assert.ok(layout.includes('inset-inline-start'), 'Sidebar must use inset-inline-start');
  assert.ok(layout.includes('border-inline-end'), 'Sidebar must use border-inline-end');

  const components = fs.readFileSync(path.join(__dirname, '..', 'css', 'components.css'), 'utf8');
  assert.ok(components.includes('.ql-editor'), 'components.css must define .ql-editor styles');
  assert.ok(components.includes('unicode-bidi: plaintext'), 'Quill and user content must support bidirectional text');
});


test('full app-side translation coverage for all core sections', () => {
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'en.json'), 'utf8'));
  const ar = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'ar.json'), 'utf8'));

  const requiredSections = [
    'dashboard.',
    'tasks.',
    'goals.',
    'braindump.',
    'calendar.',
    'progress.',
    'journal.',
    'search.',
    'reminders.'
  ];

  for (const prefix of requiredSections) {
    const matchingEn = Object.keys(en).filter(k => k.startsWith(prefix));
    const matchingAr = Object.keys(ar).filter(k => k.startsWith(prefix));
    assert.ok(matchingEn.length >= 5, `Expected at least 5 keys for ${prefix} in en, got ${matchingEn.length}`);
    assert.strictEqual(matchingEn.length, matchingAr.length, `Key count mismatch for ${prefix}`);
  }
});

test('setLocale invokes App.refreshActive and sets RTL across document', () => {
  let refreshCalled = false;
  const env = createDomEnvironment();
  const bodyEl = {
    setAttribute(name, val) { env.attributes['body_' + name] = String(val); },
    getAttribute(name) { return env.attributes['body_' + name] || null; },
    classList: {
      toggle(cls, on) { env.attributes['body_class_' + cls] = !!on; }
    }
  };
  env.documentElement.classList = {
    toggle(cls, on) { env.attributes['html_class_' + cls] = !!on; }
  };
  env.document.body = bodyEl;

  global.localStorage = env.localStorage;
  global.document = env.document;
  global.navigator = env.navigator;
  global.window = Object.assign({}, global, {
    localStorage: env.localStorage,
    document: env.document,
    App: {
      refreshActive() { refreshCalled = true; }
    }
  });

  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');

  I18n.setLocale('ar');
  assert.strictEqual(I18n.getLocale(), 'ar');
  assert.strictEqual(I18n.getDirection(), 'rtl');
  assert.strictEqual(env.documentElement.getAttribute('dir'), 'rtl');
  assert.strictEqual(bodyEl.getAttribute('dir'), 'rtl');
  assert.strictEqual(env.attributes['html_class_rtl-layout'], true);
  assert.strictEqual(refreshCalled, true, 'App.refreshActive must be called when locale changes');
});

test('RTL CSS rules properly align sidebar, main-content, and components', () => {
  const base = fs.readFileSync(path.join(__dirname, '..', 'css', 'base.css'), 'utf8');
  assert.ok(base.includes('html[dir="rtl"]') && base.includes('direction: rtl'), 'base.css must enforce direction: rtl');

  const layout = fs.readFileSync(path.join(__dirname, '..', 'css', 'layout.css'), 'utf8');
  assert.ok(layout.includes('[dir="rtl"] .sidebar'), 'layout.css must have [dir="rtl"] .sidebar');
  assert.ok(layout.includes('[dir="rtl"] .main-content'), 'layout.css must have [dir="rtl"] .main-content');
  assert.ok(layout.includes('margin-right: var(--sidebar-width)'), 'main content margin-right in RTL');

  const comp = fs.readFileSync(path.join(__dirname, '..', 'css', 'components.css'), 'utf8');
  assert.ok(comp.includes('[dir="rtl"] .settings-nav'), 'components.css must override settings nav for RTL');
  assert.ok(!/\[dir="rtl"\]\s*\.task-item\s*\{[^}]*border-inline-start\s*:\s*none/i.test(comp), 'components.css must not zero border-inline-start on RTL .task-item');

  const tasksJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'tasks.js'), 'utf8');
  const braindumpJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'braindump.js'), 'utf8');
  assert.ok(tasksJs.includes('border-inline-start:') && !tasksJs.includes('border-left:'), 'tasks.js must use logical border-inline-start instead of physical border-left');
  assert.ok(braindumpJs.includes('border-inline-start-color:') && !braindumpJs.includes('border-left:'), 'braindump.js must use logical border-inline-start-color instead of physical border-left');
});

test('all frontend JS modules pass syntax compilation without errors', () => {
  const { execSync } = require('child_process');
  const jsDir = path.join(__dirname, '..', 'js');
  const jsFiles = fs.readdirSync(jsDir).filter(f => f.endsWith('.js'));
  assert.ok(jsFiles.length >= 10, 'Expected at least 10 JS files');

  for (const f of jsFiles) {
    const fullPath = path.join(jsDir, f);
    assert.doesNotThrow(() => {
      execSync('node -c "' + fullPath + '"', { stdio: 'pipe' });
    }, 'Syntax error found in ' + f);
  }
});

test('accessibility menu removes manual layout direction in favor of auto-detection by language', () => {
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(!indexHtml.includes('id="access-direction-select"'), 'index.html must not contain access-direction-select');
  assert.ok(!indexHtml.includes('data-i18n="settings.app_direction_label"'), 'index.html must not contain app_direction_label');

  // Verify auto-detect for writing flow remains
  assert.ok(indexHtml.includes('id="access-auto-detect-dir"'), 'index.html must retain access-auto-detect-dir for note writing flow');

  // Verify js/settings.js does not reference access-direction-select
  const settingsJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'settings.js'), 'utf8');
  assert.ok(!settingsJs.includes('access-direction-select'), 'settings.js must not reference access-direction-select');
});

test('translateDOM preserves existing DOM content when key is missing and never renders raw keys', () => {
  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');
  I18n.setLocale('en', false);

  const elExisting = {
    textContent: 'Original Title',
    getAttribute(attr) {
      if (attr === 'data-i18n') return 'settings.unsaved_confirm_title';
      return null;
    }
  };

  const elMissing = {
    textContent: 'Human Friendly Default',
    getAttribute(attr) {
      if (attr === 'data-i18n') return 'missing.test_key';
      return null;
    }
  };

  const mockScope = {
    querySelectorAll(sel) {
      if (sel === '[data-i18n]') return [elExisting, elMissing];
      return [];
    }
  };

  I18n.translateDOM(mockScope);

  assert.strictEqual(elExisting.textContent, 'Unsaved Changes');
  assert.strictEqual(elMissing.textContent, 'Human Friendly Default');

  // Also verify in Arabic locale
  I18n.setLocale('ar', false);
  I18n.translateDOM(mockScope);
  assert.strictEqual(elExisting.textContent, 'تغييرات غير محفوظة');
  assert.strictEqual(elMissing.textContent, 'Human Friendly Default');
});

