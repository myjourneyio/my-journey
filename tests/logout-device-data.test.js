/**
 * Logout must not leave the previous person's notes, sync queue,
 * tombstones, or cached plan credits on the device.
 * The server stays the authority for entitlements.
 */

const test = require('node:test');
const assert = require('assert');
const fs = require('fs');

const AUTH_TOKEN_KEY = 'sb-nikgaqbtuahtncbujgsn-auth-token';

function createMemoryStorage() {
  const store = Object.create(null);
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key, value) {
      store[key] = String(value);
    },
    removeItem(key) {
      delete store[key];
    },
    key(index) {
      return Object.keys(store)[index] || null;
    },
    get length() {
      return Object.keys(store).length;
    }
  };
}

function createRequest(result) {
  const req = { result: result, error: null };
  let success = null;
  let failure = null;
  Object.defineProperty(req, 'onsuccess', {
    configurable: true,
    get() { return success; },
    set(fn) {
      success = fn;
      queueMicrotask(() => {
        if (typeof success === 'function') success({ target: req });
      });
    }
  });
  Object.defineProperty(req, 'onerror', {
    configurable: true,
    get() { return failure; },
    set(fn) { failure = fn; }
  });
  return req;
}

function createIndexedDB() {
  const names = [];
  const storeMaps = {};

  function ensureStore(name) {
    if (!storeMaps[name]) storeMaps[name] = new Map();
    if (names.indexOf(name) === -1) names.push(name);
  }

  const db = {
    objectStoreNames: {
      get length() { return names.length; },
      item(index) { return names[index] || null; },
      contains(name) { return names.indexOf(name) !== -1; }
    },
    createObjectStore(name) {
      ensureStore(name);
      return {};
    },
    transaction(storeNames) {
      const list = Array.isArray(storeNames) ? storeNames : [storeNames];
      list.forEach(ensureStore);
      const tx = {
        objectStore(name) {
          const map = storeMaps[name];
          return {
            put(item) {
              const key = item && item.key != null ? item.key : item && item.id;
              map.set(key, item);
              return createRequest(item);
            },
            get(key) {
              return createRequest(map.has(key) ? map.get(key) : null);
            },
            getAll() {
              return createRequest(Array.from(map.values()));
            },
            delete(key) {
              map.delete(key);
              return createRequest();
            },
            clear() {
              map.clear();
              return createRequest();
            }
          };
        }
      };
      let complete = null;
      Object.defineProperty(tx, 'oncomplete', {
        configurable: true,
        get() { return complete; },
        set(fn) {
          complete = fn;
          queueMicrotask(() => {
            if (typeof complete === 'function') complete();
          });
        }
      });
      Object.defineProperty(tx, 'onerror', {
        configurable: true,
        set() {}
      });
      Object.defineProperty(tx, 'onabort', {
        configurable: true,
        set() {}
      });
      return tx;
    }
  };

  return {
    storeMaps,
    open() {
      const req = {};
      let upgrade = null;
      let success = null;
      Object.defineProperty(req, 'onupgradeneeded', {
        configurable: true,
        set(fn) {
          upgrade = fn;
          queueMicrotask(() => {
            if (typeof upgrade === 'function') upgrade({ target: { result: db } });
            queueMicrotask(() => {
              if (typeof success === 'function') success({ target: { result: db } });
            });
          });
        }
      });
      Object.defineProperty(req, 'onsuccess', {
        configurable: true,
        set(fn) { success = fn; }
      });
      Object.defineProperty(req, 'onerror', {
        configurable: true,
        set() {}
      });
      return req;
    }
  };
}

