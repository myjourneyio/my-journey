/* ============================================
 * Settings Module - Account & Cloud Sync
 * ============================================ */

window.SettingsAccount = (function() {
  function t(key, params) { return window.I18n ? window.I18n.t(key, params) : (key || ''); }

  function updateSyncStatusDisplay() {
    const badge = document.getElementById('sync-status-badge');
    const userInfo = document.getElementById('sync-user-info');
    const lastTime = document.getElementById('sync-last-time');

    if (!badge) return;

    const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    const lastSync = localStorage.getItem('mj_last_sync');

    if (user && user.email) {
      badge.textContent = t('settings.sync_connected');
      badge.style.background = 'rgba(16, 185, 129, 0.15)';
      badge.style.color = 'var(--accent-success)';
      if (userInfo) userInfo.textContent = `Synced with Supabase account (${user.email})`;
    } else {
      badge.textContent = t('settings.sync_local_only');
      badge.style.background = 'rgba(107, 114, 128, 0.15)';
      badge.style.color = 'var(--text-secondary)';
      if (userInfo) userInfo.textContent = t('settings.backup_local_explanation');
    }

    if (lastTime) {
      if (lastSync) {
        try {
          const d = new Date(lastSync);
          const timeText = d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          lastTime.textContent = t('settings.sync_last_synced', { time: timeText });
        } catch (e) {
          lastTime.textContent = t('settings.sync_last_recently');
        }
      } else {
        lastTime.textContent = user ? t('settings.sync_last_never') : t('settings.sync_local_active');
      }
    }
  }

  // Writes that stopped retrying are kept, not discarded, so this row can offer
  // to send them again. It stays hidden while nothing is waiting.
  function refreshFailedSyncRow() {
    const row = document.getElementById('failed-sync-row');
    const text = document.getElementById('failed-sync-text');
    if (!row) return;
    const count = window.Auth && typeof window.Auth.getFailedSyncCount === 'function'
      ? window.Auth.getFailedSyncCount()
      : 0;
    if (!count) {
      row.style.display = 'none';
      return;
    }
    if (text) text.textContent = t('settings.failed_sync_message', { count });
    row.style.display = 'flex';
  }

  async function retryFailedSync() {
    const btn = document.getElementById('btn-retry-failed-sync');
    if (!window.Auth || typeof window.Auth.retryFailedSync !== 'function') return;
    if (btn) btn.disabled = true;
    let result = null;
    try {
      result = await window.Auth.retryFailedSync();
    } catch (err) {
      result = { success: false };
    }
    if (btn) btn.disabled = false;
    refreshFailedSyncRow();
    if (window.App && window.App.showToast) {
      window.App.showToast(
        result && result.success ? t('settings.failed_sync_done') : t('settings.failed_sync_still'),
        result && result.success ? 'success' : 'error'
      );
    }
  }

  async function triggerSyncNow() {
    const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    const syncBtn = document.getElementById('btn-sync-now');
    const syncIcon = document.getElementById('sync-btn-icon');
    const syncText = document.getElementById('sync-btn-text');

    if (!user) {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('sync.saved_on_device_toast'), 'info');
      }
      return;
    }

    if (syncBtn) syncBtn.disabled = true;
    if (syncIcon) syncIcon.classList.add('rotating');
    if (syncText) syncText.textContent = t('settings.sync_syncing');

    try {
      let success = false;
      try {
        if (window.Auth && typeof window.Auth.syncBidirectional === 'function') {
          const result = await window.Auth.syncBidirectional();
          success = Boolean(result && result.success === true);
        } else {
          const upload = window.Auth && typeof window.Auth.uploadToCloud === 'function'
            ? await window.Auth.uploadToCloud() : null;
          const download = window.Auth && typeof window.Auth.syncFromCloud === 'function'
            ? await window.Auth.syncFromCloud() : null;
          success = Boolean(upload && upload.success === true && download && download.success === true);
        }
      } catch (err) {
        console.error('Cloud sync error:', err);
      }
      if (!success) {
        if (window.App && typeof window.App.showToast === 'function') {
          window.App.showToast(t('sync.retry_needed'), 'error');
        }
        return;
      }

      try {
        localStorage.setItem('mj_last_sync', new Date().toISOString());
      } catch (err) { console.warn('Could not refresh local sync details'); }
      try {
        updateSyncStatusDisplay();
      } catch (err) { console.warn('Could not refresh local sync details'); }
      try {
        if (window.Settings && typeof window.Settings.updateStorageDisplay === 'function') {
          await window.Settings.updateStorageDisplay();
        }
      } catch (err) { console.warn('Could not refresh local sync details'); }
      if (window.App && typeof window.App.showToast === 'function') {
        window.App.showToast(t('sync.sync_success_toast'), 'success');
      }
    } finally {
      if (syncBtn) syncBtn.disabled = false;
      if (syncIcon) syncIcon.classList.remove('rotating');
      if (syncText) syncText.textContent = t('settings.sync_sync_now');
    }
  }

  function setupEventListeners() {
    // A write can be set aside during any sync, not only while Settings is open.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('myjourney:sync-status', refreshFailedSyncRow);
    }

    const retryFailedBtn = document.getElementById('btn-retry-failed-sync');
    if (retryFailedBtn) {
      retryFailedBtn.addEventListener('click', retryFailedSync);
    }
    refreshFailedSyncRow();

    const syncNowBtn = document.getElementById('btn-sync-now');
    if (syncNowBtn) {
      syncNowBtn.addEventListener('click', triggerSyncNow);
    }

    const settingsSyncNow = document.getElementById('settings-sync-now');
    if (settingsSyncNow) {
      settingsSyncNow.addEventListener('click', triggerSyncNow);
    }

    const settingsSignIn = document.getElementById('settings-open-sign-in');
    if (settingsSignIn) {
      settingsSignIn.addEventListener('click', () => {
        if (window.Auth && window.Auth.openSignIn) window.Auth.openSignIn();
      });
    }

    const settingsSignOut = document.getElementById('settings-sign-out');
    if (settingsSignOut) {
      settingsSignOut.addEventListener('click', () => {
        if (window.Auth && window.Auth.signOut) window.Auth.signOut();
      });
    }

    const deleteCloudDataBtn = document.getElementById('btn-delete-cloud-data');
    if (deleteCloudDataBtn) {
      deleteCloudDataBtn.addEventListener('click', () => {
        const confirmed = window.confirm(
          'Delete Cloud Data:\n\nAre you sure you want to delete all synced notes, habits, goals, and tasks stored in Supabase?\n\nYour local data on this device will NOT be deleted.'
        );
        if (confirmed && window.Auth && window.Auth.deleteCloudAccountAndData) {
          window.Auth.deleteCloudAccountAndData();
        }
      });
    }

    // Deletes the login account itself. Separate from the cloud-copy action above
    // so the destructive one is always clearly labelled and always confirmed.
    const deleteAccountBtn = document.getElementById('btn-delete-account');
    if (deleteAccountBtn) {
      deleteAccountBtn.addEventListener('click', () => {
        const message = window.I18n
          ? window.I18n.t('settings.account_delete_confirm')
          : 'Delete your account? This removes your account and everything linked to it, and clears this device. This cannot be undone.';
        if (!window.confirm(message)) return;
        if (window.Auth && window.Auth.deleteAccount) window.Auth.deleteAccount();
      });
    }
  }

  const module = {
    updateSyncStatusDisplay,
    triggerSyncNow,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.account = module;
    window.Settings.updateSyncStatusDisplay = updateSyncStatusDisplay;
  }

  return module;
})();
