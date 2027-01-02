/* ============================================
 * Backup, Export & Import Module — My Journey
 * Supports Markdown, JSON, and CSV exports,
 * plus a reliable, non-destructive restore and backup flow.
 * Zero lock-in: users own and can export all data.
 * ============================================ */

window.Backup = (function() {
  function t(key, fallback, params) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key, params);
      if (val && val !== key) return val;
    }
    if (typeof fallback === 'string') {
      if (params && typeof params === 'object') {
        return fallback.replace(/\{(\w+)\}/g, (m, k) => (k in params ? params[k] : m));
      }
      return fallback;
    }
    return key;
  }

  const KEYS = ['mj_braindump', 'mj_goals', 'mj_tasks', 'mj_events', 'mj_journal', 'mj_habits', 'mj_folders', 'mj_courses'];
  const BIN_KEY = 'mj_braindump_bin';
  const FALLBACK_SETTINGS_KEYS = Object.freeze([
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
  const FALLBACK_DENIED_SET = new Set([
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
  const SETTINGS_KEYS = (typeof window !== 'undefined' && window.MJStorage && window.MJStorage.BACKUP_SETTINGS_ALLOWLIST)
    ? window.MJStorage.BACKUP_SETTINGS_ALLOWLIST
    : FALLBACK_SETTINGS_KEYS;
  const SNAPSHOT_KEY = 'mj_pre_restore_snapshot';

  function isBackupDeniedKey(key) {
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.isBackupDeniedKey === 'function') {
      return window.MJStorage.isBackupDeniedKey(key);
    }
    if (!key || typeof key !== 'string') return true;
    if (FALLBACK_DENIED_SET.has(key) || key.startsWith('app_pin_') || key.startsWith('sb-')) return true;
    return /(?:^|_)(?:pin|salt|lockout|secret|token|password|credential|api_?key)(?:$|_)/i.test(key);
  }

  // A settings value can be a JSON object that carries a credential (a plugin
  // config with an API key, for instance). Nothing secret travels in a backup,
  // so those fields are removed before the value is written out.
  const SECRET_FIELD = /(api_?key|^key$|token|secret|password|credential)/i;

  function stripSecretsDeep(value) {
    if (Array.isArray(value)) return value.map(stripSecretsDeep);
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).forEach((k) => {
        if (SECRET_FIELD.test(k)) return;
        out[k] = stripSecretsDeep(value[k]);
      });
      return out;
    }
    return value;
  }

  function stripSecretsFromSetting(raw) {
    if (typeof raw !== 'string') return raw;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return raw;
    try {
      return JSON.stringify(stripSecretsDeep(JSON.parse(trimmed)));
    } catch (err) {
      return raw;
    }
  }

  function collectAllowedSettings() {
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.collectSafeBackupSettings === 'function') {
      return window.MJStorage.collectSafeBackupSettings(localStorage);
    }
    const collected = {};
    SETTINGS_KEYS.forEach(sKey => {
      if (isBackupDeniedKey(sKey)) return;
      const val = localStorage.getItem(sKey);
      if (val !== null && val !== undefined) collected[sKey] = stripSecretsFromSetting(val);
    });
    return collected;
  }

  function applyAllowedSettings(nestedSettings, topLevelObj) {
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.applySafeBackupSettings === 'function') {
      return window.MJStorage.applySafeBackupSettings(nestedSettings, topLevelObj);
    }
    // Two passes: prepare every value before writing any of them. A value that
    // cannot be serialised used to throw halfway and leave the settings partly
    // restored, which is worse than restoring none of them.
    const prepared = {};
    SETTINGS_KEYS.forEach(sKey => {
      if (isBackupDeniedKey(sKey)) return;
      const hasNested = nestedSettings && Object.prototype.hasOwnProperty.call(nestedSettings, sKey);
      const hasTop = topLevelObj && Object.prototype.hasOwnProperty.call(topLevelObj, sKey);
      const val = hasNested ? nestedSettings[sKey] : (hasTop ? topLevelObj[sKey] : undefined);
      if (val === undefined || val === null) return;
      try {
        prepared[sKey] = typeof val === 'object' ? JSON.stringify(val) : String(val);
      } catch (err) {
        // A value we cannot serialise is left out rather than aborting the rest.
      }
    });
    const applied = {};
    Object.keys(prepared).forEach(sKey => {
      try {
        localStorage.setItem(sKey, prepared[sKey]);
        applied[sKey] = prepared[sKey];
      } catch (err) {
        // A quota failure skips this key only; the others still apply.
      }
    });
    return applied;
  }

  // ----------------------------------------------------
  // Utility Helpers
  // ----------------------------------------------------
  function getLocalDateStr(d = new Date()) {
    if (typeof window !== 'undefined' && typeof window.getLocalDateStr === 'function') {
      return window.getLocalDateStr(d);
    }
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.getLocalDateStr === 'function') {
      return window.MJStorage.getLocalDateStr(d);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.getLocalDateStr === 'function') {
      return globalThis.getLocalDateStr(d);
    }
    const date = (d instanceof Date) ? d : (d ? new Date(d) : new Date());
    if (isNaN(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getTodayDateStr() {
    return getLocalDateStr();
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const len = bytes.byteLength;
    const chunk = 8192;
    for (let i = 0; i < len; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function sanitizeFilename(str, fallback = 'untitled') {
    if (!str) return fallback;
    const clean = str
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 50);
    return clean || fallback;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function decodeHtmlEntities(str) {
    if (!str) return '';
    return str
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ');
  }

  function htmlToMarkdown(html) {
    if (!html) return '';
    let md = html;

    md = md.replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (m, code) => '```\n' + decodeHtmlEntities(code).trim() + '\n```\n\n');
    md = md.replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`');
    md = md.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, quote) => '> ' + quote.trim().replace(/\n/g, '\n> ') + '\n\n');
    md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, '# $1\n\n');
    md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, '## $1\n\n');
    md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, '### $1\n\n');
    md = md.replace(/<strong[^>]*>(.*?)<\/strong>/gi, '**$1**');
    md = md.replace(/<b[^>]*>(.*?)<\/b>/gi, '**$1**');
    md = md.replace(/<em[^>]*>(.*?)<\/em>/gi, '*$1*');
    md = md.replace(/<i[^>]*>(.*?)<\/i>/gi, '*$1*');
    md = md.replace(/<u[^>]*>(.*?)<\/u>/gi, '_$1_');
    md = md.replace(/<s[^>]*>(.*?)<\/s>/gi, '~~$1~~');
    md = md.replace(/<strike[^>]*>(.*?)<\/strike>/gi, '~~$1~~');
    md = md.replace(/<a\s+[^>]*href=["']([^"']*)["'][^>]*>(.*?)<\/a>/gi, '[$2]($1)');
    md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, '- $1\n');
    md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, '$1\n\n');
    md = md.replace(/<br\s*[\/]?>/gi, '\n');
    md = md.replace(/<[^>]+>/g, '');

    md = decodeHtmlEntities(md);
    return md.replace(/\n{3,}/g, '\n\n').trim();
  }

  function parseFrontmatter(text) {
    const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
    const match = text.match(frontmatterRegex);
    if (!match) {
      return { data: {}, body: text.trim() };
    }

    const rawYaml = match[1];
    const body = match[2].trim();
    const data = {};

    const lines = rawYaml.split(/\r?\n/);
    let currentKey = null;

    for (let line of lines) {
      line = line.trim();
      if (!line || line.startsWith('#')) continue;

      if (line.startsWith('- ') && currentKey && Array.isArray(data[currentKey])) {
        data[currentKey].push(line.slice(2).trim());
        continue;
      }

      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        const key = line.slice(0, colonIdx).trim();
        let val = line.slice(colonIdx + 1).trim();
        currentKey = key;

        if (!val) {
          data[key] = [];
        } else if (val.startsWith('[') && val.endsWith(']')) {
          data[key] = val.slice(1, -1).split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
        } else if (val.toLowerCase() === 'true') {
          data[key] = true;
        } else if (val.toLowerCase() === 'false') {
          data[key] = false;
        } else if (!isNaN(val) && val !== '') {
          data[key] = Number(val);
        } else {
          data[key] = val.replace(/^['"]|['"]$/g, '');
        }
      }
    }

    return { data, body };
  }

  // ----------------------------------------------------
  // RFC 4180 CSV Engine
  // ----------------------------------------------------
  function escapeCSVCell(val) {
    if (val === null || val === undefined) return '';
    let str = String(val);
    if (/[",\n\r]/.test(str)) {
      str = '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function generateCSV(headers, rows) {
    const headerLine = headers.map(escapeCSVCell).join(',');
    const rowLines = rows.map(row => headers.map(h => escapeCSVCell(row[h])).join(','));
    // UTF-8 BOM ensures immediate compatibility with Excel and spreadsheet tools
    return '\uFEFF' + [headerLine, ...rowLines].join('\r\n');
  }

  function parseCSV(text) {
    const p = text.startsWith('\uFEFF') ? text.slice(1) : text;
    const rows = [];
    let currentRow = [];
    let currentCell = '';
    let insideQuotes = false;

    for (let i = 0; i < p.length; i++) {
      const char = p[i];
      const nextChar = p[i + 1];

      if (insideQuotes) {
        if (char === '"') {
          if (nextChar === '"') {
            currentCell += '"';
            i++;
          } else {
            insideQuotes = false;
          }
        } else {
          currentCell += char;
        }
      } else {
        if (char === '"') {
          insideQuotes = true;
        } else if (char === ',') {
          currentRow.push(currentCell.trim());
          currentCell = '';
        } else if (char === '\r' && nextChar === '\n') {
          currentRow.push(currentCell.trim());
          rows.push(currentRow);
          currentRow = [];
          currentCell = '';
          i++;
        } else if (char === '\n') {
          currentRow.push(currentCell.trim());
          rows.push(currentRow);
          currentRow = [];
          currentCell = '';
        } else {
          currentCell += char;
        }
      }
    }
    if (currentCell.length > 0 || currentRow.length > 0) {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
    }
    return rows.filter(r => r.some(c => c.length > 0));
  }

  // ----------------------------------------------------
  // JSON Backup Exporters
  // ----------------------------------------------------
  function writeLocalBin(list) {
    if (window.MJStorage && typeof window.MJStorage.setLocalData === 'function') {
      window.MJStorage.setLocalData(BIN_KEY, list);
    } else if (window.MJStorage && typeof window.MJStorage.setData === 'function') {
      window.MJStorage.setData(BIN_KEY, list);
    }
  }

  function sanitizeBinList(binList, notes) {
    const liveNotes = notes || (window.MJStorage && window.MJStorage.getData('mj_braindump')) || [];
    const liveIds = new Set(liveNotes.filter(n => n && n.id != null).map(n => String(n.id)));
    const deduped = new Map();
    (Array.isArray(binList) ? binList : []).forEach(item => {
      if (!item || typeof item !== 'object' || item.id == null) return;
      const idStr = String(item.id);
      if (liveIds.has(idStr)) return;
      deduped.set(idStr, { ...item });
    });
    return Array.from(deduped.values());
  }

  function readIncomingList(parsedObj, sourceData, key) {
    const rawIncoming = (parsedObj.data && parsedObj.data[key] !== undefined)
      ? parsedObj.data[key]
      : (parsedObj[key] !== undefined ? parsedObj[key] : (sourceData ? sourceData[key] : undefined));
    return Array.isArray(rawIncoming) ? rawIncoming : null;
  }

  function getBackupData() {
    // Never build a backup out of a workspace we cannot read. An unreadable
    // store used to export as empty collections, which produced a valid file
    // with no notes in it and a user who believed they were backed up.
    if (!window.MJStorage || typeof window.MJStorage.getData !== 'function') {
      throw new Error(t('backup.storage_unavailable', 'Your workspace is still loading. Try the backup again in a moment.'));
    }
    const data = {};
    for (const key of KEYS.concat([BIN_KEY])) {
      const value = window.MJStorage.getData(key);
      if (!Array.isArray(value)) {
        throw new Error(t('backup.storage_unavailable', 'Your workspace is still loading. Try the backup again in a moment.'));
      }
      data[key] = value;
    }

    const settings = collectAllowedSettings();

    const backupObject = {
      version: 2,
      appName: 'My Journey',
      exportedAt: new Date().toISOString(),
      stats: {
        braindump: (data.mj_braindump || []).length,
        bin: (data[BIN_KEY] || []).length,
        journal: (data.mj_journal || []).length,
        goals: (data.mj_goals || []).length,
        tasks: (data.mj_tasks || []).length,
        events: (data.mj_events || []).length,
        habits: (data.mj_habits || []).length,
        folders: (data.mj_folders || []).length,
        courses: (data.mj_courses || []).length
      },
      data: data,
      settings: settings
    };

    // Flatten keys for backward compatibility
    KEYS.forEach(key => {
      backupObject[key] = data[key];
    });
    backupObject[BIN_KEY] = data[BIN_KEY];
    SETTINGS_KEYS.forEach(sKey => {
      if (!isBackupDeniedKey(sKey) && settings[sKey] !== undefined) {
        backupObject[sKey] = settings[sKey];
      }
    });

    return backupObject;
  }

  function exportJSON() {
    let backupObj;
    try {
      backupObj = getBackupData();
    } catch (err) {
      if (window.App && window.App.showToast) window.App.showToast(err.message, 'error');
      return false;
    }
    const jsonStr = JSON.stringify(backupObj, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const filename = `my-journey-backup-${getTodayDateStr()}.json`;
    downloadBlob(blob, filename);

    localStorage.setItem('mj_last_export', new Date().toISOString());
    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.json_downloaded', 'Full JSON backup downloaded successfully'), 'success');
    }
  }

  // ----------------------------------------------------
  // Encrypted Personal Backup (Web Crypto API)
  // AES-256-GCM + PBKDF2 (SHA-256, 250,000 iterations)
  // ----------------------------------------------------
  async function exportEncrypted(password, hint = '') {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Web Crypto API is not supported in this browser environment.');
    }
    // A journal backup deserves better than six characters. Restores accept
    // shorter passwords so older files still open.
    if (!password || password.length < 8) {
      throw new Error(t('backup.password_too_short', 'Use a password of at least 8 characters for the encrypted backup.'));
    }

    const backupObj = getBackupData();
    const jsonStr = JSON.stringify(backupObj);

    const enc = new TextEncoder();
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));

    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveKey']
    );

    const key = await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt,
        iterations: 250000,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );

    const ciphertextBuffer = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      enc.encode(jsonStr)
    );

    const envelope = {
      format: 'my-journey-encrypted-backup',
      version: 1,
      appName: 'My Journey',
      encryptedAt: new Date().toISOString(),
      hint: hint ? hint.trim() : undefined,
      kdf: {
        algorithm: 'PBKDF2',
        hash: 'SHA-256',
        iterations: 250000,
        salt: bytesToBase64(salt)
      },
      cipher: {
        algorithm: 'AES-GCM',
        keyLength: 256,
        iv: bytesToBase64(iv)
      },
      ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer)),
      stats: backupObj.stats
    };

    const envelopeStr = JSON.stringify(envelope, null, 2);
    const blob = new Blob([envelopeStr], { type: 'application/json;charset=utf-8' });
    const filename = `my-journey-encrypted-backup-${getTodayDateStr()}.mjenc`;
    downloadBlob(blob, filename);

    localStorage.setItem('mj_last_export', new Date().toISOString());
    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.encrypted_downloaded', 'Encrypted backup (.mjenc) downloaded successfully'), 'success');
    }
  }

  async function decryptBackup(envelope, password) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Web Crypto API is not supported in this browser.');
    }
    if (!envelope || envelope.format !== 'my-journey-encrypted-backup') {
      throw new Error('Not a valid My Journey encrypted backup file.');
    }
    if (!envelope.ciphertext || !envelope.kdf || !envelope.kdf.salt || !envelope.cipher || !envelope.cipher.iv) {
      throw new Error('Corrupted encrypted backup file: missing cryptographic components.');
    }

    const salt = base64ToBytes(envelope.kdf.salt);
    const iv = base64ToBytes(envelope.cipher.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const iterations = envelope.kdf.iterations || 250000;

    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveKey']
    );

    const key = await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt,
        iterations: iterations,
        hash: envelope.kdf.hash || 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );

    let decryptedBuffer;
    try {
      decryptedBuffer = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv },
        key,
        ciphertext
      );
    } catch (err) {
      throw new Error('Incorrect password or corrupted backup file.');
    }

    const decStr = new TextDecoder().decode(decryptedBuffer);
    return JSON.parse(decStr);
  }

  // ----------------------------------------------------
  // CSV Exporters
  // ----------------------------------------------------
  function exportTasksCSV() {
    const tasks = (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [];
    const headers = [
      'id',
      'title',
      'description',
      'status',
      'priority',
      'dueDate',
      'category',
      'createdAt',
      'updatedAt'
    ];
    const rows = tasks.map(t => ({
      id: t.id || '',
      title: t.title || '',
      description: t.description || '',
      status: t.status || 'todo',
      priority: t.priority || 'medium',
      dueDate: t.dueDate || '',
      category: t.category || '',
      createdAt: t.createdAt || '',
      updatedAt: t.updatedAt || ''
    }));

    const csvContent = generateCSV(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `my-journey-tasks-${getTodayDateStr()}.csv`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.tasks_exported_csv', 'Exported {count} tasks to CSV', { count: tasks.length }), 'success');
    }
  }

  function exportGoalsCSV() {
    const goals = (window.MJStorage && window.MJStorage.getData('mj_goals')) || [];
    const headers = [
      'id',
      'title',
      'category',
      'deadline',
      'status',
      'progressPercent',
      'milestonesTotal',
      'milestonesCompleted',
      'description',
      'createdAt'
    ];
    const rows = goals.map(g => {
      const milestones = g.milestones || [];
      const completed = milestones.filter(m => m.completed).length;
      const progress = milestones.length > 0 ? Math.round((completed / milestones.length) * 100) : (g.progress || 0);

      return {
        id: g.id || '',
        title: g.title || '',
        category: g.category || '',
        deadline: g.deadline || '',
        status: g.status || 'active',
        progressPercent: progress,
        milestonesTotal: milestones.length,
        milestonesCompleted: completed,
        description: g.description || '',
        createdAt: g.createdAt || ''
      };
    });

    const csvContent = generateCSV(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `my-journey-goals-${getTodayDateStr()}.csv`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.goals_exported_csv', 'Exported {count} goals to CSV', { count: goals.length }), 'success');
    }
  }

  function habitsCSV(habits) {
    const today = new Date();
    const headers = [
      'id',
      'name',
      'color',
      'currentStreak',
      'totalCompletions',
      'completedDates',
      'createdAt'
    ];
    const rows = habits.map(h => {
      const entries = h.entries || {};
      const completedDates = Object.keys(entries).filter(d => entries[d]);
      const day = new Date(today);
      let currentStreak = 0;
      while (entries[getLocalDateStr(day)]) {
        currentStreak++;
        day.setDate(day.getDate() - 1);
      }
      return {
        id: h.id || '',
        name: h.name || '',
        color: h.color || '',
        currentStreak,
        totalCompletions: completedDates.length,
        completedDates: completedDates.join('; '),
        createdAt: h.createdAt || ''
      };
    });

    return generateCSV(headers, rows);
  }

  function exportHabitsCSV() {
    const habits = (window.MJStorage && window.MJStorage.getData('mj_habits')) || [];
    const csvContent = habitsCSV(habits);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `my-journey-habits-${getTodayDateStr()}.csv`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.habits_exported_csv', 'Exported {count} habits to CSV', { count: habits.length }), 'success');
    }
  }

  function csvDay(value) {
    const calendar = window.Calendar;
    if (calendar && calendar.getCalendarDateKey) return calendar.getCalendarDateKey(value) || value || '';
    return value || '';
  }

  function exportJournalCSV() {
    const entries = (window.MJStorage && window.MJStorage.getData('mj_journal')) || [];
    const journals = window.Journal && typeof window.Journal.orderEntries === 'function'
      ? window.Journal.orderEntries(entries) : entries;
    const headers = [
      'id',
      'date',
      'title',
      'mood',
      'tags',
      'wordCount',
      'characterCount',
      'createdAt',
      'content'
    ];
    const rows = journals.map(j => {
      const cleanContent = (j.content || '').replace(/\\n/g, '\n');
      const words = cleanContent.trim().split(/\s+/).filter(Boolean).length;
      return {
        id: j.id || '',
        date: csvDay(j.date),
        title: j.title || '',
        mood: j.mood || '',
        tags: Array.isArray(j.tags) ? j.tags.join('; ') : '',
        wordCount: words,
        characterCount: cleanContent.length,
        createdAt: j.createdAt || '',
        content: cleanContent
      };
    });

    const csvContent = generateCSV(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `my-journey-journal-index-${getTodayDateStr()}.csv`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.journal_exported_csv', 'Exported {count} journal entries to CSV', { count: journals.length }), 'success');
    }
  }

  function exportCalendarCSV() {
    const events = (window.MJStorage && window.MJStorage.getData('mj_events')) || [];
    const headers = ['id', 'title', 'date', 'type', 'color', 'notes', 'createdAt'];
    const rows = events.map(e => ({
      id: e.id || '',
      title: e.title || '',
      date: csvDay(e.date),
      type: e.type || 'event',
      color: e.color || '',
      notes: e.notes || '',
      createdAt: e.createdAt || ''
    }));

    const csvContent = generateCSV(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `my-journey-calendar-events-${getTodayDateStr()}.csv`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.events_exported_csv', 'Exported {count} calendar events to CSV', { count: events.length }), 'success');
    }
  }

  async function exportAllCSVZip() {
    if (!window.JSZip) {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('backup.zip_not_loaded', 'ZIP library not loaded yet'), 'error');
      }
      return;
    }

    const zip = new JSZip();

    // 1. Tasks
    const tasks = (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [];
    const taskHeaders = ['id', 'title', 'description', 'status', 'priority', 'dueDate', 'category', 'createdAt', 'updatedAt'];
    const taskRows = tasks.map(t => ({
      id: t.id || '',
      title: t.title || '',
      description: t.description || '',
      status: t.status || 'todo',
      priority: t.priority || 'medium',
      dueDate: t.dueDate || '',
      category: t.category || '',
      createdAt: t.createdAt || '',
      updatedAt: t.updatedAt || ''
    }));
    zip.file('Tasks.csv', generateCSV(taskHeaders, taskRows));

    // 2. Goals
    const goals = (window.MJStorage && window.MJStorage.getData('mj_goals')) || [];
    const goalHeaders = ['id', 'title', 'category', 'deadline', 'status', 'progressPercent', 'milestonesTotal', 'milestonesCompleted', 'description', 'createdAt'];
    const goalRows = goals.map(g => {
      const milestones = g.milestones || [];
      const completed = milestones.filter(m => m.completed).length;
      const progress = milestones.length > 0 ? Math.round((completed / milestones.length) * 100) : (g.progress || 0);
      return {
        id: g.id || '',
        title: g.title || '',
        category: g.category || '',
        deadline: g.deadline || '',
        status: g.status || 'active',
        progressPercent: progress,
        milestonesTotal: milestones.length,
        milestonesCompleted: completed,
        description: g.description || '',
        createdAt: g.createdAt || ''
      };
    });
    zip.file('Goals.csv', generateCSV(goalHeaders, goalRows));

    // 3. Habits
    const habits = (window.MJStorage && window.MJStorage.getData('mj_habits')) || [];
    zip.file('Habits.csv', habitsCSV(habits));

    // 4. Journal
    const journals = (window.MJStorage && window.MJStorage.getData('mj_journal')) || [];
    const journalHeaders = ['id', 'date', 'title', 'mood', 'tags', 'wordCount', 'characterCount', 'createdAt', 'content'];
    const journalRows = journals.map(j => {
      const cleanContent = (j.content || '').replace(/\\n/g, '\n');
      const words = cleanContent.trim().split(/\s+/).filter(Boolean).length;
      return {
        id: j.id || '',
        date: csvDay(j.date),
        title: j.title || '',
        mood: j.mood || '',
        tags: Array.isArray(j.tags) ? j.tags.join('; ') : '',
        wordCount: words,
        characterCount: cleanContent.length,
        createdAt: j.createdAt || '',
        content: cleanContent
      };
    });
    zip.file('Journal.csv', generateCSV(journalHeaders, journalRows));

    // 5. Calendar
    const events = (window.MJStorage && window.MJStorage.getData('mj_events')) || [];
    const eventHeaders = ['id', 'title', 'date', 'type', 'color', 'notes', 'createdAt'];
    const eventRows = events.map(e => ({
      id: e.id || '',
      title: e.title || '',
      date: csvDay(e.date),
      type: e.type || 'event',
      color: e.color || '',
      notes: e.notes || '',
      createdAt: e.createdAt || ''
    }));
    zip.file('Calendar_Events.csv', generateCSV(eventHeaders, eventRows));

    // 6. Brain Dump notes
    const noteHeaders = ['id', 'title', 'folder', 'pinned', 'archived', 'tags', 'createdAt', 'content'];
    const noteRows = exportableNotes()
      .map(b => ({
        id: b.id,
        title: b.title,
        folder: b.folder,
        pinned: Boolean(b.pinned),
        archived: Boolean(b.archived),
        tags: Array.isArray(b.tags) ? b.tags.join('; ') : '',
        createdAt: b.createdAt,
        content: (b.type === 'checklist' && Array.isArray(b.items))
          ? b.items.map(it => `- [${it.completed ? 'x' : ' '}] ${it.text || ''}`).join('\n')
          : htmlToMarkdown(b.text || '')
      }));
    zip.file('Notes.csv', generateCSV(noteHeaders, noteRows));

    // Readme
    zip.file('README.txt', 'My Journey - Spreadsheet Exports (CSV)\r\nExported on ' + new Date().toLocaleString() + '\r\nAll files are standard UTF-8 CSV with BOM for spreadsheet software compatibility.');

    const content = await zip.generateAsync({ type: 'blob' });
    downloadBlob(content, `my-journey-spreadsheets-${getTodayDateStr()}.zip`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.spreadsheets_downloaded', 'Spreadsheets archive downloaded'), 'success');
    }
  }

  // ----------------------------------------------------
  // Markdown Exporters
  // ----------------------------------------------------
  function exportableNotes() {
    const notes = (window.MJStorage && window.MJStorage.getData('mj_braindump')) || [];
    return notes.filter(b => b && !b.binnedAt && !b.deletedAt && !b.trashedAt && !b.deleted && !b.trashed);
  }

  function markdownFilename(folder, baseName) {
    let filename = `${baseName}.md`;
    for (let suffix = 2; folder.file(filename); suffix++) {
      filename = `${baseName}_${suffix}.md`;
    }
    return filename;
  }

  function exportUnifiedMarkdown() {
    const thoughts = exportableNotes();
    const journals = (window.MJStorage && window.MJStorage.getData('mj_journal')) || [];
    const goals = (window.MJStorage && window.MJStorage.getData('mj_goals')) || [];
    const tasks = (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [];

    const dateStr = getTodayDateStr();
    let md = `# My Journey Workspace Export\n\n`;
    md += `*Exported on ${new Date().toLocaleDateString()} at ${new Date().toLocaleTimeString()}*\n\n`;
    md += `## Table of Contents\n`;
    md += `- [Brain Dump & Notes](#brain-dump--notes-${thoughts.length})\n`;
    md += `- [Journal Entries](#journal-entries-${journals.length})\n`;
    md += `- [Goals](#goals-${goals.length})\n`;
    md += `- [Tasks](#tasks-${tasks.length})\n\n`;
    md += `---\n\n`;

    // 1. Brain Dump
    md += `## Brain Dump & Notes (${thoughts.length})\n\n`;
    if (thoughts.length === 0) {
      md += `*No notes recorded.*\n\n`;
    } else {
      thoughts.forEach((item, idx) => {
        const title = item.title ? item.title.trim() : `Note ${idx + 1}`;
        const created = item.createdAt ? new Date(item.createdAt).toLocaleDateString() : '';
        const folder = item.folder ? `Folder: ${item.folder}` : '';
        const tags = (item.tags && item.tags.length > 0) ? `Tags: ${item.tags.map(t => '#' + t).join(' ')}` : '';
        const meta = [created, folder, tags].filter(Boolean).join(' | ');

        md += `### ${title}\n`;
        if (meta) md += `*${meta}*\n\n`;
        if (item.type === 'checklist' && Array.isArray(item.items)) {
          const taskLines = item.items.map(it => `- [${it.completed ? 'x' : ' '}] ${it.text || ''}`).join('\n');
          md += `${taskLines}\n\n`;
        } else {
          md += `${htmlToMarkdown(item.text || '')}\n\n`;
        }
        md += `---\n\n`;
      });
    }

    // 2. Journal
    md += `## Journal Entries (${journals.length})\n\n`;
    if (journals.length === 0) {
      md += `*No journal entries recorded.*\n\n`;
    } else {
      journals.forEach(entry => {
        const title = entry.title ? entry.title.trim() : 'Journal Entry';
        const date = entry.date || '';
        const mood = entry.mood ? `Mood: ${entry.mood}` : '';
        const tags = (entry.tags && entry.tags.length > 0) ? `Tags: ${entry.tags.map(t => '#' + t).join(' ')}` : '';
        const meta = [date, mood, tags].filter(Boolean).join(' | ');

        md += `### ${date ? date + ' - ' : ''}${title}\n`;
        if (meta) md += `*${meta}*\n\n`;
        const content = (entry.content || '').replace(/\\n/g, '\n');
        md += `${content}\n\n`;
        md += `---\n\n`;
      });
    }

    // 3. Goals
    md += `## Goals (${goals.length})\n\n`;
    if (goals.length === 0) {
      md += `*No goals recorded.*\n\n`;
    } else {
      goals.forEach(goal => {
        md += `### ${goal.title || 'Untitled Goal'} [Status: ${goal.status || 'active'}]\n`;
        if (goal.description) md += `${goal.description}\n\n`;
        if (goal.deadline) md += `*Deadline: ${goal.deadline}*\n\n`;
        if (goal.milestones && goal.milestones.length > 0) {
          md += `Milestones:\n`;
          goal.milestones.forEach(m => {
            md += `- [${m.completed ? 'x' : ' '}] ${m.text}\n`;
          });
          md += `\n`;
        }
        md += `---\n\n`;
      });
    }

    // 4. Tasks
    md += `## Tasks (${tasks.length})\n\n`;
    if (tasks.length === 0) {
      md += `*No tasks recorded.*\n\n`;
    } else {
      tasks.forEach(t => {
        const check = t.status === 'done' ? 'x' : ' ';
        const priority = t.priority ? ` [Priority: ${t.priority}]` : '';
        const due = t.dueDate ? ` (Due: ${t.dueDate})` : '';
        const cat = t.category ? ` #${t.category}` : '';
        md += `- [${check}] ${t.title}${priority}${due}${cat}\n`;
        if (t.description) md += `  ${t.description.replace(/\n/g, '\n  ')}\n`;
      });
      md += `\n`;
    }

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    downloadBlob(blob, `my-journey-workspace-${dateStr}.md`);

    localStorage.setItem('mj_last_export', new Date().toISOString());
    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.md_exported', 'Markdown document exported successfully'), 'success');
    }
  }

  async function exportMarkdownVaultZip() {
    if (!window.JSZip) {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('backup.zip_not_loaded', 'ZIP library not loaded yet'), 'error');
      }
      return;
    }

    const zip = new JSZip();

    // Notes Folder
    const notesFolder = zip.folder('Notes');
    const thoughts = exportableNotes();
    thoughts.forEach((b, idx) => {
      const date = b.createdAt ? b.createdAt.split('T')[0] : getTodayDateStr();
      const safeTitle = sanitizeFilename(b.title, `note_${idx + 1}`);
      const filename = markdownFilename(notesFolder, `${date}_${safeTitle}`);

      const tagsList = (b.tags || []).map(t => `  - ${t}`).join('\n');
      const frontmatter = [
        '---',
        `id: "${b.id || ''}"`,
        `title: "${(b.title || 'Thought').replace(/"/g, '\\"')}"`,
        `date: "${date}"`,
        b.folder ? `folder: "${b.folder.replace(/"/g, '\\"')}"` : null,
        `pinned: ${Boolean(b.pinned)}`,
        `archived: ${Boolean(b.archived)}`,
        b.tags && b.tags.length > 0 ? `tags:\n${tagsList}` : 'tags: []',
        '---',
        ''
      ].filter(line => line !== null).join('\n');

      const noteContent = (b.type === 'checklist' && Array.isArray(b.items))
        ? b.items.map(it => `- [${it.completed ? 'x' : ' '}] ${it.text || ''}`).join('\n')
        : htmlToMarkdown(b.text || '');
      const body = `# ${b.title || 'Thought'}\n\n${noteContent}\n`;
      notesFolder.file(filename, frontmatter + body);
    });

    // Journal Folder
    const journalFolder = zip.folder('Journal');
    const journals = (window.MJStorage && window.MJStorage.getData('mj_journal')) || [];
    journals.forEach((j, idx) => {
      const date = j.date || '';
      const safeTitle = sanitizeFilename(j.title, `entry_${idx + 1}`);
      const baseName = date ? `${date}_${safeTitle}` : safeTitle;
      const filename = markdownFilename(journalFolder, baseName);

      const tagsList = (j.tags || []).map(t => `  - ${t}`).join('\n');
      const cleanContent = (j.content || '').replace(/\\n/g, '\n');
      const wordCount = cleanContent.trim().split(/\s+/).filter(Boolean).length;

      const frontmatter = [
        '---',
        `id: "${j.id || ''}"`,
        `title: "${(j.title || 'Journal Entry').replace(/"/g, '\\"')}"`,
        `date: "${date}"`,
        `mood: "${j.mood || 'okay'}"`,
        `word_count: ${wordCount}`,
        j.tags && j.tags.length > 0 ? `tags:\n${tagsList}` : 'tags: []',
        '---',
        ''
      ].join('\n');

      const body = `# ${j.title || 'Journal Entry'}\n\n${cleanContent}\n`;
      journalFolder.file(filename, frontmatter + body);
    });

    // Goals Folder
    const goalsFolder = zip.folder('Goals');
    const goals = (window.MJStorage && window.MJStorage.getData('mj_goals')) || [];
    goals.forEach((g, idx) => {
      const safeTitle = sanitizeFilename(g.title, `goal_${idx + 1}`);
      const filename = markdownFilename(goalsFolder, safeTitle);

      const milestones = g.milestones || [];
      const completedCount = milestones.filter(m => m.completed).length;
      const progress = milestones.length > 0 ? Math.round((completedCount / milestones.length) * 100) : (g.progress || 0);

      const frontmatter = [
        '---',
        `id: "${g.id || ''}"`,
        `title: "${(g.title || 'Goal').replace(/"/g, '\\"')}"`,
        `status: "${g.status || 'active'}"`,
        g.deadline ? `deadline: "${g.deadline}"` : null,
        g.category ? `category: "${g.category.replace(/"/g, '\\"')}"` : null,
        `progress: "${progress}%"`,
        '---',
        ''
      ].filter(line => line !== null).join('\n');

      let body = `# ${g.title || 'Goal'}\n\n`;
      if (g.description) body += `${g.description}\n\n`;
      if (milestones.length > 0) {
        body += `## Milestones\n\n`;
        milestones.forEach(m => {
          body += `- [${m.completed ? 'x' : ' '}] ${m.text}\n`;
        });
        body += '\n';
      }
      goalsFolder.file(filename, frontmatter + body);
    });

    // Tasks Markdown Checklist
    const tasks = (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [];
    let tasksMd = `# Tasks & Checklists\n\n`;
    tasksMd += `*Generated on ${new Date().toLocaleDateString()}*\n\n`;

    const pendingTasks = tasks.filter(t => t.status !== 'done');
    const doneTasks = tasks.filter(t => t.status === 'done');

    tasksMd += `## Active Tasks (${pendingTasks.length})\n\n`;
    if (pendingTasks.length === 0) {
      tasksMd += `*No active tasks.*\n\n`;
    } else {
      pendingTasks.forEach(t => {
        const priority = t.priority ? ` [Priority: ${t.priority}]` : '';
        const due = t.dueDate ? ` (Due: ${t.dueDate})` : '';
        const cat = t.category ? ` #${t.category}` : '';
        tasksMd += `- [ ] ${t.title}${priority}${due}${cat}\n`;
        if (t.description) tasksMd += `  ${t.description.replace(/\n/g, '\n  ')}\n`;
      });
      tasksMd += '\n';
    }

    tasksMd += `## Completed Tasks (${doneTasks.length})\n\n`;
    if (doneTasks.length === 0) {
      tasksMd += `*No completed tasks.*\n\n`;
    } else {
      doneTasks.forEach(t => {
        tasksMd += `- [x] ${t.title}\n`;
      });
      tasksMd += '\n';
    }
    zip.file('Tasks.md', tasksMd);

    // Vault Readme
    const readme = `# My Journey Markdown Vault\n\nThis vault contains all your personal notes, journals, goals, and tasks in standard GitHub-flavored Markdown with YAML frontmatter.\n\n## How to Open\n- **Obsidian**: Open Obsidian -> "Open folder as vault" -> select this unzipped folder.\n- **Logseq**: Open Logseq -> "Open directory" -> select this unzipped folder.\n- **VS Code / Cursor**: Open folder to browse notes with Markdown extensions.\n- **Notion / Bear**: Import files or folders directly into your workspace.\n\nExported on ${new Date().toLocaleString()}.\n`;
    zip.file('README.md', readme);

    const content = await zip.generateAsync({ type: 'blob' });
    downloadBlob(content, `my-journey-vault-${getTodayDateStr()}.zip`);

    localStorage.setItem('mj_last_export', new Date().toISOString());
    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.obsidian_downloaded', 'Obsidian/Logseq Markdown vault downloaded'), 'success');
    }
  }

  function exportSingleNoteMarkdown(id) {
    const item = window.MJStorage && window.MJStorage.getItem('mj_braindump', id);
    if (!item) return;

    const date = item.createdAt ? item.createdAt.split('T')[0] : getTodayDateStr();
    const safeTitle = sanitizeFilename(item.title, 'note');
    const tagsList = (item.tags || []).map(t => `  - ${t}`).join('\n');

    const frontmatter = [
      '---',
      `id: "${item.id || ''}"`,
      `title: "${(item.title || 'Note').replace(/"/g, '\\"')}"`,
      `date: "${date}"`,
      item.folder ? `folder: "${item.folder.replace(/"/g, '\\"')}"` : null,
      item.tags && item.tags.length > 0 ? `tags:\n${tagsList}` : 'tags: []',
      '---',
      ''
    ].filter(Boolean).join('\n');

    const noteContent = (item.type === 'checklist' && Array.isArray(item.items))
      ? item.items.map(it => `- [${it.completed ? 'x' : ' '}] ${it.text || ''}`).join('\n')
      : htmlToMarkdown(item.text || '');
    const body = `# ${item.title || 'Note'}\n\n${noteContent}\n`;
    const blob = new Blob([frontmatter + body], { type: 'text/markdown;charset=utf-8' });
    downloadBlob(blob, `${date}_${safeTitle}.md`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.note_exported_md', 'Note exported as Markdown'), 'success');
    }
  }

  function exportSingleJournalMarkdown(id) {
    const item = window.MJStorage && window.MJStorage.getItem('mj_journal', id);
    if (!item) return;

    const date = item.date || '';
    const safeTitle = sanitizeFilename(item.title, 'journal_entry');
    const tagsList = (item.tags || []).map(t => `  - ${t}`).join('\n');
    const cleanContent = (item.content || '').replace(/\\n/g, '\n');
    const words = cleanContent.trim().split(/\s+/).filter(Boolean).length;

    const frontmatter = [
      '---',
      `id: "${item.id || ''}"`,
      `title: "${(item.title || 'Journal Entry').replace(/"/g, '\\"')}"`,
      `date: "${date}"`,
      `mood: "${item.mood || 'okay'}"`,
      `word_count: ${words}`,
      item.tags && item.tags.length > 0 ? `tags:\n${tagsList}` : 'tags: []',
      '---',
      ''
    ].join('\n');

    const body = `# ${item.title || 'Journal Entry'}\n\n${cleanContent}\n`;
    const blob = new Blob([frontmatter + body], { type: 'text/markdown;charset=utf-8' });
    downloadBlob(blob, `${date ? date + '_' : ''}${safeTitle}.md`);

    if (window.App && window.App.showToast) {
      window.App.showToast(t('backup.journal_exported_md', 'Journal entry exported as Markdown'), 'success');
    }
  }

  // ----------------------------------------------------
  // Inspection & Smart Restore Flow
  // ----------------------------------------------------
  function createSafetySnapshot(committed = false) {
    try {
      // A snapshot taken from an unreadable store would record empty collections,
      // and undoing a restore would then wipe the workspace it was meant to save.
      if (!window.MJStorage || typeof window.MJStorage.getData !== 'function') return false;
      const snapshot = {
        timestamp: new Date().toISOString(),
        keys: {}
      };
      for (const key of KEYS.concat([BIN_KEY])) {
        const value = window.MJStorage.getData(key);
        if (!Array.isArray(value)) return false;
        snapshot.keys[key] = value;
      }
      const safeSettings = collectAllowedSettings();
      Object.keys(safeSettings).forEach(sKey => {
        snapshot.keys[sKey] = safeSettings[sKey];
      });
      try {
        localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
      } catch (err) {
        // Undo Last Restore reads only this copy. A failed write must not leave the
        // previous restore's snapshot behind: that would revert the workspace to an
        // older state while the banner still calls it the last restore. The
        // IndexedDB snapshot below is kept for the record, but no undo is offered.
        try {
          localStorage.removeItem(SNAPSHOT_KEY);
        } catch (removeErr) {
          // Nothing more can be done here.
        }
      }
      if (!committed && window.MJStorage && window.MJStorage.saveSnapshot) {
        window.MJStorage.saveSnapshot('Pre-restore safety snapshot').catch(() => {});
      }
      return true;
    } catch (e) {
      console.warn('Could not create safety snapshot:', e);
      return false;
    }
  }

  function getSafetySnapshot() {
    try {
      const raw = localStorage.getItem(SNAPSHOT_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function restoreUniqueId() {
    if (window.MJStorage && typeof window.MJStorage.generateId === 'function') {
      return window.MJStorage.generateId();
    }
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function stampRestoredItems(items, nowIso) {
    if (!Array.isArray(items)) return [];
    const stamp = nowIso || new Date().toISOString();
    // Two restored records cannot share an id: every later lookup returns the first
    // one and deleting either removes both. A duplicate gets a fresh id so both
    // survive, which is the only way to keep everything the backup carried.
    const seen = new Set();
    return items.map(item => {
      if (!item || typeof item !== 'object') return item;
      const next = { ...item, updatedAt: stamp };
      if (next.id) {
        if (seen.has(next.id)) next.id = restoreUniqueId();
        seen.add(next.id);
      }
      return next;
    });
  }

  function restoreSafetySnapshot() {
    const snapshot = getSafetySnapshot();
    if (!snapshot || !snapshot.keys) return false;
    if (window.Journal && window.Journal.discardDraft) window.Journal.discardDraft();
    if (window.Calendar && window.Calendar.discardEventDraft) window.Calendar.discardEventDraft();
    if (window.Progress && window.Progress.discardHabitDraft) window.Progress.discardHabitDraft();
    if (window.Tasks && window.Tasks.discardTaskEdit) window.Tasks.discardTaskEdit();
    if (window.Goals && window.Goals.discardGoalEdit) window.Goals.discardGoalEdit();
    if (window.QuickCapture && window.QuickCapture.discardSheetDrafts) window.QuickCapture.discardSheetDrafts();

    try {
      const nowIso = new Date().toISOString();
      KEYS.forEach(key => {
        if (snapshot.keys[key] !== undefined) {
          const list = Array.isArray(snapshot.keys[key]) ? stampRestoredItems(snapshot.keys[key], nowIso) : [];
          if (window.MJStorage && typeof window.MJStorage.setData === 'function') {
            window.MJStorage.setData(key, list);
          }
        }
      });
      if (snapshot.keys[BIN_KEY] !== undefined) {
        const binList = Array.isArray(snapshot.keys[BIN_KEY]) ? sanitizeBinList(snapshot.keys[BIN_KEY]) : [];
        writeLocalBin(binList);
      }
      applyAllowedSettings(snapshot.keys, snapshot.keys);

      const finish = () => {
        // Clear snapshot once restored
        localStorage.removeItem(SNAPSHOT_KEY);
        if (window.App && window.App.showToast) {
          window.App.showToast(t('backup.snapshot_reverted', 'Workspace reverted to snapshot state'), 'success');
        }
        refreshActiveSection();
      };
      const keepSnapshotAndReport = () => {
        // The snapshot is the only way back, so it is kept until the restore has
        // actually landed. A refused write means it did not.
        if (window.App && window.App.showToast) {
          window.App.showToast(t('storage.write_failed_banner'), 'error');
        }
        refreshActiveSection();
      };

      const state = window.MJStorage && typeof window.MJStorage.writeState === 'function'
        ? window.MJStorage.writeState() : null;
      if (state && state.failing) {
        keepSnapshotAndReport();
        return false;
      }
      const pending = window.MJStorage && typeof window.MJStorage.pendingWrite === 'function'
        ? window.MJStorage.pendingWrite() : null;
      if (pending && typeof pending.then === 'function') {
        pending.then(ok => { if (ok) finish(); else keepSnapshotAndReport(); });
        return true;
      }
      finish();
      return true;
    } catch (e) {
      console.error('Error restoring safety snapshot:', e);
      return false;
    }
  }

  function inspectFile(fileText, fileName) {
    const lowerName = (fileName || '').toLowerCase();

    // 1. Check for JSON & Encrypted Backups
    if (lowerName.endsWith('.json') || lowerName.endsWith('.mjenc') || fileText.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(fileText);

        // Check for My Journey Encrypted Backup Envelope
        if (parsed && (parsed.format === 'my-journey-encrypted-backup' || (parsed.ciphertext && parsed.kdf && parsed.cipher))) {
          if (parsed.version !== 1) {
            return { valid: false, error: t('backup.invalid_file_format', 'Invalid file format') };
          }
          return {
            valid: true,
            type: 'encrypted',
            fileName,
            envelope: parsed,
            hint: parsed.hint || null,
            encryptedAt: parsed.encryptedAt || null,
            stats: parsed.stats || null
          };
        }

        if (!window.MJStorage.supportsBackupVersion(parsed)) {
          return { valid: false, error: t('backup.invalid_file_format', 'Invalid file format') };
        }
        const data = parsed.data || parsed;
        const counts = {
          braindump: Array.isArray(data.mj_braindump) ? data.mj_braindump.length : 0,
          bin: Array.isArray(data.mj_braindump_bin) ? data.mj_braindump_bin.length : 0,
          journal: Array.isArray(data.mj_journal) ? data.mj_journal.length : 0,
          tasks: Array.isArray(data.mj_tasks) ? data.mj_tasks.length : 0,
          goals: Array.isArray(data.mj_goals) ? data.mj_goals.length : 0,
          habits: Array.isArray(data.mj_habits) ? data.mj_habits.length : 0,
          events: Array.isArray(data.mj_events) ? data.mj_events.length : 0,
          folders: Array.isArray(data.mj_folders) ? data.mj_folders.length : 0,
          courses: Array.isArray(data.mj_courses) ? data.mj_courses.length : 0
        };

        const totalItems = Object.values(counts).reduce((acc, n) => acc + n, 0);
        if (totalItems === 0 && !parsed.mj_theme && !parsed.settings) {
          return { valid: false, error: 'JSON file does not contain recognized My Journey workspace data.' };
        }

        return {
          valid: true,
          type: 'json',
          fileName,
          totalItems,
          counts,
          exportedAt: parsed.exportedAt || null,
          hasSettings: Boolean(parsed.settings || parsed.mj_theme || parsed.mj_ui_settings),
          parsedData: parsed
        };
      } catch (err) {
        return { valid: false, error: 'Could not parse JSON file: invalid syntax.' };
      }
    }

    // 2. Check for Markdown
    if (lowerName.endsWith('.md') || lowerName.endsWith('.txt')) {
      const fm = parseFrontmatter(fileText);
      const titleMatch = fm.body.match(/^#\s+(.+)$/m);
      const extractedTitle = (fm.data.title || (titleMatch ? titleMatch[1].trim() : '') || fileName.replace(/\.[^/.]+$/, ''));

      return {
        valid: true,
        type: 'markdown',
        fileName,
        title: extractedTitle,
        frontmatter: fm.data,
        body: fm.body,
        isJournal: Boolean(fm.data.mood || lowerName.includes('journal') || fm.data.date)
      };
    }

    // 3. Check for CSV
    if (lowerName.endsWith('.csv')) {
      const rows = parseCSV(fileText);
      if (rows.length < 2) {
        return { valid: false, error: 'CSV file is empty or missing data rows.' };
      }

      const headers = rows[0].map(h => h.toLowerCase());
      const isTasks = headers.includes('title') && (headers.includes('status') || headers.includes('priority') || headers.includes('duedate'));
      const isGoals = headers.includes('title') && (headers.includes('deadline') || headers.includes('milestones'));

      return {
        valid: true,
        type: 'csv',
        fileName,
        rowCount: rows.length - 1,
        headers,
        isTasks,
        isGoals,
        rawText: fileText
      };
    }

    return { valid: false, error: 'Unsupported file format. Please upload a .json, .md, .txt, or .csv file.' };
  }

  function planRestore(parsedObj, mode) {
    const sourceData = parsedObj.data || parsedObj;
    const changes = {};
    const removed = {};
    const nowIso = new Date().toISOString();
    let totalRestored = 0;

    KEYS.forEach(key => {
      const incomingList = readIncomingList(parsedObj, sourceData, key);

      if (mode === 'overwrite') {
        const listToSet = stampRestoredItems(incomingList || [], nowIso);
        changes[key] = listToSet;
        totalRestored += listToSet.length;
        // An overwrite also removes whatever the backup does not contain. Those
        // removals have to be recorded, or the next sync merge takes the cloud's
        // copy back into the workspace and the notes the user removed return.
        const incomingIds = new Set(listToSet.map(item => item && item.id).filter(Boolean));
        const currentList = (window.MJStorage && typeof window.MJStorage.getData === 'function')
          ? (window.MJStorage.getData(key) || [])
          : [];
        const goneHere = currentList
          .map(item => item && item.id)
          .filter(id => id && !incomingIds.has(id));
        if (goneHere.length) removed[key] = goneHere;
      } else {
        // Safe non-destructive merge
        if (!incomingList) return;
        const existingList = ((window.MJStorage && window.MJStorage.getData(key)) || []).slice();
        const existingMap = new Map();
        existingList.forEach((item, idx) => {
          if (item && item.id) existingMap.set(item.id, idx);
        });

        let applied = 0;
        incomingList.forEach(incomingItem => {
          if (!incomingItem || !incomingItem.id) return;
          if (existingMap.has(incomingItem.id)) {
            const existingIdx = existingMap.get(incomingItem.id);
            const existingItem = existingList[existingIdx];
            // Compare timestamps before stamping so stale backup rows do not overwrite newer local edits
            const inTime = incomingItem.updatedAt || incomingItem.createdAt || 0;
            const exTime = existingItem.updatedAt || existingItem.createdAt || 0;
            if (inTime >= exTime) {
              existingList[existingIdx] = { ...incomingItem, updatedAt: nowIso };
              applied++;
            }
          } else {
            existingList.push({ ...incomingItem, updatedAt: nowIso });
            applied++;
          }
        });

        changes[key] = existingList;
        // Count what the merge actually applied, not every row the file carried.
        totalRestored += applied;
      }
    });

    const incomingBin = readIncomingList(parsedObj, sourceData, BIN_KEY);
    if (mode === 'overwrite') {
      const binToSet = sanitizeBinList(incomingBin || [], changes.mj_braindump);
      changes[BIN_KEY] = binToSet;
      totalRestored += binToSet.length;
    } else {
      const existingBin = ((window.MJStorage && window.MJStorage.getData(BIN_KEY)) || []).slice();
      if (incomingBin) {
        const mergedMap = new Map();
        existingBin.forEach((item, idx) => {
          if (item && item.id != null) mergedMap.set(String(item.id), idx);
        });
        let binApplied = 0;
        incomingBin.forEach(incomingItem => {
          if (!incomingItem || typeof incomingItem !== 'object' || incomingItem.id == null) return;
          const idStr = String(incomingItem.id);
          if (mergedMap.has(idStr)) {
            const existingIdx = mergedMap.get(idStr);
            const existingItem = existingBin[existingIdx];
            const inTime = incomingItem.binnedAt || incomingItem.updatedAt || incomingItem.createdAt || 0;
            const exTime = existingItem.binnedAt || existingItem.updatedAt || existingItem.createdAt || 0;
            if (inTime >= exTime) {
              existingBin[existingIdx] = { ...incomingItem };
              binApplied++;
            }
          } else {
            existingBin.push({ ...incomingItem });
            binApplied++;
          }
        });
        changes[BIN_KEY] = sanitizeBinList(existingBin, changes.mj_braindump);
        totalRestored += binApplied;
      } else {
        const prunedBin = sanitizeBinList(existingBin, changes.mj_braindump);
        if (prunedBin.length !== existingBin.length) {
          changes[BIN_KEY] = prunedBin;
        }
      }
    }

    return { changes, totalRestored, removed };
  }

  // Tells storage and the cloud that an overwrite removed these items: a tombstone
  // so a later merge will not restore them, and the same delete a user removal uses.
  function forgetRemovedItems(removed) {
    if (!removed || typeof removed !== 'object') return;
    Object.keys(removed).forEach(key => {
      (removed[key] || []).forEach(id => {
        if (window.MJStorage && typeof window.MJStorage.recordTombstone === 'function') {
          window.MJStorage.recordTombstone(key, id);
        }
        const signedIn = window.Auth && typeof window.Auth.getUser === 'function' && window.Auth.getUser();
        if (signedIn && typeof window.Auth.syncDelete === 'function') {
          window.Auth.syncDelete(key, id);
        }
      });
    });
  }

  function restoreFromJSON(parsedObj, mode = 'merge', saveSnapshot = true, refreshSection = null, committed = null) {
    if (!window.MJStorage.supportsBackupVersion(parsedObj)) return false;
    try { localStorage.setItem('starterSeeded', 'true'); } catch (e) {}
    if (saveSnapshot) {
      // A snapshot is the only undo an overwrite has, so no snapshot means no
      // overwrite. A merge adds to what is there and never needs one, so it goes
      // ahead without a recovery point rather than blocking the user.
      const snapshotOk = createSafetySnapshot(!!committed);
      if (!snapshotOk && mode === 'overwrite') {
        if (window.App && window.App.showToast) {
          window.App.showToast(t('backup.snapshot_failed', 'Could not save a safety copy of your workspace, so nothing was restored. Try again.'), 'error');
        }
        return false;
      }
    }

    if (mode === 'overwrite' && window.Journal && window.Journal.discardDraft) window.Journal.discardDraft();
    if (mode === 'overwrite' && window.Calendar && window.Calendar.discardEventDraft) window.Calendar.discardEventDraft();
    if (mode === 'overwrite' && window.Progress && window.Progress.discardHabitDraft) window.Progress.discardHabitDraft();
    if (mode === 'overwrite' && window.Tasks && window.Tasks.discardTaskEdit) window.Tasks.discardTaskEdit();
    if (mode === 'overwrite' && window.Goals && window.Goals.discardGoalEdit) window.Goals.discardGoalEdit();
    if (mode === 'overwrite' && window.QuickCapture && window.QuickCapture.discardSheetDrafts) window.QuickCapture.discardSheetDrafts();
    const plan = committed || planRestore(parsedObj, mode);
    const { changes, totalRestored } = plan;
    for (const key of Object.keys(changes)) {
      if (key === BIN_KEY && !committed) writeLocalBin(changes[key]);
      else window.MJStorage.setData(key, changes[key], !!committed);
    }
    if (mode === 'overwrite') forgetRemovedItems(plan.removed);
    const settings = parsedObj.settings || {};
    // The collections are committed by now. A settings or timestamp write that
    // throws here must not swallow the outcome: the restore did happen, and the
    // caller has to be able to say so instead of leaving the user with nothing.
    try {
      // Restore only allowlisted safe settings (silently ignore secrets/denied keys)
      applyAllowedSettings(settings, parsedObj);
    } catch (err) {
      console.warn('Restore applied the collections but not the saved settings:', err && err.message ? err.message : err);
    }

    try {
      localStorage.setItem('mj_last_restore', new Date().toISOString());
    } catch (err) {
      console.warn('Could not record the restore time');
    }

    if (window.Settings && window.Settings.loadSettings) {
      window.Settings.loadSettings();
      window.Settings.applySettings();
    }

    // Backups written before the course model carry folders only. Converting them
    // here keeps a restored workspace on one model instead of half-migrated.
    if (window.Courses && typeof window.Courses.migrateFromFolders === 'function') {
      try {
        const restoredFolders = window.MJStorage.getData('mj_folders') || [];
        window.Courses.migrateFromFolders(restoredFolders);
      } catch (err) {
        console.warn('Course migration after restore failed:', err && err.message ? err.message : err);
      }
    }

    refreshActiveSection(refreshSection);

    return { success: true, count: totalRestored, mode };
  }

  function importMarkdown(inspected, target = 'braindump') {
    if (!inspected || !inspected.body) return false;
    let announce = null;

    if (target === 'journal') {
      const importedDate = inspected.frontmatter.date;
      const date = importedDate === '' ? '' : importedDate || getTodayDateStr();
      const title = inspected.title || 'Imported Entry';
      const mood = inspected.frontmatter.mood || 'okay';
      const tags = Array.isArray(inspected.frontmatter.tags) ? inspected.frontmatter.tags : [];

      window.MJStorage.addItem('mj_journal', {
        title,
        date,
        content: inspected.body,
        mood,
        tags
      });

      announce = () => {
        if (window.App && window.App.showToast) {
          window.App.showToast(t('backup.imported_journal', 'Imported journal entry: {title}', { title: title }), 'success');
        }
      };
    } else {
      const title = inspected.title || t('backup.imported_note_default', 'Imported Note');
      const folder = inspected.frontmatter.folder || '';
      const tags = Array.isArray(inspected.frontmatter.tags) ? inspected.frontmatter.tags : [];
      const pinned = Boolean(inspected.frontmatter.pinned);

      // Clean body if it starts with the title heading
      let text = inspected.body;
      const headingRegex = /^#\s+.+\r?\n+/;
      if (headingRegex.test(text)) {
        text = text.replace(headingRegex, '');
      }

      window.MJStorage.addItem('mj_braindump', {
        title,
        text,
        folder,
        color: '#FFF9C4',
        pinned,
        archived: false,
        tags
      });

      announce = () => {
        if (window.App && window.App.showToast) {
          window.App.showToast(t('backup.imported_note', 'Imported note: {title}', { title: title }), 'success');
        }
      };
    }

    const finish = () => {
      if (announce) announce();
      refreshActiveSection(target === 'journal' ? 'journal' : null);
    };

    // addItem returns before the write commits and a refused write is rolled back, so
    // the import must not be announced until the storage layer has the row.
    const pending = window.MJStorage && typeof window.MJStorage.pendingWrite === 'function'
      ? window.MJStorage.pendingWrite()
      : null;
    if (pending && typeof pending.then === 'function') {
      pending.then((ok) => {
        if (ok === false) {
          if (window.App && window.App.showToast) {
            window.App.showToast(t('backup.import_failed', 'Failed to import data'), 'error');
          }
          return;
        }
        finish();
      }, () => {});
      return true;
    }

    finish();
    return true;
  }

  /**
   * A due date the app cannot read is worse than no due date: the calendar skips a
   * value it cannot parse, and the task list compares the raw string against today,
   * so "12/31/2027" sorted before "2026-..." and the task was overdue a year early.
   * Imported dates are normalised to the app's own YYYY-MM-DD form, and a value
   * that cannot be read is dropped instead of being stored as a false due date.
   */
  function isValidCivilDate(year, month, day) {
    if (!(year >= 1000 && year <= 9999) || !(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) return false;
    const check = new Date(year, month - 1, day);
    return check.getFullYear() === year && check.getMonth() === month - 1 && check.getDate() === day;
  }

  function normalizeImportedDate(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return isValidCivilDate(Number(raw.slice(0, 4)), Number(raw.slice(5, 7)), Number(raw.slice(8, 10))) ? raw : '';
    }
    const parts = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(raw);
    if (parts) {
      const month = Number(parts[1]);
      const day = Number(parts[2]);
      const year = Number(parts[3]);
      if (isValidCivilDate(year, month, day)) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    const parsed = Date.parse(raw);
    if (!isNaN(parsed)) {
      const d = new Date(parsed);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return '';
  }

  function importTasksFromCSV(csvText) {
    const rows = parseCSV(csvText);
    if (rows.length < 2) return 0;

    const headers = rows[0].map(h => h.toLowerCase());
    const titleIdx = headers.indexOf('title');
    if (titleIdx === -1) {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('backup.csv_title_required', 'CSV must include a "title" column for tasks'), 'error');
      }
      return 0;
    }

    const descIdx = headers.indexOf('description');
    const statusIdx = headers.indexOf('status');
    const priorityIdx = headers.indexOf('priority');
    const dueIdx = headers.indexOf('duedate');
    const catIdx = headers.indexOf('category');

    let count = 0;
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const title = (row[titleIdx] || '').trim();
      if (!title) continue;

      const description = descIdx !== -1 ? (row[descIdx] || '').trim() : '';
      let status = statusIdx !== -1 ? (row[statusIdx] || 'todo').trim().toLowerCase() : 'todo';
      if (!['todo', 'in-progress', 'done'].includes(status)) status = 'todo';

      let priority = priorityIdx !== -1 ? (row[priorityIdx] || 'medium').trim().toLowerCase() : 'medium';
      if (!['low', 'medium', 'high'].includes(priority)) priority = 'medium';

      const dueDate = normalizeImportedDate(dueIdx !== -1 ? row[dueIdx] : '');
      const category = catIdx !== -1 ? (row[catIdx] || '').trim() : '';

      const created = window.MJStorage.addItem('mj_tasks', {
        title,
        description,
        status,
        priority,
        dueDate,
        category,
        tags: []
      });
      // Only a stored row is imported; a refused write is not counted.
      if (created && created.id) count++;
    }

    const announceImported = () => {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('backup.tasks_imported_csv', 'Successfully imported {count} tasks from CSV', { count: count }), 'success');
      }
      refreshActiveSection();
    };

    // addItem hands back an id before the write commits, and a refused write is rolled
    // back by the storage layer. Counting rows that are still in flight lets the import
    // claim twenty tasks the user is about to watch disappear.
    const pending = window.MJStorage && typeof window.MJStorage.pendingWrite === 'function'
      ? window.MJStorage.pendingWrite()
      : null;
    if (pending && typeof pending.then === 'function') {
      pending.then((ok) => {
        if (ok === false) {
          if (window.App && window.App.showToast) {
            window.App.showToast(t('backup.import_failed', 'Failed to import data'), 'error');
          }
          return;
        }
        announceImported();
      }, () => {});
      return count;
    }

    announceImported();
    return count;
  }

  function refreshActiveSection(refreshSection) {
    const activeSection = document.querySelector('.section.active');
    if (activeSection && window.App) {
      const id = activeSection.id.replace('section-', '');
      if (id === refreshSection && typeof window.App.refreshActive === 'function') {
        // Same-section navigation is a no-op; refreshActive also leaves Journal editors intact.
        window.App.refreshActive();
      } else if (window.App.navigate) {
        window.App.navigate(id);
      }
    }
    if (window.Settings && window.Settings.updateStorageDisplay) {
      window.Settings.updateStorageDisplay();
    }
    updateUndoBannerDisplay();
  }

  // ----------------------------------------------------
  // Interactive Restore Modal & UI Handlers
  // ----------------------------------------------------
  let pendingInspectedFile = null;

  function discardRestoreInspection() {
    pendingInspectedFile = null;
  }

  function openRestoreModal(inspected) {
    const modal = document.getElementById('modal-restore-inspect');
    if (!modal) return;
    pendingInspectedFile = inspected;

    // Restore choices apply to this file only, including after dismissal.
    const mergeOption = modal.querySelector('input[name="restore-mode"][value="merge"]');
    const snapshotOption = modal.querySelector('#restore-create-snapshot');
    if (mergeOption) mergeOption.checked = true;
    if (snapshotOption) snapshotOption.checked = true;

    // Populate counts and metadata
    const counts = inspected.counts || {};
    const countContainer = modal.querySelector('#restore-inspect-counts');
    if (countContainer) {
      countContainer.innerHTML = `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 0.6rem; margin-bottom: 1rem;">
          <div style="background: var(--bg-tertiary); padding: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border);">
            <div style="font-size: 0.75rem; color: var(--text-secondary);">${t('backup.notes_count_label', 'Notes')}</div>
            <div style="font-size: 1.25rem; font-weight: 700; color: var(--text-primary);">${counts.braindump || 0}</div>
          </div>
          <div style="background: var(--bg-tertiary); padding: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border);">
            <div style="font-size: 0.75rem; color: var(--text-secondary);">${t('backup.journal_count_label', 'Journal Entries')}</div>
            <div style="font-size: 1.25rem; font-weight: 700; color: var(--text-primary);">${counts.journal || 0}</div>
          </div>
          <div style="background: var(--bg-tertiary); padding: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border);">
            <div style="font-size: 0.75rem; color: var(--text-secondary);">${t('backup.tasks_count_label', 'Tasks')}</div>
            <div style="font-size: 1.25rem; font-weight: 700; color: var(--text-primary);">${counts.tasks || 0}</div>
          </div>
          <div style="background: var(--bg-tertiary); padding: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border);">
            <div style="font-size: 0.75rem; color: var(--text-secondary);">${t('backup.goals_count_label', 'Goals')}</div>
            <div style="font-size: 1.25rem; font-weight: 700; color: var(--text-primary);">${counts.goals || 0}</div>
          </div>
          <div style="background: var(--bg-tertiary); padding: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border);">
            <div style="font-size: 0.75rem; color: var(--text-secondary);">${t('backup.habits_count_label', 'Habits')}</div>
            <div style="font-size: 1.25rem; font-weight: 700; color: var(--text-primary);">${counts.habits || 0}</div>
          </div>
          <div style="background: var(--bg-tertiary); padding: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border);">
            <div style="font-size: 0.75rem; color: var(--text-secondary);">${t('backup.events_count_label', 'Events')}</div>
            <div style="font-size: 1.25rem; font-weight: 700; color: var(--text-primary);">${counts.events || 0}</div>
          </div>
        </div>
      `;
    }

    const metaEl = modal.querySelector('#restore-inspect-meta');
    if (metaEl) {
      const expDate = inspected.exportedAt ? new Date(inspected.exportedAt).toLocaleString() : t('backup.not_recorded', 'Not recorded in file');
      metaEl.textContent = t('backup.meta_info', 'File: {fileName} | Export Date: {expDate}', { fileName: inspected.fileName, expDate });
    }

    if (window.App && typeof window.App.openModal === 'function') {
      window.App.openModal('modal-restore-inspect');
    } else {
      modal.classList.add('active');
    }
    if (window.lucide) window.lucide.createIcons();
  }

  let pendingMarkdownFile = null;

  function discardMarkdownImport() {
    pendingMarkdownFile = null;
  }

  function openMarkdownImportModal(inspected) {
    const modal = document.getElementById('modal-import-markdown');
    if (!modal) {
      // Fallback: auto-import as default
      importMarkdown(inspected, inspected.isJournal ? 'journal' : 'braindump');
      return;
    }

    const titleEl = modal.querySelector('#md-import-title');
    if (titleEl) titleEl.textContent = inspected.title || t('backup.untitled_document', 'Untitled Document');

    const snippetEl = modal.querySelector('#md-import-snippet');
    if (snippetEl) {
      snippetEl.textContent = inspected.body.slice(0, 300) + (inspected.body.length > 300 ? '...' : '');
    }

    pendingMarkdownFile = inspected;
    if (window.App && typeof window.App.openModal === 'function') {
      window.App.openModal('modal-import-markdown');
    } else {
      modal.classList.add('active');
    }
    if (window.lucide) window.lucide.createIcons();
  }

  function confirmMarkdownImport(target) {
    const modal = document.getElementById('modal-import-markdown');
    if (!pendingMarkdownFile || !modal || !modal.classList.contains('active')) return;
    const inspected = pendingMarkdownFile;
    discardMarkdownImport();
    importMarkdown(inspected, target);
    if (window.App && typeof window.App.closeModal === 'function') {
      window.App.closeModal('modal-import-markdown');
    } else {
      modal.classList.remove('active');
    }
  }

  function handleFileSelected(file) {
    if (!file) return;

    const reader = new FileReader();
    const reportUnreadable = function() {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('backup.import_failed', 'Failed to import data'), 'error');
      }
    };
    // A file the browser cannot read used to do nothing at all: the picker cleared and
    // the user was left guessing whether the import ran.
    reader.onerror = reportUnreadable;
    reader.onload = function(e) {
      const content = e && e.target ? e.target.result : null;
      if (typeof content !== 'string') {
        reportUnreadable();
        return;
      }
      const inspected = inspectFile(content, file.name);

      if (!inspected.valid) {
        if (window.App && window.App.showToast) {
          window.App.showToast(inspected.error || t('backup.invalid_file_format', 'Invalid file format'), 'error');
        }
        return;
      }

      if (inspected.type === 'encrypted') {
        openDecryptModal(inspected.envelope, file.name);
      } else if (inspected.type === 'json') {
        openRestoreModal(inspected);
      } else if (inspected.type === 'markdown') {
        openMarkdownImportModal(inspected);
      } else if (inspected.type === 'csv') {
        if (inspected.isTasks) {
          importTasksFromCSV(inspected.rawText);
        } else {
          if (window.App && window.App.showToast) {
            window.App.showToast(t('backup.csv_tasks_only_supported', 'CSV file detected. Only Tasks CSV is currently supported for direct import.'), 'error');
          }
        }
      }
    };
    try {
      reader.readAsText(file);
    } catch (err) {
      reportUnreadable();
    }
  }

  let pendingEncryptedEnvelope = null;
  let pendingEncryptedFilename = null;

  function openDecryptModal(envelope, fileName) {
    pendingEncryptedEnvelope = envelope;
    pendingEncryptedFilename = fileName;

    const modal = document.getElementById('modal-decrypt-backup');
    if (!modal) return;

    const nameEl = document.getElementById('decrypt-file-name');
    if (nameEl) nameEl.textContent = fileName || t('backup.encrypted_file_default', 'Encrypted Backup File');

    const hintBanner = document.getElementById('decrypt-hint-banner');
    const hintText = document.getElementById('decrypt-hint-text');
    if (hintBanner && hintText) {
      if (envelope && envelope.hint) {
        hintText.textContent = envelope.hint;
        hintBanner.style.display = 'block';
      } else {
        hintBanner.style.display = 'none';
      }
    }

    const passInput = document.getElementById('decrypt-password-input');
    if (passInput) {
      passInput.value = '';
      passInput.type = 'password';
    }

    const errBox = document.getElementById('decrypt-error');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.textContent = '';
    }

    if (window.App && window.App.openModal) {
      window.App.openModal('modal-decrypt-backup');
    } else {
      modal.classList.add('active');
    }
    if (window.lucide && window.lucide.createIcons) window.lucide.createIcons({ root: modal });
  }

  function openExportEncryptedModal() {
    const modal = document.getElementById('modal-export-encrypted');
    if (!modal) return;

    const passInput = document.getElementById('enc-backup-password');
    const confirmInput = document.getElementById('enc-backup-confirm');
    const hintInput = document.getElementById('enc-backup-hint');
    const errBox = document.getElementById('enc-export-error');

    if (passInput) { passInput.value = ''; passInput.type = 'password'; }
    if (confirmInput) { confirmInput.value = ''; confirmInput.type = 'password'; }
    if (hintInput) hintInput.value = '';
    if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }

    if (window.App && window.App.openModal) {
      window.App.openModal('modal-export-encrypted');
    } else {
      modal.classList.add('active');
    }
    if (window.lucide && window.lucide.createIcons) window.lucide.createIcons({ root: modal });
  }

  function updateUndoBannerDisplay() {
    const banner = document.getElementById('restore-undo-banner');
    if (!banner) return;

    const snapshot = getSafetySnapshot();
    if (snapshot && snapshot.timestamp) {
      const timeStr = new Date(snapshot.timestamp).toLocaleTimeString();
      const dateStr = new Date(snapshot.timestamp).toLocaleDateString();
      const textEl = banner.querySelector('#restore-undo-timestamp');
      if (textEl) {
        textEl.textContent = t('backup.snapshot_saved_at', 'A safety snapshot was saved on {date} at {time}.', { date: dateStr, time: timeStr });
      }
      banner.style.display = 'flex';
    } else {
      banner.style.display = 'none';
    }
  }

  const boundExportButtons = new WeakSet();

  function init() {
    updateUndoBannerDisplay();

    // Setup modal action buttons
    const confirmRestoreBtn = document.getElementById('btn-confirm-restore');
    if (confirmRestoreBtn) {
      confirmRestoreBtn.addEventListener('click', async () => {
        const modal = document.getElementById('modal-restore-inspect');
        const inspected = pendingInspectedFile;
        if (!inspected || !inspected.parsedData || !modal || !modal.classList.contains('active')) return;
        discardRestoreInspection();

        const modeRadio = document.querySelector('input[name="restore-mode"]:checked');
        const mode = modeRadio ? modeRadio.value : 'merge';
        const snapshotCheck = document.getElementById('restore-create-snapshot');
        const saveSnapshot = snapshotCheck ? snapshotCheck.checked : true;

        const parsed = inspected.parsedData;
        // A plain JSON merge can update the visible Journal without leaving it.
        const journalEntries = mode === 'merge' ? readIncomingList(parsed, parsed.data || parsed, 'mj_journal') : null;
        const refreshSection = journalEntries && journalEntries.some(entry => entry && entry.id) ? 'journal' : null;
        await window.MJStorage.ready();
        const plan = planRestore(parsed, mode);
        try {
          await window.MJStorage.commitRestore(plan.changes, saveSnapshot);
        } catch (err) {
          window.App.closeModal('modal-restore-inspect');
          window.App.showToast(t('backup.import_failed', 'Failed to import data'), 'error');
          return;
        }
        const res = restoreFromJSON(parsed, mode, saveSnapshot, refreshSection, plan);
        if (res === false) {
          // The restore refused (no safety copy, unsupported version). It has
          // already told the user why; never follow it with a success message.
          if (window.App && typeof window.App.closeModal === 'function') {
            window.App.closeModal('modal-restore-inspect');
          } else {
            modal.classList.remove('active');
          }
          return;
        }
        if (window.App && typeof window.App.closeModal === 'function') {
          window.App.closeModal('modal-restore-inspect');
        } else {
          modal.classList.remove('active');
        }

        if (window.App && window.App.showToast) {
          window.App.showToast(t('backup.restored_success', 'Restored {count} items successfully (mode: {mode})', { count: res.count, mode: mode }), 'success');
        }
      });
    }

    const undoBtn = document.getElementById('btn-undo-restore');
    if (undoBtn) {
      undoBtn.addEventListener('click', () => {
        restoreSafetySnapshot();
      });
    }

    // Decrypt modal action buttons
    const confirmDecryptBtn = document.getElementById('btn-confirm-decrypt');
    const decryptPassInput = document.getElementById('decrypt-password-input');
    const decryptErrBox = document.getElementById('decrypt-error');
    const toggleDecPassBtn = document.getElementById('btn-toggle-dec-pass');

    if (toggleDecPassBtn && decryptPassInput) {
      toggleDecPassBtn.addEventListener('click', () => {
        decryptPassInput.type = decryptPassInput.type === 'password' ? 'text' : 'password';
      });
    }

    if (confirmDecryptBtn) {
      confirmDecryptBtn.addEventListener('click', async () => {
        if (!pendingEncryptedEnvelope) return;
        const password = decryptPassInput ? decryptPassInput.value : '';
        if (!password) {
          if (decryptErrBox) {
            decryptErrBox.textContent = t('backup.enter_password', 'Please enter the backup password.');
            decryptErrBox.style.display = 'block';
          }
          return;
        }

        const btnText = document.getElementById('btn-confirm-decrypt-text');
        if (btnText) btnText.textContent = t('backup.decrypting', 'Decrypting...');
        confirmDecryptBtn.disabled = true;

        try {
          const decryptedData = await decryptBackup(pendingEncryptedEnvelope, password);
          if (decryptErrBox) decryptErrBox.style.display = 'none';

          if (window.App && window.App.closeModal) {
            window.App.closeModal('modal-decrypt-backup');
          } else {
            const modal = document.getElementById('modal-decrypt-backup');
            if (modal) modal.classList.remove('active');
          }

          // Inspect the decrypted payload
          const inspected = inspectFile(JSON.stringify(decryptedData), pendingEncryptedFilename || 'decrypted-backup.json');
          if (inspected && inspected.valid && inspected.type === 'json') {
            openRestoreModal(inspected);
          } else {
            if (window.App && window.App.showToast) {
              window.App.showToast(t('backup.invalid_decrypted_data', 'Decrypted data did not contain valid workspace structure.'), 'error');
            }
          }
        } catch (err) {
          if (decryptErrBox) {
            decryptErrBox.textContent = t('backup.decrypt_failed', 'Incorrect password or damaged backup. Decryption failed.');
            decryptErrBox.style.display = 'block';
          }
        } finally {
          if (btnText) btnText.textContent = t('backup.decrypt_inspect', 'Decrypt & Inspect');
          confirmDecryptBtn.disabled = false;
        }
      });
    }

    // Export encrypted modal action buttons
    const toggleEncPassBtn = document.getElementById('btn-toggle-enc-pass');
    const encPassInput = document.getElementById('enc-backup-password');
    if (toggleEncPassBtn && encPassInput) {
      toggleEncPassBtn.addEventListener('click', () => {
        encPassInput.type = encPassInput.type === 'password' ? 'text' : 'password';
      });
    }

    const confirmExportEncBtn = document.getElementById('btn-confirm-export-encrypted');
    if (confirmExportEncBtn && !boundExportButtons.has(confirmExportEncBtn)) {
      boundExportButtons.add(confirmExportEncBtn);
      confirmExportEncBtn.addEventListener('click', async () => {
        const pass = document.getElementById('enc-backup-password') ? document.getElementById('enc-backup-password').value : '';
        const confirm = document.getElementById('enc-backup-confirm') ? document.getElementById('enc-backup-confirm').value : '';
        const hint = document.getElementById('enc-backup-hint') ? document.getElementById('enc-backup-hint').value : '';
        const errBox = document.getElementById('enc-export-error');

        if (!pass || pass.length < 6) {
          if (errBox) {
            errBox.textContent = t('backup.password_length_error', 'Password must be at least 6 characters long.');
            errBox.style.display = 'block';
          }
          return;
        }

        if (pass !== confirm) {
          if (errBox) {
            errBox.textContent = t('backup.passwords_not_matching', 'Passwords do not match. Please verify.');
            errBox.style.display = 'block';
          }
          return;
        }

        if (errBox) errBox.style.display = 'none';
        confirmExportEncBtn.disabled = true;

        try {
          await exportEncrypted(pass, hint);
          if (window.App && window.App.closeModal) {
            window.App.closeModal('modal-export-encrypted');
          } else {
            const modal = document.getElementById('modal-export-encrypted');
            if (modal) modal.classList.remove('active');
          }
        } catch (err) {
          if (errBox) {
            errBox.textContent = t('backup.encrypted_backup_failed', 'Failed to create encrypted backup: {error}', { error: err.message || err });
            errBox.style.display = 'block';
          }
        } finally {
          confirmExportEncBtn.disabled = false;
        }
      });
    }

    // The shared modal handlers own Cancel and other dismissals.
    const importAsNoteBtn = document.getElementById('btn-import-as-note');
    if (importAsNoteBtn) {
      importAsNoteBtn.addEventListener('click', () => confirmMarkdownImport('braindump'));
    }

    const importAsJournalBtn = document.getElementById('btn-import-as-journal');
    if (importAsJournalBtn) {
      importAsJournalBtn.addEventListener('click', () => confirmMarkdownImport('journal'));
    }
  }

  // Public Interface
  return {
    init,
    getBackupData,
    exportJSON,
    exportEncrypted,
    decryptBackup,
    openExportEncryptedModal,
    openDecryptModal,
    exportTasksCSV,
    exportGoalsCSV,
    exportHabitsCSV,
    exportJournalCSV,
    exportCalendarCSV,
    exportAllCSVZip,
    exportableNotes,
    markdownFilename,
    exportUnifiedMarkdown,
    exportMarkdownVaultZip,
    exportSingleNoteMarkdown,
    exportSingleJournalMarkdown,
    inspectFile,
    restoreFromJSON,
    planRestore,
    createSafetySnapshot,
    getSafetySnapshot,
    restoreSafetySnapshot,
    importMarkdown,
    importTasksFromCSV,
    normalizeImportedDate,
    handleFileSelected,
    discardMarkdownImport,
    discardRestoreInspection,
    htmlToMarkdown,
    parseCSV,
    generateCSV,
    updateUndoBannerDisplay
  };
})();