function createDocument() {
  const elements = Object.create(null);
  const docListeners = { capture: Object.create(null), bubble: Object.create(null) };

  function classListFor() {
    const names = new Set();
    return {
      add() {
        for (let i = 0; i < arguments.length; i++) names.add(arguments[i]);
      },
      remove() {
        for (let i = 0; i < arguments.length; i++) names.delete(arguments[i]);
      },
      contains(name) { return names.has(name); }
    };
  }

  function matches(node, selector) {
    const sel = selector.trim();
    if (sel === 'button') return node.tagName === 'BUTTON';
    if (sel === 'input') return node.tagName === 'INPUT';
    if (sel === 'select') return node.tagName === 'SELECT';
    if (sel === 'textarea') return node.tagName === 'TEXTAREA';
    if (sel === '[href]') return node.getAttribute('href') != null;
    if (sel === '[tabindex]') return node.getAttribute('tabindex') != null;
    if (sel.charAt(0) === '#') return node.id === sel.slice(1);
    return false;
  }

  function collect(node, out) {
    node.children.forEach(child => {
      out.push(child);
      collect(child, out);
    });
  }

  function queryAll(root, selector) {
    const parts = selector.split(',');
    const all = [];
    collect(root, all);
    return all.filter(node => parts.some(part => matches(node, part)));
  }

  function runList(list, event) {
    if (!list) return;
    list.slice().forEach(fn => {
      if (!event.cancelBubble) fn(event);
    });
  }

  function createElement(tag, id) {
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      id: id || '',
      children: [],
      parentElement: null,
      style: {},
      disabled: false,
      textContent: '',
      value: '',
      attributes: Object.create(null),
      listeners: { capture: Object.create(null), bubble: Object.create(null) },
      classList: null,
      setAttribute(name, value) { this.attributes[name] = String(value); },
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
      },
      removeAttribute(name) { delete this.attributes[name]; },
      addEventListener(type, fn, capture) {
        const bag = capture ? this.listeners.capture : this.listeners.bubble;
        (bag[type] || (bag[type] = [])).push(fn);
      },
      removeEventListener(type, fn, capture) {
        const bag = capture ? this.listeners.capture : this.listeners.bubble;
        if (!bag[type]) return;
        bag[type] = bag[type].filter(listener => listener !== fn);
      },
      appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      contains(other) {
        let current = other;
        while (current) {
          if (current === this) return true;
          current = current.parentElement;
        }
        return false;
      },
      querySelector(selector) {
        const found = queryAll(this, selector);
        return found[0] || null;
      },
      querySelectorAll(selector) {
        return queryAll(this, selector);
      },
      focus() {
        document.activeElement = this;
        document.dispatchEvent({
          type: 'focusin',
          target: this,
          cancelBubble: false,
          preventDefault() {},
          stopPropagation() { this.cancelBubble = true; }
        });
      },
      dispatchEvent(event) {
        if (!event.target) event.target = this;
        const path = [];
        let current = this;
        while (current) {
          path.push(current);
          current = current.parentElement;
        }
        runList(docListeners.capture[event.type], event);
        for (let i = path.length - 1; i >= 0 && !event.cancelBubble; i--) {
          runList(path[i].listeners.capture[event.type], event);
        }
        for (let i = 0; i < path.length && !event.cancelBubble; i++) {
          runList(path[i].listeners.bubble[event.type], event);
        }
        if (!event.cancelBubble) runList(docListeners.bubble[event.type], event);
        return true;
      }
    };
    node.classList = classListFor();
    if (id) elements[id] = node;
    return node;
  }

  const document = {
    activeElement: null,
    body: null,
    getElementById(id) { return elements[id] || null; },
    addEventListener(type, fn, capture) {
      const bag = capture ? docListeners.capture : docListeners.bubble;
      (bag[type] || (bag[type] = [])).push(fn);
    },
    removeEventListener(type, fn, capture) {
      const bag = capture ? docListeners.capture : docListeners.bubble;
      if (!bag[type]) return;
      bag[type] = bag[type].filter(listener => listener !== fn);
    },
    dispatchEvent(event) {
      if (!event.target) event.target = this;
      runList(docListeners.capture[event.type], event);
      if (!event.cancelBubble) runList(docListeners.bubble[event.type], event);
      return true;
    },
    createElement
  };
  document.body = createElement('div', 'document-body');
  return { document, createElement };
}

function plusCache() {
  return {
    plan: 'plus',
    status: 'active',
    isPlus: true,
    allocatedCredits: 100,
    usedCredits: 40,
    reservedCredits: 5,
    availableCredits: 55,
    periodStart: '2026-10-01T00:00:00.000Z',
    periodEnd: '2099-01-01T00:00:00.000Z',
    lastFetched: 1,
    isAuthenticated: true
  };
}

function settle() {
  return new Promise(resolve => setTimeout(resolve, 30));
}

