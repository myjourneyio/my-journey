/* ============================================
 * Storage Module — My Journey
 * Local-First IndexedDB Architecture + In-Memory Synchronous Cache
 * + Persistent Storage API + Supabase cloud sync + Security Sanitizers
 * ============================================ */

/* Global Sanitization & Escaping Helpers */
window.escapeHTML = function(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

/* Global Date Helpers */
function formatLocalDate(d = new Date()) {
  const date = (d instanceof Date) ? d : (d ? new Date(d) : new Date());
  if (isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getLocalDateStr(d = new Date()) {
  return formatLocalDate(d);
}

function parseLocalDate(str) {
  if (!str || typeof str !== 'string') return new Date();
  const datePart = str.split('T')[0];
  const parts = datePart.split('-');
  if (parts.length < 3) return new Date(str);
  return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

if (typeof window !== 'undefined') {
  window.formatLocalDate = formatLocalDate;
  window.getLocalDateStr = getLocalDateStr;
  window.parseLocalDate = parseLocalDate;
}
if (typeof globalThis !== 'undefined') {
  globalThis.formatLocalDate = formatLocalDate;
  globalThis.getLocalDateStr = getLocalDateStr;
  globalThis.parseLocalDate = parseLocalDate;
}

window.sanitizeHTML = function(html) {
  if (!html) return '';
  if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
    return window.DOMPurify.sanitize(html, {
      ALLOWED_TAGS: [
        'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'strike',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
        'blockquote', 'code', 'pre', 'span', 'a', 'hr'
      ],
      ALLOWED_ATTR: ['href', 'target', 'rel', 'class', 'style', 'dir']
    });
  }
  const template = document.createElement('template');
  template.innerHTML = html;
  const dangerous = template.content.querySelectorAll('script, iframe, object, embed, form, input, button, link, meta, style, base');
  dangerous.forEach(el => el.remove());
  const all = template.content.querySelectorAll('*');
  all.forEach(el => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on') || val.startsWith('javascript:') || val.startsWith('data:text/html')) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return template.innerHTML;
};

window.MJStorage = (function() {
  const DB_NAME = 'MyJourneyDB';
  const DB_VERSION = 1;
  const KEYS = ['mj_braindump', 'mj_goals', 'mj_tasks', 'mj_events', 'mj_journal', 'mj_habits', 'mj_folders', 'mj_courses'];
  const BIN_KEY = 'mj_braindump_bin';
  const LOCAL_COLLECTION_KEYS = Object.freeze([...KEYS, BIN_KEY]);
  const BACKUP_SETTINGS_ALLOWLIST = Object.freeze([
    'mj_theme',
    'mj_ui_settings',
    'mj_note_settings',
    'mj_notification_settings',
    'mj_accessibility_settings',
    'mj_locale',
    'mj_language',
    'mj_plugins_config',
    'mj_display_name',
    'mj_onboarding_complete',
    'mj_onboarding_done',
    'mj_onboarding_focus_mode',
    'mj_onboarding_focus'
  ]);
  const BACKUP_SETTINGS_DENYLIST = Object.freeze([
    'mj_security_settings',
    'mj_ai_settings',
    'mj_pin_device_salt',
    'mj_pin_lockout_until',
    'mj_pin_failed_attempts',
    'mj_pin_lock_notice_seen',
    'mj_ai_remote_consent',
    'mj_user_entitlement',
    'mj_pending_offline_sync',
    'mj_notified_reminders',
    'mj_search_cache',
    'mj_ai_cache',
    'supabase.auth.token'
  ]);
  const BACKUP_DENYLIST_SET = new Set(BACKUP_SETTINGS_DENYLIST);
  const BACKUP_DENIED_PREFIXES = Object.freeze(['app_pin_', 'sb-']);
  const SETTINGS_KEYS = BACKUP_SETTINGS_ALLOWLIST;
  const DELETED_KEY = 'mj_deleted_ids';
  const APP_STORAGE_PREFIXES = ['mj_', 'app_pin_'];

  function isBackupDeniedKey(key) {
    if (!key || typeof key !== 'string') return true;
    if (BACKUP_DENYLIST_SET.has(key)) return true;
    if (BACKUP_DENIED_PREFIXES.some(prefix => key.startsWith(prefix))) return true;
    return /(?:^|_)(?:pin|salt|lockout|secret|token|password|credential|api_?key)(?:$|_)/i.test(key);
  }

  function isBackupSettingAllowed(key) {
    return !isBackupDeniedKey(key) && BACKUP_SETTINGS_ALLOWLIST.includes(key);
  }

  function collectSafeBackupSettings(storageObj) {
    const store = storageObj || (typeof localStorage !== 'undefined' ? localStorage : null);
    const out = {};
    if (!store) return out;
    BACKUP_SETTINGS_ALLOWLIST.forEach(sKey => {
      if (!isBackupSettingAllowed(sKey)) return;
      const val = store.getItem(sKey);
      if (val !== null && val !== undefined) {
        out[sKey] = val;
      }
    });
    return out;
  }

  function sanitizeBackupSettings(rawSettingsObj, rawTopLevelObj) {
    const clean = {};
    BACKUP_SETTINGS_ALLOWLIST.forEach(sKey => {
      if (!isBackupSettingAllowed(sKey)) return;
      const hasNested = rawSettingsObj && Object.prototype.hasOwnProperty.call(rawSettingsObj, sKey);
      const hasTop = rawTopLevelObj && Object.prototype.hasOwnProperty.call(rawTopLevelObj, sKey);
      const incoming = hasNested ? rawSettingsObj[sKey] : (hasTop ? rawTopLevelObj[sKey] : undefined);
      if (incoming !== undefined && incoming !== null) {
        clean[sKey] = incoming;
      }
    });
    return clean;
  }

  function applySafeBackupSettings(rawSettingsObj, rawTopLevelObj) {
    const safeSettings = sanitizeBackupSettings(rawSettingsObj, rawTopLevelObj);
    Object.keys(safeSettings).forEach(sKey => {
      if (!isBackupSettingAllowed(sKey)) return;
      const val = safeSettings[sKey];
      localStorage.setItem(sKey, typeof val === 'object' ? JSON.stringify(val) : String(val));
    });
    return safeSettings;
  }

  // In-memory cache for synchronous, zero-latency reads
  const cache = {};
  const presentKeys = new Set();
  const dirtyBeforeReady = new Set();
  let dbInstance = null;
  let isDbReady = false;
  let readyResolve = null;
  const readyPromise = new Promise(resolve => { readyResolve = resolve; });

  // 1. Synchronously seed cache from localStorage immediately so all modules load safely
  LOCAL_COLLECTION_KEYS.forEach(key => {
    // A missing folder list can seed defaults. An explicit [] must stay empty.
    const missing = key === 'mj_folders' ? null : [];
    try {
      const val = localStorage.getItem(key);
      if (val !== null) {
        const parsed = JSON.parse(val);
        if (Array.isArray(parsed)) {
          cache[key] = parsed;
          presentKeys.add(key);
          return;
        }
      }
      cache[key] = [];
    } catch (e) {
      cache[key] = missing;
    }
  });

  // Last value per collection that is known to be stored. A rejected write is undone
  // from here, so the cache and the mirror never hold a row that only exists on screen.
  const durable = {};
  LOCAL_COLLECTION_KEYS.forEach(key => {
    durable[key] = cache[key] === null ? 'null' : JSON.stringify(cache[key] || []);
  });

  // ----------------------------------------------------
  // IndexedDB Helpers
  // ----------------------------------------------------
  function openDB() {
    return new Promise((resolve) => {
      if (!('indexedDB' in window)) {
        console.warn('IndexedDB not supported; falling back to localStorage');
        resolve(null);
        return;
      }

      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('collections')) {
            db.createObjectStore('collections', { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains('settings')) {
            db.createObjectStore('settings', { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains('snapshots')) {
            db.createObjectStore('snapshots', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta', { keyPath: 'key' });
          }
        };

        req.onsuccess = (e) => {
          resolve(e.target.result);
        };

        req.onerror = (e) => {
          console.error('IndexedDB open error:', e.target.error);
          resolve(null); // Fallback to localStorage gracefully
        };
      } catch (err) {
        console.error('IndexedDB init error:', err);
        resolve(null);
      }
    });
  }

  function awaitCommit(tx, request, resolve, reject) {
    request.onerror = () => reject(request.error);
    // A successful request can still be rolled back by a transaction abort.
    if ('oncomplete' in tx) {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    } else {
      request.onsuccess = () => resolve();
    }
  }

  // One synchronous action can write several stores (e.g. bin + tombstone + notes).
  // Capture only its writes, never the outstanding work of earlier actions.
  let batch = null;
  let writeFailure = null;

  function isQuotaError(err) {
    if (!err) return false;
    const name = err.name || '';
    return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 || err.code === 1014;
  }

  function writeFailureMessage(movingToBin, quota) {
    const translate = window.I18n && typeof window.I18n.t === 'function' ? window.I18n.t.bind(window.I18n) : null;
    const pick = (key, fallback) => {
      const message = translate ? translate(key) : null;
      return message && message !== key ? message : fallback;
    };
    if (quota) return pick('storage.full_save_failed', 'Storage is full. Free up space, then try again.');
    return movingToBin
      ? pick('braindump.bin_write_failed', 'Could not move note to Bin')
      : pick('braindump.save_error', 'Could not save. Try again.');
  }

  // Put a collection back to the last value we know is on disk, so the UI never keeps
  // showing a row that was never stored (and a later write cannot carry it along).
  function rollbackKey(key) {
    if (!key || !LOCAL_COLLECTION_KEYS.includes(key)) return;
    let restored = durable[key];
    if (typeof restored !== 'string') restored = '[]';
    let list = [];
    try {
      const parsed = JSON.parse(restored);
      list = Array.isArray(parsed) ? parsed : (key === 'mj_folders' ? null : []);
    } catch (e) {
      list = [];
      restored = '[]';
    }
    versions[key] = restored;
    cache[key] = list;
    try { localStorage.setItem(key, restored); } catch (e) {}
    emitDataChanged(key, 'rollback');
  }

  let writeFailureCount = 0;

  function announceWrite(ok, quota, keys) {
    if (!ok) writeFailureCount += 1;
    writeFailure = ok ? null : { at: Date.now(), quota: !!quota, keys: keys.slice() };
    try {
      const EventCtor = typeof CustomEvent === 'function'
        ? CustomEvent
        : (typeof window !== 'undefined' && typeof window.CustomEvent === 'function' ? window.CustomEvent : null);
      if (EventCtor && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new EventCtor('mj:storage-write', { detail: { ok, quota: !!quota, keys: keys.slice() } }));
      }
    } catch (e) {}
  }

  function trackWrite(write, movingToBin = false, entry) {
    if (!batch) {
      const writes = [];
      const entries = [];
      const settled = Promise.resolve().then(() => {
        batch = null;
        return Promise.all(writes);
      }).then(() => {
        const keys = [];
        entries.forEach(item => {
          if (!item || !item.key) return;
          durable[item.key] = item.serialized;
          keys.push(item.key);
        });
        // The warning only comes down when a later write actually lands.
        if (writeFailure) announceWrite(true, false, keys);
        return true;
      }, (err) => {
        const keys = [];
        entries.forEach(item => {
          if (item && item.key) keys.push(item.key);
        });
        const quota = isQuotaError(err) || entries.some(item => item && item.quota);
        keys.forEach(rollbackKey);
        announceWrite(false, quota, keys);
        if (window.App && window.App.showToast) {
          window.App.showToast(writeFailureMessage(movingToBin, quota), 'error');
        }
        return false;
      });
      batch = { writes, entries, committed: settled };
    }
    if (entry) batch.entries.push(entry);
    batch.writes.push(write);
    return write;
  }

  // Send invalidations only. Read the committed row, never echo a peer's write.
  const versions = {};
  const reads = {};
  let channel, shared = false;
  const localOnly = () => !(window.Auth && window.Auth.getUser && window.Auth.getUser());
  function publish(key) {
    if (channel && localOnly()) channel.postMessage(key);
  }

  function reconcile(key, list, expected) {
    if (!localOnly() || versions[key] !== expected) return;
    const value = JSON.stringify(list);
    if (expected === value) return;
    versions[key] = value;
    cache[key] = list;
    emitDataChanged(key, 'peer');
  }

  function listenForPeers() {
    if (channel || !window.BroadcastChannel) return;
    try { channel = new window.BroadcastChannel('MyJourneyDB:collections'); } catch (e) { return; }
    channel.onmessage = async ({ data: key }) => {
      if (!localOnly()) return;
      shared = true;
      if (key === 'hello') return publish('ready');
      if (key === '*') {
        resetMemoryCache();
        emitDataChanged('*', 'peer');
      } else if (LOCAL_COLLECTION_KEYS.includes(key)) {
        const expected = versions[key];
        const read = reads[key] = idbGet('collections', key);
        let row;
        try { row = await read; } catch (e) { return; }
        if (reads[key] === read) {
          delete reads[key];
          reconcile(key, row ? row.data : [], expected);
        }
      }
    };
    publish('hello');
  }

  // Rebase only the changed IDs inside one serialized read/write transaction.
  function mergeRows(before, next, current) {
    const old = new Map(before.map(row => [row.id, row]));
    const pending = new Map(next.map(row => [row.id, row]));
    if (old.size !== before.length || pending.size !== next.length ||
        old.has(undefined) || pending.has(undefined)) return null;
    const result = [];
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const row of current) {
      const base = old.get(row.id);
      const edit = pending.get(row.id);
      if (same(base, edit)) result.push(row);
      else if (!same(base, row) && !same(edit, row)) return null;
      else if (edit) result.push(edit);
      pending.delete(row.id);
    }
    for (const row of pending.values()) {
      if (!old.has(row.id)) result.push(row);
      else if (!same(old.get(row.id), row)) return null;
    }
    return result;
  }

  function putCollection(key, list, serialized) {
    delete reads[key];
    const previous = versions[key] || '[]';
    versions[key] = serialized;
    const item = { key, data: list, updatedAt: new Date().toISOString() };
    if (!shared || !localOnly() || key === 'mj_folders') {
      return idbPut('collections', item).then(() => publish(key));
    }
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction('collections', 'readwrite');
      const store = tx.objectStore('collections');
      const read = store.get(key);
      let conflict = false;
      tx.onabort = () => reject(tx.error);
      read.onsuccess = () => {
        const current = read.result ? read.result.data : [];
        item.data = JSON.parse(serialized);
        if (JSON.stringify(current) !== previous) {
          const merged = mergeRows(JSON.parse(previous), item.data, current);
          conflict = !merged;
          item.data = merged || current;
        }
        if (!conflict) store.put(item);
      };
      tx.oncomplete = () => {
        if (versions[key] === serialized) {
          try { localStorage.setItem(key, JSON.stringify(item.data)); } catch (e) {}
          reconcile(key, item.data, serialized);
        }
        if (conflict) return reject(new Error('conflict'));
        publish(key);
        resolve();
      };
    });
  }

  function idbPut(storeName, item) {
    if (!dbInstance) return Promise.resolve();
    return new Promise((resolve, reject) => {
      try {
        const tx = dbInstance.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        awaitCommit(tx, store.put(item), resolve, reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  function idbGet(storeName, key) {
    if (!dbInstance) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      try {
        const tx = dbInstance.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      } catch (err) {
        reject(err);
      }
    });
  }

  function idbGetAll(storeName) {
    if (!dbInstance) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      try {
        const tx = dbInstance.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      } catch (err) {
        reject(err);
      }
    });
  }

  function idbDelete(storeName, key) {
    if (!dbInstance) return Promise.resolve();
    return new Promise((resolve, reject) => {
      try {
        const tx = dbInstance.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        awaitCommit(tx, store.delete(key), resolve, reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  // ----------------------------------------------------
  // Initialization, Migration, and Persistent Storage
  // ----------------------------------------------------
  async function init() {
    try {
      dbInstance = await openDB();
      if (dbInstance) {
        listenForPeers();
        // Load collections from IndexedDB
        const storedCollections = await idbGetAll('collections');

        if (storedCollections && storedCollections.length > 0) {
          // Import a legacy folder mirror only when IndexedDB has no folder row.
          if (Array.isArray(cache.mj_folders) && !storedCollections.some(row => row && row.key === 'mj_folders')) {
            setLocalData('mj_folders', cache.mj_folders);
          }
          // IndexedDB already has records: hydrate in-memory cache
          const seenKeys = new Set();
          for (const record of storedCollections) {
            if (record && record.key && Array.isArray(record.data)) {
              seenKeys.add(record.key);
              if (dirtyBeforeReady.has(record.key)) {
                await idbPut('collections', {
                  key: record.key,
                  data: cache[record.key] || [],
                  updatedAt: new Date().toISOString()
                });
                continue;
              }
              cache[record.key] = record.data;
              presentKeys.add(record.key);
              // Mirror to localStorage as safety copy
              try {
                versions[record.key] = JSON.stringify(record.data);
                localStorage.setItem(record.key, versions[record.key]);
              } catch (e) {
                // Ignore QuotaExceededError in localStorage, IndexedDB is primary
              }
            }
          }
          for (const key of LOCAL_COLLECTION_KEYS) {
            if (!seenKeys.has(key) && (dirtyBeforeReady.has(key) || (key === 'mj_folders' && presentKeys.has(key)))) {
              await idbPut('collections', {
                key: key,
                data: cache[key] || [],
                updatedAt: new Date().toISOString()
              });
            }
          }
          dirtyBeforeReady.clear();
        } else {
          // One-time automatic migration: migrate localStorage into IndexedDB
          await migrateFromLocalStorage();
          dirtyBeforeReady.clear();
        }
      }

      // Request browser persistent storage
      await requestPersistence();
    } catch (err) {
      console.warn('Storage init warning:', err);
    } finally {
      LOCAL_COLLECTION_KEYS.forEach(key => {
        durable[key] = cache[key] === null ? 'null' : JSON.stringify(cache[key] || []);
      });
      isDbReady = true;
      if (readyResolve) readyResolve();
      window.dispatchEvent(new CustomEvent('storage:ready', { detail: { engine: dbInstance ? 'indexedDB' : 'localStorage' } }));
    }
  }

  async function migrateFromLocalStorage() {
    if (!dbInstance) return;
    try {
      // 1. Migrate Collections (keep missing mj_folders distinct from intentionally empty [])
      for (const key of LOCAL_COLLECTION_KEYS) {
        if (key === 'mj_folders' && !presentKeys.has(key)) {
          continue;
        }
        const data = cache[key] || [];
        versions[key] = JSON.stringify(data);
        await idbPut('collections', {
          key: key,
          data: data,
          updatedAt: new Date().toISOString()
        });
      }

      // 2. Migrate Settings
      for (const sKey of SETTINGS_KEYS) {
        const raw = localStorage.getItem(sKey);
        if (raw !== null) {
          let parsed = raw;
          try { parsed = JSON.parse(raw); } catch (e) {}
          await idbPut('settings', {
            key: sKey,
            value: parsed,
            updatedAt: new Date().toISOString()
          });
        }
      }

      // 3. Migrate Tombstones & Meta
      let tombstones = {};
      try {
        tombstones = getTombstones();
      } catch (e) {
        console.warn('Tombstone record was unreadable during migration; leaving it for the sync guard to report');
      }
      await idbPut('meta', {
        key: 'tombstones',
        data: tombstones,
        updatedAt: new Date().toISOString()
      });

      await idbPut('meta', {
        key: 'migration_status',
        migrated: true,
        migratedAt: new Date().toISOString()
      });
    } catch (e) {
      console.warn('LocalStorage migration error:', e);
    }
  }

  async function requestPersistence() {
    if (navigator.storage && navigator.storage.persist) {
      try {
        const isPersisted = await navigator.storage.persisted();
        if (!isPersisted) {
          const granted = await navigator.storage.persist();
          return granted;
        }
        return true;
      } catch (e) {
        console.warn('Could not request persistent storage:', e);
        return false;
      }
    }
    return false;
  }

  async function isPersisted() {
    if (navigator.storage && navigator.storage.persisted) {
      try {
        return await navigator.storage.persisted();
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  async function getStorageInfo() {
    let persisted = false;
    let quota = 0;
    let usage = 0;

    if (navigator.storage && navigator.storage.persisted) {
      try { persisted = await navigator.storage.persisted(); } catch (e) {}
    }

    if (navigator.storage && navigator.storage.estimate) {
      try {
        const est = await navigator.storage.estimate();
        usage = est.usage || 0;
        quota = est.quota || 0;
      } catch (e) {}
    }

    const counts = {};
    LOCAL_COLLECTION_KEYS.forEach(k => {
      counts[k] = (cache[k] || []).length;
    });

    return {
      engine: dbInstance ? 'IndexedDB' : 'localStorage',
      persisted,
      usage,
      quota,
      counts
    };
  }

  // ----------------------------------------------------
  // Tombstones & Cloud Sync Helpers
  // ----------------------------------------------------
  // A tombstone the device would not store is kept here for the session. The delete
  // still happened, and without this the next merge would take the item back from the
  // cloud because nothing says it was removed.
  const tombstoneMemory = {};

  function recordTombstone(key, id) {
    try {
      const tombstones = JSON.parse(localStorage.getItem(DELETED_KEY) || '{}');
      if (!tombstones[key]) tombstones[key] = {};
      tombstones[key][id] = Date.now();
      localStorage.setItem(DELETED_KEY, JSON.stringify(tombstones));
      if (dbInstance) {
        trackWrite(idbPut('meta', { key: 'tombstones', data: tombstones, updatedAt: new Date().toISOString() }));
      }
    } catch (e) {
      if (!tombstoneMemory[key]) tombstoneMemory[key] = {};
      tombstoneMemory[key][id] = Date.now();
      console.warn('Could not record tombstone', e);
    }
  }

  function mergeTombstoneMemory(key, stored) {
    if (key) return Object.assign({}, stored || {}, tombstoneMemory[key] || {});
    const merged = {};
    Object.keys(stored || {}).forEach(k => { merged[k] = Object.assign({}, stored[k]); });
    Object.keys(tombstoneMemory).forEach(k => {
      merged[k] = Object.assign({}, merged[k] || {}, tombstoneMemory[k]);
    });
    return merged;
  }

  /**
   * Reads the deleted-note record.
   *
   * This used to swallow every failure and return an empty map, which reads as
   * "nothing was ever deleted". A sync then treats a deleted note as a stale
   * one and restores it from the cloud. An unreadable record now throws, so the
   * caller can stop instead of guessing.
   */
  function getTombstones(key) {
    let raw = null;
    try {
      raw = localStorage.getItem(DELETED_KEY);
    } catch (e) {
      throw new Error('tombstones_unreadable');
    }

    if (raw === null || raw === undefined || raw === '') {
      return mergeTombstoneMemory(key, {});
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new Error('tombstones_unreadable');
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('tombstones_unreadable');
    }

    return mergeTombstoneMemory(key, key ? (parsed[key] || {}) : parsed);
  }

  function clearTombstone(key, id) {
    try {
      const tombstones = JSON.parse(localStorage.getItem(DELETED_KEY) || '{}');
      if (tombstones[key] && tombstones[key][id]) {
        delete tombstones[key][id];
        localStorage.setItem(DELETED_KEY, JSON.stringify(tombstones));
        if (dbInstance) {
          trackWrite(idbPut('meta', { key: 'tombstones', data: tombstones, updatedAt: new Date().toISOString() }));
        }
      }
    } catch (e) {}
  }

  function generateId() {
    return Date.now().toString() + Math.random().toString(36).substr(2, 9);
  }

  // ----------------------------------------------------
  // Core CRUD Operations (Synchronous API with Async IndexedDB Persistence)
  // ----------------------------------------------------
  function getData(key, missing = []) {
    if (cache[key] !== undefined) {
      return cache[key] === null ? missing : cache[key];
    }
    try {
      const data = localStorage.getItem(key);
      const parsed = data ? JSON.parse(data) : [];
      cache[key] = Array.isArray(parsed) ? parsed : [];
      return cache[key];
    } catch (e) {
      console.error(`Error reading ${key} from storage:`, e);
      return [];
    }
  }

  function emitDataChanged(key, action) {
    try {
      const EventCtor = typeof CustomEvent === 'function'
        ? CustomEvent
        : (typeof window !== 'undefined' && typeof window.CustomEvent === 'function' ? window.CustomEvent : null);
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && EventCtor) {
        window.dispatchEvent(new EventCtor('mj:data-changed', { detail: { key, action } }));
      }
    } catch (e) {}
  }

  // Memory cache + IndexedDB + localStorage mirror. Does not upload to the cloud.
  // Bidirectional sync uses this so a merged collection is not echoed back
  // through syncSetData, which would upsert and delete remote rows.
  function setLocalData(key, data, committed = false) {
    const list = Array.isArray(data) ? data : [];
    cache[key] = list;
    presentKeys.add(key);
    if (!isDbReady) {
      dirtyBeforeReady.add(key);
    }

    const serialized = JSON.stringify(list);
    if (dbInstance && !committed) trackWrite(putCollection(key, list, serialized), false, { key, serialized });
    else versions[key] = serialized;

    try {
      localStorage.setItem(key, serialized);
      // Without IndexedDB this write is the only copy, so it is also the proof that
      // storage works again: clear a previous failure instead of staying stuck in it.
      if (!dbInstance && writeFailure) announceWrite(true, false, [key]);
    } catch (e) {
      // With IndexedDB present this mirror is only a safety copy. Without it the
      // write was the only copy, so undo it rather than show a row that was not saved.
      if (!dbInstance) {
        const quota = isQuotaError(e);
        rollbackKey(key);
        announceWrite(false, quota, [key]);
        if (window.App && window.App.showToast) {
          window.App.showToast(writeFailureMessage(false, quota), 'error');
        }
      }
    }

    emitDataChanged(key, 'set_local');
    return list;
  }

  function setData(key, data, committed = false) {
    const list = setLocalData(key, data, committed);

    if (key !== BIN_KEY && window.Auth && window.Auth.getUser()) {
      window.Auth.syncSetData(key, list);
    }
  }

  // Same local-only write as setLocalData. Sign-in merge uses this name so
  // the combined set is stored once and is not uploaded again.
  function replaceLocal(key, data) {
    return setLocalData(key, data);
  }

  function getItem(key, id) {
    const data = getData(key);
    return data.find(item => item.id === id) || null;
  }

  function addItem(key, item, options) {
    const data = getData(key);
    // A retry after a refused write passes the id it already tried, so the record it may
    // have created upstream is reused instead of duplicated.
    const forcedId = options && typeof options.id === 'string' && options.id ? options.id : '';
    if (forcedId) {
      const existing = data.find(entry => entry && entry.id === forcedId);
      if (existing) return existing;
    }
    const newItem = {
      ...item,
      id: forcedId || generateId(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    data.push(newItem);
    setData(key, data);

    if (window.Auth && window.Auth.getUser()) {
      window.Auth.syncAdd(key, newItem);
    }
    return newItem;
  }

  function updateItem(key, id, updates) {
    const data = getData(key);
    const index = data.findIndex(item => item.id === id);
    if (index === -1) return null;

    const existing = data[index];
    const updatedItem = {
      ...existing,
      ...updates,
      updatedAt: new Date().toISOString()
    };
    if ((existing && (existing.isStarter || existing.is_starter)) || updatedItem.isStarter || updatedItem.is_starter) {
      delete updatedItem.isStarter;
      delete updatedItem.is_starter;
    }
    data[index] = updatedItem;
    setData(key, data);

    if (window.Auth && window.Auth.getUser()) {
      window.Auth.syncUpdate(key, id, updatedItem);
    }
    return updatedItem;
  }

  function deleteItem(key, id) {
    const data = getData(key);
    const existing = data.find(item => item.id === id);
    const isStarter = !!(existing && (existing.isStarter === true || existing.is_starter === true));
    const filteredData = data.filter(item => item.id !== id);

    if (isStarter) {
      setLocalData(key, filteredData);
      return;
    }

    recordTombstone(key, id);
    setData(key, filteredData);

    if (window.Auth && window.Auth.getUser()) {
      window.Auth.syncDelete(key, id);
    }
  }

  function cloneStorageRecord(item) {
    if (!item || typeof item !== 'object') return item;
    try {
      return JSON.parse(JSON.stringify(item));
    } catch (e) {
      return { ...item };
    }
  }

  function writeBinStrict(binList, action) {
    const list = Array.isArray(binList) ? binList : [];
    const serialized = JSON.stringify(list);
    const prevCache = cache[BIN_KEY];
    try {
      localStorage.setItem(BIN_KEY, serialized);
    } catch (err) {
      if (!dbInstance) {
        cache[BIN_KEY] = prevCache;
        throw err;
      }
    }
    cache[BIN_KEY] = list;
    if (dbInstance) {
      trackWrite(putCollection(BIN_KEY, list, serialized), action === 'move_to_bin', { key: BIN_KEY, serialized });
    }
    emitDataChanged(BIN_KEY, action || 'set_local');
    return list;
  }

  function moveToBin(key, id) {
    if (key !== 'mj_braindump' || !id) return false;
    const existing = getItem('mj_braindump', id);
    if (!existing) return false;

    const isStarter = Boolean(existing.isStarter === true || existing.is_starter === true);
    if (isStarter) {
      deleteItem('mj_braindump', id);
      return true;
    }

    const cloned = cloneStorageRecord(existing);
    const binEntry = {
      ...cloned,
      binnedAt: new Date().toISOString(),
      binSourceKey: 'mj_braindump'
    };

    const currentBin = getData(BIN_KEY);
    const nextBin = (Array.isArray(currentBin) ? currentBin : [])
      .filter(item => item && item.id !== id);
    nextBin.push(binEntry);

    writeBinStrict(nextBin, 'move_to_bin');
    deleteItem('mj_braindump', id);
    return binEntry;
  }

  function listBin() {
    const currentBin = getData(BIN_KEY);
    if (!Array.isArray(currentBin)) return [];
    return currentBin.map(cloneStorageRecord).sort((a, b) => {
      const tA = Date.parse((a && (a.binnedAt || a.updatedAt || a.createdAt)) || '') || 0;
      const tB = Date.parse((b && (b.binnedAt || b.updatedAt || b.createdAt)) || '') || 0;
      return tB - tA;
    });
  }

  function restoreFromBin(binId) {
    if (!binId) return false;
    const currentBin = getData(BIN_KEY);
    if (!Array.isArray(currentBin)) return false;
    const entry = currentBin.find(item => item && item.id === binId);
    if (!entry) return false;

    const restored = cloneStorageRecord(entry);
    delete restored.binnedAt;
    delete restored.binSourceKey;
    restored.updatedAt = new Date().toISOString();

    const remainingBin = currentBin.filter(item => item && item.id !== binId);
    setLocalData(BIN_KEY, remainingBin);

    clearTombstone('mj_braindump', restored.id);

    const currentNotes = getData('mj_braindump');
    const notesList = Array.isArray(currentNotes) ? currentNotes.slice() : [];
    const existingIdx = notesList.findIndex(item => item && item.id === restored.id);
    if (existingIdx !== -1) {
      notesList[existingIdx] = restored;
    } else {
      notesList.push(restored);
    }
    setLocalData('mj_braindump', notesList);

    if (window.Auth && typeof window.Auth.getUser === 'function' && window.Auth.getUser() && typeof window.Auth.syncRestore === 'function') {
      window.Auth.syncRestore('mj_braindump', restored);
    }
    return restored;
  }

  function deleteFromBinForever(binId) {
    if (!binId) return false;
    const currentBin = getData(BIN_KEY);
    if (!Array.isArray(currentBin)) return false;
    const exists = currentBin.some(item => item && item.id === binId);
    if (!exists) return false;
    const remaining = currentBin.filter(item => item && item.id !== binId);
    setLocalData(BIN_KEY, remaining);
    return true;
  }

  function emptyBin() {
    setLocalData(BIN_KEY, []);
    return true;
  }

  function getAllItems() {
    return {
      braindump: getData('mj_braindump'),
      goals: getData('mj_goals'),
      tasks: getData('mj_tasks'),
      events: getData('mj_events'),
      journal: getData('mj_journal'),
      habits: getData('mj_habits'),
      folders: getData('mj_folders')
    };
  }

  // ----------------------------------------------------
  // Versioned Snapshots in IndexedDB
  // ----------------------------------------------------
  function buildSnapshot(name) {
    const allData = {};
    LOCAL_COLLECTION_KEYS.forEach(k => { allData[k] = getData(k); });

    const allSettings = collectSafeBackupSettings(localStorage);

    const snapshot = {
      id: 'snap_' + generateId(),
      name: name,
      timestamp: new Date().toISOString(),
      data: allData,
      settings: allSettings,
      stats: {
        braindump: (allData.mj_braindump || []).length,
        bin: (allData.mj_braindump_bin || []).length,
        journal: (allData.mj_journal || []).length,
        tasks: (allData.mj_tasks || []).length,
        goals: (allData.mj_goals || []).length,
        habits: (allData.mj_habits || []).length,
        events: (allData.mj_events || []).length,
        folders: (allData.mj_folders || []).length
      }
    };

    return snapshot;
  }

  async function saveSnapshot(name = 'Manual Snapshot') {
    const snapshot = buildSnapshot(name);
    if (dbInstance) {
      await trackWrite(idbPut('snapshots', snapshot));
    }
    return snapshot;
  }

  async function commitRestore(changes, saveSnapshot) {
    if (!dbInstance) {
      if ('indexedDB' in window) throw new Error('Local database unavailable');
      return;
    }
    await new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(['collections', 'snapshots'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      try {
        if (saveSnapshot) tx.objectStore('snapshots').put(buildSnapshot('Pre-restore safety snapshot'));
        const store = tx.objectStore('collections');
        for (const key of Object.keys(changes)) {
          store.put({ key, data: changes[key], updatedAt: new Date().toISOString() });
        }
      } catch (err) {
        // A synchronous put failure does not abort earlier requests by itself.
        tx.abort();
      }
    });
  }

  async function listSnapshots() {
    if (!dbInstance) return [];
    try {
      const list = await idbGetAll('snapshots');
      return (list || []).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    } catch (e) {
      return [];
    }
  }

  function stampRestoredItems(items, nowIso) {
    if (!Array.isArray(items)) return [];
    const stamp = nowIso || new Date().toISOString();
    return items.map(item => (item && typeof item === 'object' ? { ...item, updatedAt: stamp } : item));
  }

  async function restoreSnapshot(snapshotId) {
    if (!dbInstance) return false;
    try {
      const snap = await idbGet('snapshots', snapshotId);
      if (!snap || !snap.data) return false;
      if (window.Calendar && window.Calendar.discardEventDraft) window.Calendar.discardEventDraft();
      if (window.Progress && window.Progress.discardHabitDraft) window.Progress.discardHabitDraft();
      if (window.Tasks && window.Tasks.discardTaskEdit) window.Tasks.discardTaskEdit();
      if (window.Goals && window.Goals.discardGoalEdit) window.Goals.discardGoalEdit();
      if (window.QuickCapture && window.QuickCapture.discardSheetDrafts) window.QuickCapture.discardSheetDrafts();

      const nowIso = new Date().toISOString();
      // Restore collections
      KEYS.forEach(k => {
        if (snap.data[k] !== undefined) {
          setData(k, stampRestoredItems(snap.data[k], nowIso));
        }
      });

      if (Array.isArray(snap.data[BIN_KEY])) {
        const liveNoteIds = new Set((getData('mj_braindump') || []).map(it => it && it.id).filter(Boolean));
        const restoredBin = snap.data[BIN_KEY]
          .filter(it => it && it.id && !liveNoteIds.has(it.id))
          .map(it => ({ ...cloneStorageRecord(it), binnedAt: it.binnedAt || nowIso, binSourceKey: 'mj_braindump' }));
        setLocalData(BIN_KEY, restoredBin);
      }

      // Restore settings using shared allowlist (silently ignoring any denied keys)
      if (snap.settings || typeof snap === 'object') {
        applySafeBackupSettings(snap.settings, snap);
      }
      return batch ? batch.committed : true;
    } catch (e) {
      console.error('Error restoring snapshot:', e);
      return false;
    }
  }

  async function deleteSnapshot(snapshotId) {
    if (!dbInstance) return;
    await trackWrite(idbDelete('snapshots', snapshotId));
  }

  // ----------------------------------------------------
  // Export & Import Compatibility
  // ----------------------------------------------------
  function exportAll() {
    if (window.Backup && window.Backup.getBackupData) {
      return JSON.stringify(window.Backup.getBackupData(), null, 2);
    }
    const data = {};
    LOCAL_COLLECTION_KEYS.forEach(key => { data[key] = getData(key); });

    const exportData = {
      version: 2,
      appName: 'My Journey',
      exportedAt: new Date().toISOString(),
      stats: {
        braindump: (data.mj_braindump || []).length,
        bin: (data.mj_braindump_bin || []).length,
        journal: (data.mj_journal || []).length,
        goals: (data.mj_goals || []).length,
        tasks: (data.mj_tasks || []).length,
        events: (data.mj_events || []).length,
        habits: (data.mj_habits || []).length,
        folders: (data.mj_folders || []).length
      },
      data: data,
      settings: {}
    };

    LOCAL_COLLECTION_KEYS.forEach(key => { exportData[key] = data[key]; });
    const safeSettings = collectSafeBackupSettings(localStorage);
    SETTINGS_KEYS.forEach(sKey => {
      if (safeSettings[sKey] !== undefined) {
        exportData.settings[sKey] = safeSettings[sKey];
        exportData[sKey] = safeSettings[sKey];
      }
    });

    return JSON.stringify(exportData, null, 2);
  }

  function supportsBackupVersion(payload) {
    if (!payload || typeof payload !== 'object') return false;
    // An encrypted envelope must never be restored as a workspace, even with version 2.
    if (payload.format === 'my-journey-encrypted-backup' || (payload.ciphertext && payload.kdf && payload.cipher)) return false;
    if (Object.prototype.hasOwnProperty.call(payload, 'version')) {
      if (payload.version !== 2 && payload.version !== '2.0.0') return false;
      // Full exports declare their sections. Legacy partial backups omit stats.
      if (payload.stats) {
        const data = payload.data;
        if (!data || typeof payload.stats !== 'object' || !LOCAL_COLLECTION_KEYS.every(key => {
          const field = key === BIN_KEY ? 'bin' : key.slice(3);
          return !(field in payload.stats) || Array.isArray(data[key]);
        })) return false;
      }
      return true;
    }
    // Legacy backups stored collections at the top level or under data.
    const data = payload.data || payload;
    return LOCAL_COLLECTION_KEYS.some(key => Array.isArray(data[key]));
  }

  function importAll(jsonStr, options = { mode: 'overwrite' }) {
    if (window.Backup && window.Backup.restoreFromJSON) {
      try {
        const parsed = JSON.parse(jsonStr);
        return window.Backup.restoreFromJSON(parsed, options.mode || 'overwrite', true);
      } catch (e) {
        return false;
      }
    }
    try {
      const parsed = JSON.parse(jsonStr);
      if (!supportsBackupVersion(parsed)) return false;
      const data = parsed.data || parsed;
      const settings = parsed.settings || {};
      const mode = (options && options.mode) || 'overwrite';
      // Validate the whole payload before writing anything. A file where one
      // collection is malformed must not overwrite the collections that are fine.
      const provided = KEYS.filter(key => data[key] !== undefined);
      if (!provided.length) return false;
      if (provided.some(key => !Array.isArray(data[key]))) return false;
      if (data[BIN_KEY] !== undefined && !Array.isArray(data[BIN_KEY])) return false;
      if (mode === 'overwrite' && window.Calendar && window.Calendar.discardEventDraft) window.Calendar.discardEventDraft();
      if (mode === 'overwrite' && window.Progress && window.Progress.discardHabitDraft) window.Progress.discardHabitDraft();
      if (mode === 'overwrite' && window.Tasks && window.Tasks.discardTaskEdit) window.Tasks.discardTaskEdit();
      if (mode === 'overwrite' && window.Goals && window.Goals.discardGoalEdit) window.Goals.discardGoalEdit();
      if (mode === 'overwrite' && window.QuickCapture && window.QuickCapture.discardSheetDrafts) window.QuickCapture.discardSheetDrafts();
      const nowIso = new Date().toISOString();
      let isValid = false;

      KEYS.forEach(key => {
        const incoming = data[key];
        if (incoming !== undefined && Array.isArray(incoming)) {
          if (mode === 'merge') {
            const existing = getData(key).slice();
            const existingMap = new Map();
            existing.forEach((item, idx) => {
              if (item && item.id) existingMap.set(item.id, idx);
            });

            incoming.forEach(inItem => {
              if (!inItem || !inItem.id) return;
              if (existingMap.has(inItem.id)) {
                const exIdx = existingMap.get(inItem.id);
                const exItem = existing[exIdx];
                const inTime = inItem.updatedAt || inItem.createdAt || 0;
                const exTime = exItem.updatedAt || exItem.createdAt || 0;
                if (inTime >= exTime) {
                  existing[exIdx] = { ...inItem, updatedAt: nowIso };
                }
              } else {
                existing.push({ ...inItem, updatedAt: nowIso });
              }
            });
            setData(key, existing);
          } else {
            if (key === 'mj_journal' && window.Journal && window.Journal.discardDraft) window.Journal.discardDraft();
            setData(key, stampRestoredItems(incoming, nowIso));
          }
          isValid = true;
        }
      });

      const liveNoteIds = new Set((getData('mj_braindump') || []).map(it => it && it.id).filter(Boolean));
      const incomingBin = data[BIN_KEY];
      if (mode === 'overwrite') {
        const nextBin = Array.isArray(incomingBin)
          ? incomingBin.filter(it => it && it.id && !liveNoteIds.has(it.id))
              .map(it => ({ ...cloneStorageRecord(it), binnedAt: it.binnedAt || nowIso, binSourceKey: 'mj_braindump' }))
          : [];
        setLocalData(BIN_KEY, nextBin);
        if (Array.isArray(incomingBin)) isValid = true;
      } else {
        const existingBin = (getData(BIN_KEY) || []).slice();
        if (Array.isArray(incomingBin)) {
          const binMap = new Map();
          existingBin.forEach((item, idx) => {
            if (item && item.id) binMap.set(item.id, idx);
          });
          incomingBin.forEach(inItem => {
            if (!inItem || !inItem.id || liveNoteIds.has(inItem.id)) return;
            const norm = { ...cloneStorageRecord(inItem), binnedAt: inItem.binnedAt || nowIso, binSourceKey: 'mj_braindump' };
            if (binMap.has(inItem.id)) {
              const exIdx = binMap.get(inItem.id);
              const exItem = existingBin[exIdx];
              const inTime = Date.parse(inItem.binnedAt || inItem.updatedAt || inItem.createdAt || '') || 0;
              const exTime = Date.parse(exItem.binnedAt || exItem.updatedAt || exItem.createdAt || '') || 0;
              if (inTime >= exTime) existingBin[exIdx] = norm;
            } else {
              binMap.set(inItem.id, existingBin.length);
              existingBin.push(norm);
            }
          });
          setLocalData(BIN_KEY, existingBin.filter(it => it && it.id && !liveNoteIds.has(it.id)));
          isValid = true;
        } else if (existingBin.some(it => it && it.id && liveNoteIds.has(it.id))) {
          setLocalData(BIN_KEY, existingBin.filter(it => it && it.id && !liveNoteIds.has(it.id)));
        }
      }

      applySafeBackupSettings(settings, parsed);

      return isValid;
    } catch (e) {
      console.error("Error importing data:", e);
      return false;
    }
  }

  function isAppStorageKey(key) {
    if (!key) return false;
    return APP_STORAGE_PREFIXES.some(prefix => key.indexOf(prefix) === 0);
  }

  function listLocalStorageKeys() {
    const keys = [];
    try {
      const total = localStorage.length || 0;
      for (let i = 0; i < total; i++) {
        const key = localStorage.key(i);
        if (key) keys.push(key);
      }
    } catch (e) {}
    return keys;
  }

  function removeAppLocalStorageKeys() {
    listLocalStorageKeys().filter(isAppStorageKey).forEach(key => {
      try { localStorage.removeItem(key); } catch (e) {}
    });
  }

  function resetMemoryCache() {
    presentKeys.clear();
    dirtyBeforeReady.clear();
    Object.keys(cache).forEach(key => {
      delete cache[key];
    });
    LOCAL_COLLECTION_KEYS.forEach(key => {
      cache[key] = [];
      versions[key] = '[]';
      delete reads[key];
    });
    if (window.Journal && window.Journal.discardDraft) window.Journal.discardDraft();
    if (window.Calendar && window.Calendar.discardEventDraft) window.Calendar.discardEventDraft();
    if (window.Progress && window.Progress.discardHabitDraft) window.Progress.discardHabitDraft();
    if (window.Tasks && window.Tasks.discardTaskEdit) window.Tasks.discardTaskEdit();
    if (window.Goals && window.Goals.discardGoalEdit) window.Goals.discardGoalEdit();
    if (window.QuickCapture && window.QuickCapture.discardSheetDrafts) window.QuickCapture.discardSheetDrafts();
  }

  function listObjectStoreNames(db) {
    const names = [];
    const list = db && db.objectStoreNames;
    if (!list || typeof list.length !== 'number') return names;
    for (let i = 0; i < list.length; i++) {
      const name = typeof list.item === 'function' ? list.item(i) : list[i];
      if (name) names.push(name);
    }
    return names;
  }

  // Resolves true only when the transaction completed, so a caller can tell a real
  // wipe from one that errored or was aborted.
  function clearIndexedDbStores(db) {
    return new Promise(resolve => {
      if (!db) {
        resolve(true);
        return;
      }
      const names = listObjectStoreNames(db);
      if (!names.length) {
        resolve(true);
        return;
      }
      try {
        const tx = db.transaction(names, 'readwrite');
        names.forEach(name => {
          tx.objectStore(name).clear();
        });
        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          resolve(ok === true);
        };
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch (e) {
        console.warn('Error clearing IndexedDB');
        resolve(false);
      }
    });
  }

  // Settings must wait for a committed reset. Logout cleanup is best-effort.
  async function resetLocalData() {
    await readyPromise;
    const removed = new Map();
    function clearMirror() {
      const keys = Object.keys(localStorage).filter(key => isAppStorageKey(key) || key === 'starterSeeded');
      for (const key of keys) {
        removed.set(key, localStorage.getItem(key));
        localStorage.removeItem(key);
      }
    }

    try {
      if (dbInstance) {
        const stores = ['collections', 'settings', 'snapshots', 'meta'];
        await new Promise((resolve, reject) => {
          const tx = dbInstance.transaction(stores, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          try {
            const requests = stores.map(name => tx.objectStore(name).clear());
            // A mirror failure must still be able to abort the transaction.
            requests[requests.length - 1].onsuccess = () => {
              try { clearMirror(); } catch (err) { tx.abort(); }
            };
          } catch (err) {
            tx.abort();
          }
        });
      } else if ('indexedDB' in window) {
        throw new Error('Local database unavailable');
      } else {
        clearMirror();
      }
    } catch (err) {
      // Web Storage is outside the IndexedDB transaction. Restore only missing keys.
      for (const [key, value] of removed) {
        if (value !== null && localStorage.getItem(key) === null) localStorage.setItem(key, value);
      }
      throw err;
    }
    resetMemoryCache();
    publish('*');
    emitDataChanged('*', 'wipe');
  }

  // Resolves true only when the device really is clear: the IndexedDB stores were
  // emptied and no app keys are left behind.
  async function wipeDeviceData() {
    resetMemoryCache();
    removeAppLocalStorageKeys();
    try {
      if (!isDbReady) await readyPromise;
    } catch (e) {}
    if (!dbInstance) {
      try { dbInstance = await openDB(); } catch (e) {}
    }
    const idbCleared = await clearIndexedDbStores(dbInstance);
    resetMemoryCache();
    removeAppLocalStorageKeys();
    let leftovers = [];
    try {
      leftovers = Object.keys(localStorage).filter(key => isAppStorageKey(key));
    } catch (e) {
      leftovers = [];
    }
    emitDataChanged('*', 'wipe');
    return idbCleared === true && leftovers.length === 0;
  }

  async function clearDatabase() {
    await wipeDeviceData();
  }

  /**
   * A habit day counts as logged whether it was recorded in entries or in history.
   * Imported and older records keep their completions in history, so everything
   * that shows or undoes a habit day has to read the same rule: the streak, the
   * grid cells, today's state, and the toggle that clears a day.
   */
  function isHabitDayLogged(habitOrEntries, dateKey) {
    if (!habitOrEntries || typeof habitOrEntries !== 'object' || !dateKey) return false;
    const isHabitObj = ('entries' in habitOrEntries) || ('history' in habitOrEntries);
    if (!isHabitObj) return Boolean(habitOrEntries[dateKey]);
    const entries = habitOrEntries.entries || {};
    const history = habitOrEntries.history || {};
    return Boolean(entries[dateKey] || history[dateKey]);
  }

  function calculateHabitStreak(habitOrEntries, referenceDate) {
    if (!habitOrEntries || typeof habitOrEntries !== 'object') return 0;
    const isLogged = dateKey => isHabitDayLogged(habitOrEntries, dateKey);
    const d = referenceDate instanceof Date ? new Date(referenceDate.getTime()) : new Date();
    if (!isLogged(getLocalDateStr(d))) {
      d.setDate(d.getDate() - 1);
    }
    let streak = 0;
    while (isLogged(getLocalDateStr(d))) {
      streak++;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  // Auto-run init immediately
  init();

  return {
    init,
    ready: () => readyPromise,
    pendingWrite: () => batch && batch.committed,
    isQuotaError,
    writeState: () => ({
      failing: Boolean(writeFailure),
      quota: Boolean(writeFailure && writeFailure.quota),
      count: writeFailureCount
    }),
    isReady: () => isDbReady,
    isPersisted,
    requestPersistence,
    getStorageInfo,
    hasData: key => presentKeys.has(key),
    getData,
    setData,
    setLocalData,
    replaceLocal,
    addItem,
    updateItem,
    deleteItem,
    moveToBin,
    listBin,
    restoreFromBin,
    deleteFromBinForever,
    emptyBin,
    BIN_KEY,
    getItem,
    generateId,
    exportAll,
    supportsBackupVersion,
    commitRestore,
    importAll,
    getAllItems,
    recordTombstone,
    getTombstones,
    clearTombstone,
    saveSnapshot,
    listSnapshots,
    restoreSnapshot,
    deleteSnapshot,
    clearDatabase,
    wipeDeviceData,
    resetLocalData,
    formatLocalDate,
    getLocalDateStr,
    parseLocalDate,
    calculateHabitStreak,
    isHabitDayLogged,
    BACKUP_SETTINGS_ALLOWLIST,
    BACKUP_SETTINGS_DENYLIST,
    isBackupDeniedKey,
    isBackupSettingAllowed,
    collectSafeBackupSettings,
    sanitizeBackupSettings,
    applySafeBackupSettings
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ...(typeof window !== 'undefined' ? window.MJStorage : {}),
    formatLocalDate,
    getLocalDateStr,
    parseLocalDate,
    calculateHabitStreak: typeof window !== 'undefined' && window.MJStorage ? window.MJStorage.calculateHabitStreak : undefined
  };
}
