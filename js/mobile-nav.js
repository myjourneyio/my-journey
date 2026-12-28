/* ============================================
 * Mobile Navigation & Native Layout Controller
 * Provides bottom tab bar, floating add button,
 * keyboard layout-shift protection, and list collapsible groups.
 * ============================================ */

window.MobileNav = (function() {
  'use strict';

  let initialized = false;
  let keyboardOpen = false;
  let focusedInputEl = null;
  let focusOutTimer = null;
  const FOCUS_OUT_DEBOUNCE_MS = 80;
  let formObserver = null;
  let formClickListener = null;
  let formClickTarget = null;

  function tSafe(key, fallback) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key);
      if (val && val !== key) return val;
    }
    return fallback;
  }

  function prefersReducedMotion() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.prefersReducedMotion === 'function') {
      return window.App.prefersReducedMotion();
    }
    if (typeof document !== 'undefined') {
      if (document.body && document.body.dataset && document.body.dataset.reducedMotion === 'true') {
        return true;
      }
      if (document.documentElement && document.documentElement.dataset && document.documentElement.dataset.reducedMotion === 'true') {
        return true;
      }
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mql && mql.matches) return true;
      } catch (e) {}
    }
    return false;
  }

  function getScrollBehavior() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.getScrollBehavior === 'function') {
      return window.App.getScrollBehavior();
    }
    return prefersReducedMotion() ? 'auto' : 'smooth';
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.style && el.style.display === 'none') return false;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      try {
        const cs = window.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
      } catch (e) {}
    }
    return true;
  }

  function findInSection(activeSection, id) {
    if (typeof activeSection.querySelector === 'function') {
      const found = activeSection.querySelector('#' + id);
      if (found) return found;
    }
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const el = document.getElementById(id);
      if (el && (!activeSection.contains || activeSection.contains(el))) {
        return el;
      }
    }
    return null;
  }

  function isInlineFormOpen() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
    const qcSheet = typeof document.getElementById === 'function'
      ? document.getElementById('quick-capture-sheet')
      : document.querySelector('#quick-capture-sheet');
    if (qcSheet && qcSheet.classList && qcSheet.classList.contains('active') && isElementVisible(qcSheet)) {
      const qcTitle = typeof qcSheet.querySelector === 'function'
        ? qcSheet.querySelector('#qc-sheet-title')
        : (typeof document.getElementById === 'function' ? document.getElementById('qc-sheet-title') : null);
      if (qcTitle && isElementVisible(qcTitle)) {
        return true;
      }
    }
    const activeSection = document.querySelector('.section.active');
    if (!activeSection) return false;

    const fieldIds = ['task-title', 'goal-title', 'journal-title'];
    for (let i = 0; i < fieldIds.length; i++) {
      const field = findInSection(activeSection, fieldIds[i]);
      if (field && isElementVisible(field)) {
        return true;
      }
    }

    const panelIds = ['event-form-panel', 'habit-form-panel'];
    for (let i = 0; i < panelIds.length; i++) {
      const panel = findInSection(activeSection, panelIds[i]);
      if (panel && isElementVisible(panel)) {
        return true;
      }
    }

    return false;
  }

  function isMobile() {
    return typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768;
  }

  function getActiveSection() {
    if (window.App && typeof window.App.getActiveSection === 'function') {
      return window.App.getActiveSection();
    }
    const activeSectionEl = document.querySelector('.section.active');
    if (activeSectionEl && activeSectionEl.id) {
      return activeSectionEl.id.replace('section-', '');
    }
    const activeNav = document.querySelector('.nav-item.active');
    if (activeNav && activeNav.dataset.section) {
      return activeNav.dataset.section;
    }
    return 'dashboard';
  }

  function syncBraindumpNavLabel(section) {
    if (typeof document === 'undefined') return;
    const mobile = isMobile();
    const label = mobile ? tSafe('nav.notes', 'Notes') : tSafe('nav.braindump', 'Brain Dump');
    if (typeof document.querySelector === 'function') {
      const navItem = document.querySelector('#sidebar-nav .nav-item[data-section="braindump"]');
      if (navItem) {
        if (typeof navItem.setAttribute === 'function') {
          navItem.setAttribute('title', label);
        }
        const hasDualHooks = typeof navItem.querySelector === 'function' && navItem.querySelector('.mobile-only-notes-title');
        if (!hasDualHooks && typeof navItem.querySelector === 'function') {
          const span = navItem.querySelector('span');
          if (span) span.textContent = label;
        }
      }
    }
    const activeSection = section || getActiveSection();
    if (activeSection === 'braindump') {
      document.title = `${tSafe('onboarding.app_title', 'My Journey')} - ${label}`;
    }
  }

  function updateActiveTab(section) {
    const currentSection = section || getActiveSection();
    syncBraindumpNavLabel(currentSection);
    const tabItems = document.querySelectorAll('.mobile-tab-bar .tab-item');
    if (!tabItems || tabItems.length === 0) return;

    let matched = false;
    tabItems.forEach(tab => {
      const target = tab.dataset.section;
      if (target && target === currentSection) {
        tab.classList.add('active');
        tab.setAttribute('aria-current', 'page');
        matched = true;
      } else {
        tab.classList.remove('active');
        tab.removeAttribute('aria-current');
      }
    });

    // If active section is outside the primary 4 tabs (e.g. calendar, progress, journal, settings),
    // highlight the "More" tab so the user knows they are in a secondary section.
    const moreTab = document.getElementById('mobile-tab-more');
    if (moreTab) {
      if (!matched && currentSection !== 'dashboard') {
        moreTab.classList.add('active');
        moreTab.setAttribute('aria-current', 'page');
      } else {
        moreTab.classList.remove('active');
        moreTab.removeAttribute('aria-current');
      }
    }

    syncFormOpen(currentSection);
  }

  function shouldHideFab(section) {
    const currentSection = section || getActiveSection();
    const hiddenSections = ['settings', 'search'];
    if (hiddenSections.includes(currentSection)) return true;
    if (typeof document !== 'undefined' && document.body && document.body.classList && document.body.classList.contains('form-open')) {
      return true;
    }
    if (isInlineFormOpen()) return true;
    if (isMobile()) {
      if (keyboardOpen) return true;
      const tabBar = typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('mobile-tab-bar')
        : null;
      if (tabBar && tabBar.classList && tabBar.classList.contains('keyboard-open')) return true;
      const root = typeof document !== 'undefined' ? document.documentElement : null;
      if (root && root.classList && root.classList.contains('kb-open')) return true;
    }
    return false;
  }

  function updateFab(section) {
    const fab = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('mobile-fab')
      : null;
    if (!fab || !fab.classList) return;

    const currentSection = section || getActiveSection();
    const opensCapture = (currentSection === 'tasks' || currentSection === 'goals') &&
      window.QuickCapture && typeof window.QuickCapture.open === 'function';
    if (opensCapture) {
      if (fab.getAttribute('aria-haspopup') !== 'dialog') fab.setAttribute('aria-haspopup', 'dialog');
      if (fab.getAttribute('aria-expanded') !== null) fab.removeAttribute('aria-expanded');
    } else if (fab.getAttribute('aria-haspopup') === 'dialog') {
      fab.setAttribute('aria-haspopup', 'menu');
      fab.setAttribute('aria-expanded', isCreateMenuOpen() ? 'true' : 'false');
    }

    fab.classList.toggle('calendar-active', currentSection === 'calendar');
    if (shouldHideFab(section)) {
      fab.classList.add('hidden');
      // Opacity and pointer-events alone do not keep Tab off an invisible FAB.
      if (fab.getAttribute('tabindex') !== '-1') fab.tabIndex = -1;
    } else {
      fab.classList.remove('hidden');
      if (fab.getAttribute('tabindex') === '-1') fab.removeAttribute('tabindex');
    }
  }

  function isNodeInDocument(node) {
    if (!node || typeof document === 'undefined') return false;
    if (typeof node.isConnected === 'boolean') return node.isConnected;
    if (typeof document.contains === 'function' && !document.contains(node)) return false;
    let cur = node;
    while (cur && cur.parentNode) {
      const siblings = cur.parentNode.childNodes;
      if (siblings && typeof siblings.indexOf === 'function' && siblings.indexOf(cur) === -1) {
        return false;
      }
      cur = cur.parentNode;
    }
    return true;
  }

  function isFocusedInputStillActive() {
    if (!focusedInputEl || !isNodeInDocument(focusedInputEl)) return false;
    if (!isElementVisible(focusedInputEl)) return false;
    const qcSheet = typeof document.getElementById === 'function' ? document.getElementById('quick-capture-sheet') : null;
    if (qcSheet && typeof qcSheet.contains === 'function' && qcSheet.contains(focusedInputEl)) {
      if (!qcSheet.classList || !qcSheet.classList.contains('active')) return false;
    }
    const panelIds = ['event-form-panel', 'habit-form-panel'];
    for (let i = 0; i < panelIds.length; i++) {
      const panel = typeof document.getElementById === 'function' ? document.getElementById(panelIds[i]) : null;
      if (panel && typeof panel.contains === 'function' && panel.contains(focusedInputEl) && !isElementVisible(panel)) {
        return false;
      }
    }
    return true;
  }

  function syncFormOpen(section) {
    if (keyboardOpen && !isFocusedInputStillActive()) {
      keyboardOpen = false;
      focusedInputEl = null;
      const tabBar = typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('mobile-tab-bar')
        : null;
      if (tabBar && tabBar.classList) tabBar.classList.remove('keyboard-open');
    }
    const isOpen = isInlineFormOpen();
    if (typeof document !== 'undefined' && document.body && document.body.classList && typeof document.body.classList.toggle === 'function') {
      document.body.classList.toggle('form-open', isOpen);
    }
    updateFab(section);
    return isOpen;
  }

  function focusField(fieldId, containerId) {
    function attempt() {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
      const el = document.getElementById(fieldId);
      const scrollTarget = (containerId ? document.getElementById(containerId) : null) || el;
      if (!el) return false;
      if (containerId && scrollTarget && !isElementVisible(scrollTarget)) return false;
      if (!isElementVisible(el)) return false;

      if (typeof el.focus === 'function') {
        try {
          el.focus({ preventScroll: true });
        } catch (e) {
          el.focus();
        }
      }

      if (scrollTarget && typeof scrollTarget.scrollIntoView === 'function') {
        try {
          scrollTarget.scrollIntoView({
            block: 'start',
            behavior: getScrollBehavior()
          });
        } catch (e) {
          try { scrollTarget.scrollIntoView(); } catch (err) {}
        }
      }

      syncFormOpen();
      return true;
    }

    if (attempt()) return;

    let remaining = 4;
    function retry() {
      if (attempt() || --remaining <= 0) return;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(retry);
      } else if (typeof setTimeout === 'function') {
        setTimeout(retry, 16);
      }
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(retry);
    } else if (typeof setTimeout === 'function') {
      setTimeout(retry, 0);
    }
  }

  let outsideClickListener = null;
  let outsideClickTimer = null;
  let escapeKeyListener = null;

  function isCreateMenuOpen() {
    const menu = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('mobile-create-menu')
      : null;
    return !!(menu && menu.classList && menu.classList.contains('active'));
  }

  function setMainInert(inert) {
    const main = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('main-content')
      : null;
    if (!main) return;
    main.inert = Boolean(inert);
    if (inert) {
      if (typeof main.setAttribute === 'function') main.setAttribute('inert', '');
    } else {
      if (typeof main.removeAttribute === 'function') main.removeAttribute('inert');
    }
  }

  function closeCreateMenuDOM() {
    const menu = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('mobile-create-menu')
      : null;
    const fab = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('mobile-fab')
      : null;

    if (outsideClickTimer) {
      clearTimeout(outsideClickTimer);
      outsideClickTimer = null;
    }
    if (outsideClickListener && typeof document !== 'undefined') {
      document.removeEventListener('click', outsideClickListener);
      outsideClickListener = null;
    }
    if (escapeKeyListener && typeof document !== 'undefined') {
      document.removeEventListener('keydown', escapeKeyListener);
      escapeKeyListener = null;
    }

    if (typeof document !== 'undefined' && document.body && document.body.classList) {
      document.body.classList.remove('create-menu-open');
    }
    setMainInert(false);

    if (!menu) return;

    if (menu.classList) menu.classList.remove('active');
    if (menu.style) menu.style.display = '';
    if (typeof menu.setAttribute === 'function') {
      menu.setAttribute('aria-hidden', 'true');
    }

    if (fab) {
      if (typeof fab.setAttribute === 'function') {
        if (fab.getAttribute('aria-haspopup') !== 'dialog') fab.setAttribute('aria-expanded', 'false');
        fab.setAttribute('aria-label', tSafe('mobile.add_new', 'Add new item'));
      }
      if (typeof document !== 'undefined' && document.activeElement && menu.contains && menu.contains(document.activeElement)) {
        if (typeof fab.focus === 'function') fab.focus();
      }
    }
  }

  function closeCreateMenu(options) {
    if (window.App && typeof window.App.closeLayer === 'function') {
      const closed = window.App.closeLayer('create-menu', options);
      if (!closed) closeCreateMenuDOM();
    } else {
      closeCreateMenuDOM();
    }
  }

  function openCreateMenu(mode = 'all') {
    const menu = document.getElementById('mobile-create-menu');
    const fab = document.getElementById('mobile-fab');
    if (!menu) return;

    // Filter items based on mode: on 'notes' mode, only show note & list
    const items = menu.querySelectorAll('.create-menu-item');
    items.forEach(item => {
      const action = item.dataset.action;
      const shouldHide = mode === 'notes' && (action === 'task' || action === 'goal' || action === 'habit');
      item.hidden = shouldHide;
      item.tabIndex = -1; // Add is the tab stop for the entire menu.
    });

    if (menu.style) menu.style.display = '';
    void menu.offsetWidth;
    menu.classList.add('active');
    menu.setAttribute('aria-hidden', 'false');
    if (document.body && document.body.classList) {
      document.body.classList.add('create-menu-open');
    }
    setMainInert(true);

    if (fab) {
      fab.setAttribute('aria-expanded', 'true');
      fab.setAttribute('aria-label', tSafe('mobile.close_menu', 'Close menu'));
    }

    if (window.App && typeof window.App.openLayer === 'function') {
      window.App.openLayer('create-menu', closeCreateMenuDOM);
    }

    // Move focus into first visible menuitem
    const firstVisible = Array.from(items).find(it => !it.hidden && !it.disabled);
    if (firstVisible) {
      setTimeout(() => {
        if (isCreateMenuOpen() && typeof firstVisible.focus === 'function') {
          firstVisible.focus();
        }
      }, 60);
    }

    // Outside tap closes
    if (outsideClickTimer) {
      clearTimeout(outsideClickTimer);
      outsideClickTimer = null;
    }
    if (outsideClickListener) {
      document.removeEventListener('click', outsideClickListener);
    }
    outsideClickListener = (e) => {
      if (!menu.contains(e.target) && !(fab && fab.contains(e.target))) {
        closeCreateMenu();
      }
    };
    outsideClickTimer = setTimeout(() => {
      outsideClickTimer = null;
      if (outsideClickListener && isCreateMenuOpen()) {
        document.addEventListener('click', outsideClickListener);
      }
    }, 10);

    // Handle dismissal even before the delayed first-item focus.
    if (escapeKeyListener) {
      document.removeEventListener('keydown', escapeKeyListener);
    }
    escapeKeyListener = (e) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Tab' && (e.target === fab || menu.contains(e.target))) {
        const choices = Array.from(menu.querySelectorAll('.create-menu-item'))
          .filter(item => !item.hidden && !item.disabled);
        if (!choices.length) {
          closeCreateMenu();
          return;
        }
        e.preventDefault();
        const index = choices.indexOf(document.activeElement);
        const next = e.shiftKey ? (index <= 0 ? choices.length - 1 : index - 1) : (index + 1) % choices.length;
        choices[next].focus();
        return;
      }
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        closeCreateMenu();
        if (fab) fab.focus();
      }
    };
    document.addEventListener('keydown', escapeKeyListener);
  }

  function closeNoteFallback() {
    if (window.BrainDump && typeof window.BrainDump.commitModalIfDirty === 'function') {
      const result = window.BrainDump.commitModalIfDirty();
      if (result && result.blocked) return false;
    }
    const modal = document.getElementById('modal-view-braindump');
    if (modal) {
      modal.classList.remove('active');
      modal.setAttribute('aria-hidden', 'true');
    }
    if (typeof window !== 'undefined' && window.BrainDump && typeof window.BrainDump.onModalClosed === 'function') {
      try { window.BrainDump.onModalClosed(); } catch (e) {}
    }
  }

  function closeDrawerDOM() {
    if (window.App && typeof window.App.closeDrawerDOM === 'function') {
      window.App.closeDrawerDOM();
      return;
    }
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (sidebar) sidebar.classList.remove('mobile-open');
    if (backdrop) backdrop.classList.remove('active');
  }

  function setupCreateMenu() {
    const scrim = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('mobile-create-scrim')
      : null;
    if (scrim) {
      scrim.addEventListener('click', (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        closeCreateMenu();
        const fab = document.getElementById('mobile-fab');
        if (fab && document.activeElement === document.body) fab.focus();
      });
    }

    const menu = document.getElementById('mobile-create-menu');
    if (!menu) return;

    menu.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !isCreateMenuOpen()) return;
      if (!e.target.matches('button.create-menu-item')) return;

      // Native button activation runs the existing click handler once.
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.repeat) e.preventDefault();
        return;
      }

      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const items = Array.from(menu.querySelectorAll('.create-menu-item'))
        .filter(item => !item.hidden && !item.disabled);
      const index = items.indexOf(e.target);
      if (index < 0) return;

      e.preventDefault();
      const count = items.length;
      switch (e.key) {
        case 'ArrowDown': items[(index + 1) % count].focus(); break;
        case 'ArrowUp': items[(index + count - 1) % count].focus(); break;
        case 'Home': items[0].focus(); break;
        case 'End': items[count - 1].focus(); break;
      }
    });

    menu.addEventListener('click', (e) => {
      const item = e.target.closest('.create-menu-item');
      if (!item) return;

      const action = item.dataset.action;

      if (action === 'note' || action === 'list') {
        if (window.App && typeof window.App.replaceLayer === 'function') {
          window.App.replaceLayer('create-menu', 'modal-view-braindump', closeNoteFallback);
        } else {
          closeCreateMenuDOM();
        }
        if (window.BrainDump && typeof window.BrainDump.openNewThoughtModal === 'function') {
          window.BrainDump.openNewThoughtModal(action === 'list' ? 'checklist' : 'note');
        }
      } else if (action === 'task' || action === 'goal') {
        if (window.QuickCapture && typeof window.QuickCapture.open === 'function') {
          const source = getActiveSection();
          const fab = typeof document !== 'undefined' && typeof document.getElementById === 'function'
            ? document.getElementById('mobile-fab')
            : null;
          if (window.App && typeof window.App.replaceLayer === 'function') {
            window.App.replaceLayer('create-menu', 'quick-capture', () => {
              if (window.QuickCapture && typeof window.QuickCapture.close === 'function') {
                window.QuickCapture.close({ fromLayer: true });
              }
            });
          } else {
            closeCreateMenuDOM();
          }
          window.QuickCapture.open({ kind: action, source, returnFocusEl: fab });
          syncFormOpen(source);
        } else {
          const actionConfig = {
            task: { section: 'tasks', addBtnId: 'add-task-btn', fieldId: 'task-title', containerId: undefined },
            goal: { section: 'goals', addBtnId: 'add-goal-btn', fieldId: 'goal-title', containerId: undefined }
          }[action];
          const targetSection = actionConfig.section;
          if (getActiveSection() === targetSection) {
            closeCreateMenu();
          } else {
            closeCreateMenu({ consumeOnly: true });
            if (window.App && typeof window.App.navigate === 'function') {
              window.App.navigate(targetSection, { replaceHistory: true });
            }
            updateActiveTab(targetSection);
          }
          const btn = document.getElementById(actionConfig.addBtnId);
          if (btn) btn.click();
          focusField(actionConfig.fieldId, actionConfig.containerId);
          syncFormOpen(targetSection);
        }
      } else if (action === 'habit') {
        const targetSection = 'progress';
        if (getActiveSection() === targetSection) {
          closeCreateMenu();
        } else {
          closeCreateMenu({ consumeOnly: true });
          if (window.App && typeof window.App.navigate === 'function') {
            window.App.navigate(targetSection, { replaceHistory: true });
          }
          updateActiveTab(targetSection);
        }
        const btn = document.getElementById('add-habit-btn');
        if (btn) btn.click();
        syncFormOpen(targetSection);
      }
    });
  }

  function handleFabClick(event) {
    const currentSection = getActiveSection();

    if (isCreateMenuOpen()) {
      closeCreateMenu();
      return;
    }

    switch (currentSection) {
      case 'tasks': {
        if (window.QuickCapture && typeof window.QuickCapture.open === 'function') {
          window.QuickCapture.open({ kind: 'task', source: currentSection });
        } else {
          const btn = document.getElementById('add-task-btn');
          if (btn) btn.click();
          focusField('task-title');
        }
        break;
      }
      case 'goals': {
        if (window.QuickCapture && typeof window.QuickCapture.open === 'function') {
          window.QuickCapture.open({ kind: 'goal', source: currentSection });
        } else {
          const btn = document.getElementById('add-goal-btn');
          if (btn) btn.click();
          focusField('goal-title');
        }
        break;
      }
      case 'braindump': {
        openCreateMenu('notes');
        break;
      }
      case 'journal': {
        const btn = document.getElementById('new-entry-btn');
        if (btn) {
          const restoresFab = event && window.Journal && typeof window.Journal.openNewEntryFromFab === 'function' &&
            window.Journal.openNewEntryFromFab(event);
          if (!restoresFab) btn.click();
        }
        break;
      }
      case 'calendar': {
        const btn = document.getElementById('add-event-btn');
        if (btn) btn.click();
        focusField('ev-title', 'event-form-panel');
        break;
      }
      case 'progress': {
        const btn = document.getElementById('add-habit-btn');
        if (btn) btn.click();
        break;
      }
      case 'dashboard':
      default: {
        openCreateMenu('all');
        break;
      }
    }
    syncFormOpen(currentSection);
  }

  function setupTabBar() {
    const tabBar = document.getElementById('mobile-tab-bar');
    if (!tabBar) return;

    tabBar.addEventListener('click', (e) => {
      const tab = e.target.closest('.tab-item');
      if (!tab) return;

      e.preventDefault();

      if (tab.id === 'mobile-tab-more' || tab.dataset.action === 'more') {
        if (window.App && typeof window.App.openDrawer === 'function') {
          window.App.openDrawer();
        } else {
          const sidebar = document.getElementById('sidebar');
          const backdrop = document.getElementById('sidebar-backdrop');
          if (sidebar) sidebar.classList.add('mobile-open');
          if (backdrop) backdrop.classList.add('active');
          if (window.App && typeof window.App.openLayer === 'function') {
            window.App.openLayer('drawer', closeDrawerDOM);
          }
        }
        return;
      }

      const section = tab.dataset.section;
      if (section && window.App && typeof window.App.navigate === 'function') {
        const currentSection = getActiveSection();
        const histSection = (typeof window !== 'undefined' && window.history && window.history.state)
          ? window.history.state.section
          : null;
        const alreadyNonDashboard = (currentSection && currentSection !== 'dashboard') || (histSection && histSection !== 'dashboard');
        if (alreadyNonDashboard) {
          window.App.navigate(section, { replaceHistory: true, fromBottomTab: true });
        } else {
          window.App.navigate(section, { fromBottomTab: true });
        }
        updateActiveTab(section);
      }
    });

    const fab = document.getElementById('mobile-fab');
    if (fab) {
      fab.addEventListener('click', (e) => {
        e.preventDefault();
        handleFabClick(e);
      });
    }
  }

  function readKbDebugFlag() {
    try {
      const store = (typeof localStorage !== 'undefined' && localStorage)
        ? localStorage
        : (typeof window !== 'undefined' ? window.localStorage : null);
      if (!store || typeof store.getItem !== 'function') return false;
      return store.getItem('mj_debug_kb') === '1';
    } catch (err) {
      return false;
    }
  }

  function kbDebugText() {
    const vv = (typeof window !== 'undefined' && window.visualViewport) ? window.visualViewport : null;
    const innerH = (typeof window !== 'undefined' && typeof window.innerHeight === 'number') ? Math.round(window.innerHeight) : 0;
    const vvH = vv && typeof vv.height === 'number' ? Math.round(vv.height) : 0;
    const vvTop = vv && typeof vv.offsetTop === 'number' ? Math.round(vv.offsetTop) : 0;
    let vvh = '';
    let kbInset = '';
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (root && root.style && typeof root.style.getPropertyValue === 'function') {
      vvh = root.style.getPropertyValue('--vvh') || '';
      kbInset = root.style.getPropertyValue('--kb-inset') || '';
    }
    return 'innerHeight: ' + innerH + 'px visualViewport.height: ' + vvH + 'px visualViewport.offsetTop: ' + vvTop + 'px --vvh: ' + vvh + ' --kb-inset: ' + kbInset;
  }

  function syncKbDebug() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const existing = document.getElementById('mj-kb-debug');
    if (!readKbDebugFlag()) {
      if (existing && existing.parentNode && typeof existing.parentNode.removeChild === 'function') {
        existing.parentNode.removeChild(existing);
      }
      return;
    }
    const sheet = document.getElementById('modal-view-braindump');
    if (!sheet || typeof document.createElement !== 'function') return;
    let el = existing;
    if (!el) {
      el = document.createElement('div');
      if (!el) return;
      el.id = 'mj-kb-debug';
      if (typeof el.setAttribute === 'function') {
        el.setAttribute('id', 'mj-kb-debug');
        el.setAttribute('aria-hidden', 'true');
      }
      if (el.style) {
        el.style.position = 'fixed';
        el.style.bottom = 'calc(8px + var(--kb-inset, 0px))';
        el.style.insetInlineStart = '8px';
        el.style.zIndex = '80';
        el.style.font = '12px/16px monospace';
        el.style.padding = '4px 6px';
        el.style.pointerEvents = 'none';
        el.style.background = 'rgba(0,0,0,0.72)';
        el.style.color = '#fff';
      }
      if (typeof sheet.appendChild === 'function') sheet.appendChild(el);
    }
    el.textContent = kbDebugText();
  }

  function isNativeAndroidPlatform() {
    if (typeof window === 'undefined' || !window.Capacitor) return false;
    if (typeof window.Capacitor.isNativePlatform !== 'function' || !window.Capacitor.isNativePlatform()) {
      return false;
    }
    if (typeof window.Capacitor.getPlatform === 'function') {
      return window.Capacitor.getPlatform() === 'android';
    }
    return true;
  }

  function isNativeKbDriven(root) {
    if (isNativeAndroidPlatform()) return true;
    return Boolean(root && root.dataset && root.dataset.nativeKbInset === '1');
  }

  function readKbInsetPx(root) {
    if (!root || !root.style || typeof root.style.getPropertyValue !== 'function') return 0;
    const val = parseFloat(root.style.getPropertyValue('--kb-inset'));
    return Number.isFinite(val) && val > 0 ? val : 0;
  }

  // Prevent layout shift when mobile virtual keyboard opens
  function setupKeyboardHandling() {
    const tabBar = document.getElementById('mobile-tab-bar');
    let hadOpenNativeKb = false;

    function setKeyboardHiddenState(isOpen) {
      keyboardOpen = isOpen;
      if (tabBar && tabBar.classList) {
        tabBar.classList.toggle('keyboard-open', isOpen);
      }
      updateFab();
    }

    function cancelFocusOutTimer() {
      if (focusOutTimer !== null) {
        clearTimeout(focusOutTimer);
        focusOutTimer = null;
      }
    }

    function isTextInput(el) {
      if (!el) return false;
      if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
      if (el.tagName === 'INPUT') {
        const type = (el.type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'color', 'range'].includes(type);
      }
      return false;
    }

    function isInputFocused() {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (!isTextInput(active)) return false;
      return isNodeInDocument(active);
    }

    function onFocusIn(e) {
      if (!isMobile()) return;
      const target = e.target;
      if (isTextInput(target)) {
        cancelFocusOutTimer();
        focusedInputEl = target;
        setKeyboardHiddenState(true);
      }
    }

    function onFocusOut() {
      if (!isMobile()) return;
      cancelFocusOutTimer();
      // Wait a short tick: moving between two fields fires focusout before
      // focusin, and that gap must not look like the keyboard closing.
      focusOutTimer = setTimeout(() => {
        focusOutTimer = null;
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        if (isTextInput(active)) {
          focusedInputEl = active;
          setKeyboardHiddenState(true);
          return;
        }
        focusedInputEl = null;
        setKeyboardHiddenState(false);
      }, FOCUS_OUT_DEBOUNCE_MS);
    }

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    function updateKbOpenClass(isOpen) {
      if (typeof document === 'undefined') return;
      if (document.documentElement && document.documentElement.classList && typeof document.documentElement.classList.toggle === 'function') {
        document.documentElement.classList.toggle('kb-open', isOpen);
      }
      if (document.body && document.body.classList && typeof document.body.classList.toggle === 'function') {
        document.body.classList.toggle('kb-open', isOpen);
      }
    }

    let lastNativeSyncedKb = -1;
    let lastNativeSyncedVvh = '';

    function syncNativeKbState() {
      if (typeof document === 'undefined' || !document.documentElement) return;
      const root = document.documentElement;
      if (isNativeKbDriven(root)) {
        const nativeKb = readKbInsetPx(root);
        const nativeOpen = nativeKb > 120;
        const vvH = (typeof window !== 'undefined' && window.visualViewport && typeof window.visualViewport.height === 'number')
          ? window.visualViewport.height
          : 0;
        const layoutH = (typeof window !== 'undefined' && typeof window.innerHeight === 'number')
          ? window.innerHeight
          : vvH;
        const nextVvhPx = nativeKb > 0
          ? Math.max(0, Math.round(layoutH - nativeKb))
          : Math.round(vvH || layoutH);
        const nextVvhStr = `${nextVvhPx}px`;

        if (nativeKb === lastNativeSyncedKb && nextVvhStr === lastNativeSyncedVvh) {
          return;
        }
        lastNativeSyncedKb = nativeKb;
        lastNativeSyncedVvh = nextVvhStr;

        if (root.style && typeof root.style.setProperty === 'function' && (nativeKb > 0 || nextVvhPx > 0)) {
          if (typeof root.style.getPropertyValue !== 'function' || root.style.getPropertyValue('--vvh') !== nextVvhStr) {
            root.style.setProperty('--vvh', nextVvhStr);
          }
        }
        if (nativeOpen) hadOpenNativeKb = true;
        updateKbOpenClass(nativeOpen);
        if (isMobile() && focusOutTimer === null) {
          if (nativeOpen) {
            setKeyboardHiddenState(true);
          } else if (nativeKb === 0 && hadOpenNativeKb) {
            hadOpenNativeKb = false;
            setKeyboardHiddenState(false);
          }
        }
      }
      syncKbDebug();
    }

    if (typeof document !== 'undefined' && document.documentElement && typeof MutationObserver === 'function') {
      const kbStyleObserver = new MutationObserver(() => {
        syncNativeKbState();
      });
      kbStyleObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'data-native-kb-inset']
      });
    }

    if (typeof window !== 'undefined' && window.visualViewport) {
      let initialHeight = window.visualViewport.height;

      function syncVV() {
        if (typeof window === 'undefined' || !window.visualViewport) return;
        if (typeof document === 'undefined' || !document.documentElement) return;
        const root = document.documentElement;
        const vv = window.visualViewport;
        const layoutH = typeof window.innerHeight === 'number' ? window.innerHeight : vv.height;
        const offsetTop = typeof vv.offsetTop === 'number' ? vv.offsetTop : 0;

        if (isNativeKbDriven(root)) {
          if (root.style && typeof root.style.getPropertyValue === 'function' && typeof root.style.setProperty === 'function') {
            if (!root.style.getPropertyValue('--kb-inset')) {
              root.style.setProperty('--kb-inset', '0px');
            }
          }
          lastNativeSyncedKb = -1;
          syncNativeKbState();
          return;
        }

        const kb = Math.max(0, Math.round(layoutH - vv.height - offsetTop));
        const vvKeyboardOpen = kb > 120 || (isInputFocused() && (initialHeight - vv.height > 120));
        if (root.style && typeof root.style.setProperty === 'function') {
          root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
          root.style.setProperty('--kb-inset', `${kb}px`);
        }
        updateKbOpenClass(vvKeyboardOpen);
        syncKbDebug();
      }

      function resetBaseline() {
        if (!isInputFocused()) {
          initialHeight = window.visualViewport.height;
          setKeyboardHiddenState(false);
        }
        syncVV();
      }

      window.addEventListener('orientationchange', () => {
        setTimeout(resetBaseline, 100);
      });

      window.visualViewport.addEventListener('resize', () => {
        syncVV();
        if (!isMobile()) return;
        if (isNativeKbDriven(typeof document !== 'undefined' ? document.documentElement : null)) return;
        if (focusOutTimer !== null) {
          // Focus is moving between fields: keep the current state.
          return;
        }
        if (!isInputFocused()) {
          resetBaseline();
          return;
        }

        const currentHeight = window.visualViewport.height;
        // Viewport shrunk significantly indicates keyboard is visible
        if (initialHeight - currentHeight > 150) {
          setKeyboardHiddenState(true);
        } else if (currentHeight >= initialHeight - 50) {
          setKeyboardHiddenState(false);
        }
      });

      window.visualViewport.addEventListener('scroll', syncVV);
      syncVV();
    } else if (typeof document !== 'undefined' && document.documentElement) {
      syncNativeKbState();
    }
    syncKbDebug();
  }

  // Wire up collapsible group toggle interactions for tasks, goals, notes
  function setupCollapsibleGroups() {
    document.addEventListener('click', (e) => {
      const toggle = e.target.closest('.mobile-group-header');
      if (!toggle) return;

      e.preventDefault();
      const isCollapsed = toggle.classList.toggle('collapsed');
      toggle.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');

      const targetId = toggle.dataset.target;
      let itemsContainer = null;
      if (targetId) {
        itemsContainer = document.getElementById(targetId);
      }
      if (!itemsContainer) {
        itemsContainer = toggle.nextElementSibling;
      }
      if (itemsContainer && itemsContainer.classList.contains('mobile-group-items')) {
        itemsContainer.classList.toggle('collapsed');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const toggle = e.target && typeof e.target.closest === 'function' ? e.target.closest('.mobile-group-header') : null;
        if (toggle && e.target === toggle) {
          e.preventDefault();
          toggle.click();
        }
      }
    });
  }

  let lastWasMobile = isMobile();

  function setupBreakpointListener() {
    function checkBreakpoint() {
      const currentMobile = isMobile();
      if (currentMobile !== lastWasMobile) {
        lastWasMobile = currentMobile;
        if (window.Dashboard && typeof window.Dashboard.render === 'function') {
          window.Dashboard.render();
        }
        if (window.Tasks && typeof window.Tasks.render === 'function') {
          window.Tasks.render();
        }
        if (window.Goals && typeof window.Goals.render === 'function') {
          window.Goals.render();
        }
        if (window.BrainDump && typeof window.BrainDump.render === 'function') {
          const notesSection = typeof document !== 'undefined' && typeof document.getElementById === 'function'
            ? document.getElementById('section-braindump')
            : null;
          const notesActive = getActiveSection() === 'braindump'
            || !!(notesSection && notesSection.classList && notesSection.classList.contains('active'));
          const notesRendered = !!(notesSection && (
            (typeof notesSection.innerHTML === 'string' && notesSection.innerHTML.trim().length > 0)
            || (typeof notesSection.childElementCount === 'number' && notesSection.childElementCount > 0)
          ));
          if (notesActive || notesRendered) {
            window.BrainDump.render();
          }
        }
        updateActiveTab();
        if (window.Search && typeof window.Search.syncPlaceholder === 'function') {
          window.Search.syncPlaceholder();
        }
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('myjourney:locale-changed', () => {
        syncBraindumpNavLabel();
      });
      window.addEventListener('resize', checkBreakpoint);
      if (window.matchMedia) {
        const mql = window.matchMedia('(max-width: 768px)');
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', checkBreakpoint);
        } else if (typeof mql.addListener === 'function') {
          mql.addListener(checkBreakpoint);
        }
      }
    }
  }

  function setupFormOpenTracking() {
    if (typeof document === 'undefined') return;
    const mainContent = typeof document.getElementById === 'function' ? document.getElementById('main-content') : null;

    if (typeof MutationObserver === 'function' && mainContent) {
      if (formObserver) formObserver.disconnect();
      formObserver = new MutationObserver(() => {
        syncFormOpen();
      });
      formObserver.observe(mainContent, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden']
      });
    }

    const clickTarget = mainContent || document;
    if (clickTarget && typeof clickTarget.addEventListener === 'function') {
      if (formClickListener && formClickTarget && typeof formClickTarget.removeEventListener === 'function') {
        formClickTarget.removeEventListener('click', formClickListener);
      }
      formClickTarget = clickTarget;
      formClickListener = () => {
        syncFormOpen();
      };
      clickTarget.addEventListener('click', formClickListener);
    }

    syncFormOpen();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    setupTabBar();
    setupCreateMenu();
    setupKeyboardHandling();
    setupCollapsibleGroups();
    setupBreakpointListener();
    setupFormOpenTracking();
    updateActiveTab();
  }

  const api = {
    init,
    isMobile,
    getActiveSection,
    updateActiveTab,
    updateFab,
    syncFormOpen,
    handleFabClick,
    isCreateMenuOpen,
    openCreateMenu,
    closeCreateMenu,
    closeCreateMenuDOM,
    _resetForTesting: function() {
      initialized = false;
      keyboardOpen = false;
      focusedInputEl = null;
      if (focusOutTimer !== null) {
        clearTimeout(focusOutTimer);
        focusOutTimer = null;
      }
      if (formObserver) {
        formObserver.disconnect();
        formObserver = null;
      }
      if (formClickListener && formClickTarget && typeof formClickTarget.removeEventListener === 'function') {
        formClickTarget.removeEventListener('click', formClickListener);
      }
      formClickListener = null;
      formClickTarget = null;
      closeCreateMenuDOM();
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  return api;
})();