function createMockEnvironment(options) {
  const opts = options || {};
  const localStorage = createMemoryStorage();
  const idb = createIndexedDB();
  const dom = createDocument();
  const document = dom.document;
  let reloadCount = 0;
  const signOutCalls = [];
  const fromCalls = [];
  let tasksUpsertError = null;
  let tasksUpsertAttempts = 0;

  const window = {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    localStorage,
    document,
    navigator: { onLine: opts.onLine !== undefined ? opts.onLine : false },
    location: {
      reload() { reloadCount += 1; }
    },
    indexedDB: { open: () => idb.open() },
    App: {
      init() {},
      showToast() {},
      openModal() {},
      closeModal() {}
    },
    SupabaseClient: {
      client: {
        auth: {
          async getSession() {
            return { data: { session: opts.session !== undefined ? opts.session : { user: { id: 'user-a', email: 'a@example.com' } } } };
          },
          async signOut(opt) {
            signOutCalls.push(opt || {});
          }
        },
        from(table) {
          fromCalls.push(table);
          let isTasksUpsert = false;
          const builder = {
            select() { return builder; },
            insert(items) {
              if (opts.onInsert) opts.onInsert(table, items);
              return builder;
            },
            update() { return builder; },
            upsert() {
              if (table === 'tasks') {
                isTasksUpsert = true;
                tasksUpsertAttempts += 1;
              }
              return builder;
            },
            delete() { return builder; },
            eq() { return builder; },
            in() { return builder; },
            maybeSingle() {
              if (table === 'user_entitlements') {
                return Promise.resolve({
                  data: { plan: 'plus', status: 'active', expires_at: '2099-01-01T00:00:00.000Z' },
                  error: null
                });
              }
              if (table === 'ai_usage_periods') {
                return Promise.resolve({
                  data: { allocated_credits: 100, used_credits: 40, reserved_credits: 5, period_start: '2026-10-01T00:00:00.000Z', period_end: '2099-01-01T00:00:00.000Z' },
                  error: null
                });
              }
              return Promise.resolve({ data: [], error: null });
            },
            then(resolve) {
              if (isTasksUpsert && tasksUpsertError) {
                resolve({ data: null, error: tasksUpsertError });
                return;
              }
              if (table === 'user_entitlements') {
                resolve({
                  data: { plan: 'plus', status: 'active', expires_at: '2099-01-01T00:00:00.000Z' },
                  error: null
                });
                return;
              }
              if (table === 'ai_usage_periods') {
                resolve({
                  data: { allocated_credits: 100, used_credits: 40, reserved_credits: 5, period_start: '2026-10-01T00:00:00.000Z', period_end: '2099-01-01T00:00:00.000Z' },
                  error: null
                });
                return;
              }
              resolve({ data: [], error: null });
            }
          };
          return builder;
        }
      }
    }
  };

  global.window = window;
  global.document = document;
  global.localStorage = localStorage;
  global.navigator = window.navigator;
  global.indexedDB = window.indexedDB;

  // Setup DOM elements
  const modal = dom.createElement('div', 'modal-logout');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-hidden', 'true');
  modal.setAttribute('tabindex', '-1');
  const cancelBtn = dom.createElement('button', 'logout-cancel-btn');
  const keepBtn = dom.createElement('button', 'logout-keep-btn');
  const removeBtn = dom.createElement('button', 'logout-remove-btn');
  const descEl = dom.createElement('p', 'logout-dialog-desc');
  modal.appendChild(cancelBtn);
  modal.appendChild(keepBtn);
  modal.appendChild(removeBtn);
  modal.appendChild(descEl);

  const unsyncedModal = dom.createElement('div', 'modal-logout-unsynced');
  unsyncedModal.setAttribute('role', 'dialog');
  unsyncedModal.setAttribute('aria-modal', 'true');
  unsyncedModal.setAttribute('aria-hidden', 'true');
  unsyncedModal.setAttribute('tabindex', '-1');
  const unsyncedCancelBtn = dom.createElement('button', 'logout-unsynced-cancel-btn');
  const stayBtn = dom.createElement('button', 'logout-stay-btn');
  const anywayBtn = dom.createElement('button', 'logout-anyway-btn');
  const unsyncedDesc = dom.createElement('p', 'logout-unsynced-desc');
  unsyncedModal.appendChild(unsyncedCancelBtn);
  unsyncedModal.appendChild(stayBtn);
  unsyncedModal.appendChild(anywayBtn);
  unsyncedModal.appendChild(unsyncedDesc);

  const logoutBtn = dom.createElement('button', 'logout-btn');
  const authScreen = dom.createElement('div', 'auth-screen');
  const sidebar = dom.createElement('div', 'sidebar');
  const mainContent = dom.createElement('div', 'main-content');
  const userEmail = dom.createElement('span', 'user-email');

  return {
    window,
    document,
    localStorage,
    idb,
    dom,
    modal,
    keepBtn,
    removeBtn,
    cancelBtn,
    descEl,
    unsyncedModal,
    stayBtn,
    anywayBtn,
    unsyncedCancelBtn,
    unsyncedDesc,
    logoutBtn,
    authScreen,
    userEmail,
    signOutCalls,
    fromCalls,
    setTasksUpsertError(error) { tasksUpsertError = error; },
    getTasksUpsertAttempts: () => tasksUpsertAttempts,
    getReloadCount: () => reloadCount
  };
}


