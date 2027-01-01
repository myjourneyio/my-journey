'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function createLocalStorage(options = {}) {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(idx) {
      return Array.from(store.keys())[idx] || null;
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (typeof options.onSetItem === 'function') {
        options.onSetItem(key, String(value));
      }
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    _dump() {
      return store;
    }
  };
}

function createFakeIndexedDB() {
  const databases = new Map();

  function makeDb(record) {
    return {
      objectStoreNames: {
        get length() {
          return record.stores.size;
        },
        item(i) {
          return Array.from(record.stores.keys())[i] || null;
        },
        contains(name) {
          return record.stores.has(name);
        }
      },
      createObjectStore(name) {
        record.stores.set(name, new Map());
        return {};
      },
      transaction(storeNames) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(name) {
            if (!names.includes(name) || !record.stores.has(name)) {
              throw new Error('Missing object store ' + name);
            }
            const map = record.stores.get(name);
            const scheduleComplete = () => {
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') tx.oncomplete();
              });
            };
            return {
              put(item) {
                const key = Object.prototype.hasOwnProperty.call(item, 'key') ? item.key : item.id;
                map.set(key, JSON.parse(JSON.stringify(item)));
                const req = {};
                queueMicrotask(() => {
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                scheduleComplete();
                return req;
              },
              get(key) {
                const req = {};
                queueMicrotask(() => {
                  req.result = map.has(key) ? JSON.parse(JSON.stringify(map.get(key))) : undefined;
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                scheduleComplete();
                return req;
              },
              getAll() {
                const req = {};
                queueMicrotask(() => {
                  req.result = Array.from(map.values()).map(v => JSON.parse(JSON.stringify(v)));
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                scheduleComplete();
                return req;
              },
              delete(key) {
                map.delete(key);
                const req = {};
                queueMicrotask(() => {
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                scheduleComplete();
                return req;
              },
              clear() {
                map.clear();
                const req = {};
                queueMicrotask(() => {
                  if (typeof req.onsuccess === 'function') req.onsuccess();
                });
                scheduleComplete();
                return req;
              }
            };
          }
        };
        return tx;
      }
    };
  }

  return {
    api: {
      open(name, version) {
        let record = databases.get(name);
        if (!record) {
          record = { version: 0, stores: new Map() };
          databases.set(name, record);
        }
        const req = {
          result: null,
          error: null,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null
        };
        queueMicrotask(() => {
          try {
            req.result = makeDb(record);
            if (record.version < version && typeof req.onupgradeneeded === 'function') {
              req.onupgradeneeded({ target: req });
            }
            record.version = version;
            if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
          } catch (err) {
            req.error = err;
            if (typeof req.onerror === 'function') req.onerror({ target: req });
          }
        });
        return req;
      }
    },
    read(dbName, storeName, key) {
      const record = databases.get(dbName);
      if (!record || !record.stores.has(storeName)) return null;
      return record.stores.get(storeName).get(key) || null;
    }
  };
}

function makeClassList(initial, syncFn) {
  const names = new Set(initial || []);
  const sync = () => { if (syncFn) syncFn(Array.from(names).join(' ')); };
  return {
    contains(name) { return names.has(name); },
    add(...items) { items.forEach(n => n && names.add(n)); sync(); },
    remove(...items) { items.forEach(n => names.delete(n)); sync(); },
    toggle(name, force) {
      if (force === true) names.add(name);
      else if (force === false) names.delete(name);
      else if (names.has(name)) names.delete(name);
      else names.add(name);
      sync();
      return names.has(name);
    }
  };
}

function matchesSelector(el, selector) {
  if (!el || !selector) return false;
  const parts = String(selector).split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length > 1) {
    return parts.some(part => matchesSelector(el, part));
  }
  let sel = parts[0];
  let hiddenNotCheck = false;
  if (sel.includes(':not([hidden])')) {
    hiddenNotCheck = true;
    sel = sel.replace(':not([hidden])', '');
  }
  if (hiddenNotCheck && el.hidden) return false;
  const attrMatch = sel.match(/\[([^\]=]+)(?:="([^"]*)")?\]/);
  if (attrMatch) {
    const attrName = attrMatch[1];
    const attrVal = attrMatch[2];
    sel = sel.replace(attrMatch[0], '');
    const actual = el.getAttribute ? el.getAttribute(attrName) : null;
    if (attrVal === undefined) {
      if (actual === null && !el.attrs?.[attrName]) return false;
    } else if (actual !== attrVal) {
      return false;
    }
  }
  if (!sel) return true;
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) {
    return sel.slice(1).split('.').every(cls => el.classList && el.classList.contains(cls));
  }
  return String(el.tagName || '').toLowerCase() === sel.toLowerCase();
}

function createDomElement(tagName, attrs = {}) {
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    id: attrs.id || '',
    attrs: { ...attrs },
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    parentElement: null,
    hidden: Object.prototype.hasOwnProperty.call(attrs, 'hidden'),
    value: attrs.value || '',
    _text: '',
    _html: '',
    _listeners: {},
    classList: null,
    setAttribute(name, val) {
      const k = String(name).toLowerCase();
      this.attrs[k] = String(val);
      if (k === 'id') this.id = String(val);
      if (k === 'class') {
        this.classList = makeClassList(String(val).split(/\s+/).filter(Boolean), c => { this.attrs.class = c; });
      }
      if (k === 'hidden') this.hidden = true;
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(val);
      }
    },
    removeAttribute(name) {
      const k = String(name).toLowerCase();
      delete this.attrs[k];
      if (k === 'hidden') this.hidden = false;
    },
    getAttribute(name) {
      const k = String(name).toLowerCase();
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    hasAttribute(name) {
      const k = String(name).toLowerCase();
      return k === 'hidden' ? this.hidden : Object.prototype.hasOwnProperty.call(this.attrs, k);
    },
    get nextSibling() {
      if (!this.parentNode || !Array.isArray(this.parentNode.children)) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1] : null;
    },
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && Array.isArray(child.parentNode.children)) {
        const oldIdx = child.parentNode.children.indexOf(child);
        if (oldIdx !== -1) child.parentNode.children.splice(oldIdx, 1);
      }
      child.parentNode = this;
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      if (child.parentNode && Array.isArray(child.parentNode.children)) {
        const oldIdx = child.parentNode.children.indexOf(child);
        if (oldIdx !== -1) child.parentNode.children.splice(oldIdx, 1);
      }
      child.parentNode = this;
      child.parentElement = this;
      const refIdx = ref ? this.children.indexOf(ref) : -1;
      if (refIdx === -1) this.children.push(child);
      else this.children.splice(refIdx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
      }
      return child;
    },
    remove() {
      if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
        this.parentNode.removeChild(this);
      }
    },
    get attributes() {
      return Object.entries(this.attrs).map(([name, value]) => ({ name, value }));
    },
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode || cur.parentElement;
      }
      return false;
    },
    addEventListener(type, fn) {
      if (!this._listeners[type]) this._listeners[type] = [];
      this._listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!this._listeners[type]) return;
      this._listeners[type] = this._listeners[type].filter(f => f !== fn);
    },
    dispatchEvent(evt) {
      const event = evt && typeof evt === 'object' ? evt : { type: String(evt) };
      if (!event.target) event.target = this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      if (typeof event.preventDefault !== 'function') {
        event.preventDefault = () => { event.defaultPrevented = true; };
      }
      let cur = this;
      while (cur && !stopped) {
        event.currentTarget = cur;
        const listeners = (cur._listeners && cur._listeners[event.type] ? cur._listeners[event.type] : []).slice();
        listeners.forEach(fn => {
          if (!stopped) fn.call(cur, event);
        });
        cur = cur.parentElement || cur.parentNode;
      }
    },
    click() {
      this.dispatchEvent({ type: 'click', target: this });
    },
    focus() {},
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentElement || cur.parentNode;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        (node.children || []).forEach(child => {
          if (matchesSelector(child, selector)) out.push(child);
          walk(child);
        });
      };
      walk(this);
      return out;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  };
  el.classList = makeClassList(
    attrs.class ? String(attrs.class).split(/\s+/).filter(Boolean) : [],
    c => { el.attrs.class = c; }
  );
  Object.keys(attrs).forEach(k => {
    const lk = k.toLowerCase();
    if (lk.startsWith('data-')) {
      const camel = lk.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[camel] = String(attrs[k]);
    }
  });
  Object.defineProperty(el, 'textContent', {
    get() {
      const collect = (node) => (node._text || '') + (node.children || []).map(collect).join('');
      return collect(this);
    },
    set(val) {
      this._text = String(val == null ? '' : val);
      this.children = [];
    }
  });
  Object.defineProperty(el, 'innerHTML', {
    get() { return this._html; },
    set(html) {
      this._html = String(html == null ? '' : html);
      this.children = [];
      this._text = '';
      parseHtmlInto(this, this._html);
    }
  });
  if (el.tagName === 'TEMPLATE') {
    el.content = el;
  }
  return el;
}

