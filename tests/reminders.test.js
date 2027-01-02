const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function setupTestEnv(options = {}) {
  const localStorageData = {};
  const mockLocalStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(localStorageData, k) ? localStorageData[k] : null),
    setItem: (k, v) => { localStorageData[k] = String(v); },
    removeItem: (k) => { delete localStorageData[k]; },
    clear: () => { Object.keys(localStorageData).forEach(k => delete localStorageData[k]); }
  };

  const documentListeners = {};
  const elements = {};

  function getOrCreateElement(id) {
    if (!elements[id]) {
      elements[id] = {
        id,
        textContent: '',
        style: {},
        classList: {
          contains: () => false,
          add: () => {},
          remove: () => {}
        },
        querySelector: () => null,
        addEventListener: () => {}
      };
    }
    return elements[id];
  }

  const collections = {
    mj_tasks: [],
    mj_goals: [],
    mj_habits: []
  };

  const toasts = [];
  const playedSounds = [];

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date,
    Set,
    JSON,
    String,
    Boolean,
    Object,
    Array,
    setTimeout,
    clearTimeout,
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearInterval: (id) => clearInterval(id),
    localStorage: mockLocalStorage,
    document: {
      hidden: false,
      addEventListener: (event, handler) => {
        if (!documentListeners[event]) documentListeners[event] = [];
        documentListeners[event].push(handler);
      },
      getElementById: (id) => getOrCreateElement(id),
      querySelector: () => null
    },
    navigator: options.navigator || {
      serviceWorker: {
        ready: Promise.resolve({
          showNotification: async () => {}
        }),
        addEventListener: () => {}
      }
    },
    window: {
      localStorage: mockLocalStorage,
      MJStorage: {
        getData: (k) => collections[k] || [],
        getItem: (k, id) => (collections[k] || []).find(item => item.id === id) || null,
        updateItem: (k, id, updates) => {
          const list = collections[k] || [];
          const idx = list.findIndex(item => item.id === id);
          if (idx !== -1) {
            Object.assign(list[idx], updates);
            return list[idx];
          }
          return null;
        }
      },
      App: {
        showToast: (msg, type) => {
          toasts.push({ msg, type });
        },
        navigate: () => {}
      },
      Settings: {
        getNotificationSettings: () => ({
          enabled: true,
          dailyReminder: true,
          dailyReminderTime: '00:00',
          dueReminders: true,
          streakReminders: true,
          sound: 'chime'
        }),
        playNotificationSound: () => {
          playedSounds.push('chime');
        }
      },
      I18n: {
        t: (k) => k
      },
      escapeHTML: (str) => str,
      Capacitor: options.capacitor || null,
      Notification: options.Notification || undefined
    }
  };

  if (options.Notification) {
    sandbox.Notification = options.Notification;
  }

  sandbox.window.document = sandbox.document;
  sandbox.window.navigator = sandbox.navigator;

  const remindersCode = fs.readFileSync(path.join(__dirname, '..', 'js', 'reminders.js'), 'utf8');
  vm.createContext(sandbox);
  vm.runInContext(remindersCode, sandbox);

  return {
    sandbox,
    Reminders: sandbox.window.Reminders,
    collections,
    toasts,
    playedSounds,
    localStorageData,
    documentListeners,
    elements,
    triggerVisibilityChange: (hidden) => {
      sandbox.document.hidden = hidden;
      const handlers = documentListeners['visibilitychange'] || [];
      handlers.forEach(h => h());
    }
  };
}

function getLocalTodayStr() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

test('Reminders module exports expected public methods', () => {
  const env = setupTestEnv();
  const api = env.Reminders;
  assert.strictEqual(typeof api.init, 'function');
  assert.strictEqual(typeof api.sendNotification, 'function');
  assert.strictEqual(typeof api.checkAllReminders, 'function');
  assert.strictEqual(typeof api.getTodayAlertsSummary, 'function');
  assert.strictEqual(typeof api.updateRemindersBadge, 'function');
  assert.strictEqual(typeof api.getTodayStr, 'function');
  assert.strictEqual(typeof api.isTomorrow, 'function');
});

test('getTodayStr and isTomorrow use local date getters zero-padded', () => {
  const env = setupTestEnv();
  const expectedToday = getLocalTodayStr();
  assert.strictEqual(env.Reminders.getTodayStr(), expectedToday);

  // Near midnight test: 23:59:59
  const lateNight = new Date(2026, 10, 15, 23, 59, 59);
  assert.strictEqual(env.Reminders.getTodayStr(lateNight), '2026-11-15');

  // Near midnight test: 00:00:01
  const earlyMorning = new Date(2026, 10, 16, 0, 0, 1);
  assert.strictEqual(env.Reminders.getTodayStr(earlyMorning), '2026-11-16');

  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const y = tomorrowDate.getFullYear();
  const m = String(tomorrowDate.getMonth() + 1).padStart(2, '0');
  const d = String(tomorrowDate.getDate()).padStart(2, '0');
  const expectedTomorrow = `${y}-${m}-${d}`;

  assert.strictEqual(env.Reminders.isTomorrow(expectedTomorrow), true);
  assert.strictEqual(env.Reminders.isTomorrow(expectedToday), false);
  assert.strictEqual(env.Reminders.isTomorrow(''), false);
  assert.strictEqual(env.Reminders.isTomorrow(null), false);
});