function loadModules(win) {
  global.window = win;
  global.document = win.document;
  global.localStorage = win.localStorage;
  global.navigator = win.navigator;
  global.indexedDB = win.indexedDB;

  delete require.cache[require.resolve('../js/storage.js')];
  delete require.cache[require.resolve('../js/entitlements.js')];
  delete require.cache[require.resolve('../js/auth.js')];

  require('../js/storage.js');
  require('../js/entitlements.js');
  require('../js/auth.js');
}

function clickElement(el) {
  el.dispatchEvent({
    type: 'click',
    target: el,
    cancelBubble: false,
    preventDefault() {},
    stopPropagation() { this.cancelBubble = true; }
  });
}

test('logout dialog markup is an accessible choice, not an immediate wipe', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const auth = fs.readFileSync('js/auth.js', 'utf8');
  const start = html.indexOf('id="modal-logout"');
  const end = html.indexOf('id="modal-settings"');
  assert.ok(start !== -1 && end > start);
  const dialog = html.slice(start, end);

  assert.ok(dialog.includes('role="dialog"'));
  assert.ok(dialog.includes('aria-modal="true"'));
  assert.ok(dialog.includes('aria-labelledby="logout-dialog-title"'));
  assert.ok(dialog.includes('aria-describedby="logout-dialog-desc"'));
  assert.ok(dialog.includes('Keep data on this device'));
  assert.ok(dialog.includes('Remove data from this device'));
  assert.ok(dialog.includes('Cancel log out'));
  assert.ok(dialog.includes('Stay signed in'));
  assert.ok(dialog.includes('Log out anyway'));
  assert.ok(!/\p{Extended_Pictographic}/u.test(dialog));
  assert.ok(!auth.includes("['mj_braindump', 'mj_goals', 'mj_tasks', 'mj_events', 'mj_journal', 'mj_habits'].forEach"));
  assert.ok(auth.includes('wipeDeviceData'));
  assert.ok(auth.includes('clearLocalCache'));
  assert.ok(auth.includes("scope: 'local'"));
});

test('online sync then logout', async () => {
  const env = createMockEnvironment({ onLine: true });
  env.localStorage.setItem('mj_pending_offline_sync', JSON.stringify([
    { action: 'add', key: 'mj_tasks', id: 'queued-1', userId: 'user-a', data: { id: 'queued-1', title: 'Buy milk' }, timestamp: 1 }
  ]));
  env.localStorage.setItem('mj_tasks', JSON.stringify([{ id: 'queued-1', title: 'Buy milk' }]));

  loadModules(env.window);
  await env.window.MJStorage.ready();
  env.window.Entitlements.init();
  await env.window.Auth.init();

  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');

  clickElement(env.logoutBtn);
  assert.strictEqual(env.modal.classList.contains('active'), true);

  clickElement(env.keepBtn);
  await new Promise(resolve => setTimeout(resolve, 200));

  // The online sync processed the queue and then signed out
  assert.strictEqual(env.signOutCalls.length, 1);
  assert.strictEqual(env.window.Auth.getUser(), null);
  // Local notes remain
  assert.strictEqual(env.window.MJStorage.getData('mj_tasks').length, 1);
  // Offline queue was flushed to cloud
  const remainingQueue = JSON.parse(env.localStorage.getItem('mj_pending_offline_sync') || '[]');
  assert.strictEqual(remainingQueue.length, 0);
});

test('offline shows the warning', async () => {
  const env = createMockEnvironment({ onLine: false });
  env.localStorage.setItem('mj_pending_offline_sync', JSON.stringify([
    { action: 'update', key: 'mj_tasks', id: 'task-1', userId: 'user-a', data: { id: 'task-1' }, timestamp: 1 },
    { action: 'update', key: 'mj_tasks', id: 'task-2', userId: 'user-a', data: { id: 'task-2' }, timestamp: 2 }
  ]));

  loadModules(env.window);
  await env.window.MJStorage.ready();
  env.window.Entitlements.init();
  await env.window.Auth.init();

  clickElement(env.logoutBtn);
  clickElement(env.keepBtn);
  await settle();

  // Offline with 2 unsynced changes shows warning dialog and does not sign out yet
  assert.strictEqual(env.unsyncedModal.classList.contains('active'), true);
  assert.strictEqual(env.unsyncedDesc.textContent, '2 changes have not synced yet. If you log out now they stay on this device but will not reach your account.');
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');
});

