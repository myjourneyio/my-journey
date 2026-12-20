const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

const SECTION_FILES = [
  'account.js',
  'appearance.js',
  'ai.js',
  'billing.js',
  'backup.js',
  'notifications.js',
  'security.js',
  'accessibility.js',
  'about.js'
];

const REQUIRED_SETTINGS_API = [
  'init',
  'getSettings',
  'getNoteSetting',
  'getNoteSettings',
  'setNoteSetting',
  'getNotificationSetting',
  'getNotificationSettings',
  'getSecuritySetting',
  'getSecuritySettings',
  'getAccessibilitySetting',
  'getAccessibilitySettings',
  'setAccessibilitySetting',
  'playNotificationSound',
  'updateNotificationBadge',
  'lockApp',
  'switchTab',
  'syncControlsWithState',
  'updateStorageDisplay',
  'updateSyncStatusDisplay',
  'updatePlanDisplay',
  'exportNotesToMarkdown',
  'exportNotesToTxt',
  'captureSettingsSnapshot',
  'confirmAndSaveSettings',
  'cancelSettings',
  'onModalClosed',
  'hasUnsavedChanges'
];

test('every settings section file exists in js/settings/', () => {
  for (const file of SECTION_FILES) {
    const fullPath = path.join(root, 'js', 'settings', file);
    assert.ok(fs.existsSync(fullPath), 'Missing section file: ' + file);
    const stat = fs.statSync(fullPath);
    assert.ok(stat.size > 0, 'Section file must not be empty: ' + file);
  }
});

test('every settings section file is listed in sw.js ASSETS', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595';"), 'sw.js CACHE_NAME must be my-journey-v595');
  for (const file of SECTION_FILES) {
    const expected = `./js/settings/${file}`;
    assert.ok(sw.includes(`'${expected}'`), 'sw.js ASSETS must include ' + expected);
  }
});

test('every settings section script is loaded in index.html in order after settings.js', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const baseScript = '<script src="js/settings.js"></script>';
  const basePos = html.indexOf(baseScript);
  assert.ok(basePos > -1, 'index.html must include settings.js');

  let lastPos = basePos;
  for (const file of SECTION_FILES) {
    const scriptTag = `<script src="js/settings/${file}"></script>`;
    const pos = html.indexOf(scriptTag);
    assert.ok(pos > -1, 'index.html missing script tag for: ' + file);
    assert.ok(pos > lastPos, `script tag for ${file} must appear in order after previous script`);
    lastPos = pos;
  }
});

test('js/settings.js core exposes all 27 public API methods', () => {
  const settingsCode = fs.readFileSync(path.join(root, 'js', 'settings.js'), 'utf8');
  for (const apiName of REQUIRED_SETTINGS_API) {
    assert.ok(
      settingsCode.includes(apiName),
      'js/settings.js must define public API method: ' + apiName
    );
  }
});

test('executing settings scripts in browser-like sandbox defines window.Settings with full API', () => {
  const mockLocalStorage = {
    _data: {},
    getItem(k) { return this._data[k] || null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; },
    clear() { this._data = {}; }
  };

  const mockDocument = {
    documentElement: {
      style: {
        setProperty() {},
        removeProperty() {}
      },
      setAttribute() {},
      getAttribute() { return 'ltr'; },
      classList: { toggle() {} }
    },
    body: {
      style: {
        setProperty() {},
        removeProperty() {}
      },
      setAttribute() {},
      removeAttribute() {},
      dataset: { theme: 'light', density: 'comfortable' },
      classList: { toggle() {}, contains() { return false; }, add() {}, remove() {} }
    },
    querySelectorAll() { return []; },
    getElementById() { return null; },
    addEventListener() {}
  };

  const context = {
    window: {},
    document: mockDocument,
    localStorage: mockLocalStorage,
    console: { log() {}, warn() {}, error() {} },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    clearInterval() {},
    requestAnimationFrame() {}
  };
  context.window = context;

  vm.createContext(context);

  // 1. Run js/settings.js first
  const coreCode = fs.readFileSync(path.join(root, 'js', 'settings.js'), 'utf8');
  vm.runInContext(coreCode, context);

  assert.ok(context.window.Settings, 'window.Settings must be defined after running settings.js');

  // Verify all 25 public API methods are present on window.Settings
  for (const apiName of REQUIRED_SETTINGS_API) {
    assert.equal(
      typeof context.window.Settings[apiName],
      'function',
      'Settings API method must be a function: ' + apiName
    );
  }

  // 2. Run all section files in order
  for (const file of SECTION_FILES) {
    const sectionCode = fs.readFileSync(path.join(root, 'js', 'settings', file), 'utf8');
    vm.runInContext(sectionCode, context);
  }

  // Verify section globals are defined
  const expectedGlobals = [
    'SettingsAccount',
    'SettingsAppearance',
    'SettingsAI',
    'SettingsBilling',
    'SettingsBackup',
    'SettingsNotifications',
    'SettingsSecurity',
    'SettingsAccessibility',
    'SettingsAbout'
  ];

  for (const globalName of expectedGlobals) {
    assert.ok(
      context.window[globalName],
      'Global section module must be defined: ' + globalName
    );
  }
});