const VOID_TAGS = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr']);

function parseAttrs(attrString) {
  const attrs = {};
  const re = /([:@a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(attrString))) {
    const name = m[1];
    const value = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
    attrs[name] = value;
  }
  return attrs;
}

function parseHtmlInto(root, html) {
  const stack = [root];
  const tokenRe = /(<\/?[^>]+>)/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(html))) {
    const textChunk = html.slice(lastIndex, match.index);
    if (textChunk && stack.length > 0) {
      stack[stack.length - 1]._text += textChunk;
    }
    const token = match[1];
    if (token.startsWith('</')) {
      const closeTag = token.slice(2, -1).trim().toLowerCase();
      while (stack.length > 1 && String(stack[stack.length - 1].tagName).toLowerCase() !== closeTag) {
        stack.pop();
      }
      if (stack.length > 1) stack.pop();
    } else if (!token.startsWith('<!')) {
      const selfClosing = token.endsWith('/>');
      const inner = token.slice(1, selfClosing ? -2 : -1).trim();
      const spaceIdx = inner.search(/\s/);
      const tag = (spaceIdx === -1 ? inner : inner.slice(0, spaceIdx)).toLowerCase();
      const attrStr = spaceIdx === -1 ? '' : inner.slice(spaceIdx + 1);
      const child = createDomElement(tag, parseAttrs(attrStr));
      stack[stack.length - 1].appendChild(child);
      if (!selfClosing && !VOID_TAGS.has(tag)) {
        stack.push(child);
      }
    }
    lastIndex = tokenRe.lastIndex;
  }
  const trailing = html.slice(lastIndex);
  if (trailing && stack.length > 0) {
    stack[stack.length - 1]._text += trailing;
  }
}

function createStorageAndBackupHarness(options = {}) {
  const localStorage = createLocalStorage(options.storageHooks || {});
  const idb = options.noIndexedDB ? null : createFakeIndexedDB();
  const dataChangedEvents = [];
  const windowListeners = new Map();

  const documentStub = {
    title: '',
    body: createDomElement('body'),
    documentElement: {
      getAttribute(k) { return k === 'dir' ? 'ltr' : null; },
      setAttribute() {},
      style: { setProperty() {}, getPropertyValue() { return ''; } },
      dataset: {}
    },
    getElementById() { return null; },
    querySelector(sel) { return documentStub.body.querySelector(sel); },
    querySelectorAll(sel) { return documentStub.body.querySelectorAll(sel); },
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) { return createDomElement(tag); }
  };

  const navigatorStub = {
    onLine: options.online !== false,
    userAgent: 'node-test'
  };

  const authStub = options.authStub || {
    _calls: [],
    syncAdd(k, item) { this._calls.push(['syncAdd', k, item && item.id]); },
    syncUpdate(k, id, updates) { this._calls.push(['syncUpdate', k, id, updates]); },
    syncDelete(k, id) { this._calls.push(['syncDelete', k, id]); },
    syncRestore(k, item) { this._calls.push(['syncRestore', k, item && item.id, item]); },
    syncSetData(k, list) { this._calls.push(['syncSetData', k, Array.isArray(list) ? list.length : -1]); },
    getUser() { return options.signedIn ? { id: 'user-1', email: 'test@example.com' } : null; },
    isSignedIn() { return Boolean(options.signedIn); }
  };

  class CustomEventStub {
    constructor(type, params = {}) {
      this.type = type;
      this.detail = params.detail || null;
    }
  }

  const windowStub = {
    localStorage,
    document: documentStub,
    navigator: navigatorStub,
    indexedDB: idb ? idb.api : undefined,
    CustomEvent: CustomEventStub,
    Auth: authStub,
    App: {
      showToast() {},
      refreshActive() {},
      openModal() {},
      closeModal() {}
    },
    escapeHTML(str) {
      return String(str == null ? '' : str).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[c]));
    },
    sanitizeHTML(str) { return String(str == null ? '' : str); },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!windowListeners.has(type)) return;
      windowListeners.set(type, windowListeners.get(type).filter(f => f !== fn));
    },
    dispatchEvent(evt) {
      if (evt && evt.type === 'mj:data-changed') {
        dataChangedEvents.push(evt.detail);
      }
      const list = windowListeners.get(evt && evt.type) || [];
      list.forEach(fn => fn(evt));
    }
  };
  windowStub.window = windowStub;

  const sandbox = {
    window: windowStub,
    document: documentStub,
    localStorage,
    navigator: navigatorStub,
    indexedDB: idb ? idb.api : undefined,
    CustomEvent: CustomEventStub,
    Blob: class BlobStub { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL() { return 'blob:stub'; }, revokeObjectURL() {} },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    crypto: {
      randomUUID() { return 'uuid-' + Math.random().toString(36).slice(2, 10); }
    },
    setTimeout,
    clearTimeout,
    Promise,
    Map,
    Set,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readRel('js/storage.js'), sandbox, { filename: path.join(ROOT, 'js/storage.js') });
  vm.runInContext(readRel('js/backup.js'), sandbox, { filename: path.join(ROOT, 'js/backup.js') });

  return {
    sandbox,
    windowStub,
    documentStub,
    localStorage,
    navigatorStub,
    idb,
    authStub,
    dataChangedEvents,
    MJStorage: sandbox.window.MJStorage,
    Backup: sandbox.window.Backup
  };
}