test('"Stay signed in" cancels logout', async () => {
  const env = createMockEnvironment({ onLine: false });
  env.localStorage.setItem('mj_pending_offline_sync', JSON.stringify([
    { action: 'update', key: 'mj_tasks', id: 'task-1', userId: 'user-a', data: { id: 'task-1' }, timestamp: 1 }
  ]));

  loadModules(env.window);
  await env.window.MJStorage.ready();
  env.window.Entitlements.init();
  await env.window.Auth.init();

  clickElement(env.logoutBtn);
  clickElement(env.keepBtn);
  await settle();

  assert.strictEqual(env.unsyncedModal.classList.contains('active'), true);

  clickElement(env.stayBtn);
  await settle();

  // Warning is closed, user stays signed in, queue is preserved
  assert.strictEqual(env.unsyncedModal.classList.contains('active'), false);
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');
  const queue = JSON.parse(env.localStorage.getItem('mj_pending_offline_sync') || '[]');
  assert.strictEqual(queue.length, 1);
});

test('"Log out anyway" keeps notes and the queue', async () => {
  const env = createMockEnvironment({ onLine: false });
  env.localStorage.setItem('mj_braindump', JSON.stringify([{ id: 'note-1', text: 'Important note' }]));
  env.localStorage.setItem('mj_pending_offline_sync', JSON.stringify([
    { action: 'add', key: 'mj_braindump', id: 'note-1', userId: 'user-a', data: { id: 'note-1' }, timestamp: 1 },
    { action: 'update', key: 'mj_tasks', id: 'task-1', userId: 'user-a', data: { id: 'task-1' }, timestamp: 2 }
  ]));

  loadModules(env.window);
  await env.window.MJStorage.ready();
  env.window.Entitlements.init();
  await env.window.Auth.init();

  clickElement(env.logoutBtn);
  clickElement(env.keepBtn);
  await settle();

  assert.strictEqual(env.unsyncedModal.classList.contains('active'), true);

  clickElement(env.anywayBtn);
  await settle();

  // User is signed out
  assert.strictEqual(env.signOutCalls.length, 1);
  assert.strictEqual(env.window.Auth.getUser(), null);
  // Notes are kept on this device
  assert.strictEqual(env.window.MJStorage.getData('mj_braindump').length, 1);
  assert.strictEqual(env.window.MJStorage.getData('mj_braindump')[0].id, 'note-1');
  // Pending queue is kept on this device
  const queue = JSON.parse(env.localStorage.getItem('mj_pending_offline_sync') || '[]');
  assert.strictEqual(queue.length, 2);
  assert.strictEqual(queue[0].id, 'note-1');
  assert.strictEqual(queue[1].id, 'task-1');
});

test('"Delete data" clears everything', async () => {
  const env = createMockEnvironment({ onLine: false });
  env.localStorage.setItem('mj_braindump', JSON.stringify([{ id: 'n1' }]));
  env.localStorage.setItem('mj_theme', 'dark');
  env.localStorage.setItem('mj_deleted_ids', JSON.stringify({ mj_tasks: { 'task-9': 10 } }));
  env.localStorage.setItem('mj_pending_offline_sync', JSON.stringify([
    { action: 'add', key: 'mj_tasks', id: 'queued-1', userId: 'user-a', data: { id: 'queued-1' }, timestamp: 1 }
  ]));
  env.localStorage.setItem('app_pin_hash', 'pin');
  env.localStorage.setItem('unrelated_vendor', 'leave-this');
  env.localStorage.setItem(AUTH_TOKEN_KEY, 'session-token');

  loadModules(env.window);
  await env.window.MJStorage.ready();
  env.window.Entitlements.init();
  await env.window.Auth.init();

  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');
  assert.strictEqual(env.window.MJStorage.getData('mj_braindump').length, 1);

  clickElement(env.logoutBtn);
  clickElement(env.removeBtn);
  await settle();

  assert.strictEqual(env.getReloadCount(), 1);
  assert.strictEqual(env.window.Auth.getUser(), null);
  assert.strictEqual(env.window.MJStorage.getData('mj_braindump').length, 0);
  assert.strictEqual(env.localStorage.getItem('mj_braindump'), null);
  assert.strictEqual(env.localStorage.getItem('mj_theme'), null);
  assert.strictEqual(env.localStorage.getItem('mj_deleted_ids'), null);
  assert.strictEqual(env.localStorage.getItem('mj_pending_offline_sync'), null);
  assert.strictEqual(env.localStorage.getItem('mj_user_entitlement'), null);
  assert.strictEqual(env.localStorage.getItem('app_pin_hash'), null);
  assert.strictEqual(env.localStorage.getItem(AUTH_TOKEN_KEY), null);
  assert.strictEqual(env.localStorage.getItem('unrelated_vendor'), 'leave-this');
  assert.strictEqual(env.idb.storeMaps.collections.size, 0);
  assert.deepStrictEqual(env.window.MJStorage.getTombstones(), {});
});

