/* ============================================
 * First-Run Permissions Sheet - My Journey
 * Explains optional local notification permission once after onboarding.
 * ============================================ */

window.PermissionsSheet = (function() {
  const SEEN_KEY = 'mj_permissions_sheet_seen';
  const MODAL_ID = 'modal-permissions';
  let wired = false;

  function hasSeen() {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(SEEN_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function markSeen() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SEEN_KEY, '1');
      }
    } catch (e) {}
  }

  function isElementHidden(el) {
    if (!el) return true;
    if (el.hidden) return true;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') return true;
    if (el.style && el.style.display === 'none') return true;
    return false;
  }

  function isAuthScreenOpen() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
    const authScreen = document.getElementById('auth-screen');
    if (!authScreen) return false;
    if (authScreen.classList && typeof authScreen.classList.contains === 'function' && authScreen.classList.contains('is-open')) {
      return true;
    }
    return !isElementHidden(authScreen);
  }

  function isAppLockOpen() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
    const lockScreen = document.getElementById('app-lock-screen');
    return Boolean(lockScreen && lockScreen.style && lockScreen.style.display === 'flex');
  }

  function isNativeApp() {
    return typeof window !== 'undefined' &&
      Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  }

  function getNativeLocalNotifications() {
    if (typeof window === 'undefined') return null;
    return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) || window.LocalNotifications || null;
  }

  function getWebPermission() {
    if (typeof window !== 'undefined' && 'Notification' in window && window.Notification && window.Notification.permission) {
      return window.Notification.permission;
    }
    return 'default';
  }

  function enableNotificationsPreference() {
    try {
      if (window.Settings && typeof window.Settings.getNotificationSettings === 'function') {
        const s = window.Settings.getNotificationSettings();
        if (s) s.enabled = true;
      }
      if (typeof localStorage !== 'undefined') {
        let parsed = {};
        try {
          const raw = localStorage.getItem('mj_notification_settings');
          if (raw) parsed = JSON.parse(raw) || {};
        } catch (e) {}
        parsed.enabled = true;
        localStorage.setItem('mj_notification_settings', JSON.stringify(parsed));
      }
      if (window.SettingsNotifications && typeof window.SettingsNotifications.updateNotificationBadge === 'function') {
        window.SettingsNotifications.updateNotificationBadge();
      }
      if (window.Reminders && typeof window.Reminders.checkReminders === 'function') {
        window.Reminders.checkReminders();
      }
    } catch (e) {}
  }

  async function requestNotificationPermission() {
    if (window.Reminders && typeof window.Reminders.requestNotificationPermission === 'function') {
      return window.Reminders.requestNotificationPermission();
    }
    if (window.SettingsNotifications && typeof window.SettingsNotifications.requestNotificationPermission === 'function') {
      return window.SettingsNotifications.requestNotificationPermission();
    }
    return 'denied';
  }

  function closeSheet() {
    markSeen();
    if (typeof document === 'undefined') return;
    const modal = document.getElementById(MODAL_ID);
    if (!modal || !modal.classList || !modal.classList.contains('active')) return;
    if (window.App && typeof window.App.closeModal === 'function') {
      window.App.closeModal(MODAL_ID);
    } else {
      modal.classList.remove('active');
      if (typeof modal.setAttribute === 'function') modal.setAttribute('aria-hidden', 'true');
    }
  }

  async function handleAllowClick() {
    markSeen();
    closeSheet();
    const result = await requestNotificationPermission();
    if (result === 'granted') {
      enableNotificationsPreference();
    }
    return result;
  }

  function wireControls() {
    if (wired || typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    wired = true;
    const allowBtn = document.getElementById('perm-sheet-allow-btn');
    const laterBtn = document.getElementById('perm-sheet-later-btn');
    const closeBtn = document.getElementById('perm-sheet-close-btn');
    if (allowBtn && typeof allowBtn.addEventListener === 'function') {
      allowBtn.addEventListener('click', () => { handleAllowClick(); });
    }
    if (laterBtn && typeof laterBtn.addEventListener === 'function') {
      laterBtn.addEventListener('click', () => { closeSheet(); });
    }
    if (closeBtn && typeof closeBtn.addEventListener === 'function') {
      closeBtn.addEventListener('click', () => { closeSheet(); });
    }
  }

  function openSheet() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
    const modal = document.getElementById(MODAL_ID);
    if (!modal) return false;
    wireControls();
    if (window.App && typeof window.App.openModal === 'function') {
      window.App.openModal(MODAL_ID);
    } else {
      if (modal.classList) modal.classList.add('active');
      if (typeof modal.setAttribute === 'function') modal.setAttribute('aria-hidden', 'false');
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons({ root: modal });
    }
    return true;
  }

  function maybeShow() {
    if (hasSeen()) return false;
    if (isAuthScreenOpen() || isAppLockOpen()) return false;

    const native = isNativeApp();
    const localNotifs = native ? getNativeLocalNotifications() : null;
    if (native && localNotifs && typeof localNotifs.checkPermissions === 'function') {
      return Promise.resolve(localNotifs.checkPermissions())
        .then((res) => {
          const state = res && (res.display || res.receive);
          if (state === 'granted' || state === 'denied') {
            markSeen();
            return false;
          }
          if (hasSeen() || isAuthScreenOpen() || isAppLockOpen()) return false;
          return openSheet();
        })
        .catch(() => {
          if (hasSeen() || isAuthScreenOpen() || isAppLockOpen()) return false;
          return openSheet();
        });
    }

    const webPerm = getWebPermission();
    if (webPerm === 'granted' || webPerm === 'denied') {
      markSeen();
      return false;
    }

    return openSheet();
  }

  function _resetForTesting() {
    wired = false;
  }

  return {
    SEEN_KEY,
    MODAL_ID,
    hasSeen,
    markSeen,
    isAuthScreenOpen,
    maybeShow,
    openSheet,
    closeSheet,
    handleAllowClick,
    _resetForTesting
  };
})();