function createAuthHarness(options = {}) {
  const localStorage = createLocalStorage();
  const dataStore = options.initialData || {};
  const tombstones = {};
  const clearedTombstones = [];
  const navigatorMock = { onLine: options.online !== false };

  const upsertCalls = [];
  const querySelectCalls = [];

  const supabaseClientMock = {
    auth: {
      async getSession() {
        return { data: { session: options.user ? { user: options.user } : null }, error: null };
      },
      onAuthStateChange() {
        return { data: { subscription: { unsubscribe() {} } } };
      }
    },
    from(table) {
      return {
        select(cols) {
          return {
            eq() {
              return {
                in(col, ids) {
                  querySelectCalls.push({ table, cols, col, ids });
                  if (options.selectError) {
                    return Promise.resolve({ data: null, error: options.selectError });
                  }
                  return Promise.resolve({ data: options.cloudRows || [], error: null });
                }
              };
            }
          };
        },
        upsert(rows, opts) {
          upsertCalls.push({ table, rows, opts });
          if (options.upsertError) {
            return Promise.resolve({ error: options.upsertError });
          }
          return Promise.resolve({ error: null });
        },
        insert() { return Promise.resolve({ error: null }); },
        update() { return { eq() { return { eq() { return Promise.resolve({ error: null }); } }; } }; }
      };
    }
  };

  const windowMock = {
    localStorage,
    navigator: navigatorMock,
    document: {
      title: '',
      body: createDomElement('body'),
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      createElement(t) { return createDomElement(t); }
    },
    SupabaseClient: {
      client: options.noClient ? null : supabaseClientMock,
      isConfigured() { return !options.noClient; }
    },
    MJStorage: {
      getData(k) { return dataStore[k] || []; },
      setData(k, v) { dataStore[k] = v; },
      setLocalData(k, v) { dataStore[k] = v; },
      getTombstones(k) { return k ? (tombstones[k] || {}) : tombstones; },
      recordTombstone(k, id) {
        if (!tombstones[k]) tombstones[k] = {};
        tombstones[k][id] = Date.now();
      },
      clearTombstone(k, id) {
        clearedTombstones.push([k, id]);
        if (tombstones[k]) delete tombstones[k][id];
      }
    },
    App: { refreshActive() {}, showToast() {} },
    addEventListener() {},
    dispatchEvent() {}
  };
  windowMock.window = windowMock;

  const sandbox = {
    window: windowMock,
    document: windowMock.document,
    localStorage,
    navigator: navigatorMock,
    CustomEvent: class CustomEventStub {
      constructor(type, params = {}) { this.type = type; this.detail = params.detail || null; }
    },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout,
    clearTimeout,
    Promise,
    Map,
    Set,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readRel('js/auth.js'), sandbox, { filename: path.join(ROOT, 'js/auth.js') });

  return {
    Auth: sandbox.window.Auth,
    localStorage,
    navigatorMock,
    upsertCalls,
    querySelectCalls,
    clearedTombstones,
    setCurrentUser: async (user) => {
      if (supabaseClientMock.auth) {
        supabaseClientMock.auth.getSession = async () => ({ data: { session: user ? { user } : null }, error: null });
      }
      if (sandbox.window.Auth && typeof sandbox.window.Auth.init === 'function') {
        await sandbox.window.Auth.init();
      }
    }
  };
}

