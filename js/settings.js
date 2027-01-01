/* ============================================
 * Settings Core Module
 * Handles UI, Appearance, Data, and System Preferences
 * ============================================ */

window.Settings = (function() {
  function t(key, fallback, params) {
    let actualFallback = typeof fallback === 'string' ? fallback : undefined;
    let actualParams = typeof fallback === 'object' && fallback !== null ? fallback : params;
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key, actualParams);
      if (val && val !== key) return val;
    }
    if (typeof actualFallback === 'string') {
      if (actualParams && typeof actualParams === 'object') {
        return actualFallback.replace(/\{(\w+)\}/g, (m, k) => (k in actualParams ? actualParams[k] : m));
      }
      return actualFallback;
    }
    return key || '';
  }

  function getScrollBehavior() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.getScrollBehavior === 'function') {
      return window.App.getScrollBehavior();
    }
    if (typeof document !== 'undefined') {
      if (document.body && document.body.dataset && document.body.dataset.reducedMotion === 'true') {
        return 'auto';
      }
      if (document.documentElement && document.documentElement.dataset && document.documentElement.dataset.reducedMotion === 'true') {
        return 'auto';
      }
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mql && mql.matches) return 'auto';
      } catch (e) {}
    }
    return 'smooth';
  }

  const UI_SETTINGS_KEY = 'mj_ui_settings';
  const NOTE_SETTINGS_KEY = 'mj_note_settings';
  const NOTIFICATION_SETTINGS_KEY = 'mj_notification_settings';
  const SECURITY_SETTINGS_KEY = 'mj_security_settings';
  const ACCESSIBILITY_SETTINGS_KEY = 'mj_accessibility_settings';

  const ACCENT_PRESETS = {
    default: {
      light: {
        primary: '#2A59FF',
        hover: '#1F4AE6',
        active: '#183DC9',
        solid: '#2A59FF',
        solidHover: '#1F4AE6',
        solidActive: '#183DC9',
        subtle: 'rgba(42, 89, 255, 0.06)',
        subtleBorder: 'rgba(42, 89, 255, 0.22)',
        glow: 'rgba(42, 89, 255, 0.25)',
        contrast: '#FFFFFF'
      },
      dark: {
        primary: '#6B8AFF',
        hover: '#829DFF',
        active: '#5B7FFF',
        solid: '#3D63F0',
        solidHover: '#3456D6',
        solidActive: '#2F4CC4',
        subtle: 'rgba(107, 138, 255, 0.16)',
        subtleBorder: 'rgba(107, 138, 255, 0.28)',
        glow: 'rgba(107, 138, 255, 0.3)',
        contrast: '#FFFFFF'
      }
    },
    terracotta: {
      light: {
        primary: '#E07A5F',
        hover: '#D0694E',
        active: '#BF593E',
        subtle: 'rgba(224, 122, 95, 0.12)',
        subtleBorder: 'rgba(224, 122, 95, 0.25)',
        glow: 'rgba(224, 122, 95, 0.25)',
        contrast: '#FFFFFF'
      },
      dark: {
        primary: '#F28E75',
        hover: '#FA9E87',
        active: '#E07A5F',
        subtle: 'rgba(242, 142, 117, 0.18)',
        subtleBorder: 'rgba(242, 142, 117, 0.32)',
        glow: 'rgba(242, 142, 117, 0.35)',
        contrast: '#FFFFFF'
      }
    },
    emerald: {
      light: {
        primary: '#10B981',
        hover: '#059669',
        active: '#047857',
        subtle: 'rgba(16, 185, 129, 0.12)',
        subtleBorder: 'rgba(16, 185, 129, 0.25)',
        glow: 'rgba(16, 185, 129, 0.25)',
        contrast: '#FFFFFF'
      },
      dark: {
        primary: '#34D399',
        hover: '#4ADE80',
        active: '#10B981',
        subtle: 'rgba(52, 211, 153, 0.18)',
        subtleBorder: 'rgba(52, 211, 153, 0.32)',
        glow: 'rgba(52, 211, 153, 0.35)',
        contrast: '#FFFFFF'
      }
    },
    ocean: {
      light: {
        primary: '#0284C7',
        hover: '#0369A1',
        active: '#075985',
        subtle: 'rgba(2, 132, 199, 0.12)',
        subtleBorder: 'rgba(2, 132, 199, 0.25)',
        glow: 'rgba(2, 132, 199, 0.25)',
        contrast: '#FFFFFF'
      },
      dark: {
        primary: '#38BDF8',
        hover: '#60A5FA',
        active: '#0284C7',
        subtle: 'rgba(56, 189, 248, 0.18)',
        subtleBorder: 'rgba(56, 189, 248, 0.32)',
        glow: 'rgba(56, 189, 248, 0.35)',
        contrast: '#FFFFFF'
      }
    },
    violet: {
      light: {
        primary: '#8B5CF6',
        hover: '#7C3AED',
        active: '#6D28D9',
        subtle: 'rgba(139, 92, 246, 0.12)',
        subtleBorder: 'rgba(139, 92, 246, 0.25)',
        glow: 'rgba(139, 92, 246, 0.25)',
        contrast: '#FFFFFF'
      },
      dark: {
        primary: '#A78BFA',
        hover: '#C4B5FD',
        active: '#8B5CF6',
        subtle: 'rgba(167, 139, 250, 0.18)',
        subtleBorder: 'rgba(167, 139, 250, 0.32)',
        glow: 'rgba(167, 139, 250, 0.35)',
        contrast: '#FFFFFF'
      }
    },
    rose: {
      light: {
        primary: '#F43F5E',
        hover: '#E11D48',
        active: '#BE123C',
        subtle: 'rgba(244, 63, 94, 0.12)',
        subtleBorder: 'rgba(244, 63, 94, 0.25)',
        glow: 'rgba(244, 63, 94, 0.25)',
        contrast: '#FFFFFF'
      },
      dark: {
        primary: '#FB7185',
        hover: '#FDA4AF',
        active: '#F43F5E',
        subtle: 'rgba(251, 113, 133, 0.18)',
        subtleBorder: 'rgba(251, 113, 133, 0.32)',
        glow: 'rgba(251, 113, 133, 0.35)',
        contrast: '#FFFFFF'
      }
    },
    amber: {
      light: {
        primary: '#D97706',
        hover: '#B45309',
        active: '#92400E',
        subtle: 'rgba(217, 119, 6, 0.12)',
        subtleBorder: 'rgba(217, 119, 6, 0.25)',
        glow: 'rgba(217, 119, 6, 0.25)',
        contrast: '#FFFFFF'
      },
      dark: {
        primary: '#FBBF24',
        hover: '#FCD34D',
        active: '#F59E0B',
        subtle: 'rgba(251, 191, 36, 0.18)',
        subtleBorder: 'rgba(251, 191, 36, 0.32)',
        glow: 'rgba(251, 191, 36, 0.35)',
        contrast: '#FFFFFF'
      }
    }
  };

  let uiSettings = {
    fontFamily: "'Inter', sans-serif",
    fontSize: "16px",
    accentColor: "default",
    density: "comfortable"
  };

  let noteSettings = {
    defaultView: "grid",
    defaultSort: "created_desc",
    defaultColor: "#FFF9C4",
    showPreview: true,
    showTimestamps: true,
    confirmDelete: true
  };

  let notificationSettings = {
    enabled: false,
    dailyReminder: true,
    dailyReminderTime: "20:00",
    dueReminders: true,
    streakReminders: true,
    startOfWeek: "monday",
    weeklyDigest: true,
    sound: "chime"
  };

  let securitySettings = {
    pinEnabled: false,
    hashedPin: '',
    privacyBlur: false,
    autoLock: 'never'
  };

  let accessibilitySettings = {
    textDirection: 'ltr',
    autoDirectionDetection: true,
    highContrast: false,
    reduceMotion: false
  };

  let inactivityTimer = null;
  let savedSnapshot = null;
  let hasUnsavedChanges = false;
  let draftThemeMode = null;

  function init() {
    loadSettings();
    applySettings();
    initSecurity();
    setupEventListeners();
    captureSettingsSnapshot();
    // Lock at launch when a PIN is configured.
    lockApp();
  }

  function loadSettings() {
    try {
      const savedUI = localStorage.getItem(UI_SETTINGS_KEY);
      if (savedUI) uiSettings = { ...uiSettings, ...JSON.parse(savedUI) };

      const savedNotes = localStorage.getItem(NOTE_SETTINGS_KEY);
      if (savedNotes) noteSettings = { ...noteSettings, ...JSON.parse(savedNotes) };

      const savedNotifs = localStorage.getItem(NOTIFICATION_SETTINGS_KEY);
      if (savedNotifs) notificationSettings = { ...notificationSettings, ...JSON.parse(savedNotifs) };

      const savedSecurity = localStorage.getItem(SECURITY_SETTINGS_KEY);
      if (savedSecurity) securitySettings = { ...securitySettings, ...JSON.parse(savedSecurity) };
      if (!securitySettings.hashedPin) securitySettings.pinEnabled = false;

      const savedAccess = localStorage.getItem(ACCESSIBILITY_SETTINGS_KEY);
      if (savedAccess) accessibilitySettings = { ...accessibilitySettings, ...JSON.parse(savedAccess) };
      if (window.I18n && window.I18n.getDirection) {
        accessibilitySettings.textDirection = window.I18n.getDirection();
      } else {
        const loc = localStorage.getItem('mj_locale') || localStorage.getItem('mj_language');
        if (loc === 'ar') accessibilitySettings.textDirection = 'rtl';
      }
    } catch (e) {
      console.error('Failed to load settings', e);
    }
  }

  // Returns null when everything was stored, or the error that stopped it, so the
  // caller can say so instead of announcing a save that did not happen.
  function saveSettings() {
    try {
      localStorage.setItem(UI_SETTINGS_KEY, JSON.stringify(uiSettings));
      localStorage.setItem(NOTE_SETTINGS_KEY, JSON.stringify(noteSettings));
      localStorage.setItem(NOTIFICATION_SETTINGS_KEY, JSON.stringify(notificationSettings));
      localStorage.setItem(SECURITY_SETTINGS_KEY, JSON.stringify(securitySettings));
      localStorage.setItem(ACCESSIBILITY_SETTINGS_KEY, JSON.stringify(accessibilitySettings));
      // The reminder time can change here, so Android's copy of the schedule is refreshed
      // with the settings that were just written.
      if (window.Reminders && typeof window.Reminders.syncNativeSchedule === 'function') {
        window.Reminders.syncNativeSchedule();
      }
      return null;
    } catch (e) {
      console.error('Failed to save settings', e);
      return e;
    }
  }

  function applySettings() {
    // 1. Font Family & Size
    document.documentElement.style.setProperty('--font-body', uiSettings.fontFamily);
    document.documentElement.style.setProperty('--base-font-size', uiSettings.fontSize);

    // 2. Accent Color (Dynamically adapts to Night & Day themes)
    const isDark = (document.body.dataset.theme === 'dark' || document.documentElement.dataset.theme === 'dark');
    const presetKey = uiSettings.accentColor || 'default';
    const targets = [document.documentElement, document.body];

    if (presetKey !== 'default' && ACCENT_PRESETS[presetKey]) {
      const preset = ACCENT_PRESETS[presetKey];
      const accent = isDark ? (preset.dark || preset.light || preset) : (preset.light || preset);
      targets.forEach(el => {
        if (!el) return;
        el.style.setProperty('--accent-primary', accent.primary);
        el.style.setProperty('--accent-hover', accent.hover);
        el.style.setProperty('--accent-active', accent.active);
        el.style.setProperty('--accent-solid', accent.solid || accent.primary);
        el.style.setProperty('--accent-solid-hover', accent.solidHover || accent.hover);
        el.style.setProperty('--accent-solid-active', accent.solidActive || accent.active);
        el.style.setProperty('--accent-subtle', accent.subtle);
        el.style.setProperty('--accent-subtle-border', accent.subtleBorder);
        el.style.setProperty('--accent-glow', accent.glow);
        el.style.setProperty('--accent-contrast', accent.contrast);
      });
    } else {
      targets.forEach(el => {
        if (!el) return;
        el.style.removeProperty('--accent-primary');
        el.style.removeProperty('--accent-hover');
        el.style.removeProperty('--accent-active');
        el.style.removeProperty('--accent-solid');
        el.style.removeProperty('--accent-solid-hover');
        el.style.removeProperty('--accent-solid-active');
        el.style.removeProperty('--accent-subtle');
        el.style.removeProperty('--accent-subtle-border');
        el.style.removeProperty('--accent-glow');
        el.style.removeProperty('--accent-contrast');
      });
    }

    // 3. Layout Density
    document.body.dataset.density = uiSettings.density || 'comfortable';

    // 4. Accessibility - Direction
    const activeDir = (window.I18n && window.I18n.getDirection)
      ? window.I18n.getDirection()
      : (accessibilitySettings.textDirection === 'rtl' ? 'rtl' : 'ltr');
    document.documentElement.setAttribute('dir', activeDir);
    if (document.body) {
      document.body.setAttribute('dir', activeDir);
      if (document.body.classList) {
        document.body.classList.toggle('rtl-layout', activeDir === 'rtl');
      }
    }
    if (document.documentElement.classList) {
      document.documentElement.classList.toggle('rtl-layout', activeDir === 'rtl');
    }
    accessibilitySettings.textDirection = activeDir;

    // 5. Accessibility - High Contrast
    if (accessibilitySettings.highContrast) {
      document.body.setAttribute('data-contrast', 'high');
    } else {
      document.body.removeAttribute('data-contrast');
    }

    // 6. Accessibility - Reduce Motion
    if (accessibilitySettings.reduceMotion) {
      document.body.setAttribute('data-reduced-motion', 'true');
    } else {
      document.body.removeAttribute('data-reduced-motion');
    }

    // 7. Auto Direction Detection
    if (accessibilitySettings.autoDirectionDetection) {
      document.body.removeAttribute('data-note-direction');
      document.querySelectorAll('input[type="text"], input[type="search"], textarea, .ql-editor').forEach(el => {
        el.setAttribute('dir', 'auto');
      });
    } else {
      document.body.setAttribute('data-note-direction', 'inherit');
    }
  }

  function initSecurity() {
    if (window.SettingsSecurity && window.SettingsSecurity.initSecurity) {
      window.SettingsSecurity.initSecurity();
    }
  }

  function resetInactivityTimer() {
    if (window.SettingsSecurity && window.SettingsSecurity.resetInactivityTimer) {
      window.SettingsSecurity.resetInactivityTimer();
    }
  }

  function lockApp() {
    if (window.SettingsSecurity && window.SettingsSecurity.lockApp) {
      return window.SettingsSecurity.lockApp();
    }
  }

  function playNotificationSound(soundType) {
    if (window.SettingsNotifications && window.SettingsNotifications.playNotificationSound) {
      return window.SettingsNotifications.playNotificationSound(soundType);
    }
  }

  function updateNotificationBadge() {
    if (window.SettingsNotifications && window.SettingsNotifications.updateNotificationBadge) {
      return window.SettingsNotifications.updateNotificationBadge();
    }
  }

  function updateStorageDisplay() {
    if (window.SettingsBackup && window.SettingsBackup.updateStorageDisplay) {
      return window.SettingsBackup.updateStorageDisplay();
    }
  }

  function updateSyncStatusDisplay() {
    if (window.SettingsAccount && window.SettingsAccount.updateSyncStatusDisplay) {
      return window.SettingsAccount.updateSyncStatusDisplay();
    }
  }

  function updatePlanDisplay() {
    if (window.SettingsBilling && window.SettingsBilling.updatePlanDisplay) {
      return window.SettingsBilling.updatePlanDisplay();
    }
  }

  function exportNotesToMarkdown() {
    if (window.SettingsBackup && window.SettingsBackup.exportNotesToMarkdown) {
      return window.SettingsBackup.exportNotesToMarkdown();
    }
  }

  function exportNotesToTxt() {
    if (window.SettingsBackup && window.SettingsBackup.exportNotesToTxt) {
      return window.SettingsBackup.exportNotesToTxt();
    }
  }

  function syncControlsWithState() {
    // 1. Appearance
    const fontSelect = document.getElementById('ui-font-family');
    if (fontSelect) fontSelect.value = uiSettings.fontFamily;

    const sizeSelect = document.getElementById('ui-font-size');
    if (sizeSelect) sizeSelect.value = uiSettings.fontSize;

    const langSelect = document.getElementById('setting-language');
    if (langSelect && window.I18n) langSelect.value = window.I18n.getLocale();

    if (window.Theme && window.Theme.getMode) {
      const currentThemeMode = (hasUnsavedChanges && draftThemeMode) || window.Theme.getMode();
      document.querySelectorAll('.theme-choice-card').forEach(card => {
        card.classList.toggle('active', card.dataset.themeChoice === currentThemeMode);
      });
    }

    document.querySelectorAll('.accent-swatch-btn[data-accent]').forEach(btn => {
      const active = btn.dataset.accent === (uiSettings.accentColor || 'default');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    document.querySelectorAll('.density-btn').forEach(btn => {
      const active = btn.dataset.density === (uiSettings.density || 'comfortable');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    // 2. Notes
    const noteViewSelect = document.getElementById('notes-default-view');
    if (noteViewSelect) noteViewSelect.value = noteSettings.defaultView || 'grid';

    document.querySelectorAll('.view-choice-card').forEach(card => {
      const active = card.dataset.viewChoice === (noteSettings.defaultView || 'grid');
      card.classList.toggle('active', active);
      card.setAttribute('aria-pressed', String(active));
    });

    const noteSortSelect = document.getElementById('notes-default-sort');
    if (noteSortSelect) noteSortSelect.value = noteSettings.defaultSort || 'created_desc';

    document.querySelectorAll('#notes-default-color-swatches .accent-swatch-btn').forEach(btn => {
      const active = btn.dataset.color === (noteSettings.defaultColor || '#FFF9C4');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const previewToggle = document.getElementById('notes-show-preview');
    if (previewToggle) previewToggle.checked = noteSettings.showPreview !== false;

    const timestampToggle = document.getElementById('notes-show-timestamps');
    if (timestampToggle) timestampToggle.checked = noteSettings.showTimestamps !== false;

    const deleteToggle = document.getElementById('notes-confirm-delete');
    if (deleteToggle) deleteToggle.checked = noteSettings.confirmDelete !== false;

    // 3. Notifications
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

    // 4. Privacy & Security
    const pinToggle = document.getElementById('security-pin-toggle');
    if (pinToggle) pinToggle.checked = securitySettings.pinEnabled === true;

    const pinConfigArea = document.getElementById('security-pin-config');
    if (pinConfigArea) pinConfigArea.style.display = securitySettings.pinEnabled ? 'block' : 'none';

    const pinStatusText = document.getElementById('security-pin-status-text');
    if (pinStatusText) {
      pinStatusText.textContent = securitySettings.hashedPin ? t('settings.pin_configured', 'PIN is configured. Enter 4 digits to change.') : t('settings.pin_empty_hint', 'Enter 4-digit code to protect workspace.');
    }

    const blurToggle = document.getElementById('security-privacy-blur');
    if (blurToggle) blurToggle.checked = securitySettings.privacyBlur === true;

    const autolockSelect = document.getElementById('security-autolock-select');
    if (autolockSelect) autolockSelect.value = securitySettings.autoLock || 'never';

    // 5. Accessibility & Writing

    const autoDirToggle = document.getElementById('access-auto-detect-dir');
    if (autoDirToggle) autoDirToggle.checked = accessibilitySettings.autoDirectionDetection !== false;

    const contrastToggle = document.getElementById('access-high-contrast');
    if (contrastToggle) contrastToggle.checked = accessibilitySettings.highContrast === true;

    const reduceMotionToggle = document.getElementById('access-reduce-motion');
    if (reduceMotionToggle) reduceMotionToggle.checked = accessibilitySettings.reduceMotion === true;

    // Only render icons if any unconverted [data-lucide] exist inside settings modal
    const modalSettings = document.getElementById('modal-settings');
    if (modalSettings && modalSettings.querySelector('[data-lucide]') && window.lucide && window.lucide.createIcons) {
      window.lucide.createIcons({ root: modalSettings });
    }
  }

  let currentActiveTab = 'appearance';
  let cachedNavItems = null;
  let cachedPanes = null;
  let cachedContentEl = null;

  function isReducedMotionEnabled() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.prefersReducedMotion === 'function') {
      return window.App.prefersReducedMotion();
    }
    if (typeof document !== 'undefined') {
      if (document.body && document.body.dataset && document.body.dataset.reducedMotion === 'true') return true;
      if (document.documentElement && document.documentElement.dataset && document.documentElement.dataset.reducedMotion === 'true') return true;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mql && mql.matches) return true;
      } catch (e) {}
    }
    return false;
  }

  function getVisibleSettingsTabOrder() {
    const items = (cachedNavItems && cachedNavItems.length)
      ? cachedNavItems
      : (typeof document.querySelectorAll === 'function' ? Array.from(document.querySelectorAll('.settings-nav-item')) : []);
    const order = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || item.hidden || item.disabled) continue;
      if (item.style && item.style.display === 'none') continue;
      if (typeof item.hasAttribute === 'function' && item.hasAttribute('hidden')) continue;
      const id = (item.dataset && item.dataset.settingsTab)
        || (typeof item.getAttribute === 'function' ? item.getAttribute('data-settings-tab') : '');
      if (id && order.indexOf(id) === -1) {
        order.push(id);
      }
    }
    return order;
  }

  function setTabSelection(item, selected) {
    if (item.setAttribute) item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
  }

  function syncTabOrientation(nav) {
    const horizontal = typeof window.getComputedStyle === 'function' && window.getComputedStyle(nav).flexDirection === 'row';
    if (nav.setAttribute) nav.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical');
    return horizontal;
  }

  function revealSettingsTab(item) {
    if (!item) return;
    const nav = item.parentElement;
    if (!nav || !nav.getBoundingClientRect || !item.getBoundingClientRect) {
      if (item.scrollIntoView) item.scrollIntoView({ block: 'nearest', inline: 'center', behavior: getScrollBehavior() });
      return;
    }
    const bounds = nav.getBoundingClientRect();
    const tab = item.getBoundingClientRect();
    // Scroll only the category list, even when the dialog is partially offscreen.
    if (syncTabOrientation(nav) && nav.scrollBy) {
      nav.scrollBy({ left: tab.left + (tab.width - bounds.width) / 2 - bounds.left,
        behavior: getScrollBehavior() });
    } else if (tab.top < bounds.top || tab.bottom > bounds.bottom) {
      nav.scrollTop += tab.top < bounds.top ? tab.top - bounds.top : tab.bottom - bounds.bottom;
    }
  }

  function onSettingsTabKeydown(event) {
    const item = event.currentTarget;
    if (event.target !== item || event.defaultPrevented || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey) return;

    const nav = item.parentElement;
    const order = getVisibleSettingsTabOrder();
    const index = order.indexOf(item.dataset.settingsTab);
    if (index < 0) return;

    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = order.length - 1;
    else {
      const horizontal = syncTabOrientation(nav);
      const rtl = horizontal && window.getComputedStyle(nav).direction === 'rtl';
      const forward = horizontal ? (rtl ? 'ArrowLeft' : 'ArrowRight') : 'ArrowDown';
      const back = horizontal ? (rtl ? 'ArrowRight' : 'ArrowLeft') : 'ArrowUp';
      if (event.key !== forward && event.key !== back) return;
      next = (index + (event.key === forward ? 1 : -1) + order.length) % order.length;
    }

    event.preventDefault();
    if (next === index) return;
    switchTab(order[next]);
    document.getElementById('settings-tab-' + order[next]).focus({ preventScroll: true });
  }

  function switchTab(tabId, options) {
    if (!tabId) return;
    const opts = options && typeof options === 'object' ? options : {};

    if (!cachedNavItems || !cachedNavItems.length) {
      cachedNavItems = typeof document.querySelectorAll === 'function'
        ? Array.from(document.querySelectorAll('.settings-nav-item'))
        : [];
    }
    if (!cachedPanes || !cachedPanes.length) {
      cachedPanes = typeof document.querySelectorAll === 'function'
        ? Array.from(document.querySelectorAll('.settings-pane'))
        : [];
    }
    if (!cachedContentEl && typeof document.querySelector === 'function') {
      cachedContentEl = document.querySelector('.settings-content');
    }

    const prevTab = currentActiveTab;
    const tabOrder = getVisibleSettingsTabOrder();
    if (tabOrder.length && tabOrder.indexOf(tabId) < 0) return;
    let dir = 'none';
    if (isReducedMotionEnabled()) {
      dir = 'none';
    } else if (opts.navDir === 'forward' || opts.navDir === 'back' || opts.navDir === 'none') {
      dir = opts.navDir;
    } else if (prevTab && prevTab !== tabId) {
      const prevIdx = tabOrder.indexOf(prevTab);
      const nextIdx = tabOrder.indexOf(tabId);
      if (prevIdx !== -1 && nextIdx !== -1) {
        dir = nextIdx > prevIdx ? 'forward' : 'back';
      }
    }

    let activeNavItem = null;
    for (let i = 0; i < cachedNavItems.length; i++) {
      const item = cachedNavItems[i];
      const itemTab = (item.dataset && item.dataset.settingsTab)
        || (typeof item.getAttribute === 'function' ? item.getAttribute('data-settings-tab') : '');
      const isActive = itemTab === tabId;
      if (item.classList && typeof item.classList.toggle === 'function') {
        item.classList.toggle('active', isActive);
      }
      setTabSelection(item, isActive);
      if (isActive) activeNavItem = item;
    }
    revealSettingsTab(activeNavItem);

    let activePane = null;
    for (let i = 0; i < cachedPanes.length; i++) {
      const pane = cachedPanes[i];
      const isMatch = pane.id === `settings-pane-${tabId}`;
      if (pane.style) {
        pane.style.transform = '';
        pane.style.opacity = '';
        pane.style.transition = '';
      }
      if (pane.classList && typeof pane.classList.toggle === 'function') {
        pane.classList.toggle('active', isMatch);
      }
      if (isMatch) activePane = pane;
    }

    currentActiveTab = tabId;

    if (cachedContentEl) {
      if (typeof cachedContentEl.setAttribute === 'function') {
        cachedContentEl.setAttribute('data-settings-dir', dir);
      }
      cachedContentEl.scrollTop = 0;
    }

    if (activePane && dir !== 'none' && activePane.style) {
      activePane.style.animation = 'none';
      void activePane.offsetWidth;
      activePane.style.animation = '';
    }

    if (tabId === 'backup' || tabId === 'sync') {
      updateSyncStatusDisplay();
      if (window.Auth && window.Auth.updateAccountChrome) window.Auth.updateAccountChrome();
      if (tabId === 'backup') {
        if (window.SettingsBackup && typeof window.SettingsBackup.updateStarterDataState === 'function') {
          window.SettingsBackup.updateStarterDataState();
        }
        requestAnimationFrame(() => {
          updateStorageDisplay();
        });
      }
    }

    if (tabId === 'plan' || tabId === 'ai') {
      updatePlanDisplay();
    }

    if (activePane && typeof activePane.querySelector === 'function' && activePane.querySelector('[data-lucide]') && window.lucide && window.lucide.createIcons) {
      window.lucide.createIcons({ root: activePane });
    }
  }

  function captureSettingsSnapshot() {
    savedSnapshot = {
      ui: JSON.parse(JSON.stringify(uiSettings)),
      note: JSON.parse(JSON.stringify(noteSettings)),
      notification: JSON.parse(JSON.stringify(notificationSettings)),
      security: JSON.parse(JSON.stringify(securitySettings)),
      accessibility: JSON.parse(JSON.stringify(accessibilitySettings)),
      theme: window.Theme && window.Theme.getMode ? window.Theme.getMode() : 'system'
    };
    draftThemeMode = savedSnapshot.theme;
    hasUnsavedChanges = false;
    updateSaveStatusUI();
  }

  function isObjectsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function recomputeDirtyState() {
    if (!savedSnapshot) {
      hasUnsavedChanges = false;
      updateSaveStatusUI();
      return false;
    }
    readControlsIntoState();
    const themeDirty = draftThemeMode !== savedSnapshot.theme;
    const uiDirty = !isObjectsEqual(uiSettings, savedSnapshot.ui);
    const noteDirty = !isObjectsEqual(noteSettings, savedSnapshot.note);
    const notifDirty = !isObjectsEqual(notificationSettings, savedSnapshot.notification);
    const secDirty = !isObjectsEqual(securitySettings, savedSnapshot.security);
    const accessDirty = !isObjectsEqual(accessibilitySettings, savedSnapshot.accessibility);

    hasUnsavedChanges = Boolean(themeDirty || uiDirty || noteDirty || notifDirty || secDirty || accessDirty);
    updateSaveStatusUI();
    return hasUnsavedChanges;
  }

  function markSettingsDirty() {
    hasUnsavedChanges = true;
    updateSaveStatusUI();
  }

  function updateSaveStatusUI() {
    const indicator = document.getElementById('settings-status-indicator');
    const text = document.getElementById('settings-status-text');
    const saveBtn = document.getElementById('save-settings-btn');
    const saveText = document.getElementById('save-settings-text');
    const saveIcon = document.getElementById('save-settings-icon');

    if (!indicator || !text) return;

    if (hasUnsavedChanges) {
      indicator.style.background = 'var(--accent-primary, #2A59FF)';
      indicator.style.boxShadow = '0 0 6px var(--accent-glow, rgba(42, 89, 255, 0.4))';
      text.textContent = t('settings.unsaved_changes');
      text.style.color = 'var(--text-primary)';
      if (saveBtn) {
        saveBtn.classList.add('has-unsaved');
      }
    } else {
      indicator.style.background = 'var(--text-tertiary, #9CA3AF)';
      indicator.style.boxShadow = 'none';
      text.textContent = t('settings.all_saved');
      text.style.color = 'var(--text-secondary)';
      if (saveBtn) {
        saveBtn.classList.remove('has-unsaved');
      }
    }

    if (saveText) {
      saveText.textContent = t('settings.save_changes');
    }
    if (saveIcon) {
      saveIcon.style.display = 'none';
    }
  }

  function readControlsIntoState() {
    const fontSelect = document.getElementById('ui-font-family');
    if (fontSelect) uiSettings.fontFamily = fontSelect.value;

    const sizeSelect = document.getElementById('ui-font-size');
    if (sizeSelect) uiSettings.fontSize = sizeSelect.value;

    const hiddenNoteView = document.getElementById('notes-default-view');
    if (hiddenNoteView) noteSettings.defaultView = hiddenNoteView.value;

    const noteSortSelect = document.getElementById('notes-default-sort');
    if (noteSortSelect) noteSettings.defaultSort = noteSortSelect.value;

    const previewToggle = document.getElementById('notes-show-preview');
    if (previewToggle) noteSettings.showPreview = previewToggle.checked;

    const timestampToggle = document.getElementById('notes-show-timestamps');
    if (timestampToggle) noteSettings.showTimestamps = timestampToggle.checked;

    const deleteToggle = document.getElementById('notes-confirm-delete');
    if (deleteToggle) noteSettings.confirmDelete = deleteToggle.checked;

    const startOfWeekSelect = document.getElementById('notif-start-of-week');
    if (startOfWeekSelect) notificationSettings.startOfWeek = startOfWeekSelect.value;

    const soundSelect = document.getElementById('notif-sound-select');
    if (soundSelect) notificationSettings.sound = soundSelect.value;

    const dailyTimeInput = document.getElementById('notif-daily-time');
    if (dailyTimeInput) notificationSettings.dailyReminderTime = dailyTimeInput.value || '20:00';

    const dailyToggle = document.getElementById('notif-daily-toggle');
    if (dailyToggle) notificationSettings.dailyReminder = dailyToggle.checked;

    const dueToggle = document.getElementById('notif-due-toggle');
    if (dueToggle) notificationSettings.dueReminders = dueToggle.checked;

    const streakToggle = document.getElementById('notif-streak-toggle');
    if (streakToggle) notificationSettings.streakReminders = streakToggle.checked;

    const weeklyToggle = document.getElementById('notif-weekly-digest');
    if (weeklyToggle) notificationSettings.weeklyDigest = weeklyToggle.checked;

    const privacyBlurToggle = document.getElementById('security-privacy-blur');
    if (privacyBlurToggle) securitySettings.privacyBlur = privacyBlurToggle.checked;

    const autolockSelect = document.getElementById('security-autolock-select');
    if (autolockSelect) securitySettings.autoLock = autolockSelect.value;


    const accessAutoDir = document.getElementById('access-auto-detect-dir');
    if (accessAutoDir) accessibilitySettings.autoDirectionDetection = accessAutoDir.checked;

    const accessContrast = document.getElementById('access-high-contrast');
    if (accessContrast) accessibilitySettings.highContrast = accessContrast.checked;

    const accessMotion = document.getElementById('access-reduce-motion');
    if (accessMotion) accessibilitySettings.reduceMotion = accessMotion.checked;
  }

  let pendingSaveDismissal = null;

  function cancelPendingSaveDismissal() {
    const pending = pendingSaveDismissal;
    if (!pending) return false;
    pendingSaveDismissal = null;
    clearTimeout(pending.timer);
    if (pending.button) pending.button.classList.remove('btn-saved');
    return true;
  }

  function confirmAndSaveSettings(event) {
    if (securitySettings.pinEnabled && !securitySettings.hashedPin) {
      if (event && event.stopImmediatePropagation) event.stopImmediatePropagation();
      switchTab('privacy');
      document.getElementById('security-pin-input').focus();
      window.App.showToast(t('settings.privacy_pin_empty'), 'warning');
      return;
    }
    cancelPendingSaveDismissal();
    readControlsIntoState();
    const saveError = saveSettings();
    if (saveError) {
      // Nothing was stored: keep the panel open, keep the button unsaved, and say what happened.
      const quota = saveError.name === 'QuotaExceededError' || saveError.code === 22;
      if (window.App && window.App.showToast) {
        window.App.showToast(t(quota ? 'storage.full_save_failed' : 'storage.write_failed_banner'), 'error');
      }
      updateSaveStatusUI();
      return;
    }

    if (draftThemeMode && window.Theme && window.Theme.setMode) {
      window.Theme.setMode(draftThemeMode);
    }

    applySettings();
    resetInactivityTimer();

    savedSnapshot = {
      ui: JSON.parse(JSON.stringify(uiSettings)),
      note: JSON.parse(JSON.stringify(noteSettings)),
      notification: JSON.parse(JSON.stringify(notificationSettings)),
      security: JSON.parse(JSON.stringify(securitySettings)),
      accessibility: JSON.parse(JSON.stringify(accessibilitySettings)),
      theme: window.Theme && window.Theme.getMode ? window.Theme.getMode() : 'system'
    };
    hasUnsavedChanges = false;

    if (window.BrainDump && window.BrainDump.render) {
      const bdSection = document.getElementById('section-braindump');
      if (bdSection && bdSection.classList.contains('active')) {
        window.BrainDump.render();
      }
    }

    if (window.Calendar && window.Calendar.render) {
      const calSection = document.getElementById('section-calendar');
      if (calSection && calSection.classList.contains('active')) {
        window.Calendar.render();
      }
    }

    const indicator = document.getElementById('settings-status-indicator');
    const text = document.getElementById('settings-status-text');
    const saveBtn = document.getElementById('save-settings-btn');
    const saveText = document.getElementById('save-settings-text');
    const saveIcon = document.getElementById('save-settings-icon');

    if (indicator) {
      indicator.style.background = '#10B981';
      indicator.style.boxShadow = '0 0 6px rgba(16, 185, 129, 0.4)';
    }
    if (text) {
      text.textContent = t('settings.changes_saved', 'Changes saved');
      text.style.color = '#10B981';
    }
    if (saveText) {
      saveText.textContent = t('settings.saved_status');
    }
    if (saveIcon) {
      saveIcon.style.display = 'inline-block';
    }
    if (saveBtn) {
      saveBtn.classList.remove('has-unsaved');
      saveBtn.classList.add('btn-saved');
    }
    if (window.lucide && window.lucide.createIcons) {
      window.lucide.createIcons();
    }

    if (window.App && window.App.showToast) {
      window.App.showToast(t('settings.saved_success', 'Settings saved successfully'), 'success', { source: 'settings-save' });
    }

    setTimeout(() => {
      if (window.App && window.App.closeModal) {
        window.App.closeModal('modal-settings');
      }
      if (saveBtn) {
        saveBtn.classList.remove('btn-saved');
      }
      updateSaveStatusUI();
    }, 450);
  }

  // Delegated listeners retain these objects. Rebuild keys in snapshot order for JSON comparison.
  function restoreDraft(draft, snapshot) {
    const restored = JSON.parse(JSON.stringify(snapshot));
    Object.keys(draft).forEach(key => { delete draft[key]; });
    Object.defineProperties(draft, Object.getOwnPropertyDescriptors(restored));
  }

  function restoreSettingsDrafts() {
    restoreDraft(uiSettings, savedSnapshot.ui);
    restoreDraft(noteSettings, savedSnapshot.note);
    restoreDraft(notificationSettings, savedSnapshot.notification);
    restoreDraft(securitySettings, savedSnapshot.security);
    restoreDraft(accessibilitySettings, savedSnapshot.accessibility);
  }

  function cancelSettings() {
    if (hasUnsavedChanges && savedSnapshot) {
      restoreSettingsDrafts();
      draftThemeMode = savedSnapshot.theme;

      if (window.Theme && window.Theme.setMode) {
        window.Theme.setMode(savedSnapshot.theme);
      }

      applySettings();
      syncControlsWithState();
      hasUnsavedChanges = false;
      updateSaveStatusUI();

      if (window.App && window.App.showToast) {
        window.App.showToast(t('settings.changes_discarded', 'Changes discarded'), 'info', { source: 'settings-discard' });
      }
    }

    if (window.App && window.App.closeModal) {
      window.App.closeModal('modal-settings');
    }
  }

  function onModalClosed() {
    if (hasUnsavedChanges && savedSnapshot) {
      restoreSettingsDrafts();
      draftThemeMode = savedSnapshot.theme;

      if (window.Theme && window.Theme.setMode) {
        window.Theme.setMode(savedSnapshot.theme);
      }

      applySettings();
      syncControlsWithState();
      hasUnsavedChanges = false;
      updateSaveStatusUI();

      if (window.App && window.App.showToast) {
        window.App.showToast(t('settings.unsaved_changes_discarded', 'Unsaved changes discarded'), 'info', { source: 'settings-discard' });
      }
    }
  }

  function shouldIgnoreSettingsSwipeTarget(target, contentEl) {
    if (!target || typeof target.closest !== 'function') return false;
    if (target.closest('input, textarea, select, [contenteditable="true"], .themed-select, .themed-select-popover, .settings-nav')) {
      return true;
    }
    let node = target;
    while (node && node !== contentEl) {
      if (typeof node.scrollWidth === 'number' && typeof node.clientWidth === 'number' && node.scrollWidth > node.clientWidth + 2) {
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
          try {
            const ovX = window.getComputedStyle(node).overflowX;
            if (ovX === 'auto' || ovX === 'scroll') return true;
          } catch (e) {}
        } else {
          return true;
        }
      }
      node = node.parentElement || null;
    }
    return false;
  }

  function setupSwipeNavigation() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    const contentEl = document.querySelector('#modal-settings .settings-content') || document.querySelector('.settings-content');
    if (!contentEl || typeof contentEl.addEventListener !== 'function' || contentEl._mjSwipeBound) return;
    contentEl._mjSwipeBound = true;

    let tracking = false;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let axisLock = null;
    let activePaneEl = null;
    let tabs = [];
    let activeTabIdx = -1;
    let snapBackTimer = null;

    function clearSnapTimer() {
      if (snapBackTimer !== null) {
        clearTimeout(snapBackTimer);
        snapBackTimer = null;
      }
    }

    function resetPaneTransform(pane, animateBack) {
      if (!pane || !pane.style) return;
      clearSnapTimer();
      if (animateBack && !isReducedMotionEnabled()) {
        pane.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease';
        pane.style.transform = '';
        pane.style.opacity = '';
        snapBackTimer = setTimeout(() => {
          snapBackTimer = null;
          if (pane.style) {
            pane.style.transition = '';
          }
        }, 200);
      } else {
        pane.style.transition = '';
        pane.style.transform = '';
        pane.style.opacity = '';
      }
    }

    function isRtlLayout() {
      if (typeof document !== 'undefined' && document.documentElement && typeof document.documentElement.getAttribute === 'function') {
        return document.documentElement.getAttribute('dir') === 'rtl';
      }
      return false;
    }

    contentEl.addEventListener('touchstart', (e) => {
      if (!e || !e.touches || e.touches.length !== 1) {
        tracking = false;
        return;
      }
      const modal = typeof document.getElementById === 'function' ? document.getElementById('modal-settings') : null;
      if (modal && modal.classList && !modal.classList.contains('active')) {
        tracking = false;
        return;
      }
      if (shouldIgnoreSettingsSwipeTarget(e.target, contentEl)) {
        tracking = false;
        return;
      }
      const touch = e.touches[0];
      if (!touch) return;
      clearSnapTimer();
      tabs = getVisibleSettingsTabOrder();
      activeTabIdx = tabs.indexOf(currentActiveTab);
      if (tabs.length < 2 || activeTabIdx === -1) {
        tracking = false;
        return;
      }
      activePaneEl = typeof contentEl.querySelector === 'function'
        ? (contentEl.querySelector(`#settings-pane-${currentActiveTab}`) || contentEl.querySelector('.settings-pane.active'))
        : null;
      if (activePaneEl && activePaneEl.style) {
        activePaneEl.style.transition = '';
        activePaneEl.style.transform = '';
        activePaneEl.style.opacity = '';
      }
      tracking = true;
      axisLock = null;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
    }, { passive: true });

    contentEl.addEventListener('touchmove', (e) => {
      if (!tracking) return;
      if (!e || !e.touches || e.touches.length !== 1) {
        resetPaneTransform(activePaneEl, true);
        tracking = false;
        return;
      }
      const touch = e.touches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!axisLock) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (Math.abs(dy) > Math.abs(dx) * 1.1) {
          axisLock = 'y';
          tracking = false;
          return;
        }
        axisLock = 'x';
      }

      if (axisLock === 'x' && activePaneEl && activePaneEl.style && !isReducedMotionEnabled()) {
        const rtl = isRtlLayout();
        const step = rtl ? (dx > 0 ? 1 : -1) : (dx < 0 ? 1 : -1);
        const atEdge = (activeTabIdx === 0 && step < 0) || (activeTabIdx === tabs.length - 1 && step > 0);
        const factor = atEdge ? 0.18 : 0.42;
        const cap = atEdge ? 26 : 72;
        const offset = Math.max(-cap, Math.min(cap, dx * factor));
        activePaneEl.style.transition = 'none';
        activePaneEl.style.transform = `translateX(${offset}px)`;
        activePaneEl.style.opacity = String(Math.max(0.72, 1 - Math.abs(offset) / 220));
      }
    }, { passive: true });

    function finishSwipe(e, canceled) {
      if (!tracking) return;
      const wasLockedX = axisLock === 'x';
      tracking = false;
      axisLock = null;

      if (canceled) {
        resetPaneTransform(activePaneEl, wasLockedX);
        activePaneEl = null;
        return;
      }

      const touch = (e && e.changedTouches && e.changedTouches[0])
        || (e && e.touches && e.touches[0])
        || null;
      if (!touch) {
        resetPaneTransform(activePaneEl, wasLockedX);
        activePaneEl = null;
        return;
      }

      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      const elapsed = Math.max(1, Date.now() - startTime);
      const isQuickFlick = Math.abs(dx) >= 28 && elapsed < 260 && Math.abs(dx) > Math.abs(dy) * 1.35;
      const isLongSwipe = Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2;

      if (isQuickFlick || isLongSwipe) {
        const rtl = isRtlLayout();
        const step = rtl ? (dx > 0 ? 1 : -1) : (dx < 0 ? 1 : -1);
        const nextIdx = activeTabIdx + step;
        if (nextIdx >= 0 && nextIdx < tabs.length) {
          resetPaneTransform(activePaneEl, false);
          activePaneEl = null;
          switchTab(tabs[nextIdx], { navDir: step > 0 ? 'forward' : 'back' });
          return;
        }
      }

      resetPaneTransform(activePaneEl, wasLockedX);
      activePaneEl = null;
    }

    contentEl.addEventListener('touchend', (e) => finishSwipe(e, false), { passive: true });
    contentEl.addEventListener('touchcancel', (e) => finishSwipe(e, true), { passive: true });
  }

  function setupEventListeners() {
    // 1. Tab Navigation
    const nav = document.querySelector('#modal-settings .settings-nav');
    if (nav) {
      syncTabOrientation(nav);
      if (window.addEventListener) window.addEventListener('resize', () => syncTabOrientation(nav));
    }
    document.querySelectorAll('.settings-nav-item').forEach(item => {
      const tab = item.dataset.settingsTab;
      const pane = document.getElementById('settings-pane-' + tab);
      if (pane && pane.id && item.setAttribute && pane.setAttribute) {
        item.id = 'settings-tab-' + tab;
        item.setAttribute('role', 'tab');
        item.setAttribute('aria-controls', pane.id);
        pane.setAttribute('role', 'tabpanel');
        pane.setAttribute('aria-labelledby', item.id);
        setTabSelection(item, tab === currentActiveTab);
        item.addEventListener('keydown', onSettingsTabKeydown);
      }
      item.addEventListener('click', () => switchTab(tab));
    });
    setupSwipeNavigation();

    // 9. Settings Modal Open button
    const settingsBtn = document.getElementById('settings-btn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', () => {
        const sidebar = document.getElementById('sidebar');
        const backdrop = document.getElementById('sidebar-backdrop');
        if (sidebar) sidebar.classList.remove('mobile-open');
        if (backdrop) backdrop.classList.remove('active');

        syncControlsWithState();
        captureSettingsSnapshot();
        updatePlanDisplay();
        if (window.SettingsBackup && typeof window.SettingsBackup.updateStarterDataState === 'function') {
          window.SettingsBackup.updateStarterDataState();
        }
        if (window.Entitlements && window.Entitlements.refresh) {
          window.Entitlements.refresh();
        }
        if (window.App && window.App.openModal) {
          window.App.openModal('modal-settings');
        }
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const activeItem = document.querySelector('#modal-settings .settings-nav-item.active');
            revealSettingsTab(activeItem);
          });
        }
      });
    }

    // 10. Save Settings button
    const saveBtn = document.getElementById('save-settings-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', confirmAndSaveSettings);
    }

    // 11. Cancel Settings button
    const cancelBtn = document.getElementById('cancel-settings-btn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        if (hasUnsavedChanges) {
          if (window.App && window.App.openModal) {
            window.App.openModal('modal-settings-unsaved');
          }
        } else {
          cancelSettings();
        }
      });
    }

    // 12. Settings Unsaved Confirmation Dialog buttons
    const unsavedDiscardBtn = document.getElementById('settings-unsaved-discard-btn');
    if (unsavedDiscardBtn) {
      unsavedDiscardBtn.addEventListener('click', () => {
        if (window.App && window.App.closeModal) {
          window.App.closeModal('modal-settings-unsaved');
        }
        cancelSettings();
      });
    }

    const unsavedSaveBtn = document.getElementById('settings-unsaved-save-btn');
    if (unsavedSaveBtn) {
      unsavedSaveBtn.addEventListener('click', () => {
        if (window.App && window.App.closeModal) {
          window.App.closeModal('modal-settings-unsaved');
        }
        confirmAndSaveSettings();
      });
    }

    const unsavedKeepBtn = document.getElementById('settings-unsaved-keep-btn');
    if (unsavedKeepBtn) {
      unsavedKeepBtn.addEventListener('click', () => {
        if (window.App && window.App.closeModal) {
          window.App.closeModal('modal-settings-unsaved');
        }
      });
    }

    // 19. Global Keyboard Shortcuts
    document.addEventListener('keydown', (e) => {
      // Ctrl + , (or Cmd + ,) -> Toggle Settings Modal
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        const settingsModal = document.getElementById('modal-settings');
        if (settingsModal) {
          const isOpen = settingsModal.classList.contains('active');
          if (isOpen) {
            if (hasUnsavedChanges) {
              if (window.App && window.App.openModal) {
                window.App.openModal('modal-settings-unsaved');
              }
            } else {
              if (window.App && window.App.closeModal) window.App.closeModal('modal-settings');
            }
          } else {
            const sidebar = document.getElementById('sidebar');
            const backdrop = document.getElementById('sidebar-backdrop');
            if (sidebar) sidebar.classList.remove('mobile-open');
            if (backdrop) backdrop.classList.remove('active');

            syncControlsWithState();
            captureSettingsSnapshot();
            if (window.SettingsBackup && typeof window.SettingsBackup.updateStarterDataState === 'function') {
              window.SettingsBackup.updateStarterDataState();
            }
            if (window.App && window.App.openModal) window.App.openModal('modal-settings');
          }
        }
      }

      // Alt + 1..7 -> Direct section navigation
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key >= '1' && e.key <= '7') {
        const sections = ['dashboard', 'braindump', 'goals', 'tasks', 'calendar', 'progress', 'journal'];
        const targetIndex = parseInt(e.key, 10) - 1;
        const targetSection = sections[targetIndex];
        if (targetSection && window.App && window.App.navigate) {
          e.preventDefault();
          const settingsModal = document.getElementById('modal-settings');
          if (settingsModal && settingsModal.classList.contains('active')) {
            if (hasUnsavedChanges) {
              if (window.App && window.App.openModal) {
                window.App.openModal('modal-settings-unsaved');
              }
              return;
            }
            const currentSection = (window.App && typeof window.App.getActiveSection === 'function')
              ? window.App.getActiveSection()
              : null;
            if (currentSection && currentSection === targetSection) {
              if (window.App && window.App.closeModal) window.App.closeModal(settingsModal);
              return;
            }
            if (window.App && typeof window.App.closeLayer === 'function') {
              const closed = window.App.closeLayer('modal-settings', { consumeOnly: true });
              if (!closed && window.App.closeModal) window.App.closeModal(settingsModal);
              window.App.navigate(targetSection, { replaceHistory: true });
              return;
            }
            if (window.App && window.App.closeModal) window.App.closeModal(settingsModal);
          }
          window.App.navigate(targetSection);
        }
      }
    });

    const sharedOptions = {
      markSettingsDirty,
      applySettings,
      saveSettings,
      populateSettingsForm: syncControlsWithState,
      getUiSettings: () => uiSettings,
      getNoteSettings: () => noteSettings,
      getNotificationSettings: () => notificationSettings,
      getSecuritySettings: () => securitySettings,
      commitSecurity: commitSecuritySettings,
      getAccessibilitySettings: () => accessibilitySettings,
      recomputeDirtyState,
      setDraftThemeMode: (mode) => {
        draftThemeMode = mode;
        if (savedSnapshot && savedSnapshot.theme === mode) {
          recomputeDirtyState();
        } else if (savedSnapshot && savedSnapshot.theme !== mode) {
          markSettingsDirty();
        }
      },
      resetInactivityTimer
    };

    if (window.SettingsAccount && window.SettingsAccount.setupEventListeners) {
      window.SettingsAccount.setupEventListeners();
    }
    if (window.SettingsAppearance && window.SettingsAppearance.setupEventListeners) {
      window.SettingsAppearance.setupEventListeners(sharedOptions);
    }
    if (window.SettingsAI && window.SettingsAI.setupEventListeners) {
      window.SettingsAI.setupEventListeners();
    }
    if (window.SettingsBilling && window.SettingsBilling.setupEventListeners) {
      window.SettingsBilling.setupEventListeners();
    }
    if (window.SettingsBackup && window.SettingsBackup.setupEventListeners) {
      window.SettingsBackup.setupEventListeners();
    }
    if (window.SettingsNotifications && window.SettingsNotifications.setupEventListeners) {
      window.SettingsNotifications.setupEventListeners(sharedOptions);
    }
    if (window.SettingsSecurity && window.SettingsSecurity.setupEventListeners) {
      window.SettingsSecurity.setupEventListeners(sharedOptions);
    }
    if (window.SettingsAccessibility && window.SettingsAccessibility.setupEventListeners) {
      window.SettingsAccessibility.setupEventListeners(sharedOptions);
    }
    if (window.SettingsAbout && window.SettingsAbout.setupEventListeners) {
      window.SettingsAbout.setupEventListeners();
    }
  }

  function getSettings() {
    return { ...uiSettings };
  }

  function getNoteSetting(key) {
    return noteSettings[key];
  }

  function getNoteSettings() {
    return { ...noteSettings };
  }

  function setNoteSetting(key, val) {
    noteSettings[key] = val;
    saveSettings();
    if (key === 'defaultView') {
      document.querySelectorAll('.view-choice-card').forEach(c => {
        const active = c.dataset.viewChoice === val;
        c.classList.toggle('active', active);
        c.setAttribute('aria-pressed', String(active));
      });
      const hiddenInput = document.getElementById('notes-default-view');
      if (hiddenInput) hiddenInput.value = val;
    }
  }

  function getNotificationSetting(key) {
    return notificationSettings[key];
  }

  function getNotificationSettings() {
    return { ...notificationSettings };
  }

  function getSecuritySetting(key) {
    return securitySettings[key];
  }

  function getSecuritySettings() {
    return { ...securitySettings };
  }

  // Apply a change to the live security settings and mark it as saved, so a
  // later Cancel does not roll it back. Only the security key is written.
  // Returns null when the change was stored, or the error that stopped it. On a
  // failure the live state is put back, so the app matches what is on disk.
  function commitSecuritySettings(patch) {
    if (!patch || typeof patch !== 'object') return null;
    const before = { ...securitySettings };
    const beforeSnapshot = savedSnapshot && savedSnapshot.security ? { ...savedSnapshot.security } : null;
    Object.assign(securitySettings, patch);
    if (savedSnapshot && savedSnapshot.security) Object.assign(savedSnapshot.security, patch);
    try {
      const committed = savedSnapshot ? savedSnapshot.security : securitySettings;
      localStorage.setItem(SECURITY_SETTINGS_KEY, JSON.stringify(committed));
    } catch (e) {
      console.error('Failed to save security settings', e);
      Object.assign(securitySettings, before);
      if (beforeSnapshot && savedSnapshot && savedSnapshot.security) Object.assign(savedSnapshot.security, beforeSnapshot);
      syncControlsWithState();
      recomputeDirtyState();
      return e;
    }
    syncControlsWithState();
    recomputeDirtyState();
    return null;
  }

  function getAccessibilitySetting(key) {
    return accessibilitySettings[key];
  }

  function getAccessibilitySettings() {
    return { ...accessibilitySettings };
  }

  function setAccessibilitySetting(key, val) {
    accessibilitySettings[key] = val;
    saveSettings();
    applySettings();
  }

  return {
    init,
    saveSettings,
    loadSettings,
    getSettings,
    getNoteSetting,
    getNoteSettings,
    setNoteSetting,
    getNotificationSetting,
    getNotificationSettings,
    getSecuritySetting,
    getSecuritySettings,
    commitSecuritySettings,
    getAccessibilitySetting,
    getAccessibilitySettings,
    setAccessibilitySetting,
    playNotificationSound,
    updateNotificationBadge,
    lockApp,
    switchTab,
    syncControlsWithState,
    updateStorageDisplay,
    updateSyncStatusDisplay,
    updatePlanDisplay,
    exportNotesToMarkdown,
    exportNotesToTxt,
    captureSettingsSnapshot,
    confirmAndSaveSettings,
    cancelSettings,
    onModalClosed,
    applySettings,
    hasUnsavedChanges: () => hasUnsavedChanges,
    recomputeDirtyState,
    setDraftThemeMode: (mode) => {
      draftThemeMode = mode;
      if (savedSnapshot && savedSnapshot.theme === mode) {
        recomputeDirtyState();
      } else if (savedSnapshot && savedSnapshot.theme !== mode) {
        markSettingsDirty();
      }
    }
  };
})();