test('keep leaves device content, remove clears it, and Esc cancels', async () => {
  const env = createMockEnvironment({ onLine: false });
  env.localStorage.setItem('mj_braindump', JSON.stringify([{ id: 'n1' }]));
  env.localStorage.setItem('mj_theme', 'dark');
  env.localStorage.setItem('mj_deleted_ids', JSON.stringify({ mj_tasks: { 'task-9': 10 } }));
  env.localStorage.setItem('app_pin_hash', 'pin');
  env.localStorage.setItem('unrelated_vendor', 'leave-this');
  env.localStorage.setItem(AUTH_TOKEN_KEY, 'session-token');

  loadModules(env.window);
  await env.window.MJStorage.ready();
  env.window.Entitlements.init();
  await env.window.Auth.init();

  const outside = env.dom.createElement('button', 'outside-btn');

  env.logoutBtn.focus();
  clickElement(env.logoutBtn);

  assert.strictEqual(env.modal.classList.contains('active'), true);
  assert.strictEqual(env.modal.getAttribute('aria-hidden'), 'false');
  assert.strictEqual(env.document.activeElement, env.keepBtn);

  env.removeBtn.focus();
  const tabEvent = {
    type: 'keydown',
    key: 'Tab',
    shiftKey: false,
    target: env.removeBtn,
    cancelBubble: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.cancelBubble = true; }
  };
  env.document.dispatchEvent(tabEvent);
  assert.strictEqual(tabEvent.defaultPrevented, true);
  assert.strictEqual(env.document.activeElement, env.cancelBtn);

  outside.focus();
  assert.strictEqual(env.modal.contains(env.document.activeElement), true);

  const escEvent = {
    type: 'keydown',
    key: 'Escape',
    shiftKey: false,
    target: env.keepBtn,
    cancelBubble: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.cancelBubble = true; }
  };
  env.document.dispatchEvent(escEvent);
  assert.strictEqual(env.modal.classList.contains('active'), false);
  assert.strictEqual(env.modal.getAttribute('aria-hidden'), 'true');
  assert.strictEqual(env.document.activeElement, env.logoutBtn);
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.getReloadCount(), 0);
  assert.strictEqual(env.window.MJStorage.getData('mj_braindump')[0].id, 'n1');

  // When keep is clicked with 0 pending items, it signs out and keeps device content
  env.logoutBtn.focus();
  clickElement(env.logoutBtn);
  clickElement(env.keepBtn);
  await settle();

  assert.strictEqual(env.signOutCalls.length, 1);
  assert.strictEqual(env.signOutCalls[0].scope, 'local');
  assert.strictEqual(env.getReloadCount(), 0);
  assert.strictEqual(env.window.Auth.getUser(), null);
  assert.strictEqual(env.window.MJStorage.getData('mj_braindump')[0].id, 'n1');
  assert.strictEqual(env.localStorage.getItem('mj_theme'), 'dark');
  assert.strictEqual(env.localStorage.getItem(AUTH_TOKEN_KEY), null);
});