test('checkTaskReminders sends toast and marks tag as notified for overdue tasks', async () => {
  const env = setupTestEnv();
  const today = getLocalTodayStr();
  env.collections.mj_tasks = [
    { id: 'task-1', title: 'Submit assignment', dueDate: '2020-01-01', status: 'todo' }
  ];

  env.Reminders.checkAllReminders();
  await new Promise(r => setTimeout(r, 10));

  assert.strictEqual(env.toasts.length, 1);
  assert.ok(env.toasts[0].msg.includes('Submit assignment'));

  // A second check should be prevented by deduplication
  env.toasts.length = 0;
  env.Reminders.checkAllReminders();
  await new Promise(r => setTimeout(r, 10));

  assert.strictEqual(env.toasts.length, 0, 'Must not re-notify already notified tasks');
});

test('tab visibilitychange updates badges but NEVER pops up toast reminders', async () => {
  const env = setupTestEnv();
  const today = getLocalTodayStr();

  // Set up pending task
  env.collections.mj_tasks = [
    { id: 'task-overdue-tab', title: 'Pending task', dueDate: '2020-01-01', status: 'todo' }
  ];

  // Initialize reminders (which executes the initial check)
  env.Reminders.init();
  await new Promise(r => setTimeout(r, 10));

  // Clear initial toasts
  env.toasts.length = 0;
  env.playedSounds.length = 0;

  // Simulate user switching away from tab and returning back
  env.triggerVisibilityChange(true); // tab hidden
  assert.strictEqual(env.toasts.length, 0);

  env.triggerVisibilityChange(false); // tab visible again
  await new Promise(r => setTimeout(r, 10));

  assert.strictEqual(env.toasts.length, 0, 'Returning to tab must not trigger any toast alerts');
  assert.strictEqual(env.playedSounds.length, 0, 'Returning to tab must not play notification sounds');

  // Verify badges are updated
  const badge = env.elements['reminders-badge-count'];
  assert.strictEqual(badge.textContent, '1', 'Badge count should be updated');
  assert.strictEqual(badge.style.display, 'inline-block');
});

test('init is idempotent: multiple calls do not add duplicate visibilitychange listeners', () => {
  const env = setupTestEnv();
  env.Reminders.init();
  const countAfterFirstInit = (env.documentListeners['visibilitychange'] || []).length;

  env.Reminders.init();
  env.Reminders.init();
  const countAfterMultipleInits = (env.documentListeners['visibilitychange'] || []).length;

  assert.strictEqual(countAfterFirstInit, 1, 'First init adds one visibilitychange listener');
  assert.strictEqual(countAfterMultipleInits, 1, 'Multiple inits must not add duplicate listeners');
});

test('completed habits in h.entries are not falsely treated as uncompleted reminders', async () => {
  const env = setupTestEnv();
  const today = getLocalTodayStr();

  env.collections.mj_habits = [
    {
      id: 'habit-1',
      name: 'Drink Water',
      entries: { [today]: true }
    }
  ];

  const summary = env.Reminders.getTodayAlertsSummary();
  assert.strictEqual(summary.pendingHabits.length, 0, 'Habit completed today in entries must not be pending');

  env.Reminders.checkAllReminders();
  await new Promise(r => setTimeout(r, 10));

  assert.strictEqual(env.toasts.length, 0, 'No daily habit reminder should fire for completed habits');
});

test('tagToNumericId returns a positive 32-bit integer', () => {
  const env = setupTestEnv();
  const id1 = env.Reminders.tagToNumericId('habit-daily-2026-11-15');
  const id2 = env.Reminders.tagToNumericId('habit-daily-2026-11-15');
  const id3 = env.Reminders.tagToNumericId('goal-due-123-2026-11-15');
  const idDefault = env.Reminders.tagToNumericId('');

  assert.strictEqual(typeof id1, 'number');
  assert.strictEqual(id1, id2, 'Identical tags should produce identical numeric ids');
  assert.notStrictEqual(id1, id3, 'Different tags should produce different numeric ids');
  assert.ok(id1 > 0 && id1 <= 2147483647);
  assert.ok(idDefault > 0 && idDefault <= 2147483647);
});

test('sendNotification calls LocalNotifications.schedule on Capacitor native platform', async () => {
  let scheduled = null;
  const env = setupTestEnv({
    capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          schedule: async (opts) => {
            scheduled = opts;
            return { notifications: opts.notifications };
          }
        }
      }
    }
  });

  const sent = await env.Reminders.sendNotification({
    title: 'Daily Habits',
    body: 'Complete your pending habits',
    tag: 'habit-daily-2026-11-15',
    section: 'progress',
    force: true
  });

  assert.strictEqual(sent.shown, true);
  assert.ok(scheduled, 'LocalNotifications.schedule should have been called');
  assert.strictEqual(scheduled.notifications.length, 1);
  assert.strictEqual(scheduled.notifications[0].title, 'Daily Habits');
  assert.strictEqual(scheduled.notifications[0].body, 'Complete your pending habits');
  assert.strictEqual(typeof scheduled.notifications[0].id, 'number');
  assert.ok(scheduled.notifications[0].id > 0);
  assert.strictEqual(scheduled.notifications[0].id, env.Reminders.tagToNumericId('habit-daily-2026-11-15'));
});

test('sendNotification falls back to in-app toast if LocalNotifications.schedule fails', async () => {
  const env = setupTestEnv({
    capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          schedule: async () => {
            throw new Error('Capacitor schedule failure');
          }
        }
      }
    }
  });

  const sent = await env.Reminders.sendNotification({
    title: 'Reminder Title',
    body: 'Reminder Body',
    tag: 'task-test-fallback',
    force: true
  });

  assert.strictEqual(sent.shown, true);
  assert.ok(env.toasts.some(t => t.msg === 'Reminder Title: Reminder Body' && t.type === 'info'));
});

