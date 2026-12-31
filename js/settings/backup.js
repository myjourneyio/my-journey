/* ============================================
 * Settings Module - Data & Backup / Storage
 * ============================================ */

window.SettingsBackup = (function() {
  function t(key, fallback, params) {
    let actualFallback = typeof fallback === 'string' ? fallback : undefined;
    let actualParams = typeof fallback === 'object' && fallback !== null ? fallback : params;
    if (window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key, actualParams);
      if (val && val !== key) return val;
    }
    if (typeof actualFallback === 'string') {
      if (actualParams && typeof actualParams === 'object') {
        return actualFallback.replace(/\{(\w+)\}/g, function(m, k) {
          return k in actualParams ? actualParams[k] : m;
        });
      }
      return actualFallback;
    }
    return key || '';
  }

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
    let md = html
      .replace(/<h1[^>]*>(.*?)<\/h1>/gi, '# $1\n\n')
      .replace(/<h2[^>]*>(.*?)<\/h2>/gi, '## $1\n\n')
      .replace(/<h3[^>]*>(.*?)<\/h3>/gi, '### $1\n\n')
      .replace(/<blockquote[^>]*>(.*?)<\/blockquote>/gi, '> $1\n\n')
      .replace(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gis, '```\n$1\n```\n\n')
      .replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`')
      .replace(/<strong[^>]*>(.*?)<\/strong>/gi, '**$1**')
      .replace(/<b[^>]*>(.*?)<\/b>/gi, '**$1**')
      .replace(/<em[^>]*>(.*?)<\/em>/gi, '*$1*')
      .replace(/<i[^>]*>(.*?)<\/i>/gi, '*$1*')
      .replace(/<u[^>]*>(.*?)<\/u>/gi, '_$1_')
      .replace(/<s[^>]*>(.*?)<\/s>/gi, '~~$1~~')
      .replace(/<strike[^>]*>(.*?)<\/strike>/gi, '~~$1~~')
      .replace(/<li[^>]*>(.*?)<\/li>/gi, '- $1\n')
      .replace(/<p[^>]*>(.*?)<\/p>/gi, '$1\n\n')
      .replace(/<br\s*[\/]?>/gi, '\n')
      .replace(/<[^>]+>/g, '');

    md = decodeHtmlEntities(md);
    return md.replace(/\n{3,}/g, '\n\n').trim();
  }

  function exportNotesToMarkdown() {
    const thoughts = (window.MJStorage && window.MJStorage.getData('mj_braindump')) || [];
    const journals = (window.MJStorage && window.MJStorage.getData('mj_journal')) || [];
    const goals = (window.MJStorage && window.MJStorage.getData('mj_goals')) || [];
    const tasks = (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [];

    const dateStr = getLocalDateStr();
    let md = `# My Journey Workspace Export\n\n`;
    md += `*Exported on ${new Date().toLocaleDateString()} at ${new Date().toLocaleTimeString()}*\n\n`;
    md += `---\n\n`;

    // Notes
    md += `## Brain Dump & Notes (${thoughts.length})\n\n`;
    if (thoughts.length === 0) {
      md += `*No notes found in workspace.*\n\n`;
    } else {
      thoughts.forEach((item, idx) => {
        const title = item.title ? item.title.trim() : `Note ${idx + 1}`;
        const created = item.createdAt ? new Date(item.createdAt).toLocaleDateString() : '';
        const folder = item.folder ? `Folder: ${item.folder}` : '';
        const tags = (item.tags && item.tags.length > 0) ? `Tags: ${item.tags.map(t => '#' + t).join(' ')}` : '';
        const meta = [created, folder, tags].filter(Boolean).join(' | ');

        md += `### ${title}\n`;
        if (meta) md += `*${meta}*\n\n`;
        md += `${htmlToMarkdown(item.text || '')}\n\n`;
        md += `---\n\n`;
      });
    }

    // Journal
    md += `## Journal Entries (${journals.length})\n\n`;
    if (journals.length === 0) {
      md += `*No journal entries found in workspace.*\n\n`;
    } else {
      journals.forEach(entry => {
        const title = entry.title ? entry.title.trim() : 'Journal Entry';
        const date = entry.date || (entry.createdAt ? new Date(entry.createdAt).toLocaleDateString() : '');
        const mood = entry.mood ? `Mood: ${entry.mood}` : '';
        const tags = (entry.tags && entry.tags.length > 0) ? `Tags: ${entry.tags.map(t => '#' + t).join(' ')}` : '';
        const meta = [date, mood, tags].filter(Boolean).join(' | ');

        md += `### ${date} - ${title}\n`;
        if (meta) md += `*${meta}*\n\n`;
        md += `${entry.content || ''}\n\n`;
        md += `---\n\n`;
      });
    }

    // Goals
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

    // Tasks
    md += `## Tasks (${tasks.length})\n\n`;
    if (tasks.length === 0) {
      md += `*No tasks recorded.*\n\n`;
    } else {
      tasks.forEach(t => {
        const check = t.status === 'done' ? 'x' : ' ';
        const priority = t.priority ? ` [Priority: ${t.priority}]` : '';
        const due = t.dueDate ? ` (Due: ${t.dueDate})` : '';
        md += `- [${check}] ${t.title}${priority}${due}\n`;
        if (t.description) md += `  ${t.description}\n`;
      });
      md += `\n`;
    }

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-journey-notes-${dateStr}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    localStorage.setItem('mj_last_export', new Date().toISOString());
    if (window.App && window.App.showToast) {
      window.App.showToast('Markdown notes exported successfully', 'success');
    }
  }

  function exportNotesToTxt() {
    const thoughts = (window.MJStorage && window.MJStorage.getData('mj_braindump')) || [];
    const journals = (window.MJStorage && window.MJStorage.getData('mj_journal')) || [];
    const tasks = (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [];

    const dateStr = getLocalDateStr();
    let txt = `MY JOURNEY - WORKSPACE ARCHIVE\n`;
    txt += `Exported: ${new Date().toLocaleString()}\n`;
    txt += `============================================================\n\n`;

    txt += `1. BRAIN DUMP & NOTES (${thoughts.length})\n`;
    txt += `------------------------------------------------------------\n\n`;
    thoughts.forEach((item, idx) => {
      txt += `[${idx + 1}] ${item.title || 'Untitled Note'}\n`;
      if (item.createdAt) txt += `Date: ${new Date(item.createdAt).toLocaleString()}\n`;
      if (item.folder) txt += `Folder: ${item.folder}\n`;
      if (item.tags && item.tags.length > 0) txt += `Tags: ${item.tags.join(', ')}\n`;
      txt += `\n${htmlToMarkdown(item.text || '')}\n\n`;
      txt += `--------------------\n\n`;
    });

    txt += `\n2. JOURNAL ENTRIES (${journals.length})\n`;
    txt += `------------------------------------------------------------\n\n`;
    journals.forEach((entry, idx) => {
      txt += `[${idx + 1}] ${entry.date || 'No Date'} - ${entry.title || 'Untitled'}\n`;
      if (entry.mood) txt += `Mood: ${entry.mood}\n`;
      if (entry.tags && entry.tags.length > 0) txt += `Tags: ${entry.tags.join(', ')}\n`;
      txt += `\n${entry.content || ''}\n\n`;
      txt += `--------------------\n\n`;
    });

    txt += `\n3. TASKS\n`;
    txt += `------------------------------------------------------------\n\n`;
    tasks.forEach(t => {
      txt += `[${t.status === 'done' ? 'X' : ' '}] ${t.title}${t.dueDate ? ' (Due: ' + t.dueDate + ')' : ''}\n`;
    });

    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-journey-archive-${dateStr}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    localStorage.setItem('mj_last_export', new Date().toISOString());
    if (window.App && window.App.showToast) {
      window.App.showToast('Plain text archive exported successfully', 'success');
    }
  }

  function updateStarterDataState() {
    const statusEl = document.getElementById('settings-starter-status');
    const btnEl = document.getElementById('btn-settings-remove-starter');
    const count = (window.StarterContent && typeof window.StarterContent.countStarterItems === 'function')
      ? window.StarterContent.countStarterItems()
      : 0;
    if (statusEl) {
      if (count === 0) {
        statusEl.textContent = t('starter.settings_status_empty', 'No sample items in this workspace.');
      } else if (count === 1) {
        statusEl.textContent = t('starter.settings_status_single', '1 sample item in this workspace.');
      } else {
        statusEl.textContent = t('starter.settings_status_count', '{count} sample items in this workspace.', { count: count });
      }
    }
    if (btnEl) {
      btnEl.disabled = count === 0;
    }
  }

  function removeDemoData() {
    let removed = 0;
    if (window.StarterContent && typeof window.StarterContent.removeStarterContent === 'function') {
      removed = window.StarterContent.removeStarterContent();
    }
    if (window.Reminders && typeof window.Reminders.updateRemindersBadge === 'function') {
      window.Reminders.updateRemindersBadge();
    }
    if (window.Dashboard && typeof window.Dashboard.render === 'function') {
      window.Dashboard.render();
    }
    if (window.App && typeof window.App.refreshActive === 'function') {
      window.App.refreshActive();
    }
    updateStarterDataState();
    updateStorageDisplay();
    if (window.App && typeof window.App.showToast === 'function') {
      const msg = removed > 0
        ? t('starter.samples_removed', 'Sample items removed')
        : t('starter.settings_status_empty', 'No sample items in this workspace.');
      window.App.showToast(msg, removed > 0 ? 'success' : 'info');
    }
  }

  async function updateStorageDisplay() {
    updateStarterDataState();
    const textEl = document.getElementById('storage-usage-text');
    const barEl = document.getElementById('storage-usage-bar');
    const notesEl = document.getElementById('storage-notes-count');
    const journalEl = document.getElementById('storage-journal-count');
    const tasksEl = document.getElementById('storage-tasks-count');
    const otherEl = document.getElementById('storage-other-count');
    const engineBadge = document.getElementById('storage-engine-badge');
    const persistBadge = document.getElementById('storage-persisted-badge');
    const reqPersistBtn = document.getElementById('btn-request-persistence');

    if (!textEl) return;

    // 1. Engine & Persistence Badges
    if (engineBadge) {
      const isIDB = ('indexedDB' in window);
      engineBadge.textContent = isIDB ? t('settings.storage_engine_idb') : t('settings.storage_engine_local');
    }

    if (window.MJStorage && window.MJStorage.isPersisted) {
      try {
        const persisted = await window.MJStorage.isPersisted();
        if (persistBadge) {
          if (persisted) {
            persistBadge.textContent = t('settings.storage_persist_active');
            persistBadge.style.background = 'rgba(16, 185, 129, 0.15)';
            persistBadge.style.color = 'var(--accent-success, #10B981)';
          } else {
            persistBadge.textContent = t('settings.storage_persist_standard');
            persistBadge.style.background = 'rgba(245, 158, 11, 0.15)';
            persistBadge.style.color = 'var(--priority-medium, #f59e0b)';
          }
        }
        if (reqPersistBtn) {
          reqPersistBtn.style.display = persisted ? 'none' : 'inline-flex';
        }
      } catch (err) {
        if (persistBadge) persistBadge.textContent = t('settings.storage_persist_standard');
      }
    }

    // 2. Storage Calculation
    let totalBytes = 0;
    let notesBytes = 0;
    let journalBytes = 0;
    let tasksBytes = 0;
    let otherBytes = 0;

    let notesCount = 0;
    let journalCount = 0;
    let tasksCount = 0;
    let goalsCount = 0;

    const parseCount = (val) => {
      if (!val) return 0;
      try {
        const parsed = JSON.parse(val);
        return Array.isArray(parsed) ? parsed.length : 0;
      } catch (e) {
        return 0;
      }
    };

    const keys = Object.keys(localStorage);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const val = localStorage.getItem(key) || '';
      const size = (key.length + val.length) * 2;
      totalBytes += size;

      if (key === 'mj_braindump' || key === 'mj_folders') {
        notesBytes += size;
        if (key === 'mj_braindump') notesCount = parseCount(val);
      } else if (key === 'mj_journal') {
        journalBytes += size;
        journalCount = parseCount(val);
      } else if (key === 'mj_goals' || key === 'mj_tasks' || key === 'mj_events' || key === 'mj_habits') {
        tasksBytes += size;
        if (key === 'mj_tasks') tasksCount = parseCount(val);
        if (key === 'mj_goals') goalsCount = parseCount(val);
      } else {
        otherBytes += size;
      }
    }

    // Sizes and counts are shown in the interface's number format, so an Arabic
    // screen does not mix locale digits with a fixed "1.5 KB" style.
    const formatNumber = (value, options) => {
      if (window.I18n && typeof window.I18n.formatNumber === 'function') {
        try { return window.I18n.formatNumber(value, options); } catch (err) { /* fall through */ }
      }
      return options && typeof options.maximumFractionDigits === 'number'
        ? Number(value).toFixed(options.maximumFractionDigits)
        : String(value);
    };
    const formatSize = (bytes) => {
      if (bytes < 1024) return `${formatNumber(bytes)} B`;
      if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB`;
      if (bytes < 1024 * 1024 * 1024) return `${formatNumber(bytes / (1024 * 1024), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB`;
      return `${formatNumber(bytes / (1024 * 1024 * 1024), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} GB`;
    };

    // 3. Check for navigator.storage estimate
    let actualQuota = 0;
    let actualUsage = totalBytes;

    if (navigator.storage && navigator.storage.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (est.quota) actualQuota = est.quota;
        if (est.usage) actualUsage = est.usage;
      } catch (e) {}
    }

    if (actualQuota > 0) {
      const pctValue = Math.min(100, Math.max(0.1, ((actualUsage / actualQuota) * 100)));
      const pct = formatNumber(pctValue, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      textEl.textContent = t('settings.storage_usage_quota',
        `${formatSize(actualUsage)} of ${formatSize(actualQuota)} available (${pct}%)`,
        { used: formatSize(actualUsage), quota: formatSize(actualQuota), percent: pct });
      if (barEl) barEl.style.width = `${pctValue}%`;
    } else {
      const maxStorage = 5 * 1024 * 1024;
      const percentValue = Math.min(100, Math.max(1, ((totalBytes / maxStorage) * 100)));
      const percent = formatNumber(percentValue, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      textEl.textContent = t('settings.storage_usage_estimate',
        `${formatSize(totalBytes)} of ~5 MB (${percent}%)`,
        { used: formatSize(totalBytes), percent: percent });
      if (barEl) barEl.style.width = `${percentValue}%`;
    }

    if (notesEl) {
      notesEl.textContent = t('settings.storage_size_items',
        `${formatSize(notesBytes)} (${notesCount} items)`,
        { size: formatSize(notesBytes), count: formatNumber(notesCount) });
    }
    if (journalEl) {
      journalEl.textContent = t('settings.storage_size_entries',
        `${formatSize(journalBytes)} (${journalCount} entries)`,
        { size: formatSize(journalBytes), count: formatNumber(journalCount) });
    }
    if (tasksEl) {
      tasksEl.textContent = t('settings.storage_size_items',
        `${formatSize(tasksBytes)} (${tasksCount + goalsCount} items)`,
        { size: formatSize(tasksBytes), count: formatNumber(tasksCount + goalsCount) });
    }
    if (otherEl) {
      otherEl.textContent = `${formatSize(otherBytes)}`;
    }
  }

  // Asks the service worker to re-cache the shell after the purge. Resolves true when
  // there is no worker to ask (nothing was cached to lose) or the worker confirmed.
  function recacheAppShell() {
    return new Promise(resolve => {
      const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : null;
      if (!sw || !sw.controller) {
        resolve(true);
        return;
      }
      let settled = false;
      let channel = null;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (channel) {
          try {
            channel.port1.onmessage = null;
            channel.port1.close();
          } catch (closeErr) {
            // A port that cannot be closed is left to the page's lifetime.
          }
        }
        resolve(value);
      };
      const timer = setTimeout(() => finish(false), 8000);
      try {
        channel = typeof MessageChannel === 'function' ? new MessageChannel() : null;
        if (!channel) {
          sw.controller.postMessage({ type: 'recache-shell' });
          finish(true);
          return;
        }
        channel.port1.onmessage = event => finish(Boolean(event.data && event.data.ok));
        sw.controller.postMessage({ type: 'recache-shell' }, [channel.port2]);
      } catch (err) {
        finish(false);
      }
    });
  }

  async function clearAppCache() {
    try {
      localStorage.removeItem('mj_search_cache');
      localStorage.removeItem('mj_ai_cache');

      if ('caches' in window) {
        const keys = await caches.keys();
        for (const key of keys) {
          await caches.delete(key);
        }
        // Deleting every cache also deletes the app shell. Ask the worker to put it
        // back, or the next offline open gets a page with no scripts or styles.
        const reprimed = await recacheAppShell();
        if (!reprimed) {
          if (window.App && window.App.showToast) {
            window.App.showToast('Failed to clear cache', 'error');
          }
          return;
        }
      }

      updateStorageDisplay();
      if (window.App && window.App.showToast) {
        window.App.showToast('Temporary cache purged successfully', 'success');
      }
    } catch (err) {
      console.error('Clear cache error:', err);
      if (window.App && window.App.showToast) {
        window.App.showToast('Failed to clear cache', 'error');
      }
    }
  }

  let resetting = false;
  async function resetWorkspace() {
    if (resetting) return;
    const confirmed = window.confirm(
      t('settings.backup_reset_confirm', 'WARNING: This will permanently delete all your notes, thoughts, journal entries, goals, and habits stored in this browser.\n\nAre you sure you want to completely reset your workspace?')
    );

    if (!confirmed) return;

    const doubleConfirm = window.prompt(
      t('settings.backup_reset_prompt', 'To confirm irreversible deletion, type RESET in capital letters below:')
    );

    if (doubleConfirm !== 'RESET') {
      if (window.App && window.App.showToast) {
        window.App.showToast('Reset cancelled', 'info');
      }
      return;
    }

    resetting = true;
    try {
      await window.MJStorage.resetLocalData();
    } catch (err) {
      resetting = false;
      if (window.App && window.App.showToast) {
        window.App.showToast('Local reset could not be completed.', 'error');
      }
      return;
    }

    if (window.App && window.App.showToast) {
      window.App.showToast('Workspace reset. Reloading app...', 'info');
    }

    setTimeout(() => {
      // Start onboarding without restoring the previous workspace's section.
      try { window.history.replaceState(null, '', window.location.href.split('#')[0]); } catch (e) {}
      window.location.reload();
    }, 1200);
  }

  function setupEventListeners() {

    const exportEncryptedBtn = document.getElementById('btn-export-encrypted');
    if (exportEncryptedBtn) {
      exportEncryptedBtn.addEventListener('click', () => {
        if (window.Backup && window.Backup.openExportEncryptedModal) {
          window.Backup.openExportEncryptedModal();
        }
      });
    }

    const reqPersistBtn = document.getElementById('btn-request-persistence');
    if (reqPersistBtn) {
      reqPersistBtn.addEventListener('click', async () => {
        if (window.MJStorage && window.MJStorage.requestPersistence) {
          const granted = await window.MJStorage.requestPersistence();
          updateStorageDisplay();
          if (window.App && window.App.showToast) {
            if (granted) {
              window.App.showToast('Persistent storage granted by browser', 'success');
            } else {
              window.App.showToast('Browser maintained default storage policy', 'info');
            }
          }
        }
      });
    }

    const exportJsonBtn = document.getElementById('export-btn');
    if (exportJsonBtn) {
      exportJsonBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportJSON();
        else localStorage.setItem('mj_last_export', new Date().toISOString());
      });
    }

    const exportVaultBtn = document.getElementById('btn-export-vault-zip');
    if (exportVaultBtn) {
      exportVaultBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportMarkdownVaultZip();
      });
    }

    const exportMdBtn = document.getElementById('btn-export-markdown');
    if (exportMdBtn) {
      exportMdBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportUnifiedMarkdown();
        else exportNotesToMarkdown();
      });
    }

    const exportTasksCsvBtn = document.getElementById('btn-export-tasks-csv');
    if (exportTasksCsvBtn) {
      exportTasksCsvBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportTasksCSV();
      });
    }

    const exportGoalsCsvBtn = document.getElementById('btn-export-goals-csv');
    if (exportGoalsCsvBtn) {
      exportGoalsCsvBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportGoalsCSV();
      });
    }

    const exportHabitsCsvBtn = document.getElementById('btn-export-habits-csv');
    if (exportHabitsCsvBtn) {
      exportHabitsCsvBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportHabitsCSV();
      });
    }

    const exportJournalCsvBtn = document.getElementById('btn-export-journal-csv');
    if (exportJournalCsvBtn) {
      exportJournalCsvBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportJournalCSV();
      });
    }

    const exportAllCsvZipBtn = document.getElementById('btn-export-all-csv-zip');
    if (exportAllCsvZipBtn) {
      exportAllCsvZipBtn.addEventListener('click', () => {
        if (window.Backup) window.Backup.exportAllCSVZip();
      });
    }

    const clearAppCacheBtn = document.getElementById('btn-clear-app-cache');
    if (clearAppCacheBtn) {
      clearAppCacheBtn.addEventListener('click', clearAppCache);
    }

    const wipeWorkspaceBtn = document.getElementById('btn-wipe-workspace');
    if (wipeWorkspaceBtn) {
      wipeWorkspaceBtn.addEventListener('click', resetWorkspace);
    }

    const removeStarterBtn = document.getElementById('btn-settings-remove-starter');
    if (removeStarterBtn) {
      removeStarterBtn.addEventListener('click', removeDemoData);
    }
    updateStarterDataState();
  }

  const module = {
    decodeHtmlEntities,
    htmlToMarkdown,
    exportNotesToMarkdown,
    exportNotesToTxt,
    updateStorageDisplay,
    updateStarterDataState,
    removeDemoData,
    clearAppCache,
    resetWorkspace,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.backup = module;
    window.Settings.updateStorageDisplay = updateStorageDisplay;
    window.Settings.exportNotesToMarkdown = exportNotesToMarkdown;
    window.Settings.exportNotesToTxt = exportNotesToTxt;
  }

  return module;
})();