async function createExhaustedKeepEnvironment() {
  const env = createMockEnvironment({ onLine: true });

  loadModules(env.window);
  await env.window.MJStorage.ready();
  env.window.Entitlements.init();
  await env.window.Auth.init();

  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');

  // Seed after init so the initial cloud pull cannot consume the queue.
  const stamp = '2026-01-15T12:00:00.000Z';
  const task = {
    id: 'keep-retry-task-1',
    title: 'Synthetic logout retry task',
    createdAt: stamp,
    updatedAt: stamp
  };

  env.window.MJStorage.setLocalData('mj_tasks', [task]);
  env.localStorage.setItem('mj_pending_offline_sync', JSON.stringify([
    {
      action: 'add',
      key: 'mj_tasks',
      id: task.id,
      userId: 'user-a',
      data: task,
      timestamp: Date.parse(stamp),
      retryCount: 2
    }
  ]));

  env.setTasksUpsertError({
    message: 'Synthetic task upload failure'
  });
  const attemptsBeforeKeep = env.getTasksUpsertAttempts();

  clickElement(env.logoutBtn);
  assert.strictEqual(env.modal.classList.contains('active'), true);
  clickElement(env.keepBtn);
  await new Promise(resolve => setTimeout(resolve, 200));

  // The failed final attempt exhausted the queue without uploading the task.
  assert.ok(env.getTasksUpsertAttempts() > attemptsBeforeKeep);
  const queue = JSON.parse(
    env.localStorage.getItem('mj_pending_offline_sync') || '[]'
  );
  assert.strictEqual(queue.length, 0);
  assert.strictEqual(env.window.MJStorage.getData('mj_tasks').length, 1);
  assert.strictEqual(env.window.MJStorage.getData('mj_tasks')[0].id, task.id);
  assert.strictEqual(env.unsyncedModal.classList.contains('active'), true);
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');

  clickElement(env.stayBtn);
  await settle();

  assert.strictEqual(env.unsyncedModal.classList.contains('active'), false);
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');
  assert.strictEqual(
    JSON.parse(env.localStorage.getItem('mj_pending_offline_sync') || '[]').length,
    0
  );

  return env;
}

test('Keep completes logout when the exhausted upload succeeds after Stay', async () => {
  const env = await createExhaustedKeepEnvironment();
  const attempts = env.getTasksUpsertAttempts();

  env.setTasksUpsertError(null);

  clickElement(env.logoutBtn);
  assert.strictEqual(env.modal.classList.contains('active'), true);
  clickElement(env.keepBtn);
  await new Promise(resolve => setTimeout(resolve, 200));

  assert.ok(
    env.getTasksUpsertAttempts() > attempts,
    'Keep must upload the task before completing logout'
  );
  assert.strictEqual(env.unsyncedModal.classList.contains('active'), false);
  assert.strictEqual(env.signOutCalls.length, 1);
  assert.strictEqual(env.window.Auth.getUser(), null);
  assert.strictEqual(env.window.MJStorage.getData('mj_tasks').length, 1);
  assert.strictEqual(
    env.window.MJStorage.getData('mj_tasks')[0].id,
    'keep-retry-task-1'
  );
  assert.strictEqual(
    JSON.parse(env.localStorage.getItem('mj_pending_offline_sync') || '[]').length,
    0
  );
});

test('Keep retries after Stay when a failed upload exhausted the queue', async () => {
  const env = await createExhaustedKeepEnvironment();
  const attempts = env.getTasksUpsertAttempts();

  clickElement(env.logoutBtn);
  assert.strictEqual(env.modal.classList.contains('active'), true);
  clickElement(env.keepBtn);
  await new Promise(resolve => setTimeout(resolve, 200));

  // An empty queue does not mean the previous upload succeeded.
  assert.ok(
    env.getTasksUpsertAttempts() > attempts,
    'Keep must retry the failed task upload even with an empty queue'
  );
  assert.strictEqual(env.unsyncedModal.classList.contains('active'), true);
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');
  assert.strictEqual(env.window.MJStorage.getData('mj_tasks').length, 1);
  assert.strictEqual(
    JSON.parse(env.localStorage.getItem('mj_pending_offline_sync') || '[]').length,
    0
  );
});

test('Keep warns offline after Stay when a failed upload exhausted the queue', async () => {
  const env = await createExhaustedKeepEnvironment();
  const attempts = env.getTasksUpsertAttempts();

  env.window.navigator.onLine = false;

  clickElement(env.logoutBtn);
  assert.strictEqual(env.modal.classList.contains('active'), true);
  clickElement(env.keepBtn);
  await settle();

  assert.strictEqual(env.getTasksUpsertAttempts(), attempts);
  assert.strictEqual(env.unsyncedModal.classList.contains('active'), true);
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');
  assert.strictEqual(env.window.MJStorage.getData('mj_tasks').length, 1);
  assert.strictEqual(
    JSON.parse(env.localStorage.getItem('mj_pending_offline_sync') || '[]').length,
    0
  );
});