test('sendNotification uses web Notification on desktop browsers when granted', async () => {
  let createdNotif = null;
  class MockNotification {
    constructor(title, opts) {
      createdNotif = { title, opts };
    }
    static permission = 'granted';
  }

  const env = setupTestEnv({
    Notification: MockNotification,
    navigator: { serviceWorker: null }
  });

  const sent = await env.Reminders.sendNotification({
    title: 'Web Alert',
    body: 'Web Body',
    tag: 'web-tag-1',
    section: 'tasks',
    force: true
  });

  assert.strictEqual(sent.shown, true);
  assert.ok(createdNotif, 'Web Notification must be created');
  assert.strictEqual(createdNotif.title, 'Web Alert');
  assert.strictEqual(createdNotif.opts.body, 'Web Body');
});

test('sendNotification uses Service Worker showNotification on browsers when available', async () => {
  let swNotification = null;
  class MockNotification {
    static permission = 'granted';
  }

  const env = setupTestEnv({
    Notification: MockNotification,
    navigator: {
      serviceWorker: {
        ready: Promise.resolve({
          showNotification: async (title, opts) => {
            swNotification = { title, opts };
          }
        })
      }
    }
  });

  const sent = await env.Reminders.sendNotification({
    title: 'SW Alert',
    body: 'SW Body',
    tag: 'sw-tag-1',
    section: 'journal',
    force: true
  });

  assert.strictEqual(sent.shown, true);
  assert.ok(swNotification, 'SW showNotification must be called');
  assert.strictEqual(swNotification.title, 'SW Alert');
  assert.strictEqual(swNotification.opts.body, 'SW Body');
});

test('zero emojis exist in reminders.js', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'reminders.js'), 'utf8');
  const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const match = code.match(emojiRegex);
  assert.strictEqual(match, null, 'js/reminders.js must contain zero emojis');
});

test('Batch D P1-07: reminders modal omits Close/Test Alert Tone footer, moves #btn-modal-test-reminder to settings, and toggles bell aria-expanded', () => {
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const modalMatch = indexHtml.match(/<div[^>]*id="modal-today-reminders"[\s\S]*?<\/div>\s*<\/div>\s*(?=<!-- Restore Inspection Modal -->)/);
  assert.ok(modalMatch, 'index.html must include #modal-today-reminders');
  const remindersModalHtml = modalMatch[0];
  assert.strictEqual(remindersModalHtml.includes('class="modal-footer"'), false, '#modal-today-reminders must not include .modal-footer');
  assert.strictEqual(remindersModalHtml.includes('data-i18n="common.close"'), false, '#modal-today-reminders must not include footer Close button');
  assert.strictEqual(remindersModalHtml.includes('btn-modal-test-reminder'), false, '#modal-today-reminders must not contain #btn-modal-test-reminder');

  const notifPaneMatch = indexHtml.match(/<div[^>]*id="settings-pane-notifications"[\s\S]*?(?=<div class="settings-pane" id="settings-pane-privacy")/);
  assert.ok(notifPaneMatch, 'index.html must include #settings-pane-notifications');
  assert.ok(notifPaneMatch[0].includes('id="btn-modal-test-reminder"'), '#settings-pane-notifications must include #btn-modal-test-reminder');

  const localStorageData = {};
  const mockLocalStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(localStorageData, k) ? localStorageData[k] : null),
    setItem: (k, v) => { localStorageData[k] = String(v); },
    removeItem: (k) => { delete localStorageData[k]; },
    clear: () => { Object.keys(localStorageData).forEach((k) => delete localStorageData[k]); }
  };

  function makeEl(id) {
    const classes = new Set();
    const attrs = {};
    const listeners = {};
    return {
      id,
      innerHTML: '',
      textContent: '',
      style: {},
      dataset: {},
      classList: {
        add: (...names) => names.forEach((n) => n && classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n)
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
      addEventListener: (type, fn) => {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      click: () => {
        (listeners.click || []).forEach((fn) => fn({ preventDefault() {}, target: null }));
      },
      querySelector: () => null
    };
  }

  const elements = {
    'reminders-nav-btn': makeEl('reminders-nav-btn'),
    'mobile-reminders-btn': makeEl('mobile-reminders-btn'),
    'modal-today-reminders': makeEl('modal-today-reminders'),
    'today-reminders-body': makeEl('today-reminders-body'),
    'reminders-badge-count': makeEl('reminders-badge-count'),
    'mobile-reminders-badge': makeEl('mobile-reminders-badge')
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date,
    Set,
    JSON,
    String,
    Boolean,
    Object,
    Array,
    setTimeout,
    clearTimeout,
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearInterval: (id) => clearInterval(id),
    localStorage: mockLocalStorage,
    document: {
      hidden: false,
      addEventListener: () => {},
      getElementById: (id) => elements[id] || null,
      querySelector: () => null
    },
    navigator: {},
    window: {
      localStorage: mockLocalStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
      MJStorage: {
        getData: () => [],
        getItem: () => null,
        updateItem: () => null
      },
      App: {
        showToast: () => {},
        navigate: () => {},
        openModal: (id) => {
          const el = elements[id];
          if (el) {
            el.classList.add('active');
            el.setAttribute('aria-hidden', 'false');
          }
        },
        closeModal: (id) => {
          const el = elements[id];
          if (el) {
            el.classList.remove('active');
            el.setAttribute('aria-hidden', 'true');
          }
        }
      },
      Settings: {
        getNotificationSettings: () => ({
          enabled: false,
          dailyReminder: false,
          dueReminders: true,
          streakReminders: true,
          sound: 'chime'
        })
      },
      I18n: { t: (k) => k },
      escapeHTML: (str) => String(str || '')
    }
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.navigator = sandbox.navigator;

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'reminders.js'), 'utf8'), sandbox);

  try {
    sandbox.window.Reminders.init();

    const mobBell = elements['mobile-reminders-btn'];
    const navBell = elements['reminders-nav-btn'];
    const modal = elements['modal-today-reminders'];

    assert.strictEqual(mobBell.getAttribute('aria-expanded'), 'false');
    assert.strictEqual(navBell.getAttribute('aria-expanded'), 'false');

    // First bell click opens modal and sets aria-expanded="true"
    mobBell.click();
    assert.strictEqual(modal.classList.contains('active'), true);
    assert.strictEqual(mobBell.getAttribute('aria-expanded'), 'true');
    assert.strictEqual(navBell.getAttribute('aria-expanded'), 'true');

    // Second bell click toggles modal closed and sets aria-expanded="false"
    mobBell.click();
    assert.strictEqual(modal.classList.contains('active'), false);
    assert.strictEqual(mobBell.getAttribute('aria-expanded'), 'false');
    assert.strictEqual(navBell.getAttribute('aria-expanded'), 'false');
  } finally {
    sandbox.window.Reminders._resetForTest();
  }
});

