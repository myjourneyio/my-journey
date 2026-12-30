/* ============================================
 * Settings Module - Privacy & Security
 * ============================================ */

window.SettingsSecurity = (function() {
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

  let inactivityTimer = null;
  let lockoutInterval = null;

  function getSecuritySettings() {
    if (window.Settings && typeof window.Settings.getSecuritySettings === 'function') {
      const live = window.Settings.getSecuritySettings();
      if (live) return live;
    }
    return {
      pinEnabled: false,
      hashedPin: '',
      privacyBlur: false,
      autoLock: 'never'
    };
  }

  function getDeviceSalt() {
    let salt = localStorage.getItem('mj_pin_device_salt');
    if (!salt) {
      salt = 'mj_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 10);
      localStorage.setItem('mj_pin_device_salt', salt);
    }
    return salt;
  }

  async function hashPin(pin) {
    if (!pin) return '';
    const salt = getDeviceSalt();
    try {
      if (window.crypto && window.crypto.subtle) {
        const enc = new TextEncoder();
        const data = enc.encode(salt + "_" + pin);
        const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {
      console.warn('Subtle crypto fallback', e);
    }
    // Fallback simple hash
    let hash = 0;
    const str = salt + "_" + pin;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return 'fallback_' + Math.abs(hash).toString(16);
  }

  function checkLockoutStatus() {
    const lockoutUntil = parseInt(localStorage.getItem('mj_pin_lockout_until') || '0', 10);
    const now = Date.now();
    if (lockoutUntil > now) {
      return Math.ceil((lockoutUntil - now) / 1000);
    }
    return 0;
  }

  function startLockoutCountdown(seconds) {
    const input = document.getElementById('unlock-pin-input');
    const submitBtn = document.getElementById('btn-unlock-app');
    const desc = document.getElementById('lock-screen-desc');

    if (input) input.disabled = true;
    if (submitBtn) submitBtn.disabled = true;

    if (lockoutInterval) clearInterval(lockoutInterval);

    let remaining = seconds;
    const updateDesc = () => {
      if (desc) {
        desc.textContent = t('lock.attempts_exceeded', 'Too many failed attempts. Try again in {seconds}s...', { seconds: remaining });
        desc.style.color = '#ef4444';
      }
    };
    updateDesc();

    lockoutInterval = setInterval(() => {
      remaining--;
      if (remaining <= 0) {
        clearInterval(lockoutInterval);
        lockoutInterval = null;
        if (input) {
          input.disabled = false;
          input.focus();
        }
        if (submitBtn) submitBtn.disabled = false;
        if (desc) {
          desc.textContent = t('lock.enter_pin_desc', 'Enter your 4-digit privacy PIN to access your workspace.');
          desc.style.color = 'var(--text-secondary)';
        }
      } else {
        updateDesc();
      }
    }, 1000);
  }

  const NOTICE_FLAG = 'mj_pin_lock_notice_seen';
  const SIGNED_OUT_FALLBACK = 'Without signing in, the PIN cannot be reset. The only other way is clearing the app data, which deletes the notes on this device.';

  function byId(id) {
    return document.getElementById(id);
  }

  function showForgotPanel(show) {
    const panel = byId('forgot-pin-panel');
    if (panel) panel.style.display = show ? 'block' : 'none';
    const forgotBtn = byId('btn-forgot-pin');
    if (forgotBtn) forgotBtn.style.display = show ? 'none' : '';
    const pw = byId('forgot-pin-password');
    if (pw) pw.value = '';
  }

  function setForgotMessage(key, fallback, isError) {
    const msg = byId('forgot-pin-msg');
    if (!msg) return;
    msg.textContent = t(key, fallback);
    msg.style.color = isError ? '#ef4444' : 'var(--text-secondary)';
  }

  // One-time notice shown on the first lock screen after the PIN lock started working.
  function maybeShowLockNotice() {
    const notice = byId('lock-notice');
    let seen = null;
    try { seen = localStorage.getItem(NOTICE_FLAG); } catch (e) { seen = null; }
    if (seen) return false;
    // Marked as seen only when the user dismisses it.
    if (notice) notice.style.display = 'block';
    return true;
  }

  function markLockNoticeSeen() {
    try { localStorage.setItem(NOTICE_FLAG, '1'); } catch (e) { /* ignore */ }
  }

  function startForgotPin() {
    const user = window.Auth && typeof window.Auth.getUser === 'function' ? window.Auth.getUser() : null;
    const hasPasswordAccount = !!(user && user.email &&
      (!user.app_metadata || !user.app_metadata.provider || user.app_metadata.provider === 'email'));
    showForgotPanel(true);
    const form = byId('forgot-pin-form');
    if (!hasPasswordAccount) {
      if (form) form.style.display = 'none';
      if (user && user.email) {
        setForgotMessage('lock.reset_no_password', 'This account signs in without a password, so the PIN cannot be reset here. The only other way is clearing the app data, which deletes the notes on this device.', false);
      } else {
        setForgotMessage('lock.reset_signed_out', SIGNED_OUT_FALLBACK, false);
      }
      return;
    }
    if (form) form.style.display = '';
    setForgotMessage('lock.reset_desc', 'Enter your account password to remove the PIN.', false);
    const pw = byId('forgot-pin-password');
    if (pw) setTimeout(() => pw.focus(), 50);
  }

  async function submitForgotPin() {
    const pwEl = byId('forgot-pin-password');
    const password = pwEl ? pwEl.value : '';
    if (!password) return { success: false, reason: 'invalid' };
    const auth = window.Auth;
    if (!auth || typeof auth.reauthenticateWithPassword !== 'function') {
      setForgotMessage('lock.reset_signed_out', SIGNED_OUT_FALLBACK, true);
      return { success: false, reason: 'signed_out' };
    }
    const result = await auth.reauthenticateWithPassword(password);
    if (pwEl) pwEl.value = '';
    if (!result || !result.success) {
      if (result && result.reason === 'offline') {
        setForgotMessage('lock.reset_offline', 'Could not reach the server. Check your connection and try again.', true);
      } else if (result && result.reason === 'signed_out') {
        setForgotMessage('lock.reset_signed_out', SIGNED_OUT_FALLBACK, true);
      } else if (result && result.reason === 'rate_limited') {
        setForgotMessage('lock.reset_rate_limited', 'Too many attempts. Try again later. Your PIN was not changed.', true);
      } else {
        setForgotMessage('lock.reset_failed', 'Could not verify your account. Check your password and try again. Your PIN was not changed.', true);
      }
      return result || { success: false, reason: 'invalid' };
    }
    if (window.Settings && typeof window.Settings.commitSecuritySettings === 'function') {
      const commitError = window.Settings.commitSecuritySettings({ pinEnabled: false, hashedPin: '' });
      if (commitError) {
        // The PIN is still stored, so the lock stays and nothing is claimed.
        if (window.App && window.App.showToast) {
          window.App.showToast(t('storage.write_failed_banner'), 'error');
        }
        return { success: false, reason: 'storage' };
      }
    }
    localStorage.removeItem('mj_pin_failed_attempts');
    localStorage.removeItem('mj_pin_lockout_until');
    if (lockoutInterval) { clearInterval(lockoutInterval); lockoutInterval = null; }
    const lockScreen = byId('app-lock-screen');
    if (lockScreen) lockScreen.style.display = 'none';
    setWorkspaceIsolated(false);
    showForgotPanel(false);
    markLockNoticeSeen();
    const notice = byId('lock-notice');
    if (notice) notice.style.display = 'none';
    if (inactivityTimer) { clearTimeout(inactivityTimer); inactivityTimer = null; }
    if (window.App && window.App.showToast) {
      window.App.showToast(t('lock.reset_done', 'PIN removed. You can set a new one in Settings.'), 'success');
    }
    return { success: true };
  }


  // Direct body children (modals, sheets, overlays, skip link, app shell)
  // that must be unreachable (pointer, keyboard, and assistive tech) while
  // the PIN lock screen is active. This is a UI lock: it blocks interaction
  // and assistive-tech exposure, while workspace data remains in DOM/JS heap.
  const NON_UI_LOCK_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE']);
  const isolatedElements = new Map();
  let bodyIsolationObserver = null;

  function shouldIsolateBodyChild(el, lockScreenEl) {
    if (!el) return false;
    if (typeof el.nodeType === 'number' && el.nodeType !== 1) return false;
    if (el.id === 'app-lock-screen' || (lockScreenEl && el === lockScreenEl)) return false;
    const tag = el.tagName ? String(el.tagName).toUpperCase() : '';
    if (tag && NON_UI_LOCK_TAGS.has(tag)) return false;
    if (lockScreenEl && typeof el.contains === 'function' && el.contains(lockScreenEl)) return false;
    return true;
  }

  function isolateBodyChild(el, lockScreenEl) {
    if (!shouldIsolateBodyChild(el, lockScreenEl)) return;
    if (!isolatedElements.has(el)) {
      isolatedElements.set(el, {
        hadInertProp: Boolean(el.inert),
        hadInertAttr: typeof el.hasAttribute === 'function' ? el.hasAttribute('inert') : false,
        prevAriaHidden: typeof el.getAttribute === 'function' ? el.getAttribute('aria-hidden') : null
      });
    }
    el.inert = true;
    if (typeof el.setAttribute === 'function') {
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    }
  }

  function restoreIsolatedElements() {
    isolatedElements.forEach((prev, el) => {
      el.inert = Boolean(prev.hadInertProp);
      if (prev.hadInertAttr) {
        if (typeof el.setAttribute === 'function') el.setAttribute('inert', '');
      } else if (typeof el.removeAttribute === 'function') {
        el.removeAttribute('inert');
      }
      if (prev.prevAriaHidden !== null) {
        if (typeof el.setAttribute === 'function') el.setAttribute('aria-hidden', prev.prevAriaHidden);
      } else if (typeof el.removeAttribute === 'function') {
        el.removeAttribute('aria-hidden');
      }
    });
    isolatedElements.clear();
  }

  function setWorkspaceIsolated(isolated) {
    if (typeof document === 'undefined') return;
    const lockScreen = typeof document.getElementById === 'function'
      ? document.getElementById('app-lock-screen')
      : null;

    if (isolated) {
      const active = document.activeElement;
      const activeInLockScreen = Boolean(
        active &&
        lockScreen &&
        (active === lockScreen || (typeof lockScreen.contains === 'function' && lockScreen.contains(active)))
      );
      if (active && !activeInLockScreen && typeof active.blur === 'function') {
        try { active.blur(); } catch (e) { /* ignore */ }
      }

      const body = document.body;
      if (body && body.children) {
        const children = Array.from(body.children);
        for (let i = 0; i < children.length; i++) {
          isolateBodyChild(children[i], lockScreen);
        }
      }

      if (body && !bodyIsolationObserver && typeof MutationObserver === 'function') {
        bodyIsolationObserver = new MutationObserver((mutations) => {
          const currentLock = typeof document.getElementById === 'function'
            ? document.getElementById('app-lock-screen')
            : null;
          for (let i = 0; i < mutations.length; i++) {
            const added = mutations[i] && mutations[i].addedNodes;
            if (!added) continue;
            for (let j = 0; j < added.length; j++) {
              isolateBodyChild(added[j], currentLock);
            }
          }
        });
        try {
          bodyIsolationObserver.observe(body, { childList: true });
        } catch (e) {
          bodyIsolationObserver = null;
        }
      }
      return;
    }

    if (bodyIsolationObserver) {
      try { bodyIsolationObserver.disconnect(); } catch (e) { /* ignore */ }
      bodyIsolationObserver = null;
    }
    restoreIsolatedElements();
  }

  function lockApp() {
    const securitySettings = getSecuritySettings();
    if (!securitySettings.pinEnabled || !securitySettings.hashedPin) return;
    const lockScreen = document.getElementById('app-lock-screen');
    if (lockScreen) {
      // A stray blur or background event while the lock screen is already
      // up must not wipe what the user is typing or close the forgot panel.
      if (lockScreen.style.display === 'flex') return;
      lockScreen.style.display = 'flex';
      setWorkspaceIsolated(true);
      showForgotPanel(false);
      maybeShowLockNotice();
      const input = document.getElementById('unlock-pin-input');
      const submitBtn = document.getElementById('btn-unlock-app');
      const desc = document.getElementById('lock-screen-desc');

      const remainingLockout = checkLockoutStatus();
      if (remainingLockout > 0) {
        startLockoutCountdown(remainingLockout);
      } else {
        if (input) {
          input.disabled = false;
          input.value = '';
          setTimeout(() => input.focus(), 100);
        }
        if (submitBtn) submitBtn.disabled = false;
        if (desc) {
          desc.textContent = t('lock.enter_pin_desc', 'Enter your 4-digit privacy PIN to access your workspace.');
          desc.style.color = 'var(--text-secondary)';
        }
      }

      if (window.lucide && window.lucide.createIcons) {
        window.lucide.createIcons({ root: lockScreen });
      }
    }
  }

  async function attemptUnlock(enteredPin) {
    const securitySettings = getSecuritySettings();
    if (!securitySettings.hashedPin) {
      const lockScreen = document.getElementById('app-lock-screen');
      if (lockScreen) lockScreen.style.display = 'none';
      setWorkspaceIsolated(false);
      return;
    }

    const remainingLockout = checkLockoutStatus();
    if (remainingLockout > 0) {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('lock.locked_seconds', 'Too many failed attempts. Locked for {seconds} seconds.', { seconds: remainingLockout }), 'error');
      }
      return;
    }

    const hashed = await hashPin(enteredPin);
    if (hashed === securitySettings.hashedPin) {
      localStorage.removeItem('mj_pin_failed_attempts');
      localStorage.removeItem('mj_pin_lockout_until');
      const lockScreen = document.getElementById('app-lock-screen');
      if (lockScreen) lockScreen.style.display = 'none';
      setWorkspaceIsolated(false);
      const noticeEl = document.getElementById('lock-notice');
      if (noticeEl) noticeEl.style.display = 'none';
      resetInactivityTimer();
      if (window.App && window.App.showToast) {
        window.App.showToast(t('lock.unlocked', 'Workspace unlocked.'), 'success');
      }
    } else {
      let failedAttempts = parseInt(localStorage.getItem('mj_pin_failed_attempts') || '0', 10) + 1;
      localStorage.setItem('mj_pin_failed_attempts', failedAttempts.toString());

      if (failedAttempts >= 5) {
        const penaltySeconds = Math.min(900, 30 * Math.pow(2, failedAttempts - 5)); // 30s, 60s, 120s... max 15m
        localStorage.setItem('mj_pin_lockout_until', (Date.now() + penaltySeconds * 1000).toString());
        if (window.App && window.App.showToast) {
          window.App.showToast(t('lock.locked_seconds', 'Too many failed attempts. Locked for {seconds} seconds.', { seconds: penaltySeconds }), 'error');
        }
        startLockoutCountdown(penaltySeconds);
      } else {
        const attemptsLeft = 5 - failedAttempts;
        if (window.App && window.App.showToast) {
          window.App.showToast(t('lock.incorrect_pin', 'Incorrect PIN. {attempts} attempt(s) remaining.', { attempts: attemptsLeft }), 'error');
        }
      }

      const input = document.getElementById('unlock-pin-input');
      if (input && !input.disabled) {
        input.value = '';
        input.focus();
      }
    }
  }

  function resetInactivityTimer() {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    const securitySettings = getSecuritySettings();
    if (!securitySettings.pinEnabled || !securitySettings.hashedPin || securitySettings.autoLock === 'never' || securitySettings.autoLock === 'blur') {
      return;
    }

    const minutes = parseInt(securitySettings.autoLock, 10);
    if (isNaN(minutes) || minutes <= 0) return;

    inactivityTimer = setTimeout(() => {
      lockApp();
    }, minutes * 60 * 1000);
  }

  // The app can lose focus through three signals: window blur, document
  // visibilitychange and the Capacitor appStateChange event. WebViews do not
  // fire window blur reliably, so all three feed one state machine. The flag
  // makes sure a single trip to the background is handled once.
  let backgrounded = false;
  let backgroundedAt = 0;
  let listenersWired = false;

  function onBackground() {
    if (backgrounded) return;
    backgrounded = true;
    backgroundedAt = Date.now();
    const securitySettings = getSecuritySettings();
    if (securitySettings.privacyBlur) {
      document.body.classList.add('privacy-blurred');
    }
    if (securitySettings.pinEnabled && securitySettings.hashedPin && securitySettings.autoLock === 'blur') {
      lockApp();
    }
  }

  function onForeground() {
    if (!backgrounded) return;
    backgrounded = false;
    document.body.classList.remove('privacy-blurred');
    const securitySettings = getSecuritySettings();
    if (!securitySettings.pinEnabled || !securitySettings.hashedPin) return;
    const minutes = parseInt(securitySettings.autoLock, 10);
    if (!isNaN(minutes) && minutes > 0 && Date.now() - backgroundedAt >= minutes * 60 * 1000) {
      lockApp();
    }
  }

  function documentIsHidden() {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  function initSecurity() {
    if (listenersWired) return;
    listenersWired = true;

    // Fallback for desktop browsers and the PWA.
    window.addEventListener('blur', onBackground);
    window.addEventListener('focus', () => {
      // A hidden document is still in the background, wait for visibilitychange.
      if (documentIsHidden()) return;
      onForeground();
    });

    document.addEventListener('visibilitychange', () => {
      if (documentIsHidden()) {
        onBackground();
      } else {
        // Visible again: clear the flag even if a window blur never got its focus event.
        onForeground();
        backgrounded = false;
      }
    });

    // Capacitor (Android). Absent in the plain web build.
    try {
      const cap = window.Capacitor;
      const appPlugin = cap && cap.Plugins && cap.Plugins.App;
      if (appPlugin && typeof appPlugin.addListener === 'function') {
        appPlugin.addListener('appStateChange', (state) => {
          if (state && state.isActive) onForeground();
          else onBackground();
        });
      }
    } catch (e) {
      // Capacitor not available, other signals still work.
    }

    // Inactivity activity tracking
    ['mousemove', 'keydown', 'click', 'touchstart'].forEach(evt => {
      window.addEventListener(evt, resetInactivityTimer, { passive: true });
    });

    resetInactivityTimer();

    // Hook unlock screen button
    const unlockBtn = document.getElementById('btn-unlock-app');
    const unlockInput = document.getElementById('unlock-pin-input');

    const forgotBtn = document.getElementById('btn-forgot-pin');
    if (forgotBtn) forgotBtn.addEventListener('click', startForgotPin);
    const forgotCancel = document.getElementById('btn-forgot-pin-cancel');
    if (forgotCancel) forgotCancel.addEventListener('click', () => showForgotPanel(false));
    const forgotSubmit = document.getElementById('btn-forgot-pin-submit');
    if (forgotSubmit) forgotSubmit.addEventListener('click', () => { submitForgotPin(); });
    const forgotPw = document.getElementById('forgot-pin-password');
    if (forgotPw) {
      forgotPw.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submitForgotPin();
      });
    }
    const noticeOk = document.getElementById('btn-lock-notice-ok');
    if (noticeOk) {
      noticeOk.addEventListener('click', () => {
        const notice = document.getElementById('lock-notice');
        if (notice) notice.style.display = 'none';
        markLockNoticeSeen();
      });
    }

    if (unlockBtn && unlockInput) {
      unlockBtn.addEventListener('click', () => {
        attemptUnlock(unlockInput.value.trim());
      });
      unlockInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          attemptUnlock(unlockInput.value.trim());
        }
      });
    }
  }

  function syncControls(securitySettings) {
    if (!securitySettings) return;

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

  }

  function readControls(securitySettings) {
    if (!securitySettings) return;

    const privacyBlurToggle = document.getElementById('security-privacy-blur');
    if (privacyBlurToggle) securitySettings.privacyBlur = privacyBlurToggle.checked;

    const autolockSelect = document.getElementById('security-autolock-select');
    if (autolockSelect) securitySettings.autoLock = autolockSelect.value;

  }

  function setupEventListeners(options) {
    const opts = options || {};
    const markSettingsDirty = opts.markSettingsDirty || function() {};
    const saveSettings = opts.saveSettings || function() {};
    const getSecuritySettingsFn = opts.getSecuritySettings || getSecuritySettings;
    // Always read the live settings object inside each handler. Settings
    // replaces that object on Cancel and on modal close, so a reference
    // captured once here would go stale.
    const live = () => getSecuritySettingsFn();
    const commitSecurity = opts.commitSecurity || function() {};

    const pinToggle = document.getElementById('security-pin-toggle');
    const pinConfigArea = document.getElementById('security-pin-config');
    if (pinToggle) {
      pinToggle.addEventListener('change', (e) => {
        const current = live();
        current.pinEnabled = e.target.checked;
        if (pinConfigArea) pinConfigArea.style.display = e.target.checked ? 'block' : 'none';
        if (!e.target.checked) {
          current.hashedPin = '';
        }
        markSettingsDirty();
      });
    }

    const savePinBtn = document.getElementById('btn-save-pin');
    const pinInput = document.getElementById('security-pin-input');
    if (savePinBtn && pinInput) {
      savePinBtn.addEventListener('click', async () => {
        const pin = pinInput.value.trim();
        if (pin.length !== 4 || isNaN(pin)) {
          if (window.App && window.App.showToast) window.App.showToast(t('settings.pin_invalid', 'PIN must be exactly 4 numeric digits.'), 'warning');
          return;
        }
        const hashed = await hashPin(pin);
        const current = live();
        const previous = { hashedPin: current.hashedPin, pinEnabled: current.pinEnabled };
        current.hashedPin = hashed;
        current.pinEnabled = true;
        const saveError = opts.commitSecurity
          ? commitSecurity({ hashedPin: hashed, pinEnabled: true })
          : saveSettings();
        if (saveError) {
          // Nothing was stored, so the PIN is not on and must not be announced.
          current.hashedPin = previous.hashedPin;
          current.pinEnabled = previous.pinEnabled;
          if (pinConfigArea) pinConfigArea.style.display = previous.pinEnabled ? 'block' : 'none';
          if (window.App && window.App.showToast) {
            window.App.showToast(t('storage.write_failed_banner'), 'error');
          }
          return;
        }
        // A PIN set after this update needs no "lock is now active" notice.
        markLockNoticeSeen();
        const authUser = window.Auth && typeof window.Auth.getUser === 'function' ? window.Auth.getUser() : null;
        if (!authUser && window.App && window.App.showToast) {
          window.App.showToast(t('settings.pin_signed_out_warning', 'You are not signed in. If you forget this PIN you cannot recover it without clearing the app data, which deletes your notes on this device. Export a backup first in Settings, Backup.'), 'warning');
        }
        pinInput.value = '';
        const statusText = document.getElementById('security-pin-status-text');
        if (statusText) statusText.textContent = t('settings.pin_saved', 'PIN saved securely. Enter 4 digits to change.');
        if (window.App && window.App.showToast) window.App.showToast(t('settings.passcode_saved', 'Passcode saved successfully.'), 'success');
      });
    }

    const privacyBlurToggle = document.getElementById('security-privacy-blur');
    if (privacyBlurToggle) {
      privacyBlurToggle.addEventListener('change', (e) => {
        live().privacyBlur = e.target.checked;
        markSettingsDirty();
      });
    }

    const autolockSelect = document.getElementById('security-autolock-select');
    if (autolockSelect) {
      autolockSelect.addEventListener('change', (e) => {
        live().autoLock = e.target.value;
        markSettingsDirty();
        resetInactivityTimer();
      });
    }


    const clearCacheBtn = document.getElementById('btn-clear-search-cache');
    if (clearCacheBtn) {
      clearCacheBtn.addEventListener('click', () => {
        try {
          localStorage.removeItem('mj_search_history');
          localStorage.removeItem('mj_ai_embeddings');
          localStorage.removeItem('mj_cached_results');
          if (window.AISearch && window.AISearch.updateEmbeddings) {
            window.AISearch.updateEmbeddings();
          }
          if (window.App && window.App.showToast) {
            window.App.showToast(t('settings.cache_purged', 'Local search and query cache purged.'), 'success');
          }
        } catch (err) {
          console.warn('Cache purge error', err);
        }
      });
    }
  }

  const module = {
    getDeviceSalt,
    hashPin,
    checkLockoutStatus,
    startLockoutCountdown,
    lockApp,
    setWorkspaceIsolated,
    attemptUnlock,
    resetInactivityTimer,
    startForgotPin,
    submitForgotPin,
    onBackground,
    onForeground,
    initSecurity,
    syncControls,
    readControls,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.security = module;
    window.Settings.lockApp = lockApp;
  }

  return module;
})();
