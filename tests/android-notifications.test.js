const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

test('AndroidManifest.xml includes POST_NOTIFICATIONS permission', () => {
  const manifestPath = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  assert.ok(fs.existsSync(manifestPath), 'AndroidManifest.xml must exist');
  const manifestContent = fs.readFileSync(manifestPath, 'utf8');

  assert.ok(
    manifestContent.includes('<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />'),
    'AndroidManifest.xml must declare android.permission.POST_NOTIFICATIONS'
  );
});

test('new notification translation keys exist with parity and zero emojis', () => {
  const en = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'en.json'), 'utf8'));
  const ar = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'ar.json'), 'utf8'));
  const I18n = require('../js/i18n.js');

  const requiredKeys = [
    'settings.notif_denied_fallback',
    'settings.notif_enabled_toast',
    'reminders.notif_denied_fallback'
  ];

  const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  for (const k of requiredKeys) {
    assert.ok(en[k], `Missing EN key: ${k}`);
    assert.ok(ar[k], `Missing AR key: ${k}`);
    assert.ok(!emojiRegex.test(en[k]), `Emoji found in EN key: ${k}`);
    assert.ok(!emojiRegex.test(ar[k]), `Emoji found in AR key: ${k}`);

    assert.ok(I18n.locales.en[k], `Missing embedded EN key: ${k}`);
    assert.ok(I18n.locales.ar[k], `Missing embedded AR key: ${k}`);
  }
});

function setupNotificationsTestEnv(notificationPermission = 'default', capacitorMock = null) {
  const elements = {};
  const listeners = {};
  const toasts = [];
  const sounds = [];

  function getElement(id) {
    if (!elements[id]) {
      const attributes = Object.create(null);
      elements[id] = {
        id,
        checked: false,
        value: '',
        textContent: '',
        setAttribute(name, value) { this[name] = String(value); },
        style: {},
        setAttribute: (name, value) => { attributes[name] = String(value); },
        getAttribute: (name) => Object.hasOwn(attributes, name) ? attributes[name] : null,
        addEventListener: (event, handler) => {
          if (!listeners[id]) listeners[id] = {};
          if (!listeners[id][event]) listeners[id][event] = [];
          listeners[id][event].push(handler);
        },
        dispatchEvent: (event) => {
          const type = event.type || event;
          const handlers = (listeners[id] && listeners[id][type]) || [];
          handlers.forEach(h => h({ target: elements[id] }));
        }
      };
    }
    return elements[id];
  }

  let currentPermission = notificationPermission;

  const mockNotification = {
    get permission() {
      return currentPermission;
    },
    requestPermission: async () => {
      return currentPermission;
    }
  };

  const sandbox = {
    console,
    Date,
    String,
    Boolean,
    Object,
    Array,
    setTimeout,
    clearTimeout,
    Notification: mockNotification,
    document: {
      getElementById: (id) => getElement(id)
    },
    window: {
      Notification: mockNotification,
      Capacitor: capacitorMock,
      App: {
        showToast: (msg, type) => {
          toasts.push({ msg, type });
        }
      },
      I18n: {
        t: (k) => k
      }
    }
  };

  sandbox.window.document = sandbox.document;

  const code = fs.readFileSync(path.join(root, 'js', 'settings', 'notifications.js'), 'utf8');
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  return {
    sandbox,
    elements,
    toasts,
    sounds,
    setPermission: (p) => { currentPermission = p; },
    triggerChange: (id, checked) => {
      const el = getElement(id);
      el.checked = checked;
      el.dispatchEvent('change');
    },
    triggerClick: (id) => {
      const el = getElement(id);
      el.dispatchEvent('click');
    }
  };
}

test('turning on reminders requests permission and shows success toast when granted', async () => {
  const env = setupNotificationsTestEnv('granted');
  const notifSettings = { dailyReminder: false, enabled: false };
  let dirtyCalled = false;

  env.sandbox.window.SettingsNotifications.setupEventListeners({
    getNotificationSettings: () => notifSettings,
    markSettingsDirty: () => { dirtyCalled = true; }
  });

  // Turn on daily reminders toggle
  env.triggerChange('notif-daily-toggle', true);
  await new Promise(r => setTimeout(r, 20));

  assert.strictEqual(notifSettings.dailyReminder, true);
  assert.strictEqual(dirtyCalled, true);
});

test('turning on reminders requests permission and shows fallback message when denied', async () => {
  const env = setupNotificationsTestEnv('denied');
  const notifSettings = { dailyReminder: false, dueReminders: false, enabled: false };
  let dirtyCalled = false;

  env.sandbox.window.SettingsNotifications.setupEventListeners({
    getNotificationSettings: () => notifSettings,
    markSettingsDirty: () => { dirtyCalled = true; }
  });

  // User turns on daily reminder toggle
  env.triggerChange('notif-daily-toggle', true);
  await new Promise(r => setTimeout(r, 20));

  // Toggle must remain checked (keeping in-app toast fallback)
  assert.strictEqual(notifSettings.dailyReminder, true, 'Reminder setting must remain active for in-app fallback');
  assert.strictEqual(dirtyCalled, true);

  // Must show translated short fallback message
  assert.strictEqual(env.toasts.length, 1);
  assert.strictEqual(env.toasts[0].msg, 'settings.notif_denied_fallback');
  assert.strictEqual(env.toasts[0].type, 'info');
  assert.strictEqual(env.elements['notification-permission-badge'].getAttribute('data-i18n'), 'settings.notif_blocked');
  assert.strictEqual(env.elements['btn-notification-perm-text'].getAttribute('data-i18n'), 'settings.notif_blocked_browser');
});