test('successful background full sync clears the exhausted upload warning after Stay', async () => {
  const env = await createExhaustedKeepEnvironment();
  const attempts = env.getTasksUpsertAttempts();

  env.setTasksUpsertError(null);
  const result = await env.window.Auth.syncBidirectional();

  assert.strictEqual(result.success, true);
  assert.ok(
    env.getTasksUpsertAttempts() > attempts,
    'Background full sync must upload the previously failed task'
  );
  assert.strictEqual(env.signOutCalls.length, 0);
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');

  const attemptsAfterSync = env.getTasksUpsertAttempts();
  const requestsAfterSync = env.fromCalls.length;

  clickElement(env.logoutBtn);
  assert.strictEqual(env.modal.classList.contains('active'), true);
  clickElement(env.keepBtn);
  await new Promise(resolve => setTimeout(resolve, 200));

  // The matching full sync already resolved the failed upload.
  assert.strictEqual(env.getTasksUpsertAttempts(), attemptsAfterSync);
  assert.strictEqual(env.fromCalls.length, requestsAfterSync);
  assert.strictEqual(env.unsyncedModal.classList.contains('active'), false);
  assert.strictEqual(env.signOutCalls.length, 1);
  assert.strictEqual(env.window.Auth.getUser(), null);
  assert.strictEqual(env.window.MJStorage.getData('mj_tasks').length, 1);
});

test('deleting cloud data removes every synced table, courses included', async () => {
  const env = createMockEnvironment({ onLine: true });
  loadModules(env.window);
  await env.window.Auth.init();
  assert.strictEqual(env.window.Auth.getUser().id, 'user-a');

  const toasts = [];
  env.window.App.showToast = (m, kind) => toasts.push({ m, kind });
  const deleted = [];
  env.window.SupabaseClient.client.from = (table) => {
    const builder = {
      select: () => builder,
      delete: () => builder,
      eq: () => {
        deleted.push(table);
        return Promise.resolve({ error: null });
      }
    };
    return builder;
  };

  await env.window.Auth.deleteCloudAccountAndData();

  assert.ok(deleted.includes('courses'), 'the courses table is deleted too');
  assert.ok(deleted.includes('user_ai_settings'));
  assert.ok(deleted.includes('braindump'));
  assert.ok(toasts.some(t => t.kind === 'success'));
});

test('a failed table delete does not claim the cloud data is gone', async () => {
  const env = createMockEnvironment({ onLine: true });
  loadModules(env.window);
  await env.window.Auth.init();

  const toasts = [];
  env.window.App.showToast = (m, kind) => toasts.push({ m, kind });
  env.window.SupabaseClient.client.from = (table) => {
    const builder = {
      select: () => builder,
      delete: () => builder,
      eq: () => Promise.resolve(table === 'journal' ? { error: { message: 'denied' } } : { error: null })
    };
    return builder;
  };

  await env.window.Auth.deleteCloudAccountAndData();

  assert.ok(!toasts.some(t => t.kind === 'success'), 'no success message when a table failed');
  assert.ok(toasts.some(t => t.kind === 'error'), 'the failure is reported');
  assert.strictEqual(env.signOutCalls.length, 0, 'the user stays signed in so they can retry');
});

test('a wipe that leaves data behind does not reload as if the device were clean', async () => {
  const env = createMockEnvironment({ onLine: false });
  loadModules(env.window);
  await env.window.Auth.init();

  const toasts = [];
  env.window.App.showToast = (m, kind) => toasts.push({ m, kind });
  env.window.MJStorage.wipeDeviceData = async () => false;

  const reloadsBefore = env.getReloadCount();
  clickElement(env.logoutBtn);
  clickElement(env.removeBtn);
  await settle();

  assert.strictEqual(env.getReloadCount(), reloadsBefore, 'no reload when the wipe did not complete');
  assert.ok(toasts.some(t => t.kind === 'error'), 'the user is told the removal did not finish');
});

test('a wipe that completes still reloads to a clean first run', async () => {
  const env = createMockEnvironment({ onLine: false });
  loadModules(env.window);
  await env.window.Auth.init();

  env.window.MJStorage.wipeDeviceData = async () => true;
  const reloadsBefore = env.getReloadCount();
  clickElement(env.logoutBtn);
  clickElement(env.removeBtn);
  await settle();

  assert.strictEqual(env.getReloadCount(), reloadsBefore + 1, 'a completed wipe reloads');
});