test('Batch D P1-12: MJStorage mutations emit mj:data-changed without item content and Reminders updates/hides badges across add, update, setLocalData, delete, and wipe', async () => {
  const localStorageData = {};
  const mockLocalStorage = {
    get length() {
      return Object.keys(localStorageData).length;
    },
    key: (i) => Object.keys(localStorageData)[i] || null,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(localStorageData, k) ? localStorageData[k] : null),
    setItem: (k, v) => { localStorageData[k] = String(v); },
    removeItem: (k) => { delete localStorageData[k]; },
    clear: () => { Object.keys(localStorageData).forEach((k) => delete localStorageData[k]); }
  };

  function makeEl(id) {
    const classes = new Set();
    const attrs = {};
    return {
      id,
      innerHTML: '',
      textContent: '',
      style: {},
      classList: {
        add: (...names) => names.forEach((n) => n && classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n)
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
      addEventListener: () => {},
      querySelector: (sel) => (id === 'modal-today-reminders' && sel === '#today-reminders-body' ? elements['today-reminders-body'] : null)
    };
  }

  const elements = {
    'reminders-badge-count': makeEl('reminders-badge-count'),
    'mobile-reminders-badge': makeEl('mobile-reminders-badge'),
    'modal-today-reminders': makeEl('modal-today-reminders'),
    'today-reminders-body': makeEl('today-reminders-body')
  };

  const winListeners = {};
  const capturedEvents = [];

  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date,
    Set,
    Map,
    Math,
    JSON,
    String,
    Number,
    Boolean,
    Object,
    Array,
    Promise,
    CustomEvent: MockCustomEvent,
    setTimeout,
    clearTimeout,
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearInterval: (id) => clearInterval(id),
    localStorage: mockLocalStorage,
    document: {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: (id) => elements[id] || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeEl('tmp')
    },
    navigator: {},
    window: {
      CustomEvent: MockCustomEvent,
      localStorage: mockLocalStorage,
      addEventListener: (type, fn) => {
        if (!winListeners[type]) winListeners[type] = [];
        winListeners[type].push(fn);
      },
      removeEventListener: (type, fn) => {
        if (!winListeners[type]) return;
        winListeners[type] = winListeners[type].filter((f) => f !== fn);
      },
      dispatchEvent: (evt) => {
        if (evt && evt.type === 'mj:data-changed') {
          capturedEvents.push(evt.detail ? JSON.parse(JSON.stringify(evt.detail)) : evt.detail);
        }
        (winListeners[evt.type] || []).slice().forEach((fn) => fn(evt));
        return true;
      },
      App: { showToast: () => {}, navigate: () => {} },
      Settings: {
        getNotificationSettings: () => ({
          enabled: false,
          dailyReminder: false,
          dueReminders: true,
          streakReminders: true,
          sound: 'chime'
        })
      },
      I18n: { t: (k) => k }
    }
  };
  sandbox.window.document = sandbox.document;
  sandbox.window.navigator = sandbox.navigator;

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'storage.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'reminders.js'), 'utf8'), sandbox);

  const { MJStorage, Reminders } = sandbox.window;
  const today = getLocalTodayStr();
  const deskBadge = elements['reminders-badge-count'];
  const mobBadge = elements['mobile-reminders-badge'];

  try {
    await MJStorage.ready();
    Reminders.init();

    assert.strictEqual(deskBadge.style.display, 'none');
    assert.strictEqual(mobBadge.style.display, 'none');

    // 1. addItem emits mj:data-changed without item content and updates badges
    const created = MJStorage.addItem('mj_tasks', {
      title: 'Private Task Content Alpha',
      description: 'Sensitive notes',
      dueDate: today,
      status: 'todo'
    });
    assert.ok(capturedEvents.length >= 1);
    assert.deepStrictEqual(capturedEvents[capturedEvents.length - 1], { key: 'mj_tasks', action: 'set_local' });
    assert.strictEqual(deskBadge.textContent, '1');
    assert.strictEqual(deskBadge.style.display, 'inline-block');
    assert.strictEqual(mobBadge.textContent, '1');
    assert.strictEqual(mobBadge.style.display, 'inline-block');

    // 2. updateItem completing the task hides both badges automatically
    MJStorage.updateItem('mj_tasks', created.id, { status: 'done' });
    assert.deepStrictEqual(capturedEvents[capturedEvents.length - 1], { key: 'mj_tasks', action: 'set_local' });
    assert.strictEqual(deskBadge.style.display, 'none');
    assert.strictEqual(mobBadge.style.display, 'none');

    // 3. setLocalData populates badge and refreshes open reminders modal body
    elements['modal-today-reminders'].classList.add('active');
    MJStorage.setLocalData('mj_tasks', [
      { id: 't-local', title: 'Private Task Content Beta', dueDate: today, status: 'todo' }
    ]);
    assert.strictEqual(deskBadge.textContent, '1');
    assert.strictEqual(deskBadge.style.display, 'inline-block');
    assert.ok(elements['today-reminders-body'].innerHTML.includes('Private Task Content Beta'));

    // 4. deleteItem removes task and clears badge + updates open modal
    MJStorage.deleteItem('mj_tasks', 't-local');
    assert.deepStrictEqual(capturedEvents[capturedEvents.length - 1], { key: 'mj_tasks', action: 'set_local' });
    assert.strictEqual(deskBadge.style.display, 'none');
    assert.strictEqual(mobBadge.style.display, 'none');
    assert.ok(elements['today-reminders-body'].innerHTML.includes('reminders.no_reminders'));

    // 5. Demo/starter habits must NOT count toward badges; wipeDeviceData emits '*' / 'wipe' and hides real badges
    MJStorage.setLocalData('mj_habits', [
      { id: 'h-sample', name: 'Private Sample Habit', entries: {}, isStarter: true }
    ]);
    assert.strictEqual(deskBadge.style.display, 'none');

    MJStorage.setLocalData('mj_habits', [
      { id: 'h-real-wipe', name: 'Private Real Habit', entries: {} }
    ]);
    assert.strictEqual(deskBadge.textContent, '1');
    assert.strictEqual(deskBadge.style.display, 'inline-block');

    await MJStorage.wipeDeviceData();
    assert.deepStrictEqual(capturedEvents[capturedEvents.length - 1], { key: '*', action: 'wipe' });
    assert.strictEqual(deskBadge.style.display, 'none');
    assert.strictEqual(mobBadge.style.display, 'none');

    // Verify no captured mj:data-changed event detail ever contains item content
    const serializedDetails = JSON.stringify(capturedEvents);
    assert.strictEqual(/Private|Sensitive|Sample|Beta|Alpha/.test(serializedDetails), false, 'mj:data-changed detail must never contain user content');
    for (const detail of capturedEvents) {
      assert.deepStrictEqual(Object.keys(detail).sort(), ['action', 'key']);
    }
  } finally {
    Reminders._resetForTest();
  }
});