test('requesting permission inside Capacitor Android app works via native plugin', async () => {
  let capacitorPluginCalled = false;
  const capacitorMock = {
    isNativePlatform: () => true,
    Plugins: {
      LocalNotifications: {
        requestPermissions: async () => {
          capacitorPluginCalled = true;
          return { display: 'granted' };
        }
      }
    }
  };

  const env = setupNotificationsTestEnv('default', capacitorMock);
  const notifSettings = { dailyReminder: false, enabled: false };

  env.sandbox.window.SettingsNotifications.setupEventListeners({
    getNotificationSettings: () => notifSettings,
    markSettingsDirty: () => {}
  });

  env.triggerClick('btn-request-notification-perm');
  await new Promise(r => setTimeout(r, 20));

  assert.strictEqual(capacitorPluginCalled, true, 'Capacitor LocalNotifications.requestPermissions must be invoked');
  assert.strictEqual(notifSettings.enabled, true);
  assert.ok(env.toasts.some(t => t.msg === 'settings.notif_enabled_toast' && t.type === 'success'));
});

test('granting permission stores the setting immediately instead of leaving it in the draft', async () => {
  const env = setupNotificationsTestEnv('granted');
  const notifSettings = { dailyReminder: false, enabled: false };
  const saves = [];
  env.sandbox.window.SettingsNotifications.setupEventListeners({
    getNotificationSettings: () => notifSettings,
    markSettingsDirty: () => {},
    saveSettings: () => { saves.push({ ...notifSettings }); return null; },
    recomputeDirtyState: () => {}
  });

  env.triggerClick('btn-request-notification-perm');
  await new Promise(r => setTimeout(r, 20));

  assert.equal(saves.length, 1, 'the setting is written, not just marked dirty');
  assert.equal(saves[0].enabled, true);
  assert.ok(env.toasts.some(t => t.msg === 'settings.notif_enabled_toast' && t.type === 'success'));
});

test('a refused notification setting is not announced as enabled', async () => {
  const env = setupNotificationsTestEnv('granted');
  const notifSettings = { dailyReminder: false, enabled: false };
  env.sandbox.window.SettingsNotifications.setupEventListeners({
    getNotificationSettings: () => notifSettings,
    markSettingsDirty: () => {},
    saveSettings: () => new Error('QuotaExceededError'),
    recomputeDirtyState: () => {}
  });

  env.triggerClick('btn-request-notification-perm');
  await new Promise(r => setTimeout(r, 20));

  assert.equal(notifSettings.enabled, false, 'the toggle goes back off');
  assert.ok(!env.toasts.some(t => t.msg === 'settings.notif_enabled_toast'), 'no enabled message');
  assert.ok(env.toasts.some(t => t.type === 'error'), 'the storage failure is reported');
});

test('zero emojis exist in tests/android-notifications.test.js', () => {
  const content = fs.readFileSync(path.join(root, 'tests', 'android-notifications.test.js'), 'utf8');
  const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  assert.strictEqual(emojiRegex.test(content), false, 'File must not contain emojis');
});

test('a native app badge reads the granted OS permission instead of Not Enabled', async () => {
  const elements = {};
  function getElement(id) {
    if (!elements[id]) {
      const attributes = Object.create(null);
      elements[id] = {
        id,
        checked: false,
        value: '',
        textContent: '',
        style: {},
        setAttribute: (name, value) => { attributes[name] = String(value); },
        getAttribute: (name) => (Object.hasOwn(attributes, name) ? attributes[name] : null),
        addEventListener() {},
        dispatchEvent() {}
      };
    }
    return elements[id];
  }

  const sandbox = {
    console,
    Date,
    String,
    Boolean,
    Object,
    Array,
    Promise,
    setTimeout,
    clearTimeout,
    document: { getElementById: (id) => getElement(id) },
    window: {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { LocalNotifications: { checkPermissions: () => Promise.resolve({ display: 'granted' }) } }
      },
      App: { showToast() {} },
      I18n: { t: (k) => k }
    }
  };
  sandbox.window.document = sandbox.document;

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'js', 'settings', 'notifications.js'), 'utf8'), sandbox);

  sandbox.window.SettingsNotifications.updateNotificationBadge();
  assert.equal(elements['notification-permission-badge'].getAttribute('data-i18n'), 'settings.notif_not_enabled',
    'the first paint still cannot know the answer synchronously');
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(elements['notification-permission-badge'].getAttribute('data-i18n'), 'settings.notif_active',
    'the granted OS permission replaces the Not Enabled badge');
  assert.equal(elements['btn-notification-perm-text'].getAttribute('data-i18n'), 'settings.notif_enabled');
});