test('every element ID used in js/settings.js and js/settings/*.js exists in index.html, and all main IDs are preserved', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const idMatches = [...html.matchAll(/id=["']([^"']+)["']/g)].map(m => m[1]);
  const htmlIds = new Set(idMatches);

  function extractIds(code) {
    const ids = new Set();
    const getEl = [...code.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
    const qs = [...code.matchAll(/querySelector\(['"]#([^'"\s,.>\[]+)['"]\)/g)].map(m => m[1]);
    const qsa = [...code.matchAll(/querySelectorAll\(['"]#([^'"\s,.>\[]+)/g)].map(m => m[1]);
    [...getEl, ...qs, ...qsa].forEach(id => ids.add(id));
    return ids;
  }

  // (a) Every getElementById / querySelector ID used in js/settings.js and js/settings/*.js exists in index.html
  const allSettingsFiles = ['js/settings.js', ...SECTION_FILES.map(f => `js/settings/${f}`)];
  const allNewIds = new Set();

  for (const relPath of allSettingsFiles) {
    const code = fs.readFileSync(path.join(root, relPath), 'utf8');
    const fileIds = extractIds(code);
    for (const id of fileIds) {
      allNewIds.add(id);
      assert.ok(
        htmlIds.has(id),
        `ID "${id}" used in ${relPath} must exist in index.html`
      );
    }
  }

  // (b) Every ID that main's original settings.js used is still used somewhere in the new files
  const fixturePath = path.join(root, 'tests', 'fixtures', 'settings-main-ids.json');
  const mainIds = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

  for (const mainId of mainIds) {
    assert.ok(
      allNewIds.has(mainId),
      `Original ID "${mainId}" from main settings.js must still be used in new settings files`
    );
  }
});
test('syncControlsWithState executes cleanly without throwing ReferenceError: updateNotificationBadge is not defined', () => {
  const mockDocument = {
    getElementById(id) {
      return {
        id,
        value: '',
        checked: false,
        style: {},
        classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
        querySelector() { return null; },
        querySelectorAll() { return []; }
      };
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    documentElement: { style: { setProperty() {}, removeProperty() {} }, getAttribute() { return 'ltr'; }, dataset: {} },
    body: { style: { setProperty() {}, removeProperty() {} }, dataset: {} }
  };

  const context = {
    I18n: { getLocale() { return 'en'; }, t(k) { return k; } },
    Theme: { getMode() { return 'light'; } },
    document: mockDocument,
    localStorage: { getItem() { return null; }, setItem() {} },
    console: { log() {}, warn() {}, error() {} }
  };
  context.window = context;

  vm.createContext(context);
  const coreCode = fs.readFileSync(path.join(root, 'js', 'settings.js'), 'utf8');
  vm.runInContext(coreCode, context);

  // 1. Should not throw even before SettingsNotifications is loaded
  assert.doesNotThrow(() => {
    context.window.Settings.syncControlsWithState();
  }, 'syncControlsWithState must not throw when SettingsNotifications is absent');

  // 2. Should delegate to SettingsNotifications.updateNotificationBadge when present
  let badgeUpdated = false;
  context.window.SettingsNotifications = {
    updateNotificationBadge() {
      badgeUpdated = true;
    }
  };

  assert.doesNotThrow(() => {
    context.window.Settings.syncControlsWithState();
  });
  assert.equal(badgeUpdated, true, 'syncControlsWithState must delegate to SettingsNotifications.updateNotificationBadge');
});

test('opening settings closes mobile sidebar drawer and opens modal-settings', () => {
  const elements = {};
  const listeners = {};
  function makeEl(id) {
    return {
      id,
      classList: {
        _classes: new Set(),
        add(c) { this._classes.add(c); },
        remove(c) { this._classes.delete(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (this._classes.has(c)) this._classes.delete(c);
            else this._classes.add(c);
          } else if (force) {
            this._classes.add(c);
          } else {
            this._classes.delete(c);
          }
        },
        contains(c) { return this._classes.has(c); }
      },
      style: { setProperty() {}, removeProperty() {} },
      addEventListener(evt, fn) {
        listeners[id + ':' + evt] = fn;
      },
      querySelectorAll() { return []; },
      querySelector() { return null; }
    };
  }

  elements['settings-btn'] = makeEl('settings-btn');
  elements['sidebar'] = makeEl('sidebar');
  elements['sidebar-backdrop'] = makeEl('sidebar-backdrop');
  elements['modal-settings'] = makeEl('modal-settings');

  let openedModalId = null;
  const mockDocument = {
    getElementById(id) {
      if (!elements[id]) elements[id] = makeEl(id);
      return elements[id];
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener(evt, fn) {
      listeners['document:' + evt] = fn;
    },
    documentElement: { style: { setProperty() {}, removeProperty() {} }, getAttribute() { return 'ltr'; }, setAttribute() {}, removeAttribute() {}, dataset: {} },
    body: { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {}, dataset: { theme: 'light', density: 'comfortable' } }
  };

  const context = {
    I18n: { getLocale() { return 'en'; }, getDirection() { return 'ltr'; }, t(k) { return k; } },
    Theme: { getMode() { return 'light'; } },
    App: {
      openModal(id) {
        openedModalId = id;
        elements['modal-settings'].classList.add('active');
      }
    },
    document: mockDocument,
    localStorage: { getItem() { return null; }, setItem() {} },
    console: { log() {}, warn() {}, error() {} }
  };
  context.window = context;

  vm.createContext(context);
  const coreCode = fs.readFileSync(path.join(root, 'js', 'settings.js'), 'utf8');
  vm.runInContext(coreCode, context);

  // Initialize Settings to wire up event listeners
  context.window.Settings.init();

  // Simulate mobile drawer open
  elements['sidebar'].classList.add('mobile-open');
  elements['sidebar-backdrop'].classList.add('active');
  assert.equal(elements['sidebar'].classList.contains('mobile-open'), true);
  assert.equal(elements['sidebar-backdrop'].classList.contains('active'), true);

  // Trigger settings button click
  const clickHandler = listeners['settings-btn:click'];
  assert.equal(typeof clickHandler, 'function', 'settingsBtn click handler must be registered');
  clickHandler();

  assert.equal(elements['sidebar'].classList.contains('mobile-open'), false, 'mobile-open must be removed on settings open');
  assert.equal(elements['sidebar-backdrop'].classList.contains('active'), false, 'sidebar-backdrop active must be removed');
  assert.equal(openedModalId, 'modal-settings', 'modal-settings must be opened');
});

test('theme draft and persistence: selecting dark theme drafts preview and reverts on close unless saved', () => {
  let savedThemeInStorage = 'system';
  let appliedTheme = 'system';

  const mockDocument = {
    getElementById() { return null; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener() {},
    documentElement: {
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      getAttribute() { return 'ltr'; },
      setAttribute() {},
      removeAttribute() {}
    },
    body: {
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      setAttribute() {},
      removeAttribute() {}
    }
  };

  const context = {
    setTimeout,
    clearTimeout,
    I18n: { getLocale() { return 'en'; }, getDirection() { return 'ltr'; }, t(k) { return k; } },
    Theme: {
      getMode() { return savedThemeInStorage; },
      preview(m) {
        appliedTheme = m;
      },
      setMode(m) {
        appliedTheme = m;
        savedThemeInStorage = m;
      }
    },
    document: mockDocument,
    localStorage: {
      getItem(k) { return k === 'mj_theme' ? savedThemeInStorage : null; },
      setItem(k, v) { if (k === 'mj_theme') savedThemeInStorage = v; }
    },
    console: { log() {}, warn() {}, error() {} }
  };
  context.window = context;

  vm.createContext(context);
  const coreCode = fs.readFileSync(path.join(root, 'js', 'settings.js'), 'utf8');
  vm.runInContext(coreCode, context);

  context.window.Settings.init();
  context.window.Settings.captureSettingsSnapshot();
  assert.equal(context.window.Settings.hasUnsavedChanges(), false);

  // User selects dark theme (draft / preview)
  context.window.Settings.setDraftThemeMode('dark');
  context.window.Theme.preview('dark');

  // Preview shows dark, but storage remains system default and changes are dirty
  assert.equal(appliedTheme, 'dark');
  assert.equal(savedThemeInStorage, 'system');
  assert.equal(context.window.Settings.hasUnsavedChanges(), true);

  // User picks the original theme again ('system'): dirty state recomputes to false
  context.window.Settings.setDraftThemeMode('system');
  context.window.Theme.preview('system');
  assert.equal(context.window.Settings.hasUnsavedChanges(), false, 'Reverting to snapshot theme must clear dirty state');

  // User selects dark theme again and closes without save: reverts to saved snapshot
  context.window.Settings.setDraftThemeMode('dark');
  context.window.Theme.preview('dark');
  assert.equal(context.window.Settings.hasUnsavedChanges(), true);
  context.window.Settings.onModalClosed();
  assert.equal(appliedTheme, 'system');
  assert.equal(savedThemeInStorage, 'system');
  assert.equal(context.window.Settings.hasUnsavedChanges(), false);

  // User drafts dark again and confirms/saves
  context.window.Settings.setDraftThemeMode('dark');
  context.window.Theme.preview('dark');
  assert.equal(context.window.Settings.hasUnsavedChanges(), true);

  context.window.Settings.confirmAndSaveSettings();
  assert.equal(appliedTheme, 'dark');
  assert.equal(savedThemeInStorage, 'dark');
  assert.equal(context.window.Settings.hasUnsavedChanges(), false);
});

test('unsaved changes modal markup, i18n keys, and exit interception', () => {
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const enJson = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'en.json'), 'utf8'));
  const arJson = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'ar.json'), 'utf8'));
  const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

  // Modal dialog elements in index.html
  assert.ok(indexHtml.includes('id="modal-settings-unsaved"'), 'modal-settings-unsaved must exist in index.html');
  assert.ok(indexHtml.includes('id="settings-unsaved-keep-btn"'), 'settings-unsaved-keep-btn must exist');
  assert.ok(indexHtml.includes('id="settings-unsaved-discard-btn"'), 'settings-unsaved-discard-btn must exist');
  assert.ok(indexHtml.includes('id="settings-unsaved-save-btn"'), 'settings-unsaved-save-btn must exist');
  assert.ok(indexHtml.includes('role="alertdialog"'), 'modal-settings-unsaved must be an alertdialog');

  // i18n keys exist and contain zero emojis
  const requiredKeys = [
    'settings.unsaved_confirm_title',
    'settings.unsaved_confirm_desc',
    'settings.unsaved_confirm_discard',
    'settings.unsaved_confirm_keep'
  ];
  const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  for (const k of requiredKeys) {
    assert.ok(enJson[k], `Missing EN key: ${k}`);
    assert.ok(arJson[k], `Missing AR key: ${k}`);
    assert.ok(!emojiRegex.test(enJson[k]), `EN key ${k} must not contain emojis`);
    assert.ok(!emojiRegex.test(arJson[k]), `AR key ${k} must not contain emojis`);
  }

  // app.js intercepts exit on Escape, overlay click, and close button when unsaved changes exist
  assert.ok(appJs.includes("openModal('modal-settings-unsaved')"), 'app.js must trigger modal-settings-unsaved');
  assert.ok(appJs.includes('hasUnsavedChanges'), 'app.js must check hasUnsavedChanges before closing modal-settings');
});

test('index.html loads early theme resolution script in head', () => {
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('<script src="js/early-theme.js"></script>'));
  const earlyThemeJs = fs.readFileSync(path.join(root, 'js', 'early-theme.js'), 'utf8');
  assert.ok(earlyThemeJs.includes("var savedTheme = localStorage.getItem('mj_theme')"));
  assert.ok(earlyThemeJs.includes("document.documentElement.dataset.theme = effectiveTheme;"));
});

