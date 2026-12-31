/* ============================================
 * Auth Module — My Journey
 * Handles login, signup, logout, session management
 * ============================================ */
window.Auth = (function() {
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

  function isDeviceOnline() {
    if (typeof window !== 'undefined' && window.navigator && typeof window.navigator.onLine === 'boolean') {
      return window.navigator.onLine;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return navigator.onLine;
    }
    return true;
  }

  let currentUser = null;
  let keepPendingSync = null;
  let keepOwnerGeneration = 0;

  function setCurrentUser(user) {
    const changed = (currentUser && currentUser.id) !== (user && user.id);
    currentUser = user;
    if (changed) {
      keepPendingSync = null;
      keepOwnerGeneration++;
      if (window.Calendar && window.Calendar.discardEventDraft) window.Calendar.discardEventDraft();
      if (window.Progress && window.Progress.discardHabitDraft) window.Progress.discardHabitDraft();
      if (window.Tasks && window.Tasks.discardTaskEdit) window.Tasks.discardTaskEdit();
      if (window.Goals && window.Goals.discardGoalEdit) window.Goals.discardGoalEdit();
      if (window.QuickCapture && window.QuickCapture.discardSheetDrafts) window.QuickCapture.discardSheetDrafts();
      if (window.Share && typeof window.Share.clearCustomArtForOwnerChange === 'function') {
        window.Share.clearCustomArtForOwnerChange();
      }
    }
    if (changed && window.Journal && window.Journal.discardDraft) window.Journal.discardDraft();
  }
  let appInitialized = false;
  let lastSyncStatusState = null;
  let lastSyncStatusTextKey = null;
  let lastSyncStatusCustomMessage = null;
  let localeSyncListenerBound = false;

  // ---- Key Mapping (camelCase JS <-> snake_case DB) ----
  const CAMEL_TO_SNAKE = { createdAt: 'created_at', updatedAt: 'updated_at', dueDate: 'due_date', userId: 'user_id' };
  const SNAKE_TO_CAMEL = { created_at: 'createdAt', updated_at: 'updatedAt', due_date: 'dueDate', user_id: 'userId' };

  // Explicit allowed column definitions per table in Supabase schema
  const TABLE_COLUMNS = {
    braindump: new Set(['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'text', 'color', 'pinned', 'archived', 'tags', 'type', 'items', 'folder']),
    goals: new Set(['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'description', 'pitfalls', 'tags', 'status', 'category', 'deadline', 'milestones']),
    tasks: new Set(['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'description', 'tags', 'due_date', 'status', 'priority', 'category']),
    events: new Set(['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'notes', 'color', 'date', 'type']),
    journal: new Set(['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'title', 'content', 'tags', 'date', 'mood']),
    habits: new Set(['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'color', 'name', 'entries']),
    courses: new Set(['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'name', 'code', 'term', 'year', 'color', 'archived'])
  };

  function isStorableColumn(table, key) {
    const dbKey = CAMEL_TO_SNAKE[key] || key;
    if (table && TABLE_COLUMNS[table]) {
      return TABLE_COLUMNS[table].has(dbKey);
    }
    return Object.values(TABLE_COLUMNS).some(cols => cols.has(dbKey));
  }

  function isStarterItem(item) {
    return !!(item && (item.isStarter === true || item.is_starter === true));
  }

  function excludeStarter(items) {
    if (!items) return [];
    if (!Array.isArray(items)) {
      return isStarterItem(items) ? [] : [items];
    }
    return items.filter(item => !isStarterItem(item));
  }

  function toDbFormat(tableOrItem, itemOrTable) {
    let table = null;
    let item = null;
    if (typeof tableOrItem === 'string') {
      table = tableOrItem;
      item = itemOrTable;
    } else {
      item = tableOrItem;
      table = itemOrTable;
    }
    if (!item || typeof item !== 'object') return {};

    const snakeObj = {};
    for (const [key, val] of Object.entries(item)) {
      snakeObj[CAMEL_TO_SNAKE[key] || key] = val;
    }

    // Special field fallbacks
    // Courses store their timestamps as epoch milliseconds; Postgres columns are
    // timestamptz, so a raw number is rejected as out of range.
    if (table === 'courses') {
      ['created_at', 'updated_at'].forEach(function(key) {
        const value = snakeObj[key];
        if (typeof value === 'number' && isFinite(value)) {
          snakeObj[key] = new Date(value).toISOString();
        } else if (typeof value === 'string' && /^\d+$/.test(value)) {
          snakeObj[key] = new Date(Number(value)).toISOString();
        }
      });
    }
    if (table === 'braindump' && snakeObj.text === undefined && snakeObj.content !== undefined) {
      snakeObj.text = snakeObj.content;
    }
    if (table === 'journal' && snakeObj.content === undefined && snakeObj.text !== undefined) {
      snakeObj.content = snakeObj.text;
    }

    const allowed = table && TABLE_COLUMNS[table];
    if (allowed) {
      const result = {};
      for (const [key, val] of Object.entries(snakeObj)) {
        if (allowed.has(key)) {
          result[key] = val;
        }
      }
      return result;
    }
    return snakeObj;
  }

  function fromDbFormat(row, table) {
    if (!row || typeof row !== 'object') return {};
    const result = {};
    for (const [key, val] of Object.entries(row)) {
      result[SNAKE_TO_CAMEL[key] || key] = val;
    }
    if (!result.updatedAt && result.createdAt) {
      result.updatedAt = result.createdAt;
    }
    if (row.deleted !== undefined) {
      result.deleted = Boolean(row.deleted);
    }

    if (table === 'braindump' || 'items' in row || 'items' in result || result.type === 'checklist' || row.type === 'checklist') {
      if (typeof result.items === 'string') {
        try {
          result.items = JSON.parse(result.items);
        } catch (e) {
          result.items = [];
        }
      }
      if (!Array.isArray(result.items)) {
        result.items = [];
      }
    }

    return result;
  }

  // ---- Table Mapping ----
  const OFFLINE_QUEUE_KEY = 'mj_pending_offline_sync';
  const OFFLINE_QUEUE_CORRUPT_KEY = 'mj_pending_offline_sync_corrupt';
  // When the queue itself cannot be written (a full device), the waiting
  // operations are kept here so this session can still flush them. Throwing out
  // of the queue write made the caller treat a record that WAS saved locally as a
  // failed capture, and the retry created a second record.
  let offlineQueueMemory = null;
  const OFFLINE_FAILED_KEY = 'mj_pending_offline_sync_failed';
  const KEY_TO_TABLE = {
    mj_braindump: 'braindump',
    mj_goals: 'goals',
    mj_tasks: 'tasks',
    mj_events: 'events',
    mj_journal: 'journal',
    mj_habits: 'habits',
    // Courses only sync once supabase/migrations/20261229000000_courses_content_sync.sql
    // is applied. Until then this entry makes every sync fail at the fetch.
    mj_courses: 'courses'
  };

  function notifyAuthChanged() {
    dispatchAuthChanged();
  }

  // ---- Initialization ----
  async function init() {
    setupAuthListeners();
    setupLogoutDialog();
    setupNetworkSyncListeners();
    subscribeToAuthChanges();

    const session = await readSession();
    if (currentUser || (session && session.user)) {
      if (session && session.user) setCurrentUser(session.user);
      await onAuthenticated();
      return;
    }

    if (needsOnboarding()) {
      showOnboarding();
      return;
    }

    markOnboardingComplete();
    enterLocalApp();
  }

  function getSupabaseClient() {
    return window.SupabaseClient && window.SupabaseClient.client ? window.SupabaseClient.client : null;
  }

  async function readSession() {
    const client = getSupabaseClient();
    if (!client || !client.auth || !client.auth.getSession) return null;
    try {
      const result = await Promise.race([
        client.auth.getSession(),
        new Promise(resolve => setTimeout(() => resolve(null), 2500))
      ]);
      if (!result || !result.data) return null;
      return result.data.session || null;
    } catch (err) {
      console.error('Auth init error');
      return null;
    }
  }

  function subscribeToAuthChanges() {
    const client = getSupabaseClient();
    if (!client || !client.auth || !client.auth.onAuthStateChange) return;
    client.auth.onAuthStateChange((event, session) => {
      if (session && session.user) {
        if (!currentUser || currentUser.id !== session.user.id) {
          setCurrentUser(session.user);
          onAuthenticated();
        }
        return;
      }
      if (event === 'SIGNED_OUT' && currentUser) {
        setCurrentUser(null);
        applyGuestEntitlements();
        updateAccountChrome();
        updateSyncStatus('local');
        dispatchAuthChanged();
      }
    });
  }

  const ONBOARDING_KEY = 'mj_onboarding_complete';
  const DISPLAY_NAME_KEY = 'mj_display_name';
  const FOCUS_MODE_KEY = 'mj_onboarding_focus_mode';
  const FOCUS_KEY = 'mj_onboarding_focus';
  const GETTING_STARTED_FLAG = 'mj_show_getting_started';
  const GETTING_STARTED_DISMISS_KEY = 'mj_getting_started_dismissed';
  const BACKUP_CARD_DISMISS_KEY = 'mj_backup_card_dismissed';
  const FOCUS_ORDER_ALL = ['tasks', 'habits', 'goals', 'journal', 'braindump'];
  const STEP_IDS = [
    'auth-step-welcome',
    'auth-step-login',
    'auth-step-signup',
    'auth-step-name',
    'auth-step-focus',
    'auth-step-theme'
  ];
  const SAVED_ITEM_KEYS = ['mj_tasks', 'mj_habits', 'mj_goals', 'mj_journal', 'mj_braindump', 'mj_events', 'mj_courses'];

  let currentStep = 'auth-step-welcome';
  let selectedFocus = [];
  let selectedTheme = 'system';
  let authenticating = false;

  function needsOnboarding() {
    try {
      if (localStorage.getItem(ONBOARDING_KEY) === '1') return false;
      const legacy = localStorage.getItem('mj_onboarding_done');
      if (legacy === 'true' || legacy === '1') return false;
      for (const key of SAVED_ITEM_KEYS) {
        const raw = localStorage.getItem(key);
        if (!raw || raw === '[]') continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.some(item => !item || !item.isStarter)) return false;
      }
    } catch (err) {
      return false;
    }
    return true;
  }

  function markOnboardingComplete() {
    try { localStorage.setItem(ONBOARDING_KEY, '1'); } catch (err) {}
  }

  function resolveFocusOrder() {
    try {
      if (localStorage.getItem(FOCUS_MODE_KEY) === 'custom') {
        const parsed = JSON.parse(localStorage.getItem(FOCUS_KEY) || '[]');
        if (Array.isArray(parsed)) {
          const picked = [];
          parsed.forEach(id => {
            if (FOCUS_ORDER_ALL.indexOf(id) !== -1 && picked.indexOf(id) === -1) picked.push(id);
          });
          if (picked.length) return picked.slice(0, 3);
        }
      }
    } catch (err) {}
    return FOCUS_ORDER_ALL.slice();
  }

  function countSavedItems() {
    let total = 0;
    SAVED_ITEM_KEYS.forEach(key => {
      try {
        if (window.MJStorage && window.MJStorage.getData) {
          const list = window.MJStorage.getData(key);
          if (Array.isArray(list)) {
            total += list.filter(item => !item || !item.isStarter).length;
            return;
          }
        }
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) total += parsed.filter(item => !item || !item.isStarter).length;
      } catch (err) {}
    });
    return total;
  }

  function armGettingStarted() {
    try {
      const legacy = localStorage.getItem('mj_onboarding_done');
      if (legacy === 'true' || legacy === '1') return;
      if (countSavedItems() > 0) return;
      localStorage.setItem(GETTING_STARTED_FLAG, '1');
    } catch (err) {}
  }

  function shouldShowGettingStarted() {
    try {
      if (localStorage.getItem(GETTING_STARTED_FLAG) !== '1') return false;
      if (localStorage.getItem(GETTING_STARTED_DISMISS_KEY) === '1') return false;
    } catch (err) {
      return false;
    }
    return true;
  }

  function shouldShowBackupCard() {
    if (currentUser) return false;
    try {
      if (localStorage.getItem(BACKUP_CARD_DISMISS_KEY) === '1') return false;
    } catch (err) {
      return false;
    }
    return countSavedItems() >= 3;
  }

  function saveDisplayName(name) {
    const trimmed = (name || '').trim();
    try {
      if (!trimmed) localStorage.removeItem(DISPLAY_NAME_KEY);
      else localStorage.setItem(DISPLAY_NAME_KEY, trimmed);
    } catch (err) {}
  }

  function getDisplayName() {
    try {
      return (localStorage.getItem(DISPLAY_NAME_KEY) || '').trim();
    } catch (err) {
      return '';
    }
  }

  function saveFocus(skipped) {
    try {
      if (skipped || selectedFocus.length === 0) {
        localStorage.setItem(FOCUS_MODE_KEY, 'all');
        localStorage.removeItem(FOCUS_KEY);
        return;
      }
      localStorage.setItem(FOCUS_MODE_KEY, 'custom');
      localStorage.setItem(FOCUS_KEY, JSON.stringify(selectedFocus.slice(0, 3)));
    } catch (err) {}
  }

  function dispatchAuthChanged() {
    try {
      window.dispatchEvent(new CustomEvent('myjourney:auth-changed'));
    } catch (err) {}
  }

  function applyGuestEntitlements() {
    if (window.Entitlements && window.Entitlements.applyGuestPlan) {
      window.Entitlements.applyGuestPlan();
    }
  }

  function watchNameKeyboardReveal(screen, field) {
    const root = document.documentElement;
    if (!(window.innerWidth <= 768) || typeof MutationObserver !== 'function') return;
    const vv = window.visualViewport;
    const insetPx = () => Math.max(0, parseFloat(root.style.getPropertyValue('--kb-inset')) || 0);
    const visualHeight = () => vv && vv.height > 0 ? Math.min(window.innerHeight, vv.height) : window.innerHeight;
    const initialHeight = visualHeight();
    const keyboardOpen = () => root.classList.contains('kb-open') || insetPx() > 120 ||
      initialHeight - visualHeight() > 120;
    if (keyboardOpen() || window.innerHeight - initialHeight > 120) return;
    const step = document.getElementById('auth-step-name');
    const next = document.getElementById('onboard-name-continue');
    const skip = document.getElementById('onboard-name-skip');
    const startY = screen.scrollTop;
    let timer, opened = false;
    const observer = new MutationObserver(schedule);
    const expiry = setTimeout(stop, 1500);

    function stop() {
      clearTimeout(timer);
      clearTimeout(expiry);
      observer.disconnect();
      field.removeEventListener('blur', stop);
      screen.removeEventListener('touchmove', stop, true);
      screen.removeEventListener('wheel', stop, true);
      screen.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('resize', schedule);
      if (vv) {
        vv.removeEventListener('resize', schedule);
        vv.removeEventListener('scroll', schedule);
      }
    }

    function valid() {
      return step && next && window.innerWidth <= 768 && currentStep === 'auth-step-name' &&
        !screen.hidden && !step.hidden && screen.contains(step) && step.contains(field) && step.contains(next) &&
        document.activeElement === field && field.getClientRects().length && next.getClientRects().length &&
        screen.scrollTop === startY;
    }

    function onScroll() {
      if (screen.scrollTop !== startY) stop();
    }

    function schedule() {
      clearTimeout(timer);
      if (!valid()) return stop();
      if (!keyboardOpen()) {
        if (opened) stop();
        return;
      }
      opened = true;
      timer = setTimeout(() => {
        stop();
        if (!valid() || !keyboardOpen()) return;
        const inset = insetPx();
        const height = parseFloat(root.style.getPropertyValue('--vvh'));
        const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
        const box = screen.getBoundingClientRect();
        const top = Math.max(box.top, offset) + 8;
        const bottom = Math.min(box.bottom, window.innerHeight - inset,
          height > 0 ? offset + height : window.innerHeight,
          vv && vv.height > 0 ? offset + vv.height : window.innerHeight) - 8;
        const fieldRect = field.getBoundingClientRect();
        const first = fieldRect.top;
        if (first < top) return;
        const ends = [next.getBoundingClientRect().bottom, fieldRect.bottom];
        if (skip && step.contains(skip) && skip.getClientRects().length) ends.unshift(skip.getBoundingClientRect().bottom);
        for (const end of ends) {
          const delta = Math.max(0, Math.ceil(end - bottom));
          if (first - delta < top || delta > screen.scrollHeight - screen.clientHeight - startY + 1) continue;
          if (delta) screen.scrollTop += delta;
          return;
        }
      }, 100);
    }

    field.addEventListener('blur', stop);
    screen.addEventListener('touchmove', stop, { capture: true, passive: true });
    screen.addEventListener('wheel', stop, { capture: true, passive: true });
    screen.addEventListener('scroll', onScroll);
    window.addEventListener('pagehide', stop);
    window.addEventListener('resize', schedule);
    if (vv) {
      vv.addEventListener('resize', schedule);
      vv.addEventListener('scroll', schedule);
    }
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-native-kb-inset'] });
    observer.observe(screen, { attributes: true, subtree: true, attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'] });
    schedule();
  }

  function setupAuthListeners() {
    const authScreen = document.getElementById('auth-screen');
    if (authScreen) {
      authScreen.addEventListener('keydown', function(e) {
        if (e.key !== 'Tab' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        const step = document.getElementById(currentStep);
        if (step && step.contains(e.target) && window.App && window.App.trapFocusIn) {
          window.App.trapFocusIn(e, step);
        }
      });
      authScreen.addEventListener('focusin', function(e) {
        if (e.target && e.target.id === 'onboard-name') watchNameKeyboardReveal(authScreen, e.target);
      });
      authScreen.addEventListener('click', function(e) {
        const target = e.target;
        if (!target || !target.closest) return;

        if (target.closest('#onboard-get-started')) {
          e.preventDefault();
          showStep('auth-step-name');
          return;
        }
        if (target.closest('#onboard-have-account') || target.closest('#show-login')) {
          e.preventDefault();
          openSignIn();
          return;
        }
        if (target.closest('#show-signup')) {
          e.preventDefault();
          showStep('auth-step-signup');
          return;
        }
        if (target.closest('#auth-back') || target.closest('#signup-back')) {
          e.preventDefault();
          closeSignIn();
          return;
        }
        if (target.closest('#auth-continue-local')) {
          e.preventDefault();
          continueWithoutAccount();
          return;
        }
        if (target.closest('#auth-submit')) {
          e.preventDefault();
          handleAuthSubmit('login');
          return;
        }
        if (target.closest('#signup-submit')) {
          e.preventDefault();
          handleAuthSubmit('signup');
          return;
        }
        if (target.closest('#onboard-name-continue')) {
          e.preventDefault();
          const input = document.getElementById('onboard-name');
          saveDisplayName(input ? input.value : '');
          showStep('auth-step-focus');
          return;
        }
        if (target.closest('#onboard-name-skip')) {
          e.preventDefault();
          saveDisplayName('');
          showStep('auth-step-focus');
          return;
        }
        const focusBtn = target.closest('[data-focus]');
        if (focusBtn && focusBtn.closest('#auth-step-focus')) {
          e.preventDefault();
          toggleFocus(focusBtn.dataset.focus);
          return;
        }
        if (target.closest('#onboard-focus-continue')) {
          e.preventDefault();
          saveFocus(false);
          showStep('auth-step-theme');
          return;
        }
        if (target.closest('#onboard-focus-skip')) {
          e.preventDefault();
          selectedFocus = [];
          saveFocus(true);
          showStep('auth-step-theme');
          return;
        }
        const themeBtn = target.closest('[data-theme-choice]');
        if (themeBtn && themeBtn.closest('#auth-step-theme')) {
          e.preventDefault();
          setSelectedTheme(themeBtn.dataset.themeChoice);
          return;
        }
        if (target.closest('#onboard-theme-continue')) {
          e.preventDefault();
          finishOnboarding();
        }
      });

      authScreen.addEventListener('keydown', function(e) {
        if (e.key !== 'Enter' && e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        if (e.key !== 'Enter') {
          const themeGroup = document.getElementById('onboard-theme-group');
          if (!themeGroup || themeGroup.closest('[hidden]') || e.target !== document.activeElement) return;
          const radios = Array.from(themeGroup.querySelectorAll('button[role="radio"][data-theme-choice]'));
          const index = radios.indexOf(e.target);
          if (index < 0) return;

          e.preventDefault();
          let delta = (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 1;
          if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && getComputedStyle(themeGroup).direction === 'rtl') {
            delta = -delta;
          }
          const nextBtn = radios[(index + delta + radios.length) % radios.length];
          setSelectedTheme(nextBtn.dataset.themeChoice);
          nextBtn.focus();
          return;
        }
        if (e.key === 'Enter') {
          const nameStep = document.getElementById('auth-step-name');
          if (nameStep && !nameStep.hidden && e.target && e.target.id === 'onboard-name') {
            if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
            e.preventDefault();
            const continueBtn = document.getElementById('onboard-name-continue');
            if (continueBtn) continueBtn.click();
          }
        }
      });
    }

    ['auth-login-form', 'auth-signup-form'].forEach(id => {
      const form = document.getElementById(id);
      if (!form || !form.addEventListener) return;
      form.addEventListener('submit', function(e) {
        e.preventDefault();
        handleAuthSubmit(id === 'auth-signup-form' ? 'signup' : 'login');
      });
    });

  }

  function toggleFocus(id) {
    if (FOCUS_ORDER_ALL.indexOf(id) === -1) return;
    const index = selectedFocus.indexOf(id);
    const note = document.getElementById('focus-limit-note');
    if (index !== -1) {
      selectedFocus.splice(index, 1);
      if (note) note.textContent = '';
    } else if (selectedFocus.length >= 3) {
      if (note) note.textContent = t('onboarding.focus_limit_note', 'You can choose up to three. Deselect one to choose another.');
    } else {
      selectedFocus.push(id);
      if (note) note.textContent = '';
    }
    paintFocusChoices();
  }

  function paintFocusChoices() {
    document.querySelectorAll('#auth-step-focus [data-focus]').forEach(btn => {
      const on = selectedFocus.indexOf(btn.dataset.focus) !== -1;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.classList.toggle('is-selected', on);
      const state = btn.querySelector('.onboard-choice-state');
      if (state) state.textContent = on ? ((typeof I18n !== 'undefined' && I18n.t) ? I18n.t('onboarding.selected') : 'Selected') : '';
    });
  }

  function setSelectedTheme(mode) {
    if (mode !== 'light' && mode !== 'dark' && mode !== 'system') mode = 'system';
    selectedTheme = mode;
    document.querySelectorAll('#auth-step-theme [data-theme-choice]').forEach(btn => {
      const on = btn.dataset.themeChoice === selectedTheme;
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.classList.toggle('is-selected', on);
      btn.tabIndex = 0;
    });
    if (window.Theme && window.Theme.setMode) window.Theme.setMode(selectedTheme);
  }

  const STEP_HEADINGS = {
    'auth-step-welcome': 'onboard-welcome-title',
    'auth-step-login': 'auth-title',
    'auth-step-signup': 'onboard-signup-heading',
    'auth-step-name': 'onboard-name-heading',
    'auth-step-focus': 'onboard-focus-heading',
    'auth-step-theme': 'onboard-theme-heading'
  };

  function showStep(stepId) {
    currentStep = stepId;
    STEP_IDS.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const active = id === stepId;
      el.hidden = !active;
      el.style.display = active ? 'block' : 'none';
    });
    const authScreen = document.getElementById('auth-screen');
    if (authScreen) {
      if (STEP_HEADINGS[stepId]) authScreen.setAttribute('aria-labelledby', STEP_HEADINGS[stepId]);
      if (typeof authScreen.scrollTop === 'number') authScreen.scrollTop = 0;
    }
    if (stepId === 'auth-step-focus') paintFocusChoices();
    if (stepId === 'auth-step-theme') {
      selectedTheme = 'system';
      setSelectedTheme('system');
    }
    focusStep(stepId);
  }

  let focusRequest = 0;

  function focusStep(stepId) {
    const request = ++focusRequest;
    const map = {
      'auth-step-welcome': 'onboard-get-started',
      'auth-step-login': 'auth-email',
      'auth-step-signup': 'signup-email',
      'auth-step-name': 'onboard-name',
      'auth-step-focus': 'focus-tasks',
      'auth-step-theme': 'theme-system'
    };
    const el = document.getElementById(map[stepId]);
    if (el && el.focus) {
      setTimeout(() => {
        if (request !== focusRequest) return;
        // Let the browser reveal text fields above the keyboard.
        if (stepId === 'auth-step-login' || stepId === 'auth-step-signup' || stepId === 'auth-step-name') {
          try { el.focus(); } catch (err) {}
          return;
        }
        try {
          el.focus({ preventScroll: true });
        } catch (err) {
          try { el.focus(); } catch (err2) {}
        }
        const authScreen = document.getElementById('auth-screen');
        if (request === focusRequest && authScreen && typeof authScreen.scrollTop === 'number') {
          authScreen.scrollTop = 0;
        }
      }, 0);
    }
  }

  let authSubmitInFlight = false;

  function resetAuthButton(submitBtn, mode) {
    if (!submitBtn) return;
    submitBtn.disabled = false;
    submitBtn.textContent = mode === 'signup' ? t('onboarding.signup_btn', 'Create account') : t('onboarding.signin_btn', 'Sign in');
  }

  async function handleAuthSubmit(mode) {
    if (authSubmitInFlight) return;
    authSubmitInFlight = true;
    const isSignup = mode === 'signup';
    const emailEl = document.getElementById(isSignup ? 'signup-email' : 'auth-email');
    const passEl = document.getElementById(isSignup ? 'signup-password' : 'auth-password');
    const submitBtn = document.getElementById(isSignup ? 'signup-submit' : 'auth-submit');
    const errorEl = document.getElementById(isSignup ? 'signup-error' : 'auth-error');
    const email = emailEl ? emailEl.value.trim() : '';
    const password = passEl ? passEl.value : '';

    if (errorEl) {
      errorEl.style.color = '';
      errorEl.textContent = '';
    }
    if (!email || !password) {
      if (errorEl) errorEl.textContent = t('auth.enter_email_password', 'Please enter email and password.');
      authSubmitInFlight = false;
      return;
    }
    if (password.length < 6) {
      if (errorEl) errorEl.textContent = t('auth.password_min_length', 'Password must be at least 6 characters.');
      authSubmitInFlight = false;
      return;
    }

    const client = getSupabaseClient();
    if (!client || !client.auth) {
      if (errorEl) errorEl.textContent = t('auth.connection_needed', 'Sign-in needs a connection. Your notes stay on this device.');
      authSubmitInFlight = false;
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = isSignup ? t('auth.creating_account', 'Creating account...') : t('auth.signing_in', 'Signing in...');
    }

    try {
      const result = isSignup
        ? await client.auth.signUp({ email, password })
        : await client.auth.signInWithPassword({ email, password });

      if (result && result.error) {
        if (errorEl) errorEl.textContent = t('auth.signin_failed', 'Could not sign in. Check the email and password, or try again when you are online.');
        resetAuthButton(submitBtn, mode);
        authSubmitInFlight = false;
        return;
      }

      if (isSignup && result && result.data && result.data.user && !result.data.session) {
        if (errorEl) {
          errorEl.style.color = 'var(--accent-success)';
          errorEl.textContent = t('auth.check_email_confirm', 'Check your email to confirm your account, then sign in. You can keep using My Journey on this device.');
        }
        resetAuthButton(submitBtn, mode);
        authSubmitInFlight = false;
        return;
      }

      setCurrentUser(result && result.data ? result.data.user : null);
      if (!currentUser) {
        if (errorEl) errorEl.textContent = t('auth.signin_failed_local', 'Could not sign in. Your notes stay on this device.');
        resetAuthButton(submitBtn, mode);
        authSubmitInFlight = false;
        return;
      }
      notifyAuthChanged();
      await onAuthenticated();
    } catch (err) {
      if (errorEl) errorEl.textContent = t('auth.connection_needed', 'Sign-in needs a connection. Your notes stay on this device.');
      resetAuthButton(submitBtn, mode);
    } finally {
      authSubmitInFlight = false;
    }
  }

  let logoutWired = false;
  let logoutInProgress = false;
  let releaseLogoutTrap = null;
  let logoutReturnFocus = null;

  function signOut(options) {
    if (options && options.keepData === false) {
      applyLogoutChoice('remove');
      return;
    }
    const modal = document.getElementById('modal-logout');
    if (modal && !(options && options.force)) {
      openLogoutDialog();
      return;
    }
    finishKeepLogout();
  }

  function setupLogoutDialog() {
    if (logoutWired) return;
    const modal = document.getElementById('modal-logout');
    const logoutBtn = document.getElementById('logout-btn');
    const keepBtn = document.getElementById('logout-keep-btn');
    const removeBtn = document.getElementById('logout-remove-btn');
    const cancelBtn = document.getElementById('logout-cancel-btn');
    if (!modal || !logoutBtn || !keepBtn || !removeBtn) return;

    logoutWired = true;

    logoutBtn.addEventListener('click', function(e) {
      e.preventDefault();
      openLogoutDialog();
    });

    keepBtn.addEventListener('click', function() {
      applyLogoutChoice('keep');
    });

    removeBtn.addEventListener('click', function() {
      applyLogoutChoice('remove');
    });

    if (cancelBtn) {
      cancelBtn.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (!logoutInProgress) closeLogoutDialog();
      });
    }

    modal.addEventListener('click', function(e) {
      if (e.target === modal && !logoutInProgress) {
        e.stopPropagation();
        closeLogoutDialog();
      }
    });

    setupUnsyncedWarningListeners();
  }

  function getFocusable(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    const nodes = container.querySelectorAll('button, [href], input, select, textarea, [tabindex]');
    return Array.prototype.filter.call(nodes, function(el) {
      if (!el || el.disabled) return false;
      const tab = el.getAttribute && el.getAttribute('tabindex');
      if (tab === '-1') return false;
      if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return false;
      return true;
    });
  }

  function installFocusTrap(modal) {
    function onKeyDown(e) {
      if (!modal.classList.contains('active')) {
        release();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!logoutInProgress) {
          if (modal.id === 'modal-logout-unsynced') {
            closeUnsyncedWarningDialog();
          } else {
            closeLogoutDialog();
          }
        }
        return;
      }
      if (e.key !== 'Tab') return;

      const focusable = getFocusable(modal);
      if (focusable.length === 0) {
        e.preventDefault();
        if (typeof modal.focus === 'function') modal.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !modal.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !modal.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }

    function onFocusIn(e) {
      if (!modal.classList.contains('active')) {
        release();
        return;
      }
      if (!modal.contains(e.target)) {
        const focusable = getFocusable(modal);
        if (focusable.length && typeof focusable[0].focus === 'function') {
          focusable[0].focus();
        }
      }
    }

    function release() {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      if (releaseLogoutTrap === release) releaseLogoutTrap = null;
    }

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    return release;
  }

  function openLogoutDialog() {
    const modal = document.getElementById('modal-logout');
    if (!modal || modal.classList.contains('active') || logoutInProgress) return;
    const logoutBtn = document.getElementById('logout-btn');
    logoutReturnFocus = (document.activeElement && document.activeElement !== document.body)
      ? document.activeElement
      : logoutBtn;
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    if (releaseLogoutTrap) releaseLogoutTrap();
    releaseLogoutTrap = installFocusTrap(modal);
    const keepBtn = document.getElementById('logout-keep-btn');
    if (keepBtn && typeof keepBtn.focus === 'function') {
      keepBtn.focus();
    } else if (typeof modal.focus === 'function') {
      modal.focus();
    }
  }

  function closeLogoutDialog() {
    if (releaseLogoutTrap) {
      const release = releaseLogoutTrap;
      releaseLogoutTrap = null;
      release();
    }
    const modal = document.getElementById('modal-logout');
    if (modal) {
      modal.classList.remove('active');
      modal.setAttribute('aria-hidden', 'true');
    }
    const returnFocus = logoutReturnFocus;
    logoutReturnFocus = null;
    if (returnFocus && typeof returnFocus.focus === 'function') {
      returnFocus.focus();
    }
  }

  function setLogoutButtonsDisabled(disabled) {
    ['logout-keep-btn', 'logout-remove-btn'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = disabled;
      if (disabled) btn.setAttribute('disabled', '');
      else btn.removeAttribute('disabled');
    });
  }

  function resetLogoutDialogText() {
    const desc = document.getElementById('logout-dialog-desc');
    if (desc) {
      desc.setAttribute('data-i18n', 'logout.desc');
      desc.textContent = t('logout.desc', 'Choose whether content stored on this device stays here. Removing it does not delete your account on the server.');
    }
    const keepBtn = document.getElementById('logout-keep-btn');
    if (keepBtn) {
      keepBtn.setAttribute('data-i18n', 'logout.keep_btn');
      keepBtn.textContent = t('logout.keep_btn', 'Keep data on this device');
    }
  }

  function showSyncingChangesState() {
    const key = 'logout.syncing_changes';
    const syncMsg = t(key, 'Syncing your changes...');
    for (const id of ['logout-dialog-desc', 'logout-keep-btn']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.setAttribute('data-i18n', key);
      el.textContent = syncMsg;
    }
    setLogoutButtonsDisabled(true);
    updateSyncStatus('syncing', syncMsg, key);
  }

  async function runFinalSyncWithTimeout() {
    let timer = null;
    const syncPromise = (async () => {
      try {
        if (typeof processPendingOfflineQueue === 'function') {
          await processPendingOfflineQueue();
        }
        if (typeof syncBidirectional === 'function') {
          const syncResult = await syncBidirectional();
          return Boolean(syncResult && syncResult.success === true);
        }
        return false;
      } catch (err) {
        return false;
      }
    })();

    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => resolve(false), 10000);
    });

    const result = await Promise.race([syncPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);
    return !!result;
  }

  function ensureUnsyncedModal() {
    let modal = document.getElementById('modal-logout-unsynced');
    if (!modal && typeof document.createElement === 'function') {
      modal = document.createElement('div');
      modal.id = 'modal-logout-unsynced';
      modal.className = 'modal-overlay';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('tabindex', '-1');

      const desc = document.createElement('p');
      desc.id = 'logout-unsynced-desc';
      modal.appendChild(desc);

      const stayBtn = document.createElement('button');
      stayBtn.id = 'logout-stay-btn';
      stayBtn.className = 'btn btn-primary';
      stayBtn.textContent = t('logout.stay_signed_in', 'Stay signed in');
      modal.appendChild(stayBtn);

      const anywayBtn = document.createElement('button');
      anywayBtn.id = 'logout-anyway-btn';
      anywayBtn.className = 'btn btn-secondary';
      anywayBtn.textContent = t('logout.logout_anyway', 'Log out anyway');
      modal.appendChild(anywayBtn);

      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(modal);
      }
    }
    setupUnsyncedWarningListeners();
    return modal;
  }

  function setupUnsyncedWarningListeners() {
    const modal = document.getElementById('modal-logout-unsynced');
    const stayBtn = document.getElementById('logout-stay-btn');
    const anywayBtn = document.getElementById('logout-anyway-btn');
    const cancelBtn = document.getElementById('logout-unsynced-cancel-btn');

    if (stayBtn && !stayBtn._wired) {
      stayBtn._wired = true;
      stayBtn.addEventListener('click', function(e) {
        if (e && e.preventDefault) e.preventDefault();
        closeUnsyncedWarningDialog();
        logoutInProgress = false;
        setLogoutButtonsDisabled(false);
        resetLogoutDialogText();
      });
    }

    if (anywayBtn && !anywayBtn._wired) {
      anywayBtn._wired = true;
      anywayBtn.addEventListener('click', function(e) {
        if (e && e.preventDefault) e.preventDefault();
        closeUnsyncedWarningDialog();
        finishKeepLogout();
      });
    }

    if (cancelBtn && !cancelBtn._wired) {
      cancelBtn._wired = true;
      cancelBtn.addEventListener('click', function(e) {
        if (e && e.preventDefault) e.preventDefault();
        closeUnsyncedWarningDialog();
        logoutInProgress = false;
        setLogoutButtonsDisabled(false);
        resetLogoutDialogText();
      });
    }

    if (modal && !modal._wired) {
      modal._wired = true;
      modal.addEventListener('click', function(e) {
        if (e.target === modal && !logoutInProgress) {
          if (e.stopPropagation) e.stopPropagation();
          closeUnsyncedWarningDialog();
          logoutInProgress = false;
          setLogoutButtonsDisabled(false);
          resetLogoutDialogText();
        }
      });
    }
  }

  function showUnsyncedWarningDialog(count) {
    closeLogoutDialog();
    const modal = ensureUnsyncedModal();
    if (!modal) return;

    const desc = document.getElementById('logout-unsynced-desc') || document.getElementById('logout-dialog-desc');
    let msg;
    if (typeof I18n !== 'undefined' && I18n.t) {
      if (count === 1) {
        msg = I18n.t('logout.unsynced_warning_singular', { count: 1 });
      } else {
        msg = I18n.t('logout.unsynced_warning', { count: I18n.formatNumber(count) });
      }
    } else {
      const changeWord = count === 1 ? 'change has' : 'changes have';
      msg = count + ' ' + changeWord + ' not synced yet. If you log out now they stay on this device but will not reach your account.';
    }
    if (desc) desc.textContent = msg;

    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');

    if (releaseLogoutTrap) releaseLogoutTrap();
    releaseLogoutTrap = installFocusTrap(modal);

    const stayBtn = document.getElementById('logout-stay-btn');
    if (stayBtn && typeof stayBtn.focus === 'function') {
      stayBtn.focus();
    } else if (typeof modal.focus === 'function') {
      modal.focus();
    }
  }

  function closeUnsyncedWarningDialog() {
    if (releaseLogoutTrap) {
      const release = releaseLogoutTrap;
      releaseLogoutTrap = null;
      release();
    }
    const modal = document.getElementById('modal-logout-unsynced');
    if (modal) {
      modal.classList.remove('active');
      modal.setAttribute('aria-hidden', 'true');
    }
    const returnFocus = logoutReturnFocus;
    logoutReturnFocus = null;
    if (returnFocus && typeof returnFocus.focus === 'function') {
      returnFocus.focus();
    }
  }

  async function clearAuthSession() {
    try {
      const client = window.SupabaseClient && window.SupabaseClient.client;
      if (client && client.auth && typeof client.auth.signOut === 'function') {
        await client.auth.signOut({ scope: 'local' });
      }
    } catch (e) {
      console.error('Sign out failed');
    }
    removeSupabaseAuthTokens();
  }

  function removeSupabaseAuthTokens() {
    const keys = [];
    try {
      const total = localStorage.length || 0;
      for (let i = 0; i < total; i++) {
        const key = localStorage.key(i);
        if (key && key.indexOf('sb-') === 0 && key.indexOf('auth-token') !== -1) {
          keys.push(key);
        }
      }
    } catch (e) {}
    keys.forEach(key => {
      try { localStorage.removeItem(key); } catch (e) {}
    });
  }

  function reloadToFirstRun() {
    const loc = window.location;
    if (loc && typeof loc.reload === 'function') {
      loc.reload();
    }
  }

  // An unreadable queue is not an empty one. Callers that only want the operations
  // get [], but anything that decides whether the user still has unsent work must ask
  // hasUnreadablePendingQueue() too.
  function readPendingQueueState() {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (!raw) return { ok: true, queue: [] };
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { ok: false, queue: [] };
      return { ok: true, queue: parsed };
    } catch (e) {
      return { ok: false, queue: [] };
    }
  }

  function getPendingSyncQueue() {
    return readPendingQueueState().queue;
  }

  function hasUnreadablePendingQueue() {
    return readPendingQueueState().ok === false;
  }

  function getPendingSyncCount(userId) {
    // A queue the device would not store lives only in memory, and the replay sends
    // it first. It is still unsent work, so the count behind the sign-out warning has
    // to include it or the user is warned about nothing and loses it on reload.
    const queue = offlineQueueMemory ? offlineQueueMemory.slice() : getPendingSyncQueue();
    if (!queue.length) return 0;
    if (!userId) return queue.length;
    return queue.filter(op => !op || !op.userId || op.userId === userId).length;
  }

  async function finishKeepLogout() {
    logoutInProgress = true;
    setLogoutButtonsDisabled(true);
    try {
      await clearAuthSession();
      setCurrentUser(null);
      appInitialized = false;
      applyGuestEntitlements();
      updateAccountChrome();
      updateSyncStatus('local');
      notifyAuthChanged();
      if (window.Settings && window.Settings.updateSyncStatusDisplay) window.Settings.updateSyncStatusDisplay();
      if (window.Dashboard && window.Dashboard.render) window.Dashboard.render();
      if (window.App && window.App.showToast) {
        window.App.showToast(t('auth.signed_out_local', 'Signed out. Your notes stay on this device.'), 'info');
      }
      closeLogoutDialog();
      closeUnsyncedWarningDialog();
      const authScreen = document.getElementById('auth-screen');
      if (authScreen && !authScreen.classList.contains('is-open')) {
        showAuthScreen();
      }
    } catch (e) {
      console.error('Log out could not be completed');
      closeLogoutDialog();
      closeUnsyncedWarningDialog();
    } finally {
      logoutInProgress = false;
      setLogoutButtonsDisabled(false);
      resetLogoutDialogText();
    }
  }

  async function applyLogoutChoice(choice) {
    if (logoutInProgress) return;
    if (choice !== 'keep' && choice !== 'remove') return;
    logoutInProgress = true;
    setLogoutButtonsDisabled(true);
    const userId = currentUser && currentUser.id ? String(currentUser.id) : '';
    let reloading = false;
    try {
      if (choice === 'remove') {
        if (window.Entitlements && typeof window.Entitlements.clearLocalCache === 'function') {
          window.Entitlements.clearLocalCache();
        }
        await clearAuthSession();
        setCurrentUser(null);
        appInitialized = false;
        try {
          localStorage.removeItem(OFFLINE_QUEUE_KEY);
          localStorage.removeItem(OFFLINE_FAILED_KEY);
          localStorage.removeItem(OFFLINE_QUEUE_CORRUPT_KEY);
        } catch (e) {}
        let wiped = true;
        if (window.MJStorage && typeof window.MJStorage.wipeDeviceData === 'function') {
          wiped = await window.MJStorage.wipeDeviceData();
        }
        if (window.Entitlements && typeof window.Entitlements.clearLocalCache === 'function') {
          window.Entitlements.clearLocalCache();
        }
        if (wiped === false) {
          // Data is still on the device: do not reload as if it were gone.
          if (window.App && window.App.showToast) {
            const key = 'auth.logout_remove_failed';
            const fallback = 'Could not remove all data from this device. Sign out again to retry.';
            const label = window.I18n && typeof window.I18n.t === 'function' ? window.I18n.t(key) : '';
            window.App.showToast(label && label !== key ? label : fallback, 'error');
          }
          return;
        }
        reloading = true;
        reloadToFirstRun();
        return;
      }

      // Keep choice
      const queueUnreadable = hasUnreadablePendingQueue();
      const pendingCount = getPendingSyncCount(userId);
      const rememberedCount = userId && keepPendingSync &&
        keepPendingSync.ownerId === userId ? keepPendingSync.count : 0;
      // A queue that will not parse may still hold unsent work, so it counts as unsent.
      const knownCount = (queueUnreadable ? Math.max(1, pendingCount) : pendingCount) || rememberedCount;
      const isOnline = isDeviceOnline();

      if (knownCount > 0) {
        const ownerGeneration = keepOwnerGeneration;
        const attempt = { ownerId: userId, count: knownCount };
        if (userId) keepPendingSync = attempt;

        if (isOnline) {
          showSyncingChangesState();
          const ok = await runFinalSyncWithTimeout();

          if (ownerGeneration !== keepOwnerGeneration) return;
          if (userId && keepPendingSync && keepPendingSync !== attempt) return;

          const remaining = getPendingSyncCount(userId);
          if (ok && remaining === 0 && !queueUnreadable) {
            if (keepPendingSync === attempt) keepPendingSync = null;
            await finishKeepLogout();
            return;
          }
        }

        const remaining = Math.max(getPendingSyncCount(userId) || knownCount, queueUnreadable ? 1 : 0);
        if (keepPendingSync === attempt) attempt.count = remaining;
        showUnsyncedWarningDialog(remaining);
        return;
      }

      await finishKeepLogout();
    } catch (e) {
      console.error('Log out could not be completed');
      closeLogoutDialog();
    } finally {
      const unsyncedModal = document.getElementById('modal-logout-unsynced');
      const isWarningActive = unsyncedModal && unsyncedModal.classList && unsyncedModal.classList.contains('active');
      if (!reloading && !isWarningActive) {
        logoutInProgress = false;
        setLogoutButtonsDisabled(false);
        resetLogoutDialogText();
      }
    }
  }

  async function onAuthenticated() {
    try { localStorage.setItem('starterSeeded', 'true'); } catch (e) {}
    if (authenticating) return;
    authenticating = true;
    try {
      markOnboardingComplete();
      if (!localStorage.getItem(FOCUS_MODE_KEY)) {
        try { localStorage.setItem(FOCUS_MODE_KEY, 'all'); } catch (err) {}
      }
      if (!appInitialized) armGettingStarted();
      hideAuthScreen();
      showApp();
      updateAccountChrome();
      let pullResult = null;
      try {
        pullResult = await syncFromCloud();
      } catch (err) {
        console.error('Sync after sign-in failed');
      }
      if (pullResult && pullResult.cloudHasRealData) {
        if (window.StarterContent && typeof window.StarterContent.removeStarterContent === 'function') {
          window.StarterContent.removeStarterContent();
        } else {
          for (const localKey of Object.keys(KEY_TO_TABLE)) {
            const items = readLocalCollection(localKey);
            const nonStarters = excludeStarter(items);
            if (nonStarters.length !== items.length) {
              applyMergedLocal(localKey, nonStarters);
            }
          }
        }
      }
      if (!appInitialized && window.App && window.App.init) {
        await window.App.init();
        appInitialized = true;
      } else if (window.App && window.App.navigate) {
        const activeNav = document.querySelector('.nav-item.active');
        if (activeNav && activeNav.dataset.section) window.App.navigate(activeNav.dataset.section);
        else window.App.navigate('dashboard');
      }
      dispatchAuthChanged();
      if (window.Billing && window.Billing.refreshStorePrices) {
        window.Billing.refreshStorePrices();
      }
      if (window.Settings && window.Settings.updateSyncStatusDisplay) window.Settings.updateSyncStatusDisplay();
      if (window.PermissionsSheet && typeof window.PermissionsSheet.maybeShow === 'function') {
        window.PermissionsSheet.maybeShow();
      }
    } finally {
      authenticating = false;
    }
  }

  function showApp() {
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.add('mj-local-app');
    }
    const sidebar = document.getElementById('sidebar');
    const mainContent = document.getElementById('main-content');
    if (sidebar) sidebar.style.display = 'flex';
    if (mainContent) mainContent.style.display = 'block';
  }

  function hideAppShell() {
    if (document.documentElement && document.documentElement.classList) {
      document.documentElement.classList.remove('mj-local-app');
    }
    const sidebar = document.getElementById('sidebar');
    const mainContent = document.getElementById('main-content');
    if (sidebar) sidebar.style.display = 'none';
    if (mainContent) mainContent.style.display = 'none';
  }

  function hideAuthScreen() {
    focusRequest++;
    const authScreen = document.getElementById('auth-screen');
    if (!authScreen) return;
    authScreen.classList.remove('is-open');
    authScreen.style.display = 'none';
    authScreen.hidden = true;
    authScreen.setAttribute('aria-hidden', 'true');
  }

  const showAuthScreen = showAuthOverlay;
  function showAuthOverlay() {


    const authScreen = document.getElementById('auth-screen');
    if (!authScreen) return;
    authScreen.hidden = false;
    authScreen.classList.add('is-open');
    authScreen.style.display = 'flex';
    authScreen.setAttribute('aria-hidden', 'false');
    if (typeof authScreen.scrollTop === 'number') {
      authScreen.scrollTop = 0;
    }
  }

  function showOnboarding() {
    hideAppShell();
    showAuthOverlay();
    showStep('auth-step-welcome');
    updateSyncStatus('local');
  }

  function enterLocalApp() {
    if (currentUser) return;
    applyGuestEntitlements();
    hideAuthScreen();
    showApp();
    updateAccountChrome();
    const offline = !isDeviceOnline();
    updateSyncStatus(offline ? 'offline' : 'local');
    if (!appInitialized && window.App && window.App.init) {
      window.App.init();
      appInitialized = true;
    } else if (window.Dashboard && window.Dashboard.render) {
      window.Dashboard.render();
    }
    if (window.Settings && window.Settings.updateSyncStatusDisplay) window.Settings.updateSyncStatusDisplay();
    if (window.PermissionsSheet && typeof window.PermissionsSheet.maybeShow === 'function') {
      window.PermissionsSheet.maybeShow();
    }
  }

  function finishOnboarding() {
    if (window.Theme && window.Theme.setMode) window.Theme.setMode(selectedTheme || 'system');
    markOnboardingComplete();
    armGettingStarted();
    enterLocalApp();
  }

  function openSignIn() {
    showAuthOverlay();
    showStep('auth-step-login');
  }

  function openSignUp() {
    showAuthOverlay();
    showStep('auth-step-signup');
  }

  function closeSignIn() {
    if (currentStep === 'auth-step-signup') {
      showStep('auth-step-login');
      return;
    }
    if (appInitialized || !needsOnboarding()) {
      hideAuthScreen();
      showApp();
      return;
    }
    showStep('auth-step-welcome');
  }

  function continueWithoutAccount() {
    if (!appInitialized && needsOnboarding()) {
      showStep('auth-step-name');
      return;
    }
    hideAuthScreen();
    if (!appInitialized) enterLocalApp();
    else showApp();
  }

  function updateAccountChrome() {
    const signedIn = !!(currentUser && currentUser.id);
    const outPane = document.getElementById('sync-account-signed-out');
    const inPane = document.getElementById('sync-account-signed-in');
    if (outPane) outPane.hidden = signedIn;
    if (inPane) inPane.hidden = !signedIn;
    const emailEl = document.getElementById('settings-sync-account-email');
    if (emailEl) emailEl.textContent = signedIn ? (currentUser.email || '') : '';
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) logoutBtn.hidden = !signedIn;
    const userEmail = document.getElementById('user-email');
    if (userEmail) {
      userEmail.textContent = signedIn ? (currentUser.email || '') : '';
    }
  }

  // ---- Offline Queue & Network State Management ----
  /**
   * Reads the queued writes.
   *
   * This used to swallow every failure and return an empty list, which reads as
   * "nothing is waiting". The next write then replaced the unreadable queue with
   * a fresh one and everything that was pending was gone. An unreadable queue
   * now throws, so the callers can preserve it instead of overwriting it.
   */
  function getPendingOfflineQueue() {
    if (offlineQueueMemory) return offlineQueueMemory.slice();
    let raw = null;
    try {
      raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    } catch (e) {
      throw new Error('offline_queue_unreadable');
    }
    if (raw === null || raw === undefined || raw === '') return [];
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new Error('offline_queue_unreadable');
    }
    if (!Array.isArray(parsed)) throw new Error('offline_queue_unreadable');
    return parsed;
  }

  /**
   * Writes that will not be retried automatically are set aside here instead of
   * being discarded, so the app can offer to send them again rather than losing
   * them without a word.
   */
  function readFailedOfflineQueue() {
    try {
      const parsed = JSON.parse(localStorage.getItem(OFFLINE_FAILED_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function setAsideFailedOperation(op) {
    const failed = readFailedOfflineQueue();
    failed.push(op);
    // Keep the newest entries. When storage is too full for the whole list, drop the
    // oldest half and try again, so one full list does not lose every set-aside write.
    let list = failed.slice(-100);
    while (list.length > 0) {
      try {
        localStorage.setItem(OFFLINE_FAILED_KEY, JSON.stringify(list));
        return true;
      } catch (e) {
        if (list.length === 1) break;
        list = list.slice(-Math.max(1, Math.floor(list.length / 2)));
      }
    }
    console.error('Could not set aside a failed sync operation');
    return false;
  }

  function getFailedSyncCount() {
    return readFailedOfflineQueue().length;
  }

  /**
   * Puts the set-aside writes back in the queue and tries them again.
   * Returns how many are still waiting and how many could not be sent.
   */
  async function retryFailedSync() {
    const failed = readFailedOfflineQueue();
    if (failed.length === 0) return { success: true, retried: 0, remaining: 0 };

    // Retrying while offline would report success for work that never left the
    // device. Say it plainly instead.
    if (!currentUser) return { success: false, reason: 'signed_out', retried: 0, remaining: failed.length };
    if (!isDeviceOnline()) return { success: false, reason: 'offline', retried: 0, remaining: failed.length };

    // A set-aside write is older than whatever happened since. If the record was
    // deleted after it was set aside, reviving it would bring the note back.
    let tombstones;
    try {
      tombstones = window.MJStorage && window.MJStorage.getTombstones ? window.MJStorage.getTombstones() : {};
    } catch (e) {
      return { success: false, reason: 'tombstones_unreadable', retried: 0, remaining: failed.length };
    }

    let queue;
    try {
      queue = getPendingOfflineQueue();
    } catch (e) {
      quarantineOfflineQueue();
      queue = [];
    }

    const owner = currentUser.id;
    let revived = 0;
    const superseded = [];
    for (const op of failed) {
      // Another account's set-aside writes are not ours to send.
      if (op.userId && op.userId !== owner) { superseded.push(op); continue; }
      const deletedAt = (tombstones[op.key] || {})[op.id];
      if (deletedAt && op.action !== 'delete') { continue; }
      // A newer write for the same record may already be waiting. Reviving this one
      // would merge the older fields over the newer ones, so it is superseded.
      const waiting = queue.find((q) => q && q.key === op.key && q.id === op.id &&
        (q.userId || null) === owner);
      if (waiting && (waiting.timestamp || 0) >= (op.timestamp || 0)) { continue; }
      queue = mergeOperationIntoQueue(queue, Object.assign({}, op, { retryCount: 0 }), owner);
      revived += 1;
    }

    try {
      if (queue.length > 0) localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
      if (superseded.length > 0) localStorage.setItem(OFFLINE_FAILED_KEY, JSON.stringify(superseded));
      else localStorage.removeItem(OFFLINE_FAILED_KEY);
    } catch (e) {
      console.error('Could not requeue the set-aside sync operations');
      return { success: false, retried: 0, remaining: failed.length };
    }

    // "Everything is synced" is a claim about the whole list, not about this attempt.
    // Another account's set-aside writes are deliberately kept, so a retry that
    // revived nothing can still leave work waiting; saying it all synced would
    // contradict the row the user is looking at.
    if (revived === 0) {
      const remaining = getFailedSyncCount();
      return { success: remaining === 0, retried: 0, remaining };
    }

    const replay = await processPendingOfflineQueue();
    const remaining = getFailedSyncCount();
    return {
      success: !(replay && replay.success === false) && remaining === 0,
      retried: revived,
      remaining,
    };
  }

  // Keeps an unreadable queue under a separate key before anything else is
  // written, so a later write cannot erase it.
  function quarantineOfflineQueue() {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (raw === null || raw === undefined || raw === '') return;
      localStorage.setItem(OFFLINE_QUEUE_CORRUPT_KEY, raw);
      console.error('Offline queue was unreadable; the original is kept for recovery');
    } catch (e) {
      console.error('Offline queue was unreadable and could not be preserved');
    }
  }

  /**
   * Queues a write that could not reach the server.
   *
   * An operation for the same record replaces the one already waiting, but the
   * replacement has to be careful: a queued add carries the whole record while a
   * queued update carries only the changed fields. Replacing an add with a patch
   * used to drop every field the patch did not mention, so a note created
   * offline and then edited offline was replayed missing its title and body. The
   * patches are merged into the waiting operation instead, and only a delete
   * replaces what is there.
   *
   * The match is scoped to the account too, so a write from one account can
   * never replace or absorb another account's pending write on the same device.
   */
  /**
   * Writes the pending queue, and keeps it in memory when the device will not take
   * it. The record itself is already saved locally at this point, so a throw here
   * would make the caller report a failed capture and the user's retry would
   * create a second record.
   */
  function persistOfflineQueue(queue) {
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
      offlineQueueMemory = null;
      return true;
    } catch (e) {
      offlineQueueMemory = queue.slice();
      console.error('Offline queue could not be stored; kept for this session', e);
      return false;
    }
  }

  function queueOfflineOperation(action, localKey, id, data) {
    if (data && excludeStarter(data).length === 0) return;
    let queue;
    try {
      queue = getPendingOfflineQueue();
    } catch (e) {
      // Keep whatever was there under its own key before starting a new queue.
      quarantineOfflineQueue();
      queue = [];
    }
    const owner = currentUser ? currentUser.id : null;
    const sameOperation = (op) => op.key === localKey && op.id === id &&
      (op.userId || null) === owner;
    const merged = mergeOperationIntoQueue(queue, {
      action,
      key: localKey,
      id,
      userId: owner,
      data,
      timestamp: Date.now()
    }, owner);
    persistOfflineQueue(merged);
    updateSyncStatus('offline');
  }

  /**
   * Puts one operation into a queue, merging it with the operation already
   * waiting for the same record and account. An add carries the whole record and
   * an update carries only the changed fields, so the fields are combined rather
   * than one replacing the other; a delete replaces what is there.
   */
  function mergeOperationIntoQueue(queue, incoming, owner) {
    const sameOperation = (op) => op.key === incoming.key && op.id === incoming.id &&
      (op.userId || null) === (owner || null);
    const existing = queue.find(sameOperation);
    const filtered = queue.filter(op => !sameOperation(op));

    let nextData = incoming.data;
    if (existing && incoming.action !== 'delete' && existing.action !== 'delete') {
      const canMerge = existing.data && incoming.data &&
        typeof existing.data === 'object' && typeof incoming.data === 'object' &&
        !Array.isArray(existing.data) && !Array.isArray(incoming.data);
      if (canMerge) nextData = Object.assign({}, existing.data, incoming.data);
    }

    const nextAction = existing && existing.action === 'add' && incoming.action !== 'delete'
      ? 'add'
      : incoming.action;

    // A merge is not a fresh attempt: keep the budget the operation already used,
    // or a record edited over and over could be retried forever.
    const nextRetryCount = Math.max(
      Number(existing && existing.retryCount) || 0,
      Number(incoming.retryCount) || 0
    );

    filtered.push(Object.assign({}, incoming, {
      action: nextAction,
      data: nextData,
      userId: owner || null,
      retryCount: nextRetryCount
    }));
    return filtered;
  }

  function parseTimestamp(val) {
    if (!val) return 0;
    if (typeof val === 'number') return val;
    if (typeof val === 'string' && /^\d+$/.test(val)) return Number(val);
    const parsed = new Date(val).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  async function processPendingOfflineQueue() {
    if (!currentUser || !isDeviceOnline()) return;
    let queue;
    try {
      queue = getPendingOfflineQueue();
    } catch (e) {
      // Replaying against a queue we cannot read would write an incomplete set
      // of changes and then rewrite the queue from it. Stop instead.
      console.error('Offline queue replay skipped: the queue could not be read');
      return { success: false, reason: 'offline_queue_unreadable' };
    }
    if (queue.length === 0) return;

    // A queued write must not go out without the deleted-note record either: the merge
    // that follows will refuse to run, and the replay alone can restore a deleted note.
    if (window.MJStorage && typeof window.MJStorage.getTombstones === 'function') {
      try {
        window.MJStorage.getTombstones();
      } catch (err) {
        console.error('Offline queue replay skipped: the deleted-note record could not be read');
        return { success: false, reason: 'tombstones_unreadable' };
      }
    }

    const client = getSupabaseClient();
    if (!client) return;
    const ownerId = currentUser.id;
    let failed = false;
    // Writes that give up during this replay are set aside; the user hears about
    // it once, here, because the Settings row is only seen by people who go there.
    const setAsideBefore = getFailedSyncCount();
    // Capture full revisions before replay mutates retryCount.
    const revisions = new Map();
    for (const op of queue) {
      const revision = JSON.stringify(op);
      if (!revisions.has(revision)) revisions.set(revision, []);
      revisions.get(revision).push(op);
    }
    const remaining = [];

    for (const op of queue) {
      if (op.data && excludeStarter(op.data).length === 0) continue;
      // Only process queue ops whose userId is missing (legacy) or equals currentUser.id;
      // leave other users' ops in the queue untouched
      if (op.userId && op.userId !== currentUser.id) {
        remaining.push(op);
        continue;
      }

      const table = KEY_TO_TABLE[op.key];
      if (!table) continue;

      try {
        if (op.action === 'add' || op.action === 'update') {
          // Fetch cloud row to check updated_at before upserting
          const { data: cloudRows, error: fetchErr } = await client
            .from(table)
            .select('id, updated_at, deleted')
            .eq('id', op.id)
            .eq('user_id', currentUser.id);

          if (fetchErr) {
            failed = true;
            console.error(`Offline queue fetch check error (${table}):`, fetchErr);
            op.retryCount = (op.retryCount || 0) + 1;
            if (op.retryCount < 3) {
              remaining.push(op);
            } else {
              setAsideFailedOperation(op);
            }
            continue;
          }

          const rows = Array.isArray(cloudRows) ? cloudRows : (cloudRows ? [cloudRows] : []);
          const cloudRow = rows.find(r => r.id === op.id) || rows[0] || null;
          const cloudTime = cloudRow ? parseTimestamp(cloudRow.updated_at || cloudRow.updatedAt) : 0;
          const opTime = (op.data && op.data.updatedAt)
            ? parseTimestamp(op.data.updatedAt)
            : (op.timestamp || 0);

          // Skip upsert when cloud is newer or equal (server authority)
          if (cloudRow && cloudTime >= opTime) {
            continue;
          }

          const dbItem = toDbFormat(table, op.data);
          dbItem.id = op.id;
          dbItem.user_id = currentUser.id;
          dbItem.deleted = false;

          const { error } = await client.from(table).upsert(dbItem, { onConflict: 'id' });
          if (error) {
            failed = true;
            console.error(`Offline queue sync error (${op.action} on ${table}):`, error);
            op.retryCount = (op.retryCount || 0) + 1;
            // Prune unrecoverable schema/syntax errors or operations that fail repeatedly
            if (op.retryCount < 3 && (!error.code || (!error.code.startsWith('22') && !error.code.startsWith('42') && error.code !== 'PGRST204'))) {
              remaining.push(op);
            } else {
              setAsideFailedOperation(op);
            }
          }
        } else if (op.action === 'delete') {
          // Fetch cloud row to check updated_at before soft-deleting
          const { data: cloudRows, error: fetchErr } = await client
            .from(table)
            .select('id, updated_at, deleted')
            .eq('id', op.id)
            .eq('user_id', currentUser.id);

          if (fetchErr) {
            failed = true;
            console.error(`Offline queue fetch check error (${table}):`, fetchErr);
            op.retryCount = (op.retryCount || 0) + 1;
            if (op.retryCount < 3) {
              remaining.push(op);
            } else {
              setAsideFailedOperation(op);
            }
            continue;
          }

          const rows = Array.isArray(cloudRows) ? cloudRows : (cloudRows ? [cloudRows] : []);
          const cloudRow = rows.find(r => r.id === op.id) || rows[0] || null;
          const cloudTime = cloudRow ? parseTimestamp(cloudRow.updated_at || cloudRow.updatedAt) : 0;
          const opDeleteTime = op.timestamp || 0;

          // Skip soft-delete when cloud updated_at is newer than the queue op timestamp
          if (cloudRow && cloudTime > opDeleteTime) {
            if (window.MJStorage && window.MJStorage.clearTombstone) {
              window.MJStorage.clearTombstone(op.key, op.id);
            }
            continue;
          }

          const { error } = await client.from(table).update({
            deleted: true,
            updated_at: new Date().toISOString()
          }).eq('id', op.id).eq('user_id', currentUser.id);

          if (error) {
            failed = true;
            console.error(`Offline queue delete error (${table}):`, error);
            op.retryCount = (op.retryCount || 0) + 1;
            if (op.retryCount < 3) {
              remaining.push(op);
            } else {
              setAsideFailedOperation(op);
            }
          } else if (window.MJStorage && window.MJStorage.clearTombstone) {
            window.MJStorage.clearTombstone(op.key, op.id);
          }
        }
      } catch (err) {
        failed = true;
        console.error(`Offline queue replay exception:`, err);
        op.retryCount = (op.retryCount || 0) + 1;
        if (op.retryCount < 3) {
          remaining.push(op);
        } else {
          setAsideFailedOperation(op);
        }
      }
    }

    const setAsideNow = getFailedSyncCount() - setAsideBefore;
    if (setAsideNow > 0 && typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
      const i18n = window.I18n;
      const translated = i18n && typeof i18n.t === 'function' ? i18n.t('settings.failed_sync_notice') : '';
      const message = translated && translated !== 'settings.failed_sync_notice'
        ? translated
        : 'Some changes could not be sent. Open Settings, Data and backup, to retry them.';
      window.App.showToast(message, 'error');
    }

    if (!currentUser || currentUser.id !== ownerId) return { success: false };
    let latest;
    try {
      latest = getPendingOfflineQueue();
    } catch (e) {
      console.error('Offline queue reconciliation skipped: the queue could not be read');
      return { success: false, reason: 'offline_queue_unreadable' };
    }
    if (!Array.isArray(latest) || !latest.length) return { success: !failed };

    const retained = new Set(remaining);
    const reconciled = [];
    for (const op of latest) {
      // Consume each snapshot entry once, preserving live order and replacements.
      const matches = revisions.get(JSON.stringify(op));
      if (!matches || !matches.length || (op.userId && op.userId !== ownerId)) {
        reconciled.push(op);
        continue;
      }
      const original = matches.shift();
      if (retained.has(original)) reconciled.push(original);
    }

    if (reconciled.length > 0) {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(reconciled));
    } else {
      localStorage.removeItem(OFFLINE_QUEUE_KEY);
    }
    return { success: !failed };
  }

  function clearPendingSyncForAccount(userId) {
    // Writes that were set aside belong to the account that queued them too.
    try {
      const failed = readFailedOfflineQueue();
      const keptFailed = userId
        ? failed.filter(op => !(op && op.userId === userId))
        : [];
      if (keptFailed.length > 0) localStorage.setItem(OFFLINE_FAILED_KEY, JSON.stringify(keptFailed));
      else localStorage.removeItem(OFFLINE_FAILED_KEY);
    } catch (e) {
      console.error('Pending sync cleanup could not update the set-aside list');
    }

    let queue = [];
    try {
      queue = getPendingOfflineQueue();
    } catch (e) {
      // An unreadable queue is left exactly as it is; rewriting it would delete
      // writes we cannot see.
      console.error('Pending sync cleanup skipped: the queue could not be read');
      return;
    }
    const remaining = userId
      ? queue.filter(op => op && op.userId && op.userId !== userId)
      : [];
    try {
      if (remaining.length > 0) {
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
      } else {
        localStorage.removeItem(OFFLINE_QUEUE_KEY);
      }
    } catch (e) {}
  }

  const SYNC_STATUS_META = {
    online: {
      textKey: 'sync.online_synced',
      fallbackText: 'Online • Synced',
      tooltipKey: 'sync.tooltip_online',
      fallbackTooltip: 'All notes and changes synchronized. Click to force sync now.',
      ariaKey: 'sync.aria_online',
      fallbackAria: 'Sync status: Online and synchronized. Click to force sync now.'
    },
    local: {
      textKey: 'sync.saved_on_device',
      fallbackText: 'Saved on this device',
      tooltipKey: 'sync.tooltip_saved_on_device',
      fallbackTooltip: 'Saved on this device. An account is optional.',
      ariaKey: 'sync.aria_saved_on_device',
      fallbackAria: 'Sync status: Saved on this device.'
    },
    offline: {
      textKey: 'sync.offline_saved',
      fallbackText: 'Offline • Saved on this device',
      tooltipKey: 'sync.tooltip_offline',
      fallbackTooltip: 'Working offline. Your notes are saved on this device.',
      ariaKey: 'sync.aria_offline',
      fallbackAria: 'Sync status: Working offline. Notes saved on this device.'
    },
    syncing: {
      textKey: 'sync.syncing_short',
      fallbackText: 'Syncing...',
      tooltipKey: 'sync.tooltip_syncing',
      fallbackTooltip: 'Synchronizing notes with cloud...',
      ariaKey: 'sync.aria_syncing',
      fallbackAria: 'Sync status: Synchronizing notes with cloud.'
    },
    error: {
      textKey: 'sync.warning_retry',
      fallbackText: 'Sync Warning • Retry',
      tooltipKey: 'sync.tooltip_warning',
      fallbackTooltip: 'Sync encountered an issue. Click to retry.',
      ariaKey: 'sync.aria_warning',
      fallbackAria: 'Sync status: Warning. Click to retry.'
    }
  };

  function updateSyncStatus(state, message, customTextKey) {
    const resolvedState = SYNC_STATUS_META[state] ? state : 'local';
    const meta = SYNC_STATUS_META[resolvedState];
    const resolvedTextKey = customTextKey || (message ? null : meta.textKey);

    lastSyncStatusState = resolvedState;
    lastSyncStatusTextKey = resolvedTextKey;
    lastSyncStatusCustomMessage = (message && !resolvedTextKey) ? message : null;

    // Anything that mirrors sync state (the pending-changes row in Settings, for
    // one) hears about every change, including the ones that happen while the
    // status widgets are not on screen.
    try {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('myjourney:sync-status', { detail: { state: resolvedState } }));
      }
    } catch (e) {}

    const indicator = document.getElementById('sync-status-indicator');
    const dot = document.getElementById('sync-status-dot');
    const text = document.getElementById('sync-status-text');
    const icon = document.getElementById('sync-status-icon');
    const mainIcon = document.getElementById('sync-main-icon');

    if (!indicator || !dot || !text) return;

    dot.className = 'sync-status-dot ' + (resolvedState === 'local' ? 'offline' : resolvedState);

    if (resolvedTextKey) {
      const fallback = (resolvedTextKey === meta.textKey)
        ? meta.fallbackText
        : (message || meta.fallbackText);
      text.textContent = t(resolvedTextKey, fallback);
      if (typeof text.setAttribute === 'function') {
        text.setAttribute('data-i18n', resolvedTextKey);
      }
    } else {
      text.textContent = message || t(meta.textKey, meta.fallbackText);
      if (typeof text.removeAttribute === 'function') {
        text.removeAttribute('data-i18n');
      }
    }

    indicator.title = t(meta.tooltipKey, meta.fallbackTooltip);
    if (typeof indicator.setAttribute === 'function') {
      indicator.setAttribute('data-i18n-title', meta.tooltipKey);
      indicator.setAttribute('aria-label', t(meta.ariaKey, meta.fallbackAria));
      indicator.setAttribute('data-i18n-aria', meta.ariaKey);
    }

    if (resolvedState === 'syncing') {
      if (mainIcon) mainIcon.style.display = 'none';
      if (icon) {
        icon.style.display = 'inline-block';
        icon.classList.add('spin');
      }
    } else {
      if (mainIcon) mainIcon.style.display = 'inline-block';
      if (icon) {
        icon.style.display = 'none';
        icon.classList.remove('spin');
      }
    }
  }

  function refreshSyncStatus() {
    const inferredState = !isDeviceOnline() ? 'offline' : (currentUser ? 'online' : 'local');
    const activeState = lastSyncStatusState || inferredState;
    updateSyncStatus(activeState, lastSyncStatusCustomMessage, lastSyncStatusTextKey);
  }

  function setupNetworkSyncListeners() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !localeSyncListenerBound) {
      window.addEventListener('myjourney:locale-changed', refreshSyncStatus);
      localeSyncListenerBound = true;
    }

    async function syncWithReplay(successKey, fallback) {
      let success = false;
      try {
        const replay = await processPendingOfflineQueue();
        const result = await syncBidirectional(Boolean(replay && replay.success === false));
        success = Boolean(result && result.success === true);
      } catch (err) {
        updateSyncStatus(isDeviceOnline() ? 'error' : 'offline');
      }
      if (window.App && window.App.showToast) {
        if (success) window.App.showToast(t(successKey, fallback), 'success');
        else window.App.showToast(t('sync.retry_needed', 'Sync Retry Needed'), 'error');
      }
    }

    window.addEventListener('online', async () => {
      if (!currentUser) {
        updateSyncStatus('local');
        return;
      }
      updateSyncStatus('syncing', 'Network restored • Syncing...', 'sync.network_restored_syncing');
      if (window.App && window.App.showToast) {
        window.App.showToast(t('sync.network_restored_toast', 'Network restored. Synchronizing offline notes with cloud...'), 'info');
      }
      await syncWithReplay('sync.sync_success_toast', 'All notes and changes synchronized with cloud.');
    });

    window.addEventListener('offline', () => {
      updateSyncStatus('offline');
      if (currentUser && window.App && window.App.showToast) {
        window.App.showToast(t('sync.offline_toast', 'You are offline. Notes are safely saved on this device.'), 'info');
      }
    });

    // Wire click on status indicator
    const indicator = document.getElementById('sync-status-indicator');
    if (indicator) {
      indicator.addEventListener('click', async () => {
        if (!currentUser) {
          if (window.App && window.App.showToast) {
            window.App.showToast(t('sync.saved_on_device_toast', 'Saved on this device.'), 'info');
          }
          return;
        }
        if (!isDeviceOnline()) {
          if (window.App && window.App.showToast) {
            window.App.showToast(t('sync.offline_reconnect_toast', 'You are currently offline. Notes are saved on this device and will sync when you reconnect.'), 'info');
          }
          return;
        }
        updateSyncStatus('syncing', 'Syncing now...', 'sync.syncing_now');
        await syncWithReplay('sync.sync_complete', 'Sync complete.');
      });
    }

    if (!isDeviceOnline()) {
      updateSyncStatus('offline');
    } else if (!currentUser) {
      updateSyncStatus('local');
    } else {
      updateSyncStatus('online');
    }
  }

  function readLocalCollection(localKey) {
    try {
      if (window.MJStorage && typeof window.MJStorage.getData === 'function') {
        const data = window.MJStorage.getData(localKey);
        if (Array.isArray(data)) return data;
      }
    } catch (e) {}
    try {
      const parsed = JSON.parse(localStorage.getItem(localKey) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function applyMergedLocal(localKey, merged) {
    if (window.MJStorage && typeof window.MJStorage.setLocalData === 'function') {
      window.MJStorage.setLocalData(localKey, merged);
      return;
    }
    if (window.MJStorage && typeof window.MJStorage.replaceLocal === 'function') {
      window.MJStorage.replaceLocal(localKey, merged);
      return;
    }
    try {
      localStorage.setItem(localKey, JSON.stringify(merged));
    } catch (e) {}
  }

  function collectionChanged(beforeItems, merged) {
    try {
      return JSON.stringify(beforeItems) !== JSON.stringify(merged);
    } catch (e) {
      return true;
    }
  }

  function refreshActiveModule() {
    if (!window.App || typeof window.App.refreshActive !== 'function') return;
    try {
      window.App.refreshActive();
    } catch (e) {
      console.error('Active module refresh failed after sync');
    }
  }

  /**
   * Merge local and account copies by id.
   * Last-write-wins by updatedAt / createdAt.
   * Server authority on equal timestamps: when localTime === cloudTime, prefer cloud.
   * Local tombstones win over older cloud edits, but yield to newer cloud edits.
   * Cloud soft-deletes (deleted: true) act as remote tombstones.
   */
  function mergeCollections(localItems, cloudItems, tombstones, table) {
    const tableTombstones = tombstones || {};
    const cloudMap = new Map();
    (cloudItems || []).forEach(item => {
      if (item && item.id != null) cloudMap.set(item.id, item);
    });
    const localMap = new Map();
    (localItems || []).forEach(item => {
      if (item && item.id != null) localMap.set(item.id, item);
    });

    const merged = [];
    const toUpload = [];
    const toDelete = [];
    const tombstonesToClear = [];
    const allIds = new Set([...cloudMap.keys(), ...localMap.keys(), ...Object.keys(tableTombstones)]);

    for (const id of allIds) {
      const inCloud = cloudMap.get(id);
      const inLocal = localMap.get(id);
      const wasDeletedLocally = tableTombstones[id] !== undefined;

      const localDeleteTime = wasDeletedLocally
        ? parseTimestamp(tableTombstones[id])
        : null;

      const cloudTime = inCloud
        ? parseTimestamp(inCloud.updatedAt || inCloud.createdAt)
        : null;

      const localTime = inLocal
        ? parseTimestamp(inLocal.updatedAt || inLocal.createdAt)
        : null;

      const cloudIsDeleted = inCloud && Boolean(inCloud.deleted);

      // Case 1: Local tombstone exists
      if (wasDeletedLocally) {
        if (inLocal && localTime > localDeleteTime) {
          // Re-created locally after delete -> clear stale tombstone and treat as active local
          tombstonesToClear.push(id);
        } else {
          if (inCloud) {
            if (cloudIsDeleted) {
              // Both sides consider it deleted; clear local tombstone
              tombstonesToClear.push(id);
            } else {
              // Cloud has an active item.
              // Server authority on equal timestamps: when cloudTime === localDeleteTime, cloud wins.
              if (cloudTime >= localDeleteTime) {
                merged.push(inCloud);
                tombstonesToClear.push(id);
              } else {
                // Local delete is newer than cloud edit -> delete wins, soft-delete cloud
                toDelete.push(id);
              }
            }
          } else {
            // Absent from cloud; clear local tombstone
            tombstonesToClear.push(id);
          }
          continue;
        }
      }

      // Case 2: Cloud item is soft-deleted (remote tombstone)
      if (cloudIsDeleted) {
        if (inLocal) {
          // Resurrect only if local non-deleted copy is strictly newer.
          // Server authority on equal timestamps: cloud soft-delete wins if cloudTime >= localTime.
          if (localTime > cloudTime) {
            merged.push(inLocal);
            toUpload.push(inLocal);
          }
        }
        // Cloud soft-deleted rows stay out of local merged active list
        continue;
      }

      // Case 3: Neither side is deleted
      if (inLocal && !inCloud) {
        merged.push(inLocal);
        toUpload.push(inLocal);
      } else if (!inLocal && inCloud) {
        merged.push(inCloud);
      } else if (inLocal && inCloud) {
        // Both exist.
        // Server authority: when localTime === cloudTime, prefer cloud.
        if (localTime > cloudTime) {
          merged.push(inLocal);
          toUpload.push(inLocal);
        } else {
          merged.push(inCloud);
        }
      }
    }

    // Preserve local fields whose cloud value is missing, null, or undefined
    // on the merged local copy, and re-queue the item for upload only when at
    // least one restored field maps to a column in TABLE_COLUMNS (otherwise
    // toDbFormat strips all restored fields and every sync would re-upload).
    const withLocalOnlyFields = merged.map(item => {
      if (!item || item.id == null) return item;
      const local = localMap.get(item.id);
      if (!local || local === item || cloudMap.get(item.id) !== item) return item;
      let out = item;
      let hasStorableRestoredField = false;
      for (const key of Object.keys(local)) {
        if (key === 'deleted') continue;
        const cloudVal = item[key];
        const localVal = local[key];
        if (cloudVal !== null && cloudVal !== undefined) continue;
        if (localVal === null || localVal === undefined) continue;
        if (out === item) out = { ...item };
        out[key] = localVal;
        if (isStorableColumn(table, key)) {
          hasStorableRestoredField = true;
        }
      }
      if (out !== item && hasStorableRestoredField) {
        if ('deleted' in out) {
          const cleanForUpload = { ...out };
          delete cleanForUpload.deleted;
          toUpload.push(cleanForUpload);
        } else {
          toUpload.push(out);
        }
      }
      return out;
    });

    // Strip deleted:true rows from local merged active list
    const cleanMerged = withLocalOnlyFields
      .filter(item => item && !item.deleted)
      .map(item => {
        if ('deleted' in item) {
          const clean = { ...item };
          delete clean.deleted;
          return clean;
        }
        return item;
      });

    return { merged: cleanMerged, toUpload, toDelete, tombstonesToClear };
  }

  // ---- Cloud Sync (Bidirectional with Deletion Tombstones & Last-Write-Wins) ----
  // PostgREST says PGRST205 when the table is not in its schema cache, and the
  // message names the missing table. Anything else is a real failure.
  function isMissingTableError(error) {
    if (!error) return false;
    // PostgREST's own code for a table it cannot find. The message fallback is
    // deliberately narrow: "does not exist" also covers a missing column or
    // function, and those are real failures.
    if (error.code === 'PGRST205') return true;
    return /could not find the table/i.test(String(error.message || ''));
  }

  async function syncBidirectional(replayFailed = false) {
    let failed = replayFailed === true;
    let cloudHasRealData = false;
    const skippedTables = [];
    function failure() {
      const online = isDeviceOnline();
      if (!currentUser) updateSyncStatus('local');
      else if (online) updateSyncStatus('error', 'Sync Retry Needed', 'sync.retry_needed');
      else updateSyncStatus('offline');
      return { success: false, cloudHasRealData, error: online
        ? t('sync.retry_needed', 'Sync Retry Needed')
        : t('sync.offline_saved', 'Offline • Saved on this device') };
    }

    try { localStorage.setItem('starterSeeded', 'true'); } catch (e) {}
    if (!currentUser) return { success: false, error: 'User not signed in' };
    if (!isDeviceOnline()) {
      updateSyncStatus('offline');
      return { success: false, error: 'Offline' };
    }

    const ownerId = currentUser.id;
    const keepRecord = keepPendingSync &&
      keepPendingSync.ownerId === String(ownerId) ? keepPendingSync : null;
    const client = getSupabaseClient();
    if (!client) return failure();
    updateSyncStatus('syncing');
    // Without the deleted-note record we cannot tell a deleted note from a stale
    // one, and merging would restore notes the user deleted. This is checked
    // before the replay, because a replay that succeeds and then stops here has
    // already sent writes for a merge that will not happen.
    let tombstones;
    try {
      tombstones = window.MJStorage.getTombstones ? window.MJStorage.getTombstones() : {};
    } catch (err) {
      console.error('Sync aborted: the deleted-note record could not be read');
      updateSyncStatus('error', 'Sync Retry Needed', 'sync.retry_needed');
      return { success: false, cloudHasRealData, error: t('sync.tombstones_unreadable', 'Sync paused: the record of deleted notes could not be read. Your notes are unchanged on this device.'), reason: 'tombstones_unreadable' };
    }

    const replay = await processPendingOfflineQueue();
    if (replay && replay.success === false) failed = true;

    let localChanged = false;
    for (const [localKey, table] of Object.entries(KEY_TO_TABLE)) {
      try {
        const tableTombstones = tombstones[localKey] || {};

        // 1. Fetch all cloud rows for this user (including soft-deleted rows)
        const { data: cloudRows, error: fetchErr } = await client.from(table).select('*').eq('user_id', currentUser.id);
        if (fetchErr) {
          // A table the server does not have yet is not a sync failure for every
          // other collection. It is skipped, loudly, and the run continues; any
          // other error still fails the run.
          if (isMissingTableError(fetchErr)) {
            console.warn(`Cloud table ${table} does not exist yet; skipping that collection`);
            skippedTables.push(table);
            continue;
          }
          failed = true;
          console.error(`Error fetching cloud data for ${table}:`, fetchErr);
          continue; // Guard: do not touch local data if network/table error
        }

        const validRows = Array.isArray(cloudRows) ? cloudRows : [];
        if (!cloudHasRealData) {
          const hasReal = validRows.some(row => {
            const it = fromDbFormat(row, table);
            return it && !it.deleted && !isStarterItem(it);
          });
          if (hasReal) cloudHasRealData = true;
        }

        const cloudMap = new Map();
        validRows.forEach(row => {
          const item = fromDbFormat(row, table);
          if (item && item.id != null) {
            cloudMap.set(item.id, item);
          }
        });

        // 2. Local cache is the source of truth. Merge with conflict resolution.
        const localItems = readLocalCollection(localKey);
        const mergedResult = mergeCollections(localItems, Array.from(cloudMap.values()), tableTombstones, table);
        const merged = mergedResult.merged;
        const toUpload = excludeStarter(mergedResult.toUpload);

        // 3. Clear local tombstones that have been superseded or reconciled
        if (window.MJStorage && window.MJStorage.clearTombstone && Array.isArray(mergedResult.tombstonesToClear)) {
          mergedResult.tombstonesToClear.forEach(id => window.MJStorage.clearTombstone(localKey, id));
        }

        // 4. Soft-delete cloud rows whose local delete is newer than cloud
        for (const id of mergedResult.toDelete) {
          const { error: delErr } = await client.from(table).update({
            deleted: true,
            updated_at: new Date().toISOString()
          }).eq('id', id).eq('user_id', currentUser.id);
          if (delErr) failed = true;
          if (!delErr && window.MJStorage && window.MJStorage.clearTombstone) {
            window.MJStorage.clearTombstone(localKey, id);
          }
        }

        // 5. Upsert newer local items to cloud with deleted: false
        if (toUpload.length > 0) {
          const rows = toUpload.map(item => {
            const dbItem = toDbFormat(table, item);
            dbItem.user_id = currentUser.id;
            dbItem.deleted = false;
            return dbItem;
          });
          const { error: upsertErr } = await client.from(table).upsert(rows, { onConflict: 'id' });
          if (upsertErr) {
            failed = true;
            console.error(`Error uploading updates to ${table}:`, upsertErr);
          }
        }

        // 6. Persist the merged set through Storage so cache and IndexedDB match
        // localStorage, without uploading the same rows a second time.
        if (collectionChanged(localItems, merged)) localChanged = true;
        applyMergedLocal(localKey, merged);
      } catch (err) {
        failed = true;
        console.error(`Unexpected sync error on ${table}:`, err);
      }
    }
    if (localChanged) refreshActiveModule();
    if (failed || !currentUser || currentUser.id !== ownerId || !isDeviceOnline() || getPendingSyncCount(ownerId) > 0) {
      return failure();
    }
    if (keepRecord && keepPendingSync === keepRecord) {
      keepPendingSync = null;
    }
    updateSyncStatus('online');
    // Callers can tell a full sync from a partial one; the status text is
    // unchanged until the owner approves wording for a partial-sync state.
    return { success: true, cloudHasRealData, skippedTables: skippedTables.slice() };
  }

  async function syncFromCloud() {
    return await syncBidirectional();
  }

  async function uploadToCloud() {
    return await syncBidirectional();
  }

  // ---- Cloud CRUD (called by Storage module with offline fallback) ----
  function syncAdd(localKey, item) {
    if (!currentUser || excludeStarter(item).length === 0) return;
    const table = KEY_TO_TABLE[localKey];
    if (!table) return;

    if (!isDeviceOnline()) {
      queueOfflineOperation('add', localKey, item.id, item);
      return;
    }

    const dbItem = toDbFormat(table, item);
    dbItem.user_id = currentUser.id;
    dbItem.deleted = false;

    window.SupabaseClient.client.from(table).insert(dbItem).then(({ error }) => {
      if (error) {
        console.error(`Sync add error (${table}):`, error);
        queueOfflineOperation('add', localKey, item.id, item);
      }
    }).catch(err => {
      queueOfflineOperation('add', localKey, item.id, item);
    });
  }

  function syncUpdate(localKey, id, updates) {
    if (!currentUser || excludeStarter(updates).length === 0) return;
    const table = KEY_TO_TABLE[localKey];
    if (!table) return;

    if (!isDeviceOnline()) {
      queueOfflineOperation('update', localKey, id, updates);
      return;
    }

    const dbUpdates = toDbFormat(table, updates);
    delete dbUpdates.user_id; // Don't update user_id
    delete dbUpdates.id;      // Don't update primary key

    window.SupabaseClient.client.from(table).update(dbUpdates).eq('id', id).then(({ error }) => {
      if (error) {
        console.error(`Sync update error (${table}):`, error);
        queueOfflineOperation('update', localKey, id, updates);
      }
    }).catch(err => {
      queueOfflineOperation('update', localKey, id, updates);
    });
  }

  function syncDelete(localKey, id) {
    if (!currentUser) return;
    const table = KEY_TO_TABLE[localKey];
    if (!table) return;

    if (!isDeviceOnline()) {
      queueOfflineOperation('delete', localKey, id, null);
      return;
    }

    window.SupabaseClient.client.from(table).update({
      deleted: true,
      updated_at: new Date().toISOString()
    }).eq('id', id).eq('user_id', currentUser.id).then(({ error }) => {
      if (error) {
        console.error(`Sync delete error (${table}):`, error);
        queueOfflineOperation('delete', localKey, id, null);
      } else if (window.MJStorage && window.MJStorage.clearTombstone) {
        window.MJStorage.clearTombstone(localKey, id);
      }
    }).catch(err => {
      queueOfflineOperation('delete', localKey, id, null);
    });
  }

  // Last-write-wins guard for whole-collection uploads. Looks up the cloud
  // copy of each item and keeps only items that are new to the cloud or
  // strictly newer locally, so a stale device cannot overwrite newer edits
  // or bring back an item that was deleted on another device.
  // Throws when the cloud lookup fails, so nothing is uploaded blindly.
  async function filterStaleUploads(table, items) {
    const withIds = items.filter(item => item && item.id != null);
    if (withIds.length === 0) return [];
    const client = window.SupabaseClient.client;
    const cloudById = new Map();
    const CHUNK = 100;
    for (let i = 0; i < withIds.length; i += CHUNK) {
      const ids = withIds.slice(i, i + CHUNK).map(item => item.id);
      const { data: rows, error } = await client
        .from(table)
        .select('id, updated_at, deleted')
        .eq('user_id', currentUser.id)
        .in('id', ids);
      if (error) throw error;
      (rows || []).forEach(row => cloudById.set(row.id, row));
    }
    return withIds.filter(item => {
      const cloud = cloudById.get(item.id);
      if (!cloud) return true;
      const localTime = parseTimestamp(item.updatedAt || item.createdAt);
      const cloudTime = parseTimestamp(cloud.updated_at);
      if (cloud.deleted) return localTime > cloudTime;
      // Intentional: items lacking updatedAt/createdAt still upload so legacy
      // untimestamped records are not silently dropped before an active cloud row.
      if (!localTime) return true;
      return localTime > cloudTime;
    });
  }

  async function syncSetData(localKey, data) {
    if (!currentUser) return;
    const table = KEY_TO_TABLE[localKey];
    if (!table) return;

    try {
      const candidates = excludeStarter(data);
      const itemsToUpload = await filterStaleUploads(table, candidates);
      if (itemsToUpload.length > 0) {
        const rows = itemsToUpload.map(item => {
          const dbItem = toDbFormat(table, item);
          dbItem.user_id = currentUser.id;
          dbItem.deleted = false;
          return dbItem;
        });
        const { error: upsertError } = await window.SupabaseClient.client.from(table).upsert(rows, { onConflict: 'id' });
        if (upsertError) {
          console.error(`Sync setData upsert error (${table}):`, upsertError);
        }
      }
    } catch (err) {
      console.error(`Sync setData error (${table}):`, err);
    }
  }

  async function syncRestore(localKey, item) {
    if (!currentUser || !item || excludeStarter(item).length === 0) return;
    const table = KEY_TO_TABLE[localKey];
    if (!table) return;

    const client = getSupabaseClient();
    if (!isDeviceOnline() || !client) {
      queueOfflineOperation('add', localKey, item.id, item);
      return;
    }

    try {
      const candidates = excludeStarter(item);
      const itemsToUpload = await filterStaleUploads(table, candidates);
      if (itemsToUpload.length === 0) return;

      const rows = itemsToUpload.map(entry => {
        const dbItem = toDbFormat(table, entry);
        dbItem.user_id = currentUser.id;
        dbItem.deleted = false;
        return dbItem;
      });
      const { error } = await client.from(table).upsert(rows, { onConflict: 'id' });
      if (error) {
        console.error(`Sync restore error (${table}):`, error);
        queueOfflineOperation('add', localKey, item.id, item);
      }
    } catch (err) {
      console.error(`Sync restore error (${table}):`, err);
      queueOfflineOperation('add', localKey, item.id, item);
    }
  }

  async function deleteCloudAccountAndData() {
    if (!currentUser || !(window.SupabaseClient && window.SupabaseClient.client)) {
      if (window.App && window.App.showToast) window.App.showToast(t('auth.not_signed_in_cloud', 'You are not signed in to a cloud account.'), 'info');
      return;
    }

    try {
      const client = window.SupabaseClient.client;
      const uid = currentUser.id;

      // Every synced table, including the ones added after this was written. A table
      // left out here is data the user believes is gone.
      const tables = ['braindump', 'goals', 'tasks', 'events', 'journal', 'habits', 'courses', 'user_ai_settings'];
      const results = await Promise.all(tables.map((table) => {
        try {
          return Promise.resolve(client.from(table).delete().eq('user_id', uid)).then(
            (res) => ({ table, ok: !(res && res.error) }),
            () => ({ table, ok: false })
          );
        } catch (e) {
          return { table, ok: false };
        }
      }));
      const failed = results.filter((r) => !r.ok).map((r) => r.table);
      if (failed.length) {
        // Keep the user signed in and say so: retrying is the only way to finish this.
        console.error('Cloud delete incomplete:', failed.join(', '));
        if (window.App && window.App.showToast) {
          window.App.showToast(t('auth.cloud_delete_failed', 'Could not delete all cloud records. Please try again.'), 'error');
        }
        return;
      }

      // Sign out without wiping local-first device storage
      await client.auth.signOut();
      setCurrentUser(null);
      applyGuestEntitlements();
      updateAccountChrome();
      updateSyncStatus('local');
      notifyAuthChanged();

      if (window.App && window.App.showToast) {
        window.App.showToast(t('auth.cloud_data_deleted', 'Your cloud data has been deleted. Local records on this device remain safe.'), 'success');
      }
    } catch (err) {
      console.error('Error deleting cloud data:', err);
      if (window.App && window.App.showToast) {
        window.App.showToast(t('auth.cloud_delete_failed', 'Could not delete all cloud records. Please try again.'), 'error');
      }
    }
  }

  const ACCOUNT_DELETE_URL = 'https://nikgaqbtuahtncbujgsn.supabase.co/functions/v1/delete-account';

  // Asks for the password in a masked field, then signs in with it. The token it
  // returns proves the session is live; the password itself goes to the delete
  // function, which checks it again before destroying anything.
  function askDeletionPassword() {
    return new Promise((resolve) => {
      const modal = document.getElementById('modal-account-delete-confirm');
      const input = document.getElementById('account-delete-password');
      const btnOk = document.getElementById('btn-account-delete-confirm');
      const btnCancel = document.getElementById('btn-account-delete-cancel');
      if (!modal || !input || !btnOk || !btnCancel) { resolve(null); return; }

      input.value = '';
      const finish = (value) => {
        btnOk.removeEventListener('click', onOk);
        btnCancel.removeEventListener('click', onCancel);
        input.removeEventListener('keydown', onKey);
        input.value = '';
        if (window.App && typeof window.App.closeModal === 'function') window.App.closeModal('modal-account-delete-confirm');
        else modal.classList.remove('active');
        resolve(value);
      };
      const onOk = () => finish(input.value ? input.value : null);
      const onCancel = () => finish(null);
      const onKey = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); onOk(); }
        else if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
      };
      btnOk.addEventListener('click', onOk);
      btnCancel.addEventListener('click', onCancel);
      input.addEventListener('keydown', onKey);
      if (window.App && typeof window.App.openModal === 'function') window.App.openModal('modal-account-delete-confirm');
      else modal.classList.add('active');
      setTimeout(() => input.focus(), 60);
    });
  }

  async function reauthenticateForDeletion(client) {
    try {
      const email = currentUser && currentUser.email;
      if (!email) return null;
      const password = await askDeletionPassword();
      if (!password) return null;
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error || !data || !data.session || !data.session.access_token) return null;
      return { token: data.session.access_token, password };
    } catch (err) {
      return null;
    }
  }

  // Deletes the login account itself, not just the synced rows. The privileged
  // work happens in the delete-account edge function; the client only sends its
  // own access token. Local workspace data is cleared afterwards so no orphaned
  // copy of a deleted account stays on the device.
  async function deleteAccount() {
    if (!currentUser || !(window.SupabaseClient && window.SupabaseClient.client)) {
      if (window.App && window.App.showToast) window.App.showToast(t('auth.not_signed_in_cloud', 'You are not signed in to a cloud account.'), 'info');
      return { deleted: false, reason: 'not_signed_in' };
    }

    try {
      const client = window.SupabaseClient.client;
      // The server only accepts a token minted in the last five minutes, so a
      // stolen session cannot delete the account. Ask for the password and sign
      // in fresh; a cancelled prompt or a wrong password stops here.
      const freshAuth = await reauthenticateForDeletion(client);
      if (!freshAuth) {
        if (window.App && window.App.showToast) window.App.showToast(t('settings.account_delete_reauth_failed', 'Your account was not deleted: the password did not match.'), 'error');
        return { deleted: false, reason: 'recent_auth_required' };
      }
      const token = freshAuth.token;

      const response = await fetch(ACCOUNT_DELETE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({ password: freshAuth.password })
      });

      if (!response || !response.ok) {
        if (window.App && window.App.showToast) window.App.showToast(t('settings.account_delete_failed', 'Could not delete your account. Please try again.'), 'error');
        return { deleted: false, reason: 'server_error' };
      }

      // The account is gone on the server at this point. If the device copy could
      // not be cleared, say so plainly rather than claiming a clean delete.
      const cleaned = await clearLocalWorkspace();
      await client.auth.signOut();
      setCurrentUser(null);
      applyGuestEntitlements();
      updateAccountChrome();
      updateSyncStatus('local');
      notifyAuthChanged();

      if (window.App && window.App.showToast) {
        if (cleaned === false) {
          window.App.showToast(t('settings.account_delete_cleanup_failed', 'Your account was deleted, but the notes saved on this device could not be cleared. Clear them from Settings, Data and backup.'), 'error');
        } else {
          window.App.showToast(t('settings.account_delete_done', 'Your account has been deleted.'), 'success');
        }
      }
      return { deleted: true, cleaned };
    } catch (err) {
      console.error('Error deleting account:', err && err.message ? err.message : err);
      if (window.App && window.App.showToast) window.App.showToast(t('settings.account_delete_failed', 'Could not delete your account. Please try again.'), 'error');
      return { deleted: false, reason: 'exception' };
    }
  }

  // Removes the workspace this device holds, for account deletion. The storage
  // layer owns which keys exist (including the local bin), so it does the wipe.
  async function clearLocalWorkspace() {
    let cleared = true;
    try {
      if (window.MJStorage && typeof window.MJStorage.wipeDeviceData === 'function') {
        // The wipe reports a failed clear by resolving false, not by throwing, so
        // the result has to be read or the user hears the clean-delete message.
        const wiped = await window.MJStorage.wipeDeviceData();
        if (wiped === false) cleared = false;
      }
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.removeItem('mj_search_cache');
        localStorage.removeItem('mj_ai_cache');
      }
    } catch (err) {
      cleared = false;
      console.error('Local workspace clear failed:', err && err.message ? err.message : err);
    }
    return cleared;
  }

  function getUser() { return currentUser; }

  // Check the current user's account password without touching the session
  // state held by this module. The password is only passed to the client.
  async function reauthenticateWithPassword(password) {
    if (!currentUser || !currentUser.email) return { success: false, reason: 'signed_out' };
    if (!password) return { success: false, reason: 'invalid' };
    const client = getSupabaseClient();
    if (!client || !client.auth || typeof client.auth.signInWithPassword !== 'function') {
      return { success: false, reason: 'offline' };
    }
    try {
      const result = await client.auth.signInWithPassword({ email: currentUser.email, password });
      if (!result || result.error || !result.data || !result.data.user) {
        const err = result && result.error;
        const status = err && err.status ? err.status : 0;
        const networkIssue = !!err && /fetch|network/i.test(String(err.message || ''));
        if (status === 429 || (err && err.code === 'over_request_rate_limit')) return { success: false, reason: 'rate_limited' };
        return { success: false, reason: (status >= 500 || networkIssue) ? 'offline' : 'invalid' };
      }
      if (result.data.user.id !== currentUser.id) return { success: false, reason: 'invalid' };
      return { success: true };
    } catch (err) {
      return { success: false, reason: 'offline' };
    }
  }

  return {
    init,
    signOut,
    openSignIn,
    openSignUp,
    deleteCloudAccountAndData,
    deleteAccount,
    getUser,
    reauthenticateWithPassword,
    getDisplayName,
    needsOnboarding,
    resolveFocusOrder,
    countSavedItems,
    shouldShowGettingStarted,
    shouldShowBackupCard,
    mergeCollections,
    updateAccountChrome,
    syncAdd,
    syncUpdate,
    syncDelete,
    syncRestore,
    syncSetData,
    syncFromCloud,
    uploadToCloud,
    syncBidirectional,
    getPendingOfflineQueue,
    getPendingSyncCount,
    processPendingOfflineQueue,
    retryFailedSync,
    getFailedSyncCount,
    hasUnreadablePendingQueue,
    updateSyncStatus,
    refreshSyncStatus,
    excludeStarter,
    isStarterItem,
    fromDbFormat,
    toDbFormat
  };
})();