test('Reminder classification uses Calendar legacy local keys and respects deduplication and opted-out delivery', () => {
  const env = setupTestEnv();
  const today = getLocalTodayStr();
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const task = { id: 'local-task', title: 'Legacy task', dueDate: `${today}T18:00:00`, status: 'todo' };
  const goal = { id: 'local-goal', title: 'Legacy goal', deadline: `${tomorrow}T18:00:00`, status: 'active' };
  env.sandbox.window.Calendar = { getCalendarDateKey: value => value === task.dueDate ? today : value === goal.deadline ? tomorrow : null };
  env.collections.mj_tasks = [task, { ...task, id: 'done', status: 'done' }];
  env.collections.mj_goals = [goal, { ...goal, id: 'completed', status: 'completed' }];
  const summary = env.Reminders.getTodayAlertsSummary();
  assert.equal(summary.totalCount, 2);
  assert.strictEqual(summary.dueTasks[0], task);
  assert.strictEqual(summary.dueGoals[0], goal);
  let enabled = false;
  env.sandbox.window.Settings.getNotificationSettings = () => ({ dueReminders: enabled, streakReminders: false, dailyReminder: false, sound: 'mute' });
  env.Reminders.checkAllReminders();
  assert.equal(env.toasts.length, 0);
  enabled = true;
  env.Reminders.checkAllReminders();
  env.Reminders.checkAllReminders();
  assert.equal(env.toasts.length, 2);
  assert.ok(env.toasts[0].msg.includes('Legacy goal'));
  assert.ok(env.toasts[1].msg.includes('Legacy task'));
  const tags = JSON.parse(env.localStorageData.mj_notified_reminders);
  assert.ok(tags[`goal-tomorrow-local-goal-${today}`]);
  assert.ok(tags[`task-due-local-task-${today}`]);
  assert.equal(task.dueDate, `${today}T18:00:00`);
  assert.equal(goal.deadline, `${tomorrow}T18:00:00`);
});

