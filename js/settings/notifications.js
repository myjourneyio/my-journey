/* ============================================
 * Settings Module - Notifications
 * ============================================ */

window.SettingsNotifications = (function() {
  let getSettingsFn = null;
  let persistSettingsFn = null;
  let recomputeDirtyStateFn = null;

  // Permission is granted at system level, which the user just did explicitly, so the
  // setting is stored now rather than left in the draft where Cancel would contradict it.
  function commitEnabled(notificationSettings) {
    if (notificationSettings) notificationSettings.enabled = true;
    const saveError = typeof persistSettingsFn === 'function'
      ? persistSettingsFn()
      : (window.Settings && typeof window.Settings.saveSettings === 'function' ? window.Settings.saveSettings() : null);
    if (saveError) {
      // Nothing was stored, so the toggle must not stay on and must not be announced.
      if (notificationSettings) notificationSettings.enabled = false;
      if (window.App && window.App.showToast) {
        window.App.showToast(t('storage.write_failed_banner'), 'error');
      }
      return false;
    }
    if (typeof recomputeDirtyStateFn === 'function') recomputeDirtyStateFn();
    return true;
  }

  function t(key, params) { return window.I18n ? window.I18n.t(key, params) : (key || ''); }

  function setPermissionLabel(element, key) {
    // Modal translation runs after Settings populates the permission state.
    element.setAttribute('data-i18n', key);
    element.textContent = t(key);
  }

  function isNativePlatform() {
    return typeof window !== 'undefined' && window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform();
  }

  // The Android app has no browser Notification API to ask, so the OS permission is read
  // from the plugin. Without this the badge said "Not Enabled" for a permission the user
  // had already granted.
  function readNativeNotificationPermission() {
    const plugins = typeof window !== 'undefined' && window.Capacitor ? window.Capacitor.Plugins : null;
    const localNotifs = plugins && plugins.LocalNotifications;
    if (!localNotifs || typeof localNotifs.checkPermissions !== 'function') return Promise.resolve('');
    return Promise.resolve()
      .then(() => localNotifs.checkPermissions())
      .then((res) => {
        const state = res && (res.display || res.receive);
        if (state === 'granted' || state === 'denied') return state;
        if (state === 'prompt' || state === 'prompt-with-rationale') return 'default';
        return '';
      })
      .catch(() => '');
  }

  function updateNotificationBadge() {
    const badge = document.getElementById('notification-permission-badge');
    const btnText = document.getElementById('btn-notification-perm-text');
    if (!badge) return;

    let perm = 'unsupported';
    const native = isNativePlatform();
    if (typeof window !== 'undefined' && 'Notification' in window) {
      perm = window.Notification.permission;
    } else if (native) {
      perm = 'default';
    }

    applyNotificationBadge(badge, btnText, perm);

    if (native && perm !== 'granted' && perm !== 'denied') {
      readNativeNotificationPermission().then((state) => {
        if (state && state !== perm && badge.isConnected !== false) {
          applyNotificationBadge(badge, btnText, state);
        }
      });
    }
  }

  function applyNotificationBadge(badge, btnText, perm) {
    if (perm === 'granted') {
      setPermissionLabel(badge, 'settings.notif_active');
      badge.style.background = 'rgba(16, 185, 129, 0.12)';
      badge.style.color = '#10B981';
      if (btnText) setPermissionLabel(btnText, 'settings.notif_enabled');
    } else if (perm === 'denied') {
      setPermissionLabel(badge, 'settings.notif_blocked');
      badge.style.background = 'rgba(239, 68, 68, 0.1)';
      badge.style.color = '#EF4444';
      if (btnText) setPermissionLabel(btnText, 'settings.notif_blocked_browser');
    } else if (perm === 'default') {
      setPermissionLabel(badge, 'settings.notif_not_enabled');
      badge.style.background = 'rgba(0, 0, 0, 0.06)';
      badge.style.color = 'var(--text-secondary)';
      if (btnText) setPermissionLabel(btnText, 'settings.notif_enable_btn');
    } else {
      setPermissionLabel(badge, 'settings.notif_unsupported');
      badge.style.background = 'rgba(239, 68, 68, 0.1)';
      badge.style.color = '#EF4444';
      if (btnText) setPermissionLabel(btnText, 'settings.notif_unavailable');
    }
  }

  async function requestNotificationPermission() {
    // 1. Capacitor native platform (Android / iOS)
    if (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      if (window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications && typeof window.Capacitor.Plugins.LocalNotifications.requestPermissions === 'function') {
        try {
          const res = await window.Capacitor.Plugins.LocalNotifications.requestPermissions();
          if (res && (res.display === 'granted' || res.receive === 'granted')) {
            return 'granted';
          }
          return 'denied';
        } catch (err) {
          console.warn('Capacitor LocalNotifications permission request failed', err);
        }
      }
      if (window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications && typeof window.Capacitor.Plugins.PushNotifications.requestPermissions === 'function') {
        try {
          const res = await window.Capacitor.Plugins.PushNotifications.requestPermissions();
          if (res && (res.receive === 'granted' || res.display === 'granted')) {
            return 'granted';
          }
          return 'denied';
        } catch (err) {
          console.warn('Capacitor PushNotifications permission request failed', err);
        }
      }
    }

    // 2. Standard Web Notification API (supported by browsers and Capacitor Android WebView with POST_NOTIFICATIONS)
    if (typeof window !== 'undefined' && 'Notification' in window && typeof window.Notification.requestPermission === 'function') {
      try {
        const promise = window.Notification.requestPermission();
        if (promise && typeof promise.then === 'function') {
          return await promise;
        }
        return await new Promise((resolve) => {
          window.Notification.requestPermission((result) => resolve(result));
        });
      } catch (err) {
        console.warn('Notification.requestPermission error', err);
        return 'denied';
      }
    }

    return 'denied';
  }

  async function handleReminderTurnedOn(notificationSettings, markSettingsDirty) {
    let currentPerm = 'default';
    if (typeof window !== 'undefined' && 'Notification' in window) {
      currentPerm = window.Notification.permission;
    }
    if (currentPerm !== 'granted') {
      const res = await requestNotificationPermission();
      updateNotificationBadge();
      if (res === 'granted') {
        if (!commitEnabled(notificationSettings)) return res;
        if (typeof markSettingsDirty === 'function') markSettingsDirty();
        playNotificationSound('chime');
        if (window.App && window.App.showToast) {
          window.App.showToast(t('settings.notif_enabled_toast') || 'Notifications enabled.', 'success');
        }
      } else {
        // If denied, keep in-app toast fallback and show short translated message
        if (window.App && window.App.showToast) {
          window.App.showToast(t('settings.notif_denied_fallback') || 'Notification permission denied. In-app reminders will continue as toasts.', 'info');
        }
      }
      return res;
    }
    return 'granted';
  }

  // Share audio setup only within the current synchronous burst of alerts.
  let burstContext;
  function playNotificationSound(soundType) {
    const current = (window.Settings && typeof window.Settings.getNotificationSettings === 'function')
      ? window.Settings.getNotificationSettings()
      : (typeof getSettingsFn === 'function' ? getSettingsFn() : null);
    const sType = soundType || (current && current.sound) || 'chime';
    if (sType === 'mute') return;

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!burstContext) {
        burstContext = new AudioCtx();
        Promise.resolve().then(() => { burstContext = null; });
      }
      const ctx = burstContext;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (sType === 'gentle') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, ctx.currentTime);
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
      } else {
        // Soft chime
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(587.33, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
        osc.start();
        osc.stop(ctx.currentTime + 0.4);
      }
    } catch (e) {
      console.warn('Audio playback not permitted yet', e);
    }
  }

  function syncControls(notificationSettings) {
    if (!notificationSettings) return;

    const startOfWeekSelect = document.getElementById('notif-start-of-week');
    if (startOfWeekSelect) startOfWeekSelect.value = notificationSettings.startOfWeek || 'monday';

    const soundSelect = document.getElementById('notif-sound-select');
    if (soundSelect) soundSelect.value = notificationSettings.sound || 'chime';

    const dailyTimeInput = document.getElementById('notif-daily-time');
    if (dailyTimeInput) dailyTimeInput.value = notificationSettings.dailyReminderTime || '20:00';

    const dailyToggle = document.getElementById('notif-daily-toggle');
    if (dailyToggle) dailyToggle.checked = notificationSettings.dailyReminder !== false;

    const dueToggle = document.getElementById('notif-due-toggle');
    if (dueToggle) dueToggle.checked = notificationSettings.dueReminders !== false;

    const streakToggle = document.getElementById('notif-streak-toggle');
    if (streakToggle) streakToggle.checked = notificationSettings.streakReminders !== false;

    const weeklyToggle = document.getElementById('notif-weekly-digest');
    if (weeklyToggle) weeklyToggle.checked = notificationSettings.weeklyDigest !== false;

    updateNotificationBadge();
  }

  function readControls(notificationSettings) {
    if (!notificationSettings) return;

    const startOfWeekSelect = document.getElementById('notif-start-of-week');
    if (startOfWeekSelect) notificationSettings.startOfWeek = startOfWeekSelect.value;

    const soundSelect = document.getElementById('notif-sound-select');
    if (soundSelect) notificationSettings.sound = soundSelect.value;

    const dailyTimeInput = document.getElementById('notif-daily-time');
    if (dailyTimeInput) notificationSettings.dailyReminderTime = dailyTimeInput.value;

    const dailyToggle = document.getElementById('notif-daily-toggle');
    if (dailyToggle) notificationSettings.dailyReminder = dailyToggle.checked;

    const dueToggle = document.getElementById('notif-due-toggle');
    if (dueToggle) notificationSettings.dueReminders = dueToggle.checked;

    const streakToggle = document.getElementById('notif-streak-toggle');
    if (streakToggle) notificationSettings.streakReminders = streakToggle.checked;

    const weeklyToggle = document.getElementById('notif-weekly-digest');
    if (weeklyToggle) notificationSettings.weeklyDigest = weeklyToggle.checked;
  }

  function setupEventListeners(options) {
    const opts = options || {};
    const markSettingsDirty = opts.markSettingsDirty || function() {};
    const getNotificationSettings = opts.getNotificationSettings || function() {
      return (window.Settings && window.Settings.getNotificationSettings) ? window.Settings.getNotificationSettings() : {};
    };
    getSettingsFn = typeof opts.getNotificationSettings === 'function' ? opts.getNotificationSettings : null;
    persistSettingsFn = typeof opts.saveSettings === 'function' ? opts.saveSettings : null;
    recomputeDirtyStateFn = typeof opts.recomputeDirtyState === 'function' ? opts.recomputeDirtyState : null;
    const notificationSettings = getNotificationSettings();

    const startOfWeekSelect = document.getElementById('notif-start-of-week');
    if (startOfWeekSelect) {
      startOfWeekSelect.addEventListener('change', (e) => {
        notificationSettings.startOfWeek = e.target.value;
        markSettingsDirty();
      });
    }

    const soundSelect = document.getElementById('notif-sound-select');
    if (soundSelect) {
      soundSelect.addEventListener('change', (e) => {
        notificationSettings.sound = e.target.value;
        markSettingsDirty();
      });
    }

    const testSoundBtn = document.getElementById('btn-test-sound');
    if (testSoundBtn) {
      testSoundBtn.addEventListener('click', () => {
        playNotificationSound();
      });
    }

    const permBtn = document.getElementById('btn-request-notification-perm');
    if (permBtn) {
      permBtn.addEventListener('click', async () => {
        const res = await requestNotificationPermission();
        updateNotificationBadge();
        if (res === 'granted') {
          if (!commitEnabled(notificationSettings)) return;
          markSettingsDirty();
          playNotificationSound('chime');
          if (window.App && window.App.showToast) {
            window.App.showToast(t('settings.notif_enabled_toast') || 'Notifications enabled.', 'success');
          }
        } else {
          // If denied, keep in-app toast fallback and show short translated message
          if (window.App && window.App.showToast) {
            window.App.showToast(t('settings.notif_denied_fallback') || 'Notification permission denied. In-app reminders will continue as toasts.', 'info');
          }
        }
      });
    }

    const dailyTimeInput = document.getElementById('notif-daily-time');
    if (dailyTimeInput) {
      dailyTimeInput.addEventListener('change', (e) => {
        notificationSettings.dailyReminderTime = e.target.value;
        markSettingsDirty();
      });
    }

    const dailyToggle = document.getElementById('notif-daily-toggle');
    if (dailyToggle) {
      dailyToggle.addEventListener('change', async (e) => {
        notificationSettings.dailyReminder = e.target.checked;
        markSettingsDirty();
        if (e.target.checked) {
          await handleReminderTurnedOn(notificationSettings, markSettingsDirty);
        }
      });
    }

    const dueToggle = document.getElementById('notif-due-toggle');
    if (dueToggle) {
      dueToggle.addEventListener('change', async (e) => {
        notificationSettings.dueReminders = e.target.checked;
        markSettingsDirty();
        if (e.target.checked) {
          await handleReminderTurnedOn(notificationSettings, markSettingsDirty);
        }
      });
    }

    const streakToggle = document.getElementById('notif-streak-toggle');
    if (streakToggle) {
      streakToggle.addEventListener('change', async (e) => {
        notificationSettings.streakReminders = e.target.checked;
        markSettingsDirty();
        if (e.target.checked) {
          await handleReminderTurnedOn(notificationSettings, markSettingsDirty);
        }
      });
    }

    const weeklyToggle = document.getElementById('notif-weekly-digest');
    if (weeklyToggle) {
      weeklyToggle.addEventListener('change', async (e) => {
        notificationSettings.weeklyDigest = e.target.checked;
        markSettingsDirty();
        if (e.target.checked) {
          await handleReminderTurnedOn(notificationSettings, markSettingsDirty);
        }
      });
    }
  }

  const module = {
    updateNotificationBadge,
    playNotificationSound,
    requestNotificationPermission,
    handleReminderTurnedOn,
    syncControls,
    readControls,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.notifications = module;
    window.Settings.playNotificationSound = playNotificationSound;
  }

  return module;
})();