test('Batch D P1-16: css/mobile.css renders #modal-settings as full-screen sheet with horizontal scroll nav and LTR/RTL mask-image fades', () => {
  const mobileCss = fs.readFileSync(path.join(root, 'css', 'mobile.css'), 'utf8');

  assert.match(mobileCss, /#modal-settings\s*\{[^}]*padding:\s*0\s*!important;[^}]*align-items:\s*stretch\s*!important;/m);
  assert.match(mobileCss, /#modal-settings\s+\.modal-settings-dialog\s*\{[^}]*width:\s*100%\s*!important;[^}]*max-width:\s*100%\s*!important;[^}]*height:\s*100dvh\s*!important;[^}]*height:\s*var\(--vvh,\s*100dvh\)\s*!important;[^}]*max-height:\s*100dvh\s*!important;[^}]*max-height:\s*var\(--vvh,\s*100dvh\)\s*!important;[^}]*margin:\s*0\s*!important;[^}]*border-radius:\s*0\s*!important;[^}]*padding-top:\s*env\(safe-area-inset-top,\s*0px\)\s*!important;/m);
  assert.match(mobileCss, /#modal-settings\s+\.settings-layout\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*!important;[^}]*grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)\s*!important;/m);
  assert.match(mobileCss, /#modal-settings\s+\.settings-nav\s*\{[^}]*flex-direction:\s*row\s*!important;[^}]*overflow-x:\s*auto\s*!important;[^}]*mask-image:\s*linear-gradient\(to\s+right,\s*#000\s+calc\(100%\s*-\s*24px\),\s*transparent\s+100%\);[^}]*-webkit-mask-image:\s*linear-gradient\(to\s+right,\s*#000\s+calc\(100%\s*-\s*24px\),\s*transparent\s+100%\);/m);
  assert.match(mobileCss, /\[dir="rtl"\]\s+#modal-settings\s+\.settings-nav\s*\{[^}]*mask-image:\s*linear-gradient\(to\s+left,\s*#000\s+calc\(100%\s*-\s*24px\),\s*transparent\s+100%\);[^}]*-webkit-mask-image:\s*linear-gradient\(to\s+left,\s*#000\s+calc\(100%\s*-\s*24px\),\s*transparent\s+100%\);/m);
  assert.match(mobileCss, /#modal-settings\s+\.settings-nav-item\s*\{[^}]*min-height:\s*44px\s*!important;[^}]*height:\s*44px;/m);
  assert.match(mobileCss, /#modal-settings\s+\.modal-settings-footer\s*\{[^}]*min-height:\s*56px\s*!important;[^}]*flex-direction:\s*row\s*!important;[^}]*justify-content:\s*space-between\s*!important;[^}]*safe-area-inset-bottom/m);
  assert.match(mobileCss, /#cancel-settings-btn,\s*#save-settings-btn\s*\{[^}]*min-height:\s*44px\s*!important;[^}]*height:\s*44px\s*!important;/m);
});

test('Batch D P1-19: SettingsNotifications.playNotificationSound() works without ReferenceError via Settings.getNotificationSettings and falls back to chime', () => {
  const createdOscillators = [];
  let savedNotifJson = null;

  class MockAudioContext {
    constructor() {
      this.currentTime = 0;
      this.destination = {};
    }
    createOscillator() {
      const freqCalls = [];
      const osc = {
        type: '',
        frequency: {
          setValueAtTime: (hz, t) => freqCalls.push({ kind: 'set', hz, t }),
          exponentialRampToValueAtTime: (hz, t) => freqCalls.push({ kind: 'ramp', hz, t })
        },
        freqCalls,
        started: false,
        stoppedAt: null,
        connect() {},
        start() { this.started = true; },
        stop(t) { this.stoppedAt = t; }
      };
      createdOscillators.push(osc);
      return osc;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {}
        },
        connect() {}
      };
    }
  }

  const mockDocument = {
    documentElement: { style: { setProperty() {}, removeProperty() {} }, getAttribute() { return 'ltr'; }, setAttribute() {}, dataset: {} },
    body: { style: { setProperty() {}, removeProperty() {} }, dataset: { theme: 'light', density: 'comfortable' }, classList: { toggle() {}, contains() { return false; }, add() {}, remove() {} } },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    getElementById() { return null; },
    addEventListener() {}
  };

  const context = {
    window: {},
    document: mockDocument,
    AudioContext: MockAudioContext,
    localStorage: {
      getItem(k) { return k === 'mj_notification_settings' ? savedNotifJson : null; },
      setItem(k, v) { if (k === 'mj_notification_settings') savedNotifJson = String(v); },
      removeItem() {}
    },
    console: { log() {}, warn() {}, error() {} },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    clearInterval() {},
    requestAnimationFrame() {}
  };
  context.window = context;

  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js', 'settings.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js', 'settings', 'notifications.js'), 'utf8'), context);

  // 1. Direct call before setupEventListeners() must not throw ReferenceError and falls back to 'chime'
  assert.doesNotThrow(() => {
    context.window.SettingsNotifications.playNotificationSound();
  }, 'playNotificationSound() must not throw ReferenceError before setupEventListeners()');
  assert.equal(createdOscillators.length, 1);
  assert.equal(createdOscillators[0].type, 'triangle', 'Default fallback sound must be chime (triangle)');
  assert.equal(createdOscillators[0].freqCalls[0].hz, 587.33);
  assert.equal(createdOscillators[0].started, true);

  // 2. When Settings.getNotificationSettings() returns gentle, uses sine/440
  const origGetNotif = context.window.Settings.getNotificationSettings;
  context.window.Settings.getNotificationSettings = () => ({ sound: 'gentle' });
  context.window.SettingsNotifications.playNotificationSound();
  assert.equal(createdOscillators.length, 2);
  assert.equal(createdOscillators[1].type, 'sine');
  assert.equal(createdOscillators[1].freqCalls[0].hz, 440);

  // 3. When Settings.getNotificationSettings() returns empty object, falls back to 'chime'
  context.window.Settings.getNotificationSettings = () => ({});
  context.window.SettingsNotifications.playNotificationSound();
  assert.equal(createdOscillators.length, 3);
  assert.equal(createdOscillators[2].type, 'triangle');

  // 4. Mute plays no audio
  context.window.Settings.getNotificationSettings = () => ({ sound: 'mute' });
  context.window.SettingsNotifications.playNotificationSound();
  assert.equal(createdOscillators.length, 3);

  // 5. Fallback to opts.getNotificationSettings when window.Settings is absent
  context.window.Settings.getNotificationSettings = origGetNotif;
  context.window.SettingsNotifications.setupEventListeners({
    getNotificationSettings: () => ({ sound: 'gentle' }),
    markSettingsDirty: () => {}
  });
  const savedSettingsObj = context.window.Settings;
  context.window.Settings = undefined;
  assert.doesNotThrow(() => {
    context.window.SettingsNotifications.playNotificationSound();
  });
  assert.equal(createdOscillators.length, 4);
  assert.equal(createdOscillators[3].type, 'sine');
  context.window.Settings = savedSettingsObj;
});