test('Keyboard completion can restore the Reminder heading without taking newer focus', () => {
  const env = setupTestEnv();
  const { document, window } = env.sandbox;
  const modal = document.getElementById('modal-today-reminders');
  document.body = {};
  const newerFocus = {};
  const heading = { focus() { document.activeElement = heading; } };
  let click;
  let focusedAfterRender;
  let present;
  const action = { dataset: { taskId: 'focus-task' }, closest(selector) {
    return selector === '.btn-quick-check-task' ? this : null;
  } };
  const body = { contains: () => present, set innerHTML(value) {
    document.activeElement = focusedAfterRender;
    present = false;
  } };
  modal.classList.contains = name => name === 'active';
  modal.contains = node => node === action && present;
  modal.querySelector = selector => ({ '#today-reminders-body': body, '#reminders-modal-title': heading })[selector];
  modal.addEventListener = (type, handler) => { if (type === 'click') click = handler; };
  env.Reminders.init();
  try {
    function complete({ detail = 0, active = action, after = document.body, layer = modal.id } = {}) {
      env.collections.mj_tasks = [{ id: 'focus-task', status: 'todo', title: 'Complete', dueDate: getLocalTodayStr() }];
      focusedAfterRender = after;
      present = true;
      document.activeElement = active;
      window.App.getLayers = () => [{ id: layer }];
      click({ target: action, detail, isTrusted: true });
      assert.equal(env.collections.mj_tasks[0].status, 'done');
      return document.activeElement;
    }
    assert.equal(complete(), heading);
    assert.equal(complete({ detail: 1 }), document.body);
    assert.equal(complete({ active: newerFocus, after: newerFocus }), newerFocus);
    assert.equal(complete({ after: newerFocus }), newerFocus);
    assert.equal(complete({ layer: 'modal-settings' }), document.body);
  } finally {
    env.Reminders._resetForTest();
  }
});

test('Streak preference checks consecutive local entries ending yesterday once', () => {
  const env = setupTestEnv();
  env.sandbox.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [2026, 3, 3, 19])); }
  };
  let enabled = false;
  env.sandbox.window.Settings.getNotificationSettings = () => ({
    dailyReminder: false, streakReminders: enabled, sound: 'mute'
  });
  const entries = { '2026-04-01': true, '2026-04-02': true };
  env.collections.mj_habits = [
    { id: 'QA-run', entries },
    { id: 'QA-gap', entries: { '2026-04-01': true }, streak: 3 },
    { id: 'QA-done', entries: { ...entries, '2026-04-03': true } }
  ];
  env.Reminders.checkAllReminders();
  assert.equal(env.toasts.length, 0);
  enabled = true;
  env.Reminders.checkAllReminders();
  env.Reminders.checkAllReminders();
  assert.equal(env.toasts.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(env.localStorageData.mj_notified_reminders)),
    ['streak-protect-QA-run-2026-04-03']);
});

test('a reminder that was neither delivered nor visible stays pending for the day', async () => {
  const env = setupTestEnv({});
  env.sandbox.document.hidden = true;
  if (env.sandbox.window.Notification) {
    env.sandbox.window.Notification.permission = 'denied';
  }

  const sent = await env.Reminders.sendNotification({
    title: 'Quiet Reminder',
    body: 'Nothing can show this',
    tag: 'task-quiet-2026-12-30'
  });

  const records = env.localStorageData['mj_notified_reminders']
    ? JSON.parse(env.localStorageData['mj_notified_reminders'])
    : {};
  assert.equal(records['task-quiet-2026-12-30'], undefined, 'the day is not spent');
  assert.equal(sent.shown, false, 'and nothing was shown to the user');
});

test('a reminder shown on a visible page is spent for the day', async () => {
  const env = setupTestEnv({});
  env.sandbox.document.hidden = false;
  if (env.sandbox.window.Notification) {
    env.sandbox.window.Notification.permission = 'denied';
  }

  await env.Reminders.sendNotification({
    title: 'Visible Reminder',
    body: 'Shown in the app',
    tag: 'task-visible-2026-12-30'
  });

  const records = JSON.parse(env.localStorageData['mj_notified_reminders']);
  assert.ok(records['task-visible-2026-12-30'], 'the reminder is recorded as shown');
  assert.ok(env.toasts.some(t => String(t.msg).indexOf('Visible Reminder') !== -1));
});

test('a service worker that never becomes ready still lets the reminder show in the app', async () => {
  class MockNotification {
    static permission = 'granted';
    constructor(title, opts) { this.title = title; this.opts = opts; }
  }
  const env = setupTestEnv({
    Notification: MockNotification,
    // ready never resolves: the old code waited forever and the fallback never ran.
    navigator: { serviceWorker: { ready: new Promise(() => {}), addEventListener: () => {} } }
  });
  env.sandbox.document.hidden = false;

  const sent = await env.Reminders.sendNotification({
    title: 'Stuck Worker',
    body: 'Still shows up',
    tag: 'task-stuck-2026-12-30'
  });

  assert.equal(sent.shown, true);
  assert.ok(env.toasts.some(t => String(t.msg).indexOf('Stuck Worker') !== -1), 'the in-app fallback ran');
});

test('a reminder whose in-app toast was dropped is not spent for the day', async () => {
  const env = setupTestEnv({});
  env.sandbox.document.hidden = false;
  // The app drops info toasts while storage is in a failed state.
  env.sandbox.window.App.isToastSuppressed = () => true;

  const sent = await env.Reminders.sendNotification({
    title: 'Dropped Reminder',
    body: 'Nothing rendered this',
    tag: 'task-dropped-2026-12-30'
  });

  const records = env.localStorageData['mj_notified_reminders']
    ? JSON.parse(env.localStorageData['mj_notified_reminders'])
    : {};
  assert.equal(records['task-dropped-2026-12-30'], undefined, 'the day is not spent');
  assert.ok(!env.toasts.some(t => String(t.msg).indexOf('Dropped Reminder') !== -1), 'no toast was rendered');
  assert.equal(sent.shown, false, 'and nothing was shown to the user');
});