describe('Batch J4: Notes Bin (mj_braindump_bin)', () => {

  test('1. moveToBin keeps full note copy, removes live note, records tombstone, calls syncDelete, emits event, and aborts cleanly on Bin write error', async () => {
    const h = createStorageAndBackupHarness({ signedIn: true });
    await h.MJStorage.init();

    const note = h.MJStorage.addItem('mj_braindump', {
      title: 'Checklist Copy',
      text: '[ ] First\n[x] Second',
      type: 'checklist',
      items: [
        { id: 'c1', text: 'First', completed: false },
        { id: 'c2', text: 'Second', completed: true }
      ],
      color: '#B3E5FC',
      folder: 'Work',
      pinned: true,
      archived: false
    });
    assert.ok(note && note.id);
    h.authStub._calls.length = 0;
    h.dataChangedEvents.length = 0;

    const entry = h.MJStorage.moveToBin('mj_braindump', note.id);
    assert.ok(entry && typeof entry === 'object');
    assert.equal(entry.id, note.id);
    assert.equal(entry.title, 'Checklist Copy');
    assert.equal(entry.text, '[ ] First\n[x] Second');
    assert.equal(entry.type, 'checklist');
    assert.deepEqual(entry.items, [
      { id: 'c1', text: 'First', completed: false },
      { id: 'c2', text: 'Second', completed: true }
    ]);
    assert.equal(entry.color, '#B3E5FC');
    assert.equal(entry.folder, 'Work');
    assert.equal(entry.pinned, true);
    assert.equal(entry.archived, false);
    assert.equal(entry.createdAt, note.createdAt);
    assert.ok(entry.binnedAt);
    assert.equal(entry.binSourceKey, 'mj_braindump');

    // Removed from live mj_braindump
    assert.equal(h.MJStorage.getItem('mj_braindump', note.id), null);
    assert.equal(h.MJStorage.getData('mj_braindump').length, 0);

    // Tombstone recorded
    const tombstones = h.MJStorage.getTombstones('mj_braindump');
    assert.ok(typeof tombstones[note.id] === 'number');

    // Signed-in delete synced via syncDelete
    assert.ok(h.authStub._calls.some(c => c[0] === 'syncDelete' && c[1] === 'mj_braindump' && c[2] === note.id));

    // Event emitted for bin key
    assert.ok(h.dataChangedEvents.some(d => d && d.key === 'mj_braindump_bin'));

    // Mutating returned Bin list does not mutate stored copy
    const listed = h.MJStorage.listBin();
    assert.equal(listed.length, 1);
    listed[0].title = 'Tampered';
    assert.equal(h.MJStorage.listBin()[0].title, 'Checklist Copy');

    // Unsupported key returns false
    assert.equal(h.MJStorage.moveToBin('mj_tasks', 't-1'), false);

    // If Bin write throws (fallback path without IDB), live note stays untouched
    let shouldFailBin = false;
    const hFail = createStorageAndBackupHarness({
      noIndexedDB: true,
      storageHooks: {
        onSetItem(k) {
          if (shouldFailBin && k === 'mj_braindump_bin') {
            throw new Error('QuotaExceededError');
          }
        }
      }
    });
    await hFail.MJStorage.init();
    const keepNote = hFail.MJStorage.addItem('mj_braindump', { title: 'Stay Alive', text: 'Body', type: 'note' });
    shouldFailBin = true;
    assert.throws(() => hFail.MJStorage.moveToBin('mj_braindump', keepNote.id), /QuotaExceededError/);
    const stillAlive = hFail.MJStorage.getItem('mj_braindump', keepNote.id);
    assert.ok(stillAlive);
    assert.equal(hFail.MJStorage.listBin().length, 0);
  });

  test('2. restoreFromBin restores note cleanly without Bin metadata, clears tombstone, updates updatedAt, calls syncRestore', async () => {
    const h = createStorageAndBackupHarness({ signedIn: true });
    await h.MJStorage.init();

    const note = h.MJStorage.addItem('mj_braindump', {
      title: 'Restore Me',
      text: 'Important note',
      type: 'note',
      color: '#C8E6C9',
      folder: 'Ideas',
      pinned: true,
      archived: false
    });

    h.MJStorage.moveToBin('mj_braindump', note.id);
    const deletedTombstoneTs = h.MJStorage.getTombstones('mj_braindump')[note.id];
    assert.ok(typeof deletedTombstoneTs === 'number');

    await new Promise(r => setTimeout(r, 15));
    h.authStub._calls.length = 0;
    h.dataChangedEvents.length = 0;

    const restored = h.MJStorage.restoreFromBin(note.id);
    assert.ok(restored && typeof restored === 'object');
    assert.equal(restored.id, note.id);
    assert.equal(restored.title, 'Restore Me');
    assert.equal(restored.text, 'Important note');
    assert.equal(restored.color, '#C8E6C9');
    assert.equal(restored.folder, 'Ideas');
    assert.equal(restored.pinned, true);
    assert.equal(restored.archived, false);
    assert.equal(restored.createdAt, note.createdAt);
    assert.equal('binnedAt' in restored, false);
    assert.equal('binSourceKey' in restored, false);

    // updatedAt is strictly newer than tombstone timestamp
    assert.ok(Date.parse(restored.updatedAt) >= deletedTombstoneTs);

    // Restored into mj_braindump and removed from mj_braindump_bin
    const live = h.MJStorage.getItem('mj_braindump', note.id);
    assert.ok(live);
    assert.equal('binnedAt' in live, false);
    assert.equal('binSourceKey' in live, false);
    assert.equal(h.MJStorage.listBin().length, 0);

    // Tombstone cleared
    assert.equal(h.MJStorage.getTombstones('mj_braindump')[note.id], undefined);

    // Calls Auth.syncRestore with cleaned item (and not syncSetData on bin)
    const restoreCall = h.authStub._calls.find(c => c[0] === 'syncRestore');
    assert.ok(restoreCall);
    assert.equal(restoreCall[1], 'mj_braindump');
    assert.equal(restoreCall[2], note.id);
    assert.equal('binnedAt' in restoreCall[3], false);
    assert.ok(h.dataChangedEvents.some(d => d && d.key === 'mj_braindump_bin'));
  });

  test('3. syncRestore queues add (replacing pending delete) offline and upserts deleted:false online', async () => {
    const user = { id: 'user-1', email: 'test@example.com' };

    // Offline path: replace pending delete with add
    const offlineHarness = createAuthHarness({ online: false, user });
    await offlineHarness.setCurrentUser(user);

    const pendingBefore = [
      { action: 'delete', key: 'mj_braindump', id: 'n-sync-1', userId: 'user-1', data: null, timestamp: Date.now() - 1000 },
      { action: 'update', key: 'mj_braindump', id: 'n-other', userId: 'user-1', data: { title: 'Other' }, timestamp: Date.now() - 500 }
    ];
    offlineHarness.localStorage.setItem('mj_pending_offline_sync', JSON.stringify(pendingBefore));

    await offlineHarness.Auth.syncRestore('mj_braindump', {
      id: 'n-sync-1',
      title: 'Restored Offline',
      text: 'Content',
      updatedAt: new Date().toISOString()
    });

    const queueAfter = JSON.parse(offlineHarness.localStorage.getItem('mj_pending_offline_sync'));
    const opsForNote = queueAfter.filter(op => op.key === 'mj_braindump' && op.id === 'n-sync-1');
    assert.equal(opsForNote.length, 1);
    assert.equal(opsForNote[0].action, 'add');
    assert.equal(opsForNote[0].data.title, 'Restored Offline');
    assert.equal(queueAfter.some(op => op.id === 'n-other'), true);

    // Online path: conditional upsert via filterStaleUploads with deleted:false
    const olderCloudDelete = [{
      id: 'n-sync-2',
      updated_at: '2026-01-01T10:00:00.000Z',
      deleted: true
    }];
    const onlineHarness = createAuthHarness({ online: true, user, cloudRows: olderCloudDelete });
    await onlineHarness.setCurrentUser(user);

    await onlineHarness.Auth.syncRestore('mj_braindump', {
      id: 'n-sync-2',
      title: 'Restored Online',
      text: 'Recovered',
      updatedAt: '2026-02-01T10:00:00.000Z'
    });

    assert.equal(onlineHarness.querySelectCalls.length, 1);
    assert.equal(onlineHarness.upsertCalls.length, 1);
    const upsertedRow = onlineHarness.upsertCalls[0].rows[0];
    assert.equal(onlineHarness.upsertCalls[0].table, 'braindump');
    assert.equal(upsertedRow.id, 'n-sync-2');
    assert.equal(upsertedRow.user_id, 'user-1');
    assert.equal(upsertedRow.deleted, false);

    // Online upsert failure queues offline add fallback
    const failHarness = createAuthHarness({
      online: true,
      user,
      cloudRows: olderCloudDelete,
      upsertError: { message: 'network drop' }
    });
    await failHarness.setCurrentUser(user);
    await failHarness.Auth.syncRestore('mj_braindump', {
      id: 'n-sync-2',
      title: 'Retry Restore',
      updatedAt: '2026-02-01T10:00:00.000Z'
    });
    const fallbackQueue = JSON.parse(failHarness.localStorage.getItem('mj_pending_offline_sync'));
    assert.equal(fallbackQueue[0].action, 'add');
    assert.equal(fallbackQueue[0].id, 'n-sync-2');
  });

  test('4. mergeCollections preserves restored local note when cloud row has deleted:true with older updated_at', () => {
    const authHarness = createAuthHarness();
    const localRestored = [{
      id: 'n-lww-1',
      title: 'Restored Note',
      text: 'Still here',
      updatedAt: '2026-02-01T12:00:00.000Z'
    }];
    const cloudOlderDelete = [{
      id: 'n-lww-1',
      title: 'Restored Note',
      text: 'Still here',
      updated_at: '2026-02-01T11:59:00.000Z',
      deleted: true
    }];

    const result = authHarness.Auth.mergeCollections(localRestored, cloudOlderDelete, {});
    assert.equal(result.merged.length, 1);
    assert.equal(result.merged[0].id, 'n-lww-1');
    assert.equal(result.toUpload.some(it => it.id === 'n-lww-1'), true);
    assert.equal(result.toDelete.length, 0);
  });

  test('5. deleteFromBinForever and emptyBin remove only Bin entries and leave mj_braindump untouched', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();

    const liveNote = h.MJStorage.addItem('mj_braindump', { title: 'Live', text: 'Keep' });
    const binA = h.MJStorage.addItem('mj_braindump', { title: 'Bin A', text: 'A' });
    const binB = h.MJStorage.addItem('mj_braindump', { title: 'Bin B', text: 'B' });
    const binC = h.MJStorage.addItem('mj_braindump', { title: 'Bin C', text: 'C' });

    h.MJStorage.moveToBin('mj_braindump', binA.id);
    h.MJStorage.moveToBin('mj_braindump', binB.id);
    h.MJStorage.moveToBin('mj_braindump', binC.id);
    assert.equal(h.MJStorage.listBin().length, 3);
    h.dataChangedEvents.length = 0;

    assert.equal(h.MJStorage.deleteFromBinForever(binB.id), true);
    assert.deepEqual(Array.from(h.MJStorage.listBin()).map(x => x.id).sort(), [binA.id, binC.id].sort());
    assert.equal(h.MJStorage.getItem('mj_braindump', liveNote.id).title, 'Live');
    assert.ok(h.dataChangedEvents.some(d => d && d.key === 'mj_braindump_bin'));

    assert.equal(h.MJStorage.deleteFromBinForever('nonexistent'), false);

    h.dataChangedEvents.length = 0;
    const cleared = h.MJStorage.emptyBin();
    assert.equal(cleared, true);
    assert.equal(h.MJStorage.listBin().length, 0);
    assert.equal(h.MJStorage.emptyBin(), true);
    assert.equal(h.MJStorage.getData('mj_braindump').length, 1);
    assert.equal(h.MJStorage.getData('mj_braindump')[0].id, liveNote.id);
    assert.ok(h.dataChangedEvents.some(d => d && d.key === 'mj_braindump_bin'));
  });

  test('6. Starter notes skip the Bin when deleted', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();

    const s1 = h.MJStorage.addItem('mj_braindump', { title: 'Welcome', isStarter: true });
    const s2 = h.MJStorage.addItem('mj_braindump', { title: 'Guide', is_starter: true });

    const r1 = h.MJStorage.moveToBin('mj_braindump', s1.id);
    const r2 = h.MJStorage.moveToBin('mj_braindump', s2.id);
    assert.equal(r1, true);
    assert.equal(r2, true);
    assert.equal(h.MJStorage.getData('mj_braindump').length, 0);
    assert.equal(h.MJStorage.listBin().length, 0);
  });

  test('7. Backup export, inspect, snapshot, overwrite restore, merge restore, deduplication, and old-backup compatibility', async () => {
    const h = createStorageAndBackupHarness({ signedIn: true });
    await h.MJStorage.init();

    h.MJStorage.addItem('mj_braindump', { title: 'Live Note', text: 'Body' });
    const binnedOne = h.MJStorage.addItem('mj_braindump', { title: 'Old Binned', text: 'Trash' });
    h.MJStorage.moveToBin('mj_braindump', binnedOne.id);

    // Export and inspect include mj_braindump_bin + stats.bin / counts.bin
    const exported = h.Backup.getBackupData();
    assert.equal(exported.stats.braindump, 1);
    assert.equal(exported.stats.bin, 1);
    assert.equal(exported.data.mj_braindump_bin.length, 1);
    assert.equal(exported.data.mj_braindump_bin[0].id, binnedOne.id);

    const inspected = h.Backup.inspectFile(JSON.stringify(exported), 'backup.json');
    assert.equal(inspected.valid, true);
    assert.equal(inspected.counts.bin, 1);

    // Safety snapshot preserves and reverts Bin without syncing Bin
    assert.equal(h.Backup.createSafetySnapshot(), true);
    h.MJStorage.emptyBin();
    assert.equal(h.MJStorage.listBin().length, 0);
    h.authStub._calls.length = 0;
    assert.equal(h.Backup.restoreSafetySnapshot(), true);
    assert.equal(h.MJStorage.listBin().length, 1);
    assert.equal(h.MJStorage.listBin()[0].id, binnedOne.id);
    assert.equal(h.authStub._calls.some(c => c[1] === 'mj_braindump_bin'), false);

    // Overwrite restore replaces Bin, drops IDs present in live mj_braindump, never moves Bin to live
    const overwriteBackup = {
      version: 2,
      data: {
        mj_braindump: [{ id: 'live-reborn', title: 'Live Copy', text: 'Active' }],
        mj_braindump_bin: [
          { id: 'live-reborn', title: 'Duplicate In Bin', binnedAt: '2026-02-01T00:00:00.000Z', binSourceKey: 'mj_braindump' },
          { id: 'bin-only-1', title: 'Bin Only', binnedAt: '2026-02-02T00:00:00.000Z', binSourceKey: 'mj_braindump' }
        ]
      }
    };
    h.Backup.restoreFromJSON(overwriteBackup, 'overwrite', false);
    assert.deepEqual(h.MJStorage.getData('mj_braindump').map(n => n.id), ['live-reborn']);
    assert.deepEqual(h.MJStorage.listBin().map(n => n.id), ['bin-only-1']);

    // Merge restore merges by id, never inserts Bin items into live mj_braindump
    const mergeBackup = {
      version: 2,
      data: {
        mj_braindump: [],
        mj_braindump_bin: [
          { id: 'bin-only-1', title: 'Updated Bin Title', binnedAt: '2026-03-01T00:00:00.000Z', binSourceKey: 'mj_braindump' },
          { id: 'bin-only-2', title: 'Second Bin', binnedAt: '2026-03-02T00:00:00.000Z', binSourceKey: 'mj_braindump' }
        ]
      }
    };
    h.Backup.restoreFromJSON(mergeBackup, 'merge', false);
    assert.deepEqual(h.MJStorage.getData('mj_braindump').map(n => n.id), ['live-reborn']);
    const mergedBin = h.MJStorage.listBin();
    assert.equal(mergedBin.length, 2);
    assert.equal(mergedBin.find(x => x.id === 'bin-only-1').title, 'Updated Bin Title');

    // Old backup without mj_braindump_bin leaves current Bin intact in merge mode
    const legacyBackup = {
      version: 2,
      data: {
        mj_braindump: [{ id: 'legacy-live', title: 'Legacy Live' }]
      }
    };
    h.Backup.restoreFromJSON(legacyBackup, 'merge', false);
    assert.equal(h.MJStorage.listBin().length, 2);
  });

  test('8. Sync never uploads mj_braindump_bin (excluded from Auth mappings and setData/setLocalData skips Auth sync)', async () => {
    const authCode = readRel('js/auth.js');
    const earlyThemeCode = readRel('js/early-theme.js');
    assert.equal(authCode.includes('mj_braindump_bin'), false);
    assert.equal(earlyThemeCode.includes('mj_braindump_bin'), false);

    const h = createStorageAndBackupHarness({ signedIn: true });
    await h.MJStorage.init();
    h.authStub._calls.length = 0;

    h.MJStorage.setData('mj_braindump_bin', [{ id: 'b1', title: 'Local Bin', binnedAt: '2026-02-01T00:00:00.000Z' }]);
    h.MJStorage.setLocalData('mj_braindump_bin', [{ id: 'b2', title: 'Local Bin 2', binnedAt: '2026-02-02T00:00:00.000Z' }]);

    assert.equal(h.authStub._calls.length, 0);
  });

  test('9. wipeDeviceData clears mj_braindump_bin from memory, localStorage, and IndexedDB', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();

    const wNote = h.MJStorage.addItem('mj_braindump', { title: 'To Wipe', text: 'Gone on logout' });
    h.MJStorage.moveToBin('mj_braindump', wNote.id);
    assert.equal(h.MJStorage.listBin().length, 1);

    await new Promise(r => setTimeout(r, 15));
    assert.ok(h.localStorage.getItem('mj_braindump_bin'));
    assert.ok(h.idb.read('MyJourneyDB', 'collections', 'mj_braindump_bin'));

    await h.MJStorage.wipeDeviceData();
    assert.equal(h.MJStorage.listBin().length, 0);
    assert.equal(h.localStorage.getItem('mj_braindump_bin'), null);
    assert.equal(h.idb.read('MyJourneyDB', 'collections', 'mj_braindump_bin'), null);
  });

  test('10. Notes UI: card Delete moves to Bin with Undo toast; Bin tab renders newest-first, card opens menu not editor, Restore & Delete forever & Empty Bin & confirmDelete options work', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();

    const container = createDomElement('section', { id: 'section-braindump' });
    const modalTitleEl = createDomElement('h3', { id: 'confirm-modal-title' });
    const modalDescEl = createDomElement('p', { id: 'confirm-modal-desc' });
    const confirmDeleteBtn = createDomElement('button', { id: 'confirm-delete-btn' });
    const modalConfirmEl = createDomElement('div', { id: 'modal-confirm', class: 'modal-overlay' });
    modalConfirmEl.appendChild(modalTitleEl);
    modalConfirmEl.appendChild(modalDescEl);
    modalConfirmEl.appendChild(confirmDeleteBtn);

    const viewModalEl = createDomElement('div', { id: 'modal-view-braindump', class: 'modal-overlay' });
    const viewTitleEl = createDomElement('input', { id: 'view-braindump-title' });
    const viewEditorEl = createDomElement('div', { id: 'view-braindump-editor' });
    const viewFolderEl = createDomElement('input', { id: 'view-braindump-folder' });
    viewModalEl.appendChild(viewTitleEl);
    viewModalEl.appendChild(viewEditorEl);
    viewModalEl.appendChild(viewFolderEl);

    const toastContainer = createDomElement('div', { id: 'toast-container' });
    h.documentStub.body.appendChild(container);
    h.documentStub.body.appendChild(modalConfirmEl);
    h.documentStub.body.appendChild(viewModalEl);
    h.documentStub.body.appendChild(toastContainer);

    h.documentStub.getElementById = (id) => {
      if (id === 'section-braindump') return container;
      if (id === 'modal-confirm') return modalConfirmEl;
      if (id === 'confirm-modal-title') return modalTitleEl;
      if (id === 'confirm-modal-desc') return modalDescEl;
      if (id === 'confirm-delete-btn') return confirmDeleteBtn;
      if (id === 'modal-view-braindump') return viewModalEl;
      if (id === 'view-braindump-title') return viewTitleEl;
      if (id === 'view-braindump-editor') return viewEditorEl;
      if (id === 'view-braindump-folder') return viewFolderEl;
      if (id === 'toast-container') return toastContainer;
      return h.documentStub.body.querySelector('#' + id);
    };

    const dict = JSON.parse(readRel('locales/en.json'));
    h.windowStub.I18n = {
      t(key) { return dict[key] || key; },
      translateDOM() {}
    };

    let confirmSetting = true;
    h.windowStub.Settings = {
      getNoteSetting(key) {
        if (key === 'confirmDelete') return confirmSetting;
        if (key === 'defaultView') return 'grid';
        return null;
      },
      setNoteSetting() {}
    };
    h.windowStub.Folders = {
      getFolders() { return ['Work']; },
      init() {}
    };
    h.windowStub.Search = { init() {} };

    // Load real App for real confirmDelete + showToast with action buttons
    vm.runInContext(readRel('js/app.js'), h.sandbox, { filename: path.join(ROOT, 'js/app.js') });
    const toastLog = [];
    const origShowToast = h.windowStub.App.showToast;
    h.windowStub.App.showToast = (msg, type, opts) => {
      toastLog.push({ msg, type, opts });
      return origShowToast(msg, type, opts);
    };

    vm.runInContext(readRel('js/braindump.js'), h.sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
    const BrainDump = h.windowStub.BrainDump;

    // Seed two notes
    const ui1 = h.MJStorage.addItem('mj_braindump', { title: 'First UI Note', text: 'Alpha', folder: 'Work' });
    await new Promise(r => setTimeout(r, 10));
    const ui2 = h.MJStorage.addItem('mj_braindump', { title: 'Second UI Note', text: 'Beta', folder: 'Work' });

    await h.windowStub.App.init();
    BrainDump.render();

    // Verify Bin filter button exists after Archived with trash-2 icon
    const filterButtons = container.querySelectorAll('.filter-btn');
    assert.deepEqual(Array.from(filterButtons).map(b => b.dataset.filter), ['all', 'pinned', 'archived', 'bin']);
    assert.ok(filterButtons[3].querySelector('[data-lucide="trash-2"]'));

    // Click Delete on card ui1 -> skips confirmDelete, moves to Bin, shows "Moved to Bin" with Undo
    const card1 = container.querySelectorAll('.braindump-card').find(c => c.dataset.id === ui1.id);
    const delBtn1 = card1.querySelector('.delete-btn');
    delBtn1.click();
    // The "Moved to Bin" toast now waits for the write to land.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(modalConfirmEl.classList.contains('active'), false);
    assert.equal(h.MJStorage.getItem('mj_braindump', ui1.id), null);
    assert.equal(h.MJStorage.listBin().length, 1);

    const lastToast = toastLog[toastLog.length - 1];
    assert.equal(lastToast.msg, dict['braindump.moved_to_bin']);
    assert.ok(lastToast.opts && lastToast.opts.actionLabel === 'Undo');
    assert.equal(typeof lastToast.opts.onAction, 'function');

    // Undo restores ui1
    lastToast.opts.onAction();
    assert.ok(h.MJStorage.getItem('mj_braindump', ui1.id));
    assert.equal(h.MJStorage.listBin().length, 0);

    // Move ui1 (older bin) then ui2 (newer bin) into Bin
    h.MJStorage.moveToBin('mj_braindump', ui1.id);
    await new Promise(r => setTimeout(r, 10));
    h.MJStorage.moveToBin('mj_braindump', ui2.id);

    // Switch to Bin filter
    const binTab = container.querySelector('[data-filter="bin"]');
    binTab.click();
    assert.equal(BrainDump.getFilter(), 'bin');

    const binCards = container.querySelectorAll('.braindump-bin-card');
    assert.equal(binCards.length, 2);
    // Newest binned first
    assert.equal(binCards[0].dataset.id, ui2.id);
    assert.equal(binCards[1].dataset.id, ui1.id);
    assert.ok(container.querySelector('.braindump-bin-hint'));
    assert.ok(container.querySelector('#btn-empty-bin'));

    // Tapping a Bin card opens its small menu, NEVER the editor modal
    const firstBinCard = binCards[0];
    firstBinCard.click();
    assert.equal(viewModalEl.classList.contains('active'), false);
    const openBinMenu = h.documentStub.body.querySelector('.card-actions-menu:not([hidden])');
    assert.ok(openBinMenu);
    assert.ok(openBinMenu.querySelector('.bin-restore-btn'));
    assert.ok(openBinMenu.querySelector('.bin-delete-forever-btn'));

    // Clicking Restore inside menu restores ui2 back to mj_braindump
    const restoreBtn = openBinMenu.querySelector('.bin-restore-btn');
    restoreBtn.click();
    assert.ok(h.MJStorage.getItem('mj_braindump', ui2.id));
    assert.equal(h.MJStorage.listBin().length, 1);

    // Delete forever with confirmDelete = true opens modal-confirm with custom copy & confirms
    const remCard = container.querySelectorAll('.braindump-bin-card')[0];
    const delForeverBtn = remCard.querySelector('.bin-delete-forever-btn');
    delForeverBtn.click();
    assert.equal(modalConfirmEl.classList.contains('active'), true);
    assert.equal(modalDescEl.textContent, dict['braindump.confirm_delete_forever']);
    assert.equal(confirmDeleteBtn.textContent, dict['braindump.delete_forever']);
    confirmDeleteBtn.click();
    assert.equal(h.MJStorage.listBin().length, 0);

    // Empty state appears & Empty Bin button hides when Bin is empty
    assert.equal(container.querySelector('#btn-empty-bin'), null);
    assert.ok(container.querySelector('.empty-state-title').textContent.includes(dict['braindump.bin_empty_title']));

    // Default confirmDelete(cb) still resets copy after custom confirms
    let regularDeleted = false;
    h.windowStub.App.confirmDelete(() => { regularDeleted = true; });
    assert.equal(modalDescEl.textContent, 'This action cannot be undone.');
    assert.equal(confirmDeleteBtn.textContent, 'Delete');
    confirmDeleteBtn.click();
    assert.equal(regularDeleted, true);

    // Re-add, bin with confirmDelete = false -> immediate delete forever, plus Empty Bin confirm
    const ui3 = h.MJStorage.addItem('mj_braindump', { title: 'Third', text: 'Gamma' });
    const ui4 = h.MJStorage.addItem('mj_braindump', { title: 'Fourth', text: 'Delta' });
    h.MJStorage.moveToBin('mj_braindump', ui3.id);
    h.MJStorage.moveToBin('mj_braindump', ui4.id);
    BrainDump.render();
    confirmSetting = false;
    const card3Del = container.querySelectorAll('.braindump-bin-card').find(c => c.dataset.id === ui3.id).querySelector('.bin-delete-forever-btn');
    card3Del.click();
    assert.equal(h.MJStorage.listBin().map(x => x.id).join(','), ui4.id);

    // Empty Bin asks confirmation even when confirmSetting is false
    const emptyBinBtn = container.querySelector('#btn-empty-bin');
    emptyBinBtn.click();
    assert.equal(modalConfirmEl.classList.contains('active'), true);
    assert.equal(modalDescEl.textContent, dict['braindump.confirm_empty_bin']);
    assert.equal(confirmDeleteBtn.textContent, dict['braindump.empty_bin']);
    confirmDeleteBtn.click();
    assert.equal(h.MJStorage.listBin().length, 0);

    // Creating a new note while on Bin filter switches back to 'all'
    viewTitleEl.value = 'Created From Bin';
    viewEditorEl.innerHTML = '<p>Fresh body</p>';
    viewModalEl.dataset.id = '';
    viewModalEl.dataset.isNew = 'true';
    viewModalEl.dataset.type = 'note';
    BrainDump.saveCurrentModal();
    assert.equal(BrainDump.getFilter(), 'all');
  });

  test('11. Dashboard counts, folder counts, and search results exclude Bin items', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();

    const brainContainer = createDomElement('section', { id: 'section-braindump' });
    const dashContainer = createDomElement('section', { id: 'section-dashboard' });
    h.documentStub.body.appendChild(brainContainer);
    h.documentStub.body.appendChild(dashContainer);
    h.documentStub.getElementById = (id) => {
      if (id === 'section-braindump') return brainContainer;
      if (id === 'section-dashboard') return dashContainer;
      return h.documentStub.body.querySelector('#' + id);
    };

    h.windowStub.I18n = { t(k) { return k; }, formatDate() { return 'Jan 1'; } };
    h.windowStub.Settings = { getNoteSetting() { return null; } };
    h.windowStub.Folders = { getFolders() { return ['Work']; } };
    h.windowStub.Goals = { formatProgress() { return '0%'; } };

    const act1 = h.MJStorage.addItem('mj_braindump', { title: 'Active Secret', text: 'Visible everywhere', folder: 'Work' });
    const bin1 = h.MJStorage.addItem('mj_braindump', { title: 'Binned Secret', text: 'Hidden from dashboard folders and search', folder: 'Work' });
    h.MJStorage.moveToBin('mj_braindump', bin1.id);

    vm.runInContext(readRel('js/braindump.js'), h.sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
    vm.runInContext(readRel('js/dashboard.js'), h.sandbox, { filename: path.join(ROOT, 'js/dashboard.js') });
    vm.runInContext(readRel('js/search.js'), h.sandbox, { filename: path.join(ROOT, 'js/search.js') });

    // Folder counts & All notes count
    h.windowStub.BrainDump.render();
    assert.equal(brainContainer.innerHTML.includes('Active Secret'), true);
    assert.equal(brainContainer.innerHTML.includes('Binned Secret'), false);
    const allPill = brainContainer.querySelector('.folder-tab-pill[data-all-folders]');
    const workPill = brainContainer.querySelector('.folder-tab-pill[data-folder="Work"]');
    const allCountEl = allPill && allPill.querySelector('.folder-count');
    const workCountEl = workPill && workPill.querySelector('.folder-count');
    assert.equal(allCountEl && allCountEl.textContent.trim(), '1');
    assert.equal(workCountEl && workCountEl.textContent.trim(), '1');

    // Dashboard excludes Bin item
    h.windowStub.Dashboard.render();
    assert.equal(dashContainer.innerHTML.includes('Active Secret'), true);
    assert.equal(dashContainer.innerHTML.includes('Binned Secret'), false);

    // Search excludes Bin item
    const searchRes = h.windowStub.Search.search('Secret');
    const braindumpGroup = searchRes.groups.find(g => g.key === 'braindump');
    assert.ok(braindumpGroup);
    assert.deepEqual(Array.from(braindumpGroup.items).map(it => it.id), [act1.id]);
    assert.equal(searchRes.counts.braindump, 1);
  });

  test('A literal folder named all is distinct from the All Notes filter', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();
    const container = createDomElement('section', { id: 'section-braindump', class: 'active' });
    h.documentStub.body.appendChild(container);
    h.documentStub.getElementById = id => id === 'section-braindump' ? container : null;
    h.windowStub.I18n = { t(k) { return k; }, formatDate() { return 'Jan 1'; } };
    h.windowStub.Settings = { getNoteSetting() { return null; } };
    h.windowStub.Folders = { getFolders() { return ['all', 'Work']; } };
    h.MJStorage.addItem('mj_braindump', { title: 'Literal all only', folder: 'all' });
    h.MJStorage.addItem('mj_braindump', { title: 'Work only', folder: 'Work' });
    vm.runInContext(readRel('js/braindump.js'), h.sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
    const { init, render } = h.windowStub.BrainDump;
    const selected = () => container.querySelectorAll('.folder-tab-pill[aria-pressed="true"]');
    init();
    render();
    assert.equal(selected().length, 1);
    assert.equal(selected()[0].hasAttribute('data-all-folders'), true);
    container.querySelector('.folder-tab-pill[data-folder="all"]').click();
    assert.equal(selected().length, 1);
    assert.equal(selected()[0].dataset.folder, 'all');
    assert.equal(container.innerHTML.includes('Literal all only'), true);
    assert.equal(container.innerHTML.includes('Work only'), false);
    assert.equal(container.querySelector('.rename-folder-btn').dataset.folder, 'all');
    container.querySelector('.folder-tab-pill[data-all-folders]').click();
    assert.equal(selected().length, 1);
    assert.equal(selected()[0].hasAttribute('data-all-folders'), true);
    assert.equal(container.innerHTML.includes('Work only'), true);
  });

  test('Folder filtering and its management actions are independently operable sibling buttons', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();
    const container = createDomElement('section', { id: 'section-braindump', class: 'active' });
    h.documentStub.body.appendChild(container);
    h.documentStub.getElementById = id => id === 'section-braindump' ? container : null;
    h.windowStub.I18n = { t(k) { return k; }, formatDate() { return 'Jan 1'; } };
    h.windowStub.Settings = { getNoteSetting() { return null; } };
    h.windowStub.Folders = { getFolders() { return ['Work']; } };
    vm.runInContext(readRel('js/braindump.js'), h.sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
    h.windowStub.BrainDump.init();
    h.windowStub.BrainDump.render();
    const all = () => container.querySelector('.folder-tab-pill[data-all-folders]');
    const work = () => container.querySelector('.folder-tab-pill[data-folder="Work"]');
    assert.equal(all().getAttribute('aria-pressed'), 'true');
    assert.equal(work().getAttribute('aria-pressed'), 'false');
    assert.equal(container.querySelector('.rename-folder-btn'), null);
    work().click();
    assert.equal(work().getAttribute('aria-pressed'), 'true');
    assert.equal(all().getAttribute('aria-pressed'), 'false');
    for (const name of ['rename', 'delete']) {
      const action = container.querySelector(`.${name}-folder-btn`);
      assert.equal(action.tagName, 'BUTTON');
      assert.equal(action.getAttribute('type'), 'button');
      assert.equal(action.getAttribute('aria-label'), name === 'rename' ? 'Rename Folder' : 'Delete Folder');
      assert.equal(action.dataset.folder, 'Work');
      assert.equal(action.parentElement, work().parentElement);
      assert.equal(work().contains(action), false);
    }
    all().click();
    assert.equal(container.querySelector('.delete-folder-btn'), null);
    assert.equal(all().getAttribute('aria-pressed'), 'true');
  });

  test('Keyboard confirmation of folder deletion restores All Notes focus, unlike pointer confirmation', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();
    const container = createDomElement('section', { id: 'section-braindump', class: 'active' });
    const doc = h.documentStub;
    doc.body.appendChild(container);
    doc.getElementById = id => id === 'section-braindump' ? container : null;
    let focused;
    Object.defineProperty(doc, 'activeElement', { get: () => container.querySelectorAll('button').includes(focused) ? focused : doc.body });
    const allSelector = '.folder-tab-pill[data-all-folders]';
    const query = container.querySelector.bind(container);
    container.querySelector = selector => {
      const result = query(selector);
      if (result && selector === allSelector) {
        result.getClientRects = () => [1];
        result.focus = () => { focused = result; };
      }
      return result;
    };
    h.sandbox.getComputedStyle = () => ({ visibility: 'visible' });
    h.windowStub.I18n = { t(k) { return k; }, formatDate() { return 'Jan 1'; } };
    h.windowStub.Settings = { getNoteSetting() { return null; } };
    let folders = ['Ideas', 'Work'];
    h.windowStub.Folders = { getFolders: () => folders, deleteFolder: name => { folders = folders.filter(f => f !== name); } };
    let pending;
    h.windowStub.App.confirmDelete = (callback, opts) => {
      assert.equal(opts.passKeyboardEvent, true);
      pending = callback;
    };
    vm.runInContext(readRel('js/braindump.js'), h.sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
    h.windowStub.BrainDump.init();
    h.windowStub.BrainDump.render();
    for (const [name, keyboardEvent] of [['Work', { detail: 0 }], ['Ideas', null]]) {
      query(`.folder-tab-pill[data-folder="${name}"]`).click();
      focused = query('.delete-folder-btn');
      focused.click();
      assert.equal(folders.includes(name), true);
      pending(keyboardEvent);
      assert.equal(folders.includes(name), false);
      assert.equal(query(allSelector).getAttribute('aria-pressed'), 'true');
      assert.ok(doc.activeElement === (keyboardEvent ? query(allSelector) : doc.body), 'focus after deleting ' + name);
    }
  });

  test('Notes retains only the affected active folder after a confirmed storage rename', async () => {
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();
    const container = createDomElement('section', { id: 'section-braindump', class: 'active' });
    h.documentStub.body.appendChild(container);
    h.documentStub.getElementById = id => id === 'section-braindump' ? container : null;
    h.windowStub.I18n = { t(k) { return k; }, formatDate() { return 'Jan 1'; } };
    h.windowStub.Settings = { getNoteSetting() { return null; } };
    let folders = ['Ideas', 'Work'];
    h.windowStub.Folders = { getFolders() { return folders; } };
    vm.runInContext(readRel('js/braindump.js'), h.sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
    const { init, render } = h.windowStub.BrainDump;
    const selected = () => container.querySelector('.folder-tab-pill[aria-pressed="true"]').dataset.folder;
    init();
    render();
    container.querySelector('.folder-tab-pill[data-folder="Work"]').click();
    render({ renamedFrom: 'Work', renamedTo: 'work' });
    assert.equal(selected(), 'Work');
    folders = ['Renamed Ideas', 'Work'];
    render({ renamedFrom: 'Ideas', renamedTo: 'Renamed Ideas' });
    assert.equal(selected(), 'Work');
    render({ renamedFrom: 'Work', renamedTo: 'Renamed Ideas' });
    assert.equal(selected(), 'Work');
    folders = ['Renamed Ideas', 'Renamed Work'];
    render({ renamedFrom: 'Work', renamedTo: 'Renamed Work' });
    assert.equal(selected(), 'Renamed Work');
  });

  test('12. All 10 new braindump Bin keys exist in locales JSON and js/i18n.js EN/AR dictionaries with genuine Arabic and zero emojis', () => {
    const enJson = JSON.parse(readRel('locales/en.json'));
    const arJson = JSON.parse(readRel('locales/ar.json'));
    const I18n = require(path.join(ROOT, 'js/i18n.js'));

    const expectedKeys = [
      'braindump.filter_bin',
      'braindump.moved_to_bin',
      'braindump.restore',
      'braindump.restored',
      'braindump.delete_forever',
      'braindump.confirm_delete_forever',
      'braindump.empty_bin',
      'braindump.confirm_empty_bin',
      'braindump.bin_hint',
      'braindump.bin_empty_title',
      'braindump.bin_write_failed',
      'common.undo'
    ];

    const arabicRegex = /[\u0600-\u06FF]/;
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

    expectedKeys.forEach(key => {
      assert.ok(enJson[key], `Missing en.json key ${key}`);
      assert.ok(arJson[key], `Missing ar.json key ${key}`);
      assert.strictEqual(I18n.locales.en[key], enJson[key], `Mismatch I18n.locales.en for ${key}`);
      assert.strictEqual(I18n.locales.ar[key], arJson[key], `Mismatch I18n.locales.ar for ${key}`);
      assert.ok(arabicRegex.test(arJson[key]), `Expected Arabic letters in ${key}`);
      assert.ok(!emojiRegex.test(enJson[key]), `Zero emojis in EN ${key}`);
      assert.ok(!emojiRegex.test(arJson[key]), `Zero emojis in AR ${key}`);
    });
  });

  test('13. Service worker CACHE_NAME is bumped to my-journey-v612', () => {
    const sw = readRel('sw.js');
    assert.match(sw, /const\s+CACHE_NAME\s*=\s*'my-journey-v612'/);
  });

  test('14. Bin Undo toast uses common.undo (localized in Arabic) and moveToBin failure uses braindump.bin_write_failed', async () => {
    const brainSrc = readRel('js/braindump.js');
    assert.equal(/['"]quick_capture\.undo['"]/.test(brainSrc), false, 'Bin Undo toast must use common.undo, not quick_capture.undo');

    const arDict = JSON.parse(readRel('locales/ar.json'));
    const h = createStorageAndBackupHarness();
    await h.MJStorage.init();
    const container = createDomElement('section', { id: 'section-braindump' });
    const toastContainer = createDomElement('div', { id: 'toast-container' });
    h.documentStub.body.appendChild(container);
    h.documentStub.body.appendChild(toastContainer);
    h.documentStub.getElementById = (id) => {
      if (id === 'section-braindump') return container;
      if (id === 'toast-container') return toastContainer;
      return h.documentStub.body.querySelector('#' + id);
    };

    const usedKeys = [];
    h.windowStub.I18n = {
      t(key) {
        usedKeys.push(key);
        return arDict[key] || key;
      },
      translateDOM() {}
    };
    h.windowStub.Settings = {
      getNoteSetting(key) {
        if (key === 'defaultView') return 'grid';
        return null;
      },
      setNoteSetting() {}
    };
    h.windowStub.Folders = { getFolders() { return ['Work']; }, init() {} };
    h.windowStub.Search = { init() {} };

    vm.runInContext(readRel('js/app.js'), h.sandbox, { filename: path.join(ROOT, 'js/app.js') });
    const toastLog = [];
    const origShowToast = h.windowStub.App.showToast;
    h.windowStub.App.showToast = (msg, type, opts) => {
      toastLog.push({ msg, type, opts });
      return origShowToast(msg, type, opts);
    };

    vm.runInContext(brainSrc, h.sandbox, { filename: path.join(ROOT, 'js/braindump.js') });
    const BrainDump = h.windowStub.BrainDump;

    const noteA = h.MJStorage.addItem('mj_braindump', { title: 'Note A', text: 'Alpha', folder: 'Work' });
    const noteB = h.MJStorage.addItem('mj_braindump', { title: 'Note B', text: 'Beta', folder: 'Work' });
    await h.windowStub.App.init();
    BrainDump.render();

    // Delete Note A in Arabic -> Undo toast uses localized common.undo
    const cardA = container.querySelectorAll('.braindump-card').find(c => c.dataset.id === noteA.id);
    cardA.querySelector('.delete-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(usedKeys.includes('common.undo'), 'Expected common.undo key lookup');
    const undoToast = toastLog[toastLog.length - 1];
    assert.equal(undoToast.opts.actionLabel, arDict['common.undo']);

    // Simulate moveToBin storage failure -> localized braindump.bin_write_failed error toast
    h.MJStorage.moveToBin = () => { throw new Error('QuotaExceededError'); };
    const cardB = container.querySelectorAll('.braindump-card').find(c => c.dataset.id === noteB.id);
    cardB.querySelector('.delete-btn').click();
    assert.ok(usedKeys.includes('braindump.bin_write_failed'), 'Expected braindump.bin_write_failed key lookup');
    const errToast = toastLog[toastLog.length - 1];
    assert.equal(errToast.type, 'error');
    assert.equal(errToast.msg, arDict['braindump.bin_write_failed']);
  });
});