test('a reminder with no toast host on a visible page is not spent for the day', async () => {
  const env = setupTestEnv({});
  env.sandbox.document.hidden = false;
  delete env.sandbox.window.App.showToast;

  await env.Reminders.sendNotification({
    title: 'Nowhere Reminder',
    body: 'There is no toast host',
    tag: 'task-nowhere-2026-12-30'
  });

  const records = env.localStorageData['mj_notified_reminders']
    ? JSON.parse(env.localStorageData['mj_notified_reminders'])
    : {};
  assert.equal(records['task-nowhere-2026-12-30'], undefined, 'the day is not spent');
});

test('a tab that cannot claim the reminder leaves it to the tab that has it', async () => {
  const lockNames = [];
  const env = setupTestEnv({
    navigator: {
      serviceWorker: { ready: Promise.resolve({ showNotification: async () => {} }), addEventListener: () => {} },
      // Another tab holds the claim for this tag.
      locks: {
        request: async (name, _options, callback) => {
          lockNames.push(name);
          return callback(null);
        }
      }
    }
  });
  env.sandbox.document.hidden = false;

  const sent = await env.Reminders.sendNotification({
    title: 'Shared Reminder',
    body: 'Only one tab should show this',
    tag: 'task-shared-2026-12-30'
  });

  assert.equal(sent, false, 'this tab did not deliver');
  assert.ok(lockNames.includes('mj-reminder:task-shared-2026-12-30'), 'the claim is per reminder tag');
  assert.ok(!env.toasts.some(t => String(t.msg).indexOf('Shared Reminder') !== -1), 'no toast from this tab');
});

test('the tab that claims the reminder delivers it once', async () => {
  let requests = 0;
  const env = setupTestEnv({
    navigator: {
      serviceWorker: { ready: Promise.resolve({ showNotification: async () => {} }), addEventListener: () => {} },
      locks: {
        request: async (name, _options, callback) => {
          requests++;
          return callback({ name });
        }
      }
    }
  });
  env.sandbox.document.hidden = false;

  const first = await env.Reminders.sendNotification({
    title: 'Claimed Reminder',
    body: 'This tab shows it',
    tag: 'task-claimed-2026-12-30'
  });
  const second = await env.Reminders.sendNotification({
    title: 'Claimed Reminder',
    body: 'This tab shows it',
    tag: 'task-claimed-2026-12-30'
  });

  assert.equal(first.shown, true);
  assert.equal(second, false, 'the second call in the same tab is suppressed by the record');
  assert.equal(requests, 2, 'each call goes through the claim');
  const shown = env.toasts.filter(t => String(t.msg).indexOf('Claimed Reminder') !== -1);
  assert.equal(shown.length, 1, 'the reminder is shown once');
});

test('without the lock API a reminder still goes out', async () => {
  const env = setupTestEnv({ navigator: { serviceWorker: { ready: Promise.resolve({ showNotification: async () => {} }), addEventListener: () => {} } } });
  env.sandbox.document.hidden = false;

  const sent = await env.Reminders.sendNotification({
    title: 'Plain Reminder',
    body: 'No lock API here',
    tag: 'task-plain-2026-12-30'
  });

  assert.equal(sent.shown, true);
  assert.ok(env.toasts.some(t => String(t.msg).indexOf('Plain Reminder') !== -1));
});

test('the test notification claims delivery only when the native schedule landed', async () => {
  const env = setupTestEnv({
    capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          requestPermissions: async () => ({ display: 'granted' }),
          schedule: async (opts) => ({ notifications: opts.notifications })
        }
      }
    }
  });
  env.sandbox.window.Settings.getNotificationSettings = () => ({ sound: 'chime' });

  await env.Reminders.sendTestNotification();

  const shown = env.toasts.map(t => String(t.msg)).join('\n');
  assert.match(shown, /Notifications are on, and this test alert was delivered\./);
  assert.doesNotMatch(shown, /app only/);
});

test('a failed native schedule is corrected out loud instead of claiming delivery', async () => {
  const env = setupTestEnv({
    capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          requestPermissions: async () => ({ display: 'granted' }),
          schedule: async () => { throw new Error('schedule refused'); }
        }
      }
    }
  });
  env.sandbox.window.Settings.getNotificationSettings = () => ({ sound: 'chime' });

  await env.Reminders.sendTestNotification();

  const shown = env.toasts.map(t => String(t.msg)).join('\n');
  assert.match(shown, /app only/, 'the correction names what actually happened');
  // The device looked ready, so the first line may still claim delivery; the correction is
  // the last thing the user reads, which is what they act on.
  assert.ok(shown.trim().endsWith('the app is closed.'), 'the correction is the last word');
});

test('a muted sound is not claimed as working in the test notification', async () => {
  const env = setupTestEnv({});
  env.sandbox.window.Notification = { permission: 'granted', requestPermission: async () => 'granted' };
  env.sandbox.window.Settings.getNotificationSettings = () => ({ sound: 'mute' });

  await env.Reminders.sendTestNotification();

  const shown = env.toasts.map(t => String(t.msg)).join('\n');
  assert.match(shown, /Reminder tones are off because the sound is muted\./);
});

test('the native schedule holds the daily reminder at the configured time', () => {
  const env = setupTestEnv({});
  const now = new Date('2027-01-01T10:00:00');
  const entries = env.Reminders.buildNativeSchedule({ dailyReminder: true, dailyReminderTime: '20:00' }, now);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, 9001);
  assert.equal(entries[0].schedule.repeats, true);
  assert.equal(entries[0].schedule.every, 'day');
  assert.equal(entries[0].schedule.at.getHours(), 20);
  assert.equal(entries[0].schedule.at.getDate(), 1, 'later today, not tomorrow');
  assert.equal(entries[0].body, "Time to check in on today's habits", 'the generic line rides along');
});

test('a daily reminder time already past today is scheduled for tomorrow', () => {
  const env = setupTestEnv({});
  const now = new Date('2027-01-01T21:30:00');
  const entries = env.Reminders.buildNativeSchedule({ dailyReminder: true, dailyReminderTime: '20:00' }, now);
  assert.equal(entries[0].schedule.at.getDate(), 2);
});

test('no native reminder is scheduled when the daily reminder is off', () => {
  const env = setupTestEnv({});
  assert.equal(env.Reminders.buildNativeSchedule({ dailyReminder: false }, new Date()).length, 0);
});

test('syncing asks Android to replace its copy of the schedule', async () => {
  const cancelled = [];
  let scheduled = null;
  const env = setupTestEnv({
    capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          checkPermissions: async () => ({ display: 'granted' }),
          cancel: async (opts) => { cancelled.push(opts); },
          schedule: async (opts) => { scheduled = opts; return { notifications: opts.notifications }; }
        }
      }
    }
  });
  env.sandbox.window.Settings.getNotificationSettings = () => ({ dailyReminder: true, dailyReminderTime: '20:00' });

  const result = await env.Reminders.syncNativeSchedule();
  assert.equal(result.ok, true);
  assert.equal(result.scheduled, 1);
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].notifications.map(n => n.id).join(','), '9001,9002,9003,9004,9005,9006,9007,9008');
  assert.equal(scheduled.notifications[0].id, 9001);
});

test('a denied permission schedules nothing on Android', async () => {
  let scheduled = null;
  const env = setupTestEnv({
    capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          checkPermissions: async () => ({ display: 'denied' }),
          cancel: async () => {},
          schedule: async (opts) => { scheduled = opts; }
        }
      }
    }
  });
  const result = await env.Reminders.syncNativeSchedule();
  assert.equal(result.ok, false);
  assert.equal(scheduled, null);
});

test('on the web nothing is handed to Android', async () => {
  const env = setupTestEnv({});
  const result = await env.Reminders.syncNativeSchedule();
  assert.equal(result.ok, false);
  assert.equal(result.scheduled, 0);
});

test('the weekly digest counts the last seven days', () => {
  const env = setupTestEnv({});
  const now = new Date('2027-01-03T19:00:00');
  const digest = env.Reminders.buildWeeklyDigest({
    habits: [{ id: 'h1', name: 'Walk', entries: { '2027-01-02': true, '2027-01-01': true, '2026-12-01': true } }],
    tasks: [
      { id: 't1', status: 'completed', completedAt: '2027-01-02T10:00:00Z' },
      { id: 't2', status: 'completed', completedAt: '2026-11-20T10:00:00Z' },
      { id: 't3', status: 'todo' }
    ],
    goals: [{ id: 'g1', status: 'completed', updatedAt: '2027-01-01T09:00:00Z' }, { id: 'g2', status: 'active' }]
  }, now);
  assert.equal(digest.habitDays, 2, 'only the two check-ins inside the week');
  assert.equal(digest.tasksDone, 1, 'the old completion is outside the week');
  assert.equal(digest.goalsCompleted, 1);
  assert.equal(digest.activeGoals, 1);
});

test('the weekly digest goes out on Sunday evening and only once', async () => {
  const env = setupTestEnv({});
  env.sandbox.window.Settings.getNotificationSettings = () => ({ weeklyDigest: true });
  env.sandbox.window.Notification = { permission: 'granted', requestPermission: async () => 'granted' };

  env.Reminders.checkWeeklyDigest('12:00', new Date('2027-01-03T12:00:00'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(env.toasts.length, 0, 'not before the evening');

  env.Reminders.checkWeeklyDigest('19:00', new Date('2027-01-03T19:00:00'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(env.toasts.length, 1, 'sent on Sunday evening');

  env.Reminders.checkWeeklyDigest('20:00', new Date('2027-01-03T20:00:00'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(env.toasts.length, 1, 'and not again the same week');
});

test('the weekly digest respects the toggle and stays off on other days', async () => {
  const env = setupTestEnv({});
  env.sandbox.window.Settings.getNotificationSettings = () => ({ weeklyDigest: false });
  env.sandbox.window.Notification = { permission: 'granted', requestPermission: async () => 'granted' };
  env.Reminders.checkWeeklyDigest('19:00', new Date('2027-01-03T19:00:00'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(env.toasts.length, 0, 'the toggle turns it off');

  env.sandbox.window.Settings.getNotificationSettings = () => ({ weeklyDigest: true });
  env.Reminders.checkWeeklyDigest('19:00', new Date('2027-01-05T19:00:00'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(env.toasts.length, 0, 'Tuesday is not the digest day');
});

test('completing from the reminders panel is announced only once the write lands', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const env = setupTestEnv({});
  env.sandbox.window.MJStorage.pendingWrite = () => pending;
  let announced = 0;

  env.Reminders._announceWhenSaved(() => { announced += 1; });
  assert.equal(announced, 0, 'nothing is said while the write is in flight');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.equal(announced, 1, 'the message lands with the write');
});

test('a refused write from the reminders panel says nothing', async () => {
  const env = setupTestEnv({});
  env.sandbox.window.MJStorage.pendingWrite = () => Promise.resolve(false);
  let announced = 0;
  env.Reminders._announceWhenSaved(() => { announced += 1; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(announced, 0);
});
