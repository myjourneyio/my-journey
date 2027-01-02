if (typeof window === 'undefined') {
  global.window = global;
}
if (typeof document === 'undefined') {
  global.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null
  };
}

window.App = (function() {
  let confirmCallback = null;

  function tSafe(key, fallback, params) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key, params);
      if (val && val !== key) return val;
    }
    if (typeof fallback === 'string') {
      if (params && typeof params === 'object') {
        return fallback.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
      }
      return fallback;
    }
    return key;
  }

  function prefersReducedMotion() {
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
    return prefersReducedMotion() ? 'auto' : 'smooth';
  }

  function completeSecondaryOption(button) {
    const details = button && button.closest('#section-tasks .secondary-options[open]');
    if (!details) return;
    if (details.contains(document.activeElement)) details.querySelector('summary').focus();
    details.open = false;
  }

  let secondaryOptionsBound = false;
  function bindSecondaryOptions() {
    if (secondaryOptionsBound) return;
    secondaryOptionsBound = true;
    const selector = '#section-tasks .secondary-options[open]';
    function align(details) {
      const panel = details.querySelector('.secondary-options-panel');
      if (!panel || !details.open || !details.getClientRects().length) return;
      panel.style.transform = '';
      panel.style.maxHeight = '';
      const viewport = window.visualViewport;
      const insetTop = viewport ? viewport.offsetTop : 0;
      const visibleHeight = viewport ? viewport.height : document.documentElement.clientHeight;
      const bottomBar = document.getElementById('mobile-tab-bar');
      const bottom = bottomBar && bottomBar.offsetHeight ? bottomBar.getBoundingClientRect().top : insetTop + visibleHeight;
      const limit = document.documentElement.clientWidth;
      const trigger = details.querySelector('summary').getBoundingClientRect();
      const topEdge = insetTop + 12;
      const bottomEdge = Math.min(bottom, insetTop + visibleHeight) - 12;
      const rect = panel.getBoundingClientRect();
      const above = trigger.top - topEdge - 6;
      const below = bottomEdge - rect.top;
      const flip = rect.bottom > bottomEdge && above > below;
      const space = flip ? above : below;
      if (space >= 48 && rect.height > space) panel.style.maxHeight = space + 'px';
      const dx = Math.max(0, 12 - rect.left) - Math.max(0, rect.right - limit + 12);
      const dy = flip ? trigger.top - 6 - rect.top - panel.offsetHeight : 0;
      if (dx || dy) panel.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    }
    document.addEventListener('toggle', event => {
      const el = event.target;
      if (!el.matches || !el.matches(selector)) return;
      align(el);
    }, true);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !event.target.closest) return;
      const details = event.target.closest(selector);
      if (!details) return;
      event.preventDefault();
      event.stopPropagation();
      completeSecondaryOption(event.target);
    }, true);
    document.addEventListener('click', event => {
      const target = event.target;
      Array.from(document.querySelectorAll(selector)).forEach(details => {
        if (!details.contains(target)) details.open = false;
      });
    });
    window.addEventListener('resize', () => Array.from(document.querySelectorAll(selector)).forEach(align));
  }

  async function init() {
    initStorageWarning();
    bindSecondaryOptions();
    setupSwipeNavigation();
    // Theme.init() is called by Auth before App.init(), so skip it here
    if (window.StarterContent && typeof window.StarterContent.init === 'function') {
      try {
        await window.StarterContent.init();
      } catch (e) {}
    }
    // Existing workspaces have folders but no course records yet. Converting once at
    // boot gives every note a stable course id without waiting for a restore.
    // Wait for IndexedDB hydration first: until it finishes MJStorage only knows the
    // localStorage mirror, which is missing or stale on a device whose mirror write
    // failed (quota). Converting then reads no folders, creates no courses, and the
    // migration never runs again in that session, so the course row never appears.
    if (window.MJStorage && typeof window.MJStorage.ready === 'function') {
      try {
        await window.MJStorage.ready();
      } catch (e) {}
    }
    if (window.Courses && typeof window.Courses.migrateFromFolders === 'function') {
      try {
        const folders = (window.Folders && typeof window.Folders.getFolders === 'function')
          ? window.Folders.getFolders()
          : [];
        window.Courses.migrateFromFolders(folders);
      } catch (e) {}
    }
    if (window.MobileNav && typeof window.MobileNav.init === 'function') {
      window.MobileNav.init();
    }
    // Initialize all section modules if they exist
    if (window.Dashboard) window.Dashboard.init();
    if (window.BrainDump) window.BrainDump.init();
    if (window.Goals) window.Goals.init();
    if (window.Tasks) window.Tasks.init();
    if (window.Calendar) window.Calendar.init();
    if (window.Progress) window.Progress.init();
    if (window.Journal) window.Journal.init();

    window.Search.init();
    if (window.AIProvider) window.AIProvider.initUI();

    setupSidebarNav();
    setupExportImport();
    setupModals();
    setupBackButtonListener();
    if (window.Backup) window.Backup.init();
    if (window.Reminders) window.Reminders.init();
    if (window.Referrals && typeof window.Referrals.init === 'function') {
      window.Referrals.init();
    }

    // Auto-fix any corrupted literal '\n' in stored journal entries
    try {
      const journals = window.MJStorage.getData('mj_journal');
      let updated = false;
      journals.forEach(j => {
        if (j.content && j.content.includes('\\n')) {
          j.content = j.content.replace(/\\n/g, '\n');
          updated = true;
        }
      });
      if (updated) {
        window.MJStorage.setData('mj_journal', journals);
      }
    } catch (e) {
      console.warn('Journal migration error:', e);
    }

    navigate(getInitialSection(), { isInitial: true });

    if (window.lucide && window.lucide.createIcons) {
      window.lucide.createIcons();
    }

    if (window.Reminders) {
      window.Reminders.updateRemindersBadge();
    }

    if (window.PermissionsSheet && typeof window.PermissionsSheet.maybeShow === 'function') {
      window.PermissionsSheet.maybeShow();
    }
  }

  let drawerTriggerEl = null;
  let drawerInertEls = [];
  const DRAWER_INERT_IDS = [
    'main-content',
    'mobile-header',
    'mobile-tab-bar',
    'mobile-fab',
    'ask-notes-fab',
    'mobile-create-menu',
    'toast-container'
  ];

  function getDrawerFallbackTrigger() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
    const isMobileViewport = typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768;
    if (isMobileViewport) {
      return document.getElementById('mobile-logo-btn')
        || document.getElementById('mobile-tab-more')
        || document.getElementById('mobile-menu-btn');
    }
    return document.getElementById('mobile-menu-btn')
      || document.getElementById('mobile-logo-btn')
      || document.getElementById('mobile-tab-more');
  }

  function closeDrawerDOM() {
    const sidebar = typeof document !== 'undefined' ? document.getElementById('sidebar') : null;
    const backdrop = typeof document !== 'undefined' ? document.getElementById('sidebar-backdrop') : null;
    const wasOpen = Boolean(sidebar && sidebar.classList && sidebar.classList.contains('mobile-open'));
    const hadDrawerSession = wasOpen || drawerTriggerEl !== null || drawerInertEls.length > 0;

    if (sidebar) {
      if (sidebar.classList) sidebar.classList.remove('mobile-open');
      if (typeof sidebar.removeAttribute === 'function') {
        sidebar.removeAttribute('role');
        sidebar.removeAttribute('aria-modal');
        sidebar.removeAttribute('aria-hidden');
      }
    }
    if (backdrop && backdrop.classList) backdrop.classList.remove('active');

    if (drawerInertEls.length > 0) {
      drawerInertEls.forEach((el) => {
        if (!el) return;
        el.inert = false;
        if (typeof el.removeAttribute === 'function') el.removeAttribute('inert');
      });
      drawerInertEls = [];
    }

    const savedTrigger = drawerTriggerEl;
    drawerTriggerEl = null;

    if (hadDrawerSession && typeof document !== 'undefined') {
      const inDoc = savedTrigger && (typeof document.contains !== 'function' || document.contains(savedTrigger));
      const notInSidebar = !sidebar || !sidebar.contains || !sidebar.contains(savedTrigger);
      const target = (inDoc && notInSidebar) ? savedTrigger : getDrawerFallbackTrigger();
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    }
  }

  function openDrawer() {
    const sidebar = typeof document !== 'undefined' ? document.getElementById('sidebar') : null;
    const backdrop = typeof document !== 'undefined' ? document.getElementById('sidebar-backdrop') : null;

    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const activeInDoc = active && active !== document.body && active !== document.documentElement
      && (typeof document.contains !== 'function' || document.contains(active));
    if (activeInDoc && (!sidebar || !sidebar.contains || !sidebar.contains(active))) {
      drawerTriggerEl = active;
    } else if (!drawerTriggerEl) {
      drawerTriggerEl = getDrawerFallbackTrigger();
    }

    if (sidebar) {
      if (sidebar.classList) sidebar.classList.add('mobile-open');
      if (typeof sidebar.setAttribute === 'function') {
        sidebar.setAttribute('role', 'dialog');
        sidebar.setAttribute('aria-modal', 'true');
        sidebar.setAttribute('aria-hidden', 'false');
      }
    }
    if (backdrop && backdrop.classList) backdrop.classList.add('active');

    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const userInfo = document.querySelector('.sidebar-footer .user-info');
      const userEmail = typeof document.getElementById === 'function' ? document.getElementById('user-email') : null;
      if (userInfo && userInfo.classList) {
        const isEmpty = !userEmail || !String(userEmail.textContent || '').trim();
        userInfo.classList.toggle('is-empty', isEmpty);
      }
    }

    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      DRAWER_INERT_IDS.forEach((id) => {
        const el = document.getElementById(id);
        if (!el || el === sidebar || el === backdrop) return;
        el.inert = true;
        if (typeof el.setAttribute === 'function') el.setAttribute('inert', '');
        if (!drawerInertEls.includes(el)) {
          drawerInertEls.push(el);
        }
      });
    }

    openLayer('drawer', closeDrawerDOM);

    if (sidebar) {
      const focusDrawer = () => {
        if (!sidebar.classList || !sidebar.classList.contains('mobile-open')) return;
        const firstFocusable = getFocusableElements(sidebar)[0];
        if (firstFocusable && typeof firstFocusable.focus === 'function') {
          firstFocusable.focus();
        } else if (typeof sidebar.focus === 'function') {
          if (typeof sidebar.hasAttribute === 'function' && !sidebar.hasAttribute('tabindex') && typeof sidebar.setAttribute === 'function') {
            sidebar.setAttribute('tabindex', '-1');
          }
          sidebar.focus();
        }
      };
      focusDrawer();
      if (typeof setTimeout === 'function') {
        setTimeout(() => {
          if (typeof document === 'undefined' || !sidebar.classList || !sidebar.classList.contains('mobile-open')) return;
          if (!sidebar.contains || !sidebar.contains(document.activeElement) || document.activeElement === sidebar) {
            focusDrawer();
          }
        }, 60);
      }
    }
  }

  function setupSidebarNav() {
    const sidebarNav = document.getElementById('sidebar-nav');
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');

    if (sidebarNav) {
      sidebarNav.addEventListener('click', (e) => {
        const navItem = e.target.closest('.nav-item');
        if (navItem && navItem.dataset.section) {
          e.preventDefault();
          const targetSection = navItem.dataset.section;
          if (hasLayer('drawer')) {
            if (targetSection === getActiveSection()) {
              closeLayer('drawer');
            } else {
              closeLayer('drawer', { consumeOnly: true });
              navigate(targetSection, { replaceHistory: true });
            }
          } else {
            navigate(targetSection);
            closeDrawerDOM();
          }
        }
      });
    }

    const sidebarToggle = document.getElementById('sidebar-toggle');
    if (sidebarToggle) {
      sidebarToggle.addEventListener('click', () => {
        if (sidebar) sidebar.classList.toggle('collapsed');
      });
    }

    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    if (mobileMenuBtn) {
      mobileMenuBtn.addEventListener('click', () => {
        openDrawer();
      });
    }

    const mobileLogoBtn = document.getElementById('mobile-logo-btn');
    if (mobileLogoBtn) {
      mobileLogoBtn.addEventListener('click', () => {
        openDrawer();
      });
    }

    if (typeof window.addEventListener === 'function') {
      let drawerLayout = window.innerWidth <= 768;
      window.addEventListener('resize', () => {
        const mobile = window.innerWidth <= 768;
        if (sidebar && sidebarToggle && mobile !== drawerLayout) {
          drawerLayout = mobile;
          // Switch the rail and content margin together, keeping the desktop choice.
          sidebar.classList.add('switching-layout');
          sidebar.classList.toggle('collapsed', !mobile && sidebarToggle.getAttribute('aria-expanded') === 'false');
          void sidebar.offsetWidth;
          sidebar.classList.remove('switching-layout');
        }
        if (window.innerWidth > 768 && hasLayer('drawer')) closeLayer('drawer');
      });
    }

    if (backdrop) {
      backdrop.addEventListener('click', () => {
        if (hasLayer('drawer')) {
          closeLayer('drawer');
        } else {
          closeDrawerDOM();
        }
      });
    }
  }

  function setupExportImport() {
    const importBtn = document.getElementById('import-btn');
    const importFile = document.getElementById('import-file');
    if (importBtn && importFile) {
      importBtn.addEventListener('click', () => {
        importFile.click();
      });

      importFile.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        if (window.Backup) {
          window.Backup.handleFileSelected(file);
        } else {
          const reader = new FileReader();
          reader.onload = (event) => {
            const success = window.MJStorage.importAll(event.target.result);
            if (success) {
              showToast(tSafe('backup.import_success', 'Data imported successfully'), 'success');
              const activeNav = document.querySelector('.nav-item.active');
              if (activeNav && activeNav.dataset.section) {
                navigate(activeNav.dataset.section);
              } else {
                window.location.reload();
              }
            } else {
              showToast(tSafe('backup.import_failed', 'Failed to import data'), 'error');
            }
          };
          reader.readAsText(file);
        }
        importFile.value = '';
      });
    }
  }

  function getFocusableElements(root) {
    const selector = [
      'a[href]',
      'button:not([disabled])',
      'textarea:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      '[tabindex]:not([tabindex="-1"])'
    ].join(', ');
    return Array.from(root.querySelectorAll(selector)).filter((el) => {
      if (el.disabled || el.hidden || el.getAttribute('aria-hidden') === 'true' || el.tabIndex < 0) return false;
      let node = el;
      while (node && node !== document.body) {
        if (node.hidden) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        node = node.parentElement;
      }
      return true;
    });
  }

  function topActiveModal() {
    const activeModals = Array.from(document.querySelectorAll('.modal-overlay.active'));
    if (activeModals.length === 0) return null;
    return activeModals.sort((a, b) => {
      const za = parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
      const zb = parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
      return za - zb;
    })[activeModals.length - 1];
  }

  function trapModalFocus(e) {
    const topModal = topActiveModal();
    const sidebar = (!topModal && typeof document !== 'undefined' && typeof document.getElementById === 'function')
      ? document.getElementById('sidebar')
      : null;
    const activeDrawer = (sidebar && sidebar.classList && sidebar.classList.contains('mobile-open')) ? sidebar : null;
    const topLayer = !topModal && !activeDrawer ? layers[layers.length - 1] : null;
    const sheet = topLayer && topLayer.id === 'quick-capture'
      ? document.getElementById('quick-capture-sheet')
      : null;
    const activeSheet = sheet && sheet.classList.contains('active') ? sheet : null;
    const search = topLayer && topLayer.id === 'search'
      ? document.getElementById('search-overlay')
      : null;
    const activeSearch = search && search.classList.contains('active') ? search : null;
    const container = topModal || activeDrawer || activeSheet || activeSearch;
    if (!container || e.defaultPrevented) return;

    trapFocusIn(e, container);
  }

  function trapFocusIn(e, container) {
    const focusable = getFocusableElements(container);
    if (focusable.length === 0) {
      e.preventDefault();
      if (!container.hasAttribute('tabindex')) {
        container.setAttribute('tabindex', '-1');
      }
      container.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const current = document.activeElement;
    const outside = !container.contains(current);
    if (e.shiftKey) {
      if (current === first || outside) {
        e.preventDefault();
        last.focus();
      }
    } else if (current === last || outside) {
      e.preventDefault();
      first.focus();
    }
  }

  function trapReviewFocus(e) {
    return trapModalFocus(e);
  }

  function setupModals() {
    const folderForm = document.getElementById('modal-folder-form');
    if (folderForm) {
      folderForm.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.target.id !== 'folder-name-input' || e.defaultPrevented ||
            e.isComposing || e.keyCode === 229 || e.repeat || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
        const topLayer = layers[layers.length - 1];
        if (!folderForm.classList.contains('active') ||
            (topLayer ? topLayer.id !== folderForm.id : topActiveModal() !== folderForm)) return;
        const saveBtn = folderForm.querySelector('#save-folder-btn');
        if (!saveBtn || saveBtn.disabled) return;
        e.preventDefault();
        saveBtn.click();
      });
    }

    // Escape discards the top layer/dialog. Tab stays inside top active modal.
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        trapModalFocus(e);
        return;
      }
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (layers.length > 0) {
          const top = layers[layers.length - 1];
          if (top.id === 'modal-settings' && window.Settings && typeof window.Settings.hasUnsavedChanges === 'function' && window.Settings.hasUnsavedChanges()) {
            e.preventDefault();
            openModal('modal-settings-unsaved');
            return;
          }
          e.preventDefault();
          closeLayer(top.id);
          return;
        }
        const topModal = topActiveModal();
        if (topModal) {
          const topId = topModal.id || topModal;
          if (topId === 'modal-settings' && window.Settings && typeof window.Settings.hasUnsavedChanges === 'function' && window.Settings.hasUnsavedChanges()) {
            e.preventDefault();
            openModal('modal-settings-unsaved');
            return;
          }
          e.preventDefault();
          closeModal(topId);
        }
      }
    });

    // Close modal when clicking overlay background or close buttons
    document.addEventListener('click', (e) => {
      if (e.target && e.target.classList && e.target.classList.contains('modal-overlay')) {
        if (e.target.id === 'modal-settings' && window.Settings && typeof window.Settings.hasUnsavedChanges === 'function' && window.Settings.hasUnsavedChanges()) {
          openModal('modal-settings-unsaved');
          return;
        }
        closeModal(e.target);
      }
      
      if (!e.target || typeof e.target.closest !== 'function') return;

      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) {
        const targetModalId = closeBtn.dataset.closeModal;
        if (targetModalId === 'modal-settings' && window.Settings && typeof window.Settings.hasUnsavedChanges === 'function' && window.Settings.hasUnsavedChanges()) {
          openModal('modal-settings-unsaved');
          return;
        }
        closeModal(targetModalId);
      }

      if (e.target.closest('#modal-export-md-braindump')) {
        const modal = document.getElementById('modal-view-braindump');
        const id = modal ? modal.dataset.id : null;
        if (id && window.Backup) {
          window.Backup.exportSingleNoteMarkdown(id);
        }
        return;
      }

      if (e.target.closest('#modal-save-braindump')) {
        const modal = document.getElementById('modal-view-braindump');
        if (!modal) return;
        const id = modal.dataset.id;
        const isNew = modal.dataset.isNew === 'true' || !id;

        const tSafe = (key, fallback) => {
          if (window.I18n && typeof window.I18n.t === 'function') {
            const val = window.I18n.t(key);
            if (val && val !== key) return val;
          }
          return fallback;
        };

        if (window.BrainDump && typeof window.BrainDump.saveCurrentModal === 'function') {
          if (window.BrainDump.saveCurrentModal()) {
            modal.dataset.dirty = '';
            showToast(isNew ? tSafe('braindump.thought_saved', 'Thought saved!') : tSafe('braindump.note_updated', 'Note updated!'), 'success');
            closeModal('modal-view-braindump');
          }
          return;
        }

        const currentItem = id && window.MJStorage ? window.MJStorage.getItem('mj_braindump', id) : null;
        const isChecklist = (modal.dataset.type === 'checklist') || (currentItem && currentItem.type === 'checklist');
        const title = modal.querySelector('#view-braindump-title') ? modal.querySelector('#view-braindump-title').value.trim() : '';
        const folderEl = modal.querySelector('#view-braindump-folder');
        const folder = folderEl ? folderEl.value : '';
        const color = modal.dataset.color || (window.Settings && typeof window.Settings.getNoteSetting === 'function' && window.Settings.getNoteSetting('defaultColor')) || '#FFF9C4';

        if (isChecklist) {
          if (window.BrainDump && typeof window.BrainDump.saveModalChecklist === 'function') {
            const saved = window.BrainDump.saveModalChecklist(id, title, folder, color);
            if (saved) {
              if (!isNew && id && window.MJStorage && typeof window.MJStorage.updateItem === 'function') {
                window.MJStorage.updateItem('mj_braindump', id, { color });
              }
              modal.dataset.dirty = '';
              showToast(isNew ? tSafe('braindump.thought_saved', 'Thought saved!') : tSafe('braindump.note_updated', 'Note updated!'), 'success');
              closeModal('modal-view-braindump');
              if (window.BrainDump) window.BrainDump.render();
              if (window.Dashboard) window.Dashboard.render();
            }
          }
          return;
        }

        const editor = modal.querySelector('#view-braindump-editor');
        const text = window.modalQuillInstance ? window.modalQuillInstance.root.innerHTML : (editor ? editor.innerHTML : '');
        const plainText = window.modalQuillInstance ? window.modalQuillInstance.getText().trim() : (editor ? editor.innerText.trim() : '');

        if (isNew && (plainText || title)) {
          window.MJStorage.addItem('mj_braindump', {
            title: title || '',
            text: text,
            folder: folder || '',
            type: 'note',
            color: color,
            pinned: false,
            archived: false,
            tags: []
          });
          announceNoteSaved(() => {
            modal.dataset.dirty = '';
            showToast(tSafe('braindump.thought_saved', 'Thought saved!'), 'success');
            closeModal('modal-view-braindump');
            if (isNew && window.BrainDump && typeof window.BrainDump.getFilter === 'function' && window.BrainDump.getFilter() === 'bin' && typeof window.BrainDump.setFilter === 'function') {
              window.BrainDump.setFilter('all');
            } else if (window.BrainDump) {
              window.BrainDump.render();
            }
            if (window.Dashboard) window.Dashboard.render();
          });
        } else if (id && (plainText || title)) {
          window.MJStorage.updateItem('mj_braindump', id, { title, text, folder, color });
          announceNoteSaved(() => {
            modal.dataset.dirty = '';
            showToast(tSafe('braindump.note_updated', 'Note updated!'), 'success');
            closeModal('modal-view-braindump');

            if (window.BrainDump) window.BrainDump.render();
            if (window.Dashboard) window.Dashboard.render();
          });
        } else if (!plainText && !title) {
          showToast(tSafe('braindump.note_empty', 'Note cannot be empty'), 'error');
        }
        return;
      }

      if (e.target.closest('.folder-chip')) {
        const chip = e.target.closest('.folder-chip');
        const input = document.getElementById('folder-name-input');
        if (input && chip.dataset.name) {
          input.value = chip.dataset.name;
          input.focus();
        }
        return;
      }

      if (e.target.closest('#save-folder-btn')) {
        const input = document.getElementById('folder-name-input');
        const oldName = document.getElementById('folder-old-name').value;
        const name = input ? input.value.trim() : '';
        if (!name) {
          showToast(tSafe('folders.name_required', 'Please enter a folder name'), 'error');
          return;
        }
        try {
          if (oldName) {
            window.Folders.renameFolder(oldName, name);
            showToast(tSafe('folders.renamed', 'Folder renamed to "{name}"', { name }), 'success');
          } else {
            window.Folders.addFolder(name);
            showToast(tSafe('folders.created', 'Folder "{name}" created!', { name }), 'success');
          }
          closeModal('modal-folder-form');
          if (window.BrainDump) {
            window.BrainDump.render(oldName ? { renamedFrom: oldName, renamedTo: name } : undefined);
          }
        } catch (err) {
          showToast(err.message, 'error');
        }
        return;
      }

      // Close custom dropdowns if clicking outside
      if (!e.target.closest('.custom-folder-dropdown')) {
        document.querySelectorAll('.custom-folder-menu.open').forEach(menu => {
          menu.classList.remove('open');
          const triggerId = menu.id === 'quick-folder-dropdown-menu' ? 'quick-folder-trigger'
            : menu.id === 'view-folder-dropdown-menu' ? 'view-folder-dropdown-trigger' : null;
          const trigger = triggerId && typeof document.getElementById === 'function' && document.getElementById(triggerId);
          if (trigger && typeof trigger.setAttribute === 'function') trigger.setAttribute('aria-expanded', 'false');
        });
      }
    });

    const confirmBtn = document.getElementById('confirm-delete-btn');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', event => {
        const cb = confirmCallback;
        const keyboardEvent = event.detail === 0 && document.activeElement === confirmBtn ? event : null;
        confirmCallback = null;
        closeModal('modal-confirm');
        if (cb) {
          cb(keyboardEvent);
        }
      });
    }
  }

  function sectionModule(section) {
    const sectionModules = {
      'dashboard': window.Dashboard,
      'braindump': window.BrainDump,
      'goals': window.Goals,
      'tasks': window.Tasks,
      'calendar': window.Calendar,
      'progress': window.Progress,
      'journal': window.Journal
    };
    return sectionModules[section] || null;
  }

  function renderSection(section) {
    const module = sectionModule(section);
    if (module && typeof module.render === 'function') {
      module.render();
    }
  }

  function refreshActive() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    const activeSection = document.querySelector('.section.active');
    if (!activeSection || !activeSection.id) return;
    const section = String(activeSection.id).replace(/^section-/, '');
    if (section === 'journal' && activeSection.querySelector('textarea#journal-content')) return;
    renderSection(section);
  }

  let layers = [];
  let navigationOrOpenIntent = 0;
  let suppressPops = 0;
  let histSeq = 0;
  let histIdx = 0;
  let backListenerAttached = false;

  function stamp(state) {
    histIdx = ++histSeq;
    return { ...(state || {}), mjIdx: histIdx };
  }

  function safePushState(state, url) {
    if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
      try {
        if (url !== undefined) {
          window.history.pushState(state, '', url);
        } else {
          window.history.pushState(state, '');
        }
      } catch (e) {}
    }
  }

  function safeReplaceState(state, url) {
    if (typeof window !== 'undefined' && window.history && typeof window.history.replaceState === 'function') {
      try {
        if (url !== undefined) {
          window.history.replaceState(state, '', url);
        } else {
          window.history.replaceState(state, '');
        }
      } catch (e) {}
    }
  }

  function safeHistoryBack() {
    if (typeof window !== 'undefined' && window.history && typeof window.history.back === 'function') {
      try {
        window.history.back();
      } catch (e) {}
    }
  }

  function hasLayer(id) {
    return layers.some(l => l.id === id);
  }

  function openLayer(id, closeFn) {
    if (!id) return;
    if (layers.length > 0 && layers[layers.length - 1].id === 'drawer' && id !== 'drawer') {
      replaceLayer('drawer', id, closeFn);
      return;
    }
    const existing = layers.find(l => l.id === id);
    if (existing) {
      if (typeof closeFn === 'function') {
        existing.close = closeFn;
      }
      return;
    }
    navigationOrOpenIntent++;
    layers.push({
      id,
      close: typeof closeFn === 'function' ? closeFn : () => {},
      hasHistoryEntry: true
    });
    safePushState(stamp({ mj: 'layer', id, section: getActiveSection() }));
  }

  function replaceLayer(oldId, newId, closeFn) {
    const idx = layers.findIndex(l => l.id === oldId);
    if (idx === -1) {
      openLayer(newId, closeFn);
      return;
    }
    navigationOrOpenIntent++;
    const [oldLayer] = layers.splice(idx, 1);
    if (oldLayer && typeof oldLayer.close === 'function') {
      oldLayer.close();
    }
    const existingNew = layers.find(l => l.id === newId);
    if (existingNew) {
      if (typeof closeFn === 'function') existingNew.close = closeFn;
      return;
    }
    layers.push({
      id: newId,
      close: typeof closeFn === 'function' ? closeFn : () => {},
      hasHistoryEntry: true
    });
    safeReplaceState(stamp({ mj: 'layer', id: newId, section: getActiveSection() }));
  }

  function closeLayer(id, { fromPop = false, consumeOnly = false } = {}) {
    const idx = layers.findIndex(l => l.id === id);
    if (idx === -1) return false;
    // The editor can veto dismissal. Keep its layer and focus stack intact.
    const layer = layers[idx];
    const editor = id === 'modal-view-braindump';
    if (editor && layer.close() === false) {
      if (fromPop) safePushState(stamp({ mj: 'layer', id, section: getActiveSection() }));
      return false;
    }
    layers.splice(idx, 1);
    if (!editor && typeof layer.close === 'function') {
      layer.close();
    }
    const histState = (typeof window !== 'undefined' && window.history) ? window.history.state : null;
    if (!fromPop && !consumeOnly && layer.hasHistoryEntry && histState && histState.mj === 'layer' && (histState.id === id || suppressPops > 0)) {
      suppressPops++;
      safeHistoryBack();
    }
    return true;
  }

  function handleBack(options = {}) {
    if (layers.length > 0) {
      const top = layers[layers.length - 1];
      closeLayer(top.id, { fromPop: Boolean(options && options.fromPopstate) });
      return { handled: true, action: 'close_layer', layerId: top.id };
    }

    // Fallback DOM checks if any overlay was opened without openLayer
    if (window.MobileNav && typeof window.MobileNav.isCreateMenuOpen === 'function' && window.MobileNav.isCreateMenuOpen()) {
      window.MobileNav.closeCreateMenu();
      return { handled: true, action: 'close_create_menu' };
    }
    const createMenuEl = typeof document !== 'undefined' ? document.getElementById('mobile-create-menu') : null;
    if (createMenuEl && (createMenuEl.classList.contains('active') || (createMenuEl.style && createMenuEl.style.display && createMenuEl.style.display !== 'none'))) {
      if (window.MobileNav && typeof window.MobileNav.closeCreateMenu === 'function') {
        window.MobileNav.closeCreateMenu();
      } else {
        createMenuEl.classList.remove('active');
        if (typeof createMenuEl.setAttribute === 'function') createMenuEl.setAttribute('aria-hidden', 'true');
        if (createMenuEl.style) createMenuEl.style.display = '';
      }
      return { handled: true, action: 'close_create_menu' };
    }

    if (typeof document !== 'undefined') {
      const activeModals = document.querySelectorAll('.modal-overlay.active');
      if (activeModals.length > 0) {
        const topModal = activeModals[activeModals.length - 1].id;
        closeModal(topModal);
        return { handled: true, action: 'close_modal', modalId: topModal };
      }
    }

    const searchOverlay = typeof document !== 'undefined' ? document.getElementById('search-overlay') : null;
    if (searchOverlay && searchOverlay.classList.contains('active')) {
      if (window.Search && typeof window.Search.close === 'function') {
        window.Search.close();
      } else {
        searchOverlay.classList.remove('active');
      }
      return { handled: true, action: 'close_search' };
    }

    const sidebar = typeof document !== 'undefined' ? document.getElementById('sidebar') : null;
    if (sidebar && sidebar.classList.contains('mobile-open')) {
      closeDrawerDOM();
      return { handled: true, action: 'close_sidebar' };
    }

    const currentSection = getActiveSection();
    if (currentSection !== 'dashboard') {
      navigate('dashboard', { fromBack: true });
      return { handled: true, action: 'navigate_section', section: 'dashboard' };
    }

    const CapApp = (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins)
      ? window.Capacitor.Plugins.App
      : null;
    if (CapApp && typeof CapApp.exitApp === 'function') {
      try {
        CapApp.exitApp();
      } catch (e) {}
      return { handled: true, action: 'exit', native: true };
    }
    return { handled: false, action: 'exit', native: false };
  }

  function setupBackButtonListener() {
    if (backListenerAttached || typeof window === 'undefined') return;
    backListenerAttached = true;

    // Chromium can blur the outgoing field before popstate. Remember its location
    // in this history entry, never its value or a detached form element.
    const fields = new Map();
    document.addEventListener('focusin', e => {
      const field = e.target;
      if (!field.closest || !field.matches || layers.length) return;
      const root = field.closest('.section.active');
      if (!root) return;
      const section = root.id.slice(8);
      if (!['tasks', 'goals', 'calendar', 'progress', 'journal'].includes(section)) return;
      fields.delete(section);
      if (section === 'tasks' && !root.querySelector('#save-task')) return;
      if (section === 'goals' && !root.querySelector('#save-goal')) return;
      const control = field.matches('.themed-select-trigger') ? field.previousElementSibling : field;
      if (!control || !control.matches('input, textarea, select, .habit-color-circle, .mood-select-btn')) return;
      const group = ['.milestone-input', '.habit-color-circle', '.mood-select-btn'].find(s => control.matches(s));
      if (!group && !/^(task-|goal-|ev-|habit-name$|journal-)/.test(control.id)) return;
      const index = group ? Array.from(root.querySelectorAll(group)).indexOf(control) : 0;
      const origin = section === 'journal' && window.Journal && window.Journal.newEntryOpener
        ? window.Journal.newEntryOpener() : null;
      fields.set(section, { entry: histIdx, id: control.id, group, index, origin });
    });

    function restoreField(section) {
      const saved = fields.get(section);
      if (!saved || saved.entry !== histIdx || layers.length) return;
      const root = document.getElementById('section-' + section);
      if (!root || !root.classList.contains('active')) return;
      let target = saved.group ? root.querySelectorAll(saved.group)[saved.index] : document.getElementById(saved.id);
      if (!target && saved.origin && !root.querySelector('#save-entry')) {
        target = saved.origin === '#mobile-fab' ? document.getElementById('mobile-fab') : root.querySelector(saved.origin);
      }
      if (target && target.getClientRects().length && !target.disabled) target.focus();
    }

    window.addEventListener('popstate', (e) => {
      const state = (e && e.state) || {};
      if (suppressPops > 0) {
        suppressPops--;
        if (typeof state.mjIdx === 'number') {
          histIdx = state.mjIdx;
        }
        return;
      }

      if (typeof state.mjIdx === 'number' && state.mjIdx > histIdx) {
        histIdx = state.mjIdx;
        if (state.mj === 'layer') {
          suppressPops++;
          safeHistoryBack();
        } else if (state.mj === 'section' && state.section) {
          navigate(state.section, { fromHistory: true });
          restoreField(state.section);
        }
        return;
      }

      const isBack = typeof state.mjIdx === 'number' && state.mjIdx < histIdx;
      if (typeof state.mjIdx === 'number') {
        histIdx = state.mjIdx;
      }
      if (layers.length > 0) {
        const top = layers[layers.length - 1];
        if (isBack && top.id === 'modal-settings' && top.hasHistoryEntry &&
            window.Settings && typeof window.Settings.hasUnsavedChanges === 'function' &&
            window.Settings.hasUnsavedChanges()) {
          // Back consumed the entry. Keep Settings mounted and restore only its history slot.
          safePushState(stamp({ mj: 'layer', id: top.id, section: getActiveSection() }));
          openModal('modal-settings-unsaved');
          return;
        }
        closeLayer(top.id, { fromPop: true });
        return;
      }
      if (state.mj === 'section' && state.section) {
        // Landing on a guard must not rebuild the current form or move focus.
        if (state.guard && state.section === getActiveSection()) return;
        navigate(state.section, { fromHistory: true });
      }
    });

    const CapApp = (window.Capacitor && window.Capacitor.Plugins) ? window.Capacitor.Plugins.App : null;
    if (CapApp && typeof CapApp.addListener === 'function') {
      try {
        CapApp.addListener('backButton', () => {
          const histState = window.history ? window.history.state : null;
          if (
            layers.length > 0 ||
            getActiveSection() !== 'dashboard' ||
            (histState && histState.mj === 'layer') ||
            (histState && histState.mj === 'section' && histState.section !== 'dashboard')
          ) {
            safeHistoryBack();
            return;
          }
          if (typeof CapApp.exitApp === 'function') {
            try {
              CapApp.exitApp();
            } catch (e) {}
          }
        });
      } catch (e) {}
    }
  }

  function createBackStackHandler(env = {}) {
    return function handler() {
      if (Array.isArray(env.layers) && env.layers.length > 0) {
        const top = env.layers[env.layers.length - 1];
        const id = top && top.id ? top.id : top;
        if (typeof env.closeLayer === 'function') {
          env.closeLayer(id, { fromPop: true });
        } else {
          env.layers.pop();
          if (top && typeof top.close === 'function') {
            top.close();
          }
        }
        return { handled: true, action: 'close_layer', layerId: id };
      }
      if (typeof env.isCreateMenuOpen === 'function' && env.isCreateMenuOpen()) {
        if (typeof env.closeCreateMenu === 'function') env.closeCreateMenu();
        return { handled: true, action: 'close_create_menu' };
      }
      if (Array.isArray(env.openModals) && env.openModals.length > 0) {
        const top = env.openModals.pop();
        if (typeof env.closeModal === 'function') env.closeModal(top);
        return { handled: true, action: 'close_modal', modalId: top };
      }
      if (env.isSearchOpen === true || (typeof env.isSearchOpen === 'function' && env.isSearchOpen())) {
        if (typeof env.closeSearch === 'function') env.closeSearch();
        return { handled: true, action: 'close_search' };
      }
      if (env.isSidebarOpen === true || (typeof env.isSidebarOpen === 'function' && env.isSidebarOpen())) {
        if (typeof env.closeSidebar === 'function') env.closeSidebar();
        return { handled: true, action: 'close_sidebar' };
      }
      if (Array.isArray(env.sectionStack) && env.sectionStack.length > 1) {
        env.sectionStack.pop();
        const prev = env.sectionStack[env.sectionStack.length - 1];
        if (typeof env.navigate === 'function') env.navigate(prev);
        return { handled: true, action: 'navigate_section', section: prev };
      }
      const activeSection = typeof env.getActiveSection === 'function'
        ? env.getActiveSection()
        : env.activeSection;
      if (activeSection && activeSection !== 'dashboard') {
        if (typeof env.navigate === 'function') env.navigate('dashboard', { fromBack: true });
        return { handled: true, action: 'navigate_section', section: 'dashboard' };
      }
      if (typeof env.exitApp === 'function') {
        env.exitApp();
        return { handled: true, action: 'exit', native: true };
      }
      return { handled: false, action: 'exit', native: false };
    };
  }

  const SECTION_ORDER = ['dashboard', 'braindump', 'tasks', 'goals', 'calendar', 'progress', 'journal'];

  // A saved note is only announced, and the editor only closed, once the write has
  // landed: a refused write used to close the editor over text that was never stored.
  function announceNoteSaved(fn) {
    const run = typeof fn === 'function' ? fn : () => {};
    const pending = typeof window !== 'undefined' && window.MJStorage &&
      typeof window.MJStorage.pendingWrite === 'function' ? window.MJStorage.pendingWrite() : null;
    if (pending && typeof pending.then === 'function') {
      pending.then(ok => { if (ok) run(); }, () => {});
      return;
    }
    run();
  }

  function getNavDirection(from, to, options) {
    const opts = options || {};
    if (opts.isInitial) return 'none';
    if (opts.fromBack) return 'back';
    const fromIdx = SECTION_ORDER.indexOf(from);
    const toIdx = SECTION_ORDER.indexOf(to);
    if (fromIdx === -1 || toIdx === -1) return 'forward';
    if (opts.fromHistory && toIdx < fromIdx) return 'back';
    if (toIdx < fromIdx) return 'back';
    return 'forward';
  }

  const NAV_SECTIONS = ['dashboard', 'braindump', 'goals', 'tasks', 'calendar', 'progress', 'journal'];

  // Swiping across the main area moves to the next or previous section. The gesture has
  // to be clearly horizontal and quick, so a scroll, a drag inside an editor or a swipe
  // over an open sheet never changes section.
  const SWIPE_MIN_DISTANCE = 60;
  const SWIPE_MAX_TIME = 800;
  const SWIPE_MAX_OFF_AXIS_RATIO = 0.6;

  function resolveSwipeSection(gesture) {
    const g = gesture || {};
    if (g.blocked) return null;
    const dx = Number(g.endX || 0) - Number(g.startX || 0);
    const dy = Number(g.endY || 0) - Number(g.startY || 0);
    if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return null;
    if (Math.abs(dy) > Math.abs(dx) * SWIPE_MAX_OFF_AXIS_RATIO) return null;
    if (g.duration != null && g.duration > SWIPE_MAX_TIME) return null;
    const current = g.current || getActiveSection();
    const index = NAV_SECTIONS.indexOf(current);
    if (index === -1) return null;
    // A finger moving left goes forward, and right goes back, except in Arabic where
    // the whole interface reads the other way.
    const forward = dx < 0;
    const step = g.rtl ? (forward ? -1 : 1) : (forward ? 1 : -1);
    const nextIndex = index + step;
    if (nextIndex < 0 || nextIndex >= NAV_SECTIONS.length) return null;
    return NAV_SECTIONS[nextIndex];
  }

  function swipeIsBlocked(target) {
    if (!target || typeof document === 'undefined') return true;
    if (typeof document.querySelector === 'function' &&
        document.querySelector('.modal.active, .qc-sheet.is-open, #modal-today-reminders.active')) {
      return true;
    }
    if (typeof target.closest === 'function') {
      if (target.closest('input, textarea, select, [contenteditable="true"], .ql-editor, .qc-sheet')) return true;
      if (target.closest('.h-scroll, .horizontal-scroll, [data-no-swipe]')) return true;
    }
    return false;
  }

  function setupSwipeNavigation() {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    let start = null;
    document.addEventListener('touchstart', (event) => {
      const touch = event && event.touches && event.touches[0];
      if (!touch || (event.touches && event.touches.length > 1)) { start = null; return; }
      start = {
        x: touch.clientX,
        y: touch.clientY,
        at: Date.now(),
        blocked: swipeIsBlocked(event.target)
      };
    }, { passive: true });

    document.addEventListener('touchend', (event) => {
      const gesture = start;
      start = null;
      if (!gesture) return;
      const touch = event && event.changedTouches && event.changedTouches[0];
      if (!touch) return;
      const rtl = typeof document.documentElement !== 'undefined' && document.documentElement &&
        document.documentElement.getAttribute && document.documentElement.getAttribute('dir') === 'rtl';
      const next = resolveSwipeSection({
        startX: gesture.x,
        startY: gesture.y,
        endX: touch.clientX,
        endY: touch.clientY,
        duration: Date.now() - gesture.at,
        blocked: gesture.blocked,
        current: getActiveSection(),
        rtl
      });
      if (next) navigate(next);
    }, { passive: true });
  }

  // The URL hash is the shareable address of a section (navigate() writes it
  // via history). Read it on boot so a refresh or a copied link restores the
  // section instead of always landing on the dashboard. Unknown or unrelated
  // hashes (e.g. #auth-step-login) fall back to the dashboard.
  function getInitialSection() {
    try {
      const hash = (typeof window !== 'undefined' && window.location && window.location.hash || '').replace(/^#/, '');
      return NAV_SECTIONS.includes(hash) ? hash : 'dashboard';
    } catch (e) {
      return 'dashboard';
    }
  }

  // Seed before async startup (including onboarding). Both Back traversals
  // can be queued before popstate runs. Pushing there would erase Forward.
  function seedHistory() {
    const entry = window.history.state;
    if (entry && typeof entry.mjIdx === 'number') {
      histSeq = histIdx = entry.mjIdx;
      return;
    }
    const guard = { mj: 'section', section: getInitialSection(), guard: true };
    safeReplaceState(stamp(guard));
    safePushState(stamp(guard));
    // Initial navigation replaces this slot once the section is mounted.
    safePushState(stamp({ mj: 'entry' }));
  }

  if (window.history && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', seedHistory, { once: true });
  }

  function navigate(section, options = {}) {
    const fromBack = Boolean(options && options.fromBack);
    const fromHistory = Boolean(options && options.fromHistory);
    const isInitial = Boolean(options && options.isInitial);
    const replaceHistory = Boolean(options && options.replaceHistory);
    const currentSection = getActiveSection();

    // Even a same-section navigation supersedes a pending related note.
    navigationOrOpenIntent++;

    // Prevent duplicate navigation and duplicate history push
    if (!isInitial && !fromHistory && !fromBack && currentSection === section) {
      return;
    }

    // Leaving and returning to Notes must not revive a deferred Search result.
    if (window.Search && typeof window.Search.cancelPendingNoteOpen === 'function') {
      window.Search.cancelPendingNoteOpen();
    }

    const navDir = getNavDirection(currentSection, section, options);
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const mainContent = document.getElementById('main-content');
      if (mainContent && typeof mainContent.setAttribute === 'function') {
        mainContent.setAttribute('data-nav-dir', navDir);
      }
    }

    if (currentSection === 'journal' && section !== currentSection && window.Journal && window.Journal.leaveSection) {
      window.Journal.leaveSection();
    }

    if (currentSection === 'tasks' && section !== currentSection && window.Tasks && typeof window.Tasks.leaveSection === 'function') {
      window.Tasks.leaveSection();
    }

    if (currentSection === 'goals' && section !== currentSection && window.Goals && typeof window.Goals.leaveSection === 'function') {
      window.Goals.leaveSection();
    }

    // Hide all sections
    const sections = typeof document !== 'undefined' ? document.querySelectorAll('.section') : [];
    sections.forEach(s => s.classList.remove('active'));

    // Update nav active state
    const navItems = typeof document !== 'undefined' ? document.querySelectorAll('.sidebar-nav .nav-item') : [];
    navItems.forEach(n => {
      n.classList.remove('active');
      n.removeAttribute('aria-current');
    });

    const targetSection = typeof document !== 'undefined' ? document.getElementById(`section-${section}`) : null;
    if (targetSection) targetSection.classList.add('active');

    const targetNav = typeof document !== 'undefined' ? document.querySelector(`.sidebar-nav .nav-item[data-section="${section}"]`) : null;
    if (targetNav) {
      targetNav.classList.add('active');
      targetNav.setAttribute('aria-current', 'page');
    }

    const isMobileViewport = (window.MobileNav && typeof window.MobileNav.isMobile === 'function')
      ? window.MobileNav.isMobile()
      : (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768);
    const titleMap = {
      'dashboard': tSafe('nav.dashboard', 'Dashboard'),
      'braindump': isMobileViewport ? tSafe('nav.notes', 'Notes') : tSafe('nav.braindump', 'Brain Dump'),
      'goals': tSafe('nav.goals', 'Goals'),
      'tasks': tSafe('nav.tasks', 'Tasks'),
      'calendar': tSafe('nav.calendar', 'Calendar'),
      'progress': tSafe('nav.progress', 'Progress'),
      'journal': tSafe('nav.journal', 'Journal')
    };
    if (titleMap[section] && typeof document !== 'undefined') {
      document.title = `${tSafe('onboarding.app_title', 'My Journey')} - ${titleMap[section]}`;
    }

    // Manage section history
    if (isInitial || replaceHistory) {
      safeReplaceState(stamp({ mj: 'section', section }), '#' + section);
    } else if (!fromHistory && !fromBack) {
      safePushState(stamp({ mj: 'section', section }), '#' + section);
    }

    if (section === 'journal' && currentSection !== section && window.Journal && window.Journal.enterSection) {
      window.Journal.enterSection();
    } else {
      renderSection(section);
    }

    const topOnBottomTab = section === 'braindump' || section === 'goals' || section === 'tasks';
    const startsAtTop = section === 'calendar' || (topOnBottomTab && options && options.fromBottomTab);
    if (startsAtTop && currentSection !== section && isMobileViewport && !fromBack && !fromHistory) {
      // Fresh mobile Calendar and regular Notes and Goals tab visits reveal their top controls.
      const scrolling = document.scrollingElement;
      if (scrolling) scrolling.scrollTop = 0;
      const main = document.getElementById('main-content');
      if (main && main.scrollTop) main.scrollTop = 0;
    }

    if (window.MobileNav && typeof window.MobileNav.updateActiveTab === 'function') {
      window.MobileNav.updateActiveTab(section);
    }
  }

  // Sections hydrate their own icons. Build each repeated SVG once per list.
  function renderListIcons(root) {
    if (!window.lucide) return;
    const icons = root.querySelectorAll('i[data-lucide]');
    if (icons.length < 50 || !icons[0].cloneNode) return window.lucide.createIcons({ root });
    const samples = document.createElement('div');
    const groups = new Map();
    icons.forEach(icon => {
      const key = icon.outerHTML;
      if (!groups.has(key)) {
        groups.set(key, []);
        samples.appendChild(icon.cloneNode(true));
      }
      groups.get(key).push(icon);
    });
    window.lucide.createIcons({ root: samples });
    let index = 0;
    groups.forEach(nodes => {
      const svg = samples.children[index++];
      if (svg.localName !== 'svg') return;
      nodes.forEach(node => node.parentNode.replaceChild(svg.cloneNode(true), node));
    });
  }

  function getToastElements(container) {
    if (!container) return [];
    if (typeof container.querySelectorAll === 'function') {
      return Array.from(container.querySelectorAll('.toast'));
    }
    if (container.children) {
      return Array.from(container.children).filter((child) => {
        if (!child) return false;
        if (child.classList && typeof child.classList.contains === 'function') {
          return child.classList.contains('toast');
        }
        return String(child.className || '').split(/\s+/).includes('toast');
      });
    }
    return [];
  }

  function removeToastElement(container, toast) {
    if (!container || !toast || toast.parentNode !== container) return;
    if (typeof container.removeChild === 'function') {
      container.removeChild(toast);
    } else if (typeof toast.remove === 'function') {
      toast.remove();
    } else if (Array.isArray(container.children)) {
      const idx = container.children.indexOf(toast);
      if (idx !== -1) container.children.splice(idx, 1);
      toast.parentNode = null;
    }
  }

  function syncToastState(container) {
    if (!container) return;
    const toasts = getToastElements(container);
    const hasToasts = toasts.length > 0;
    if (typeof document !== 'undefined' && document.body && document.body.classList && typeof document.body.classList.toggle === 'function') {
      document.body.classList.toggle('toast-visible', hasToasts);
    }
    const rootStyle = typeof document !== 'undefined' && document.documentElement ? document.documentElement.style : null;
    if (rootStyle && typeof rootStyle.setProperty === 'function') {
      const stackHeight = hasToasts ? ((Number(container.offsetHeight) || 0) + 12) + 'px' : '0px';
      rootStyle.setProperty('--toast-stack-h', stackHeight);
    }
  }

  // A failed write keeps a warning on screen until a later write lands, so a save that
  // did not happen is not just a three second toast the user can miss.
  function updateStorageWarning(detail) {
    const banner = typeof document !== 'undefined' ? document.getElementById('storage-warning') : null;
    if (!banner) return;
    const failed = Boolean(detail) && detail.ok === false;
    if (!failed) {
      banner.hidden = true;
      banner.textContent = '';
      banner.removeAttribute('data-storage-state');
      return;
    }
    const state = detail.quota ? 'quota' : 'error';
    banner.textContent = state === 'quota'
      ? tSafe('storage.full_banner', 'Storage is full. Changes are not being saved. Free up space on this device, then try again.')
      : tSafe('storage.write_failed_banner', 'Changes are not being saved right now. Try again in a moment.');
    banner.setAttribute('data-storage-state', state);
    banner.hidden = false;
  }

  function initStorageWarning() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('mj:storage-write', (event) => updateStorageWarning(event && event.detail));
    window.addEventListener('myjourney:locale-changed', () => {
      const banner = typeof document !== 'undefined' ? document.getElementById('storage-warning') : null;
      const state = banner && banner.getAttribute ? banner.getAttribute('data-storage-state') : null;
      if (state) updateStorageWarning({ ok: false, quota: state === 'quota' });
    });
  }

  // Whether a toast of this type would be dropped right now. Storage in a failed
  // state already said what went wrong, so success and info messages are dropped
  // until a later write actually lands. Callers that need to know whether their
  // message reached the user (reminders, which spends a reminder for the day once
  // it is shown) ask this instead of assuming the toast appeared.
  function isToastSuppressed(type = 'info') {
    if (type !== 'success' && type !== 'info') return false;
    if (!window.MJStorage || typeof window.MJStorage.writeState !== 'function') return false;
    const state = window.MJStorage.writeState();
    return Boolean(state && state.failing);
  }

  function showToast(message, type = 'info', options) {
    // Storage is in a failed state: the last write was undone and the storage layer
    // already said so. A success message here would contradict it, so it is dropped
    // until a later write actually lands.
    if (isToastSuppressed(type)) return () => {};
    const pending = window.MJStorage && window.MJStorage.pendingWrite && window.MJStorage.pendingWrite();
    if (pending && (type === 'success' || type === 'info')) {
      let cancelled = false;
      let dismiss;
      pending.then(ok => {
        if (ok && !cancelled) dismiss = renderToast(message, type, options);
      });
      return () => {
        cancelled = true;
        if (dismiss) dismiss();
      };
    }
    return renderToast(message, type, options);
  }

  const waitingToasts = [];
  const visibleToastLimit = 2;
  const waitingToastLimit = 10;

  function renderToast(message, type, options) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    // Cap the visible stack the way the shell always has: the oldest toast goes.
    while (getToastElements(container).length >= visibleToastLimit) {
      const oldest = getToastElements(container)[0];
      if (!oldest) break;
      if (typeof oldest._clearTimers === 'function') oldest._clearTimers();
      removeToastElement(container, oldest);
      syncToastState(container);
    }


    if (typeof container.getAttribute === 'function' && typeof container.setAttribute === 'function') {
      if (!container.getAttribute('role')) container.setAttribute('role', 'status');
      if (!container.getAttribute('aria-live')) container.setAttribute('aria-live', 'polite');
      // Announce each addition without rereading the rest of the status region.
      if (!container.getAttribute('aria-atomic')) container.setAttribute('aria-atomic', 'false');
    }

    const rtl = document.documentElement && typeof document.documentElement.getAttribute === 'function'
      && document.documentElement.getAttribute('dir') === 'rtl';
    if (container.classList) {
      container.classList.add('toast-inline-start');
      container.classList.toggle('toast-rtl', !!rtl);
    }

    const hasAction = Boolean(
      options &&
      typeof options === 'object' &&
      options.actionLabel &&
      typeof options.onAction === 'function'
    );
    const customDuration = (
      options &&
      typeof options === 'object' &&
      typeof options.duration === 'number' &&
      isFinite(options.duration) &&
      options.duration > 0
    ) ? options.duration : null;
    const dismissDelay = customDuration !== null ? customDuration : (hasAction ? 6000 : 3000);

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}` + (rtl ? ' toast-rtl' : '');
    if (options && options.source === 'quick-capture-sheet-save') {
      toast.setAttribute('data-qc-sheet-save', '1');
    }
    if (options && !hasAction && (
      (options.source === 'settings-save' && type === 'success') ||
      (options.source === 'settings-discard' && type === 'info')
    )) {
      toast.className += ' toast-settings-outcome';
    }

    let actionBtn = null;
    if (hasAction) {
      const textSpan = document.createElement('span');
      textSpan.className = 'toast-message';
      textSpan.textContent = message;
      toast.appendChild(textSpan);

      actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'toast-action';
      actionBtn.textContent = String(options.actionLabel);
      toast.appendChild(actionBtn);
    } else {
      toast.textContent = message;
    }

    container.appendChild(toast);

    // Trigger reflow to enable transition
    void toast.offsetWidth;
    if (toast.classList) toast.classList.add('show');
    syncToastState(container);

    let removed = false;
    let hideTimer = null;
    let removeTimer = null;
    let remaining = dismissDelay;
    let startedAt = 0;
    let paused = false;
    let exiting = false;
    let actionInvoked = false;

    function clearExit() {
      if (removeTimer !== null) {
        clearTimeout(removeTimer);
        removeTimer = null;
      }
      if (typeof toast.removeEventListener === 'function') {
        toast.removeEventListener('transitionend', onTransitionEnd);
      }
    }

    toast._clearTimers = () => {
      if (hideTimer !== null) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      clearExit();
      paused = false;
      exiting = false;
      if (actionBtn && typeof actionBtn.removeEventListener === 'function') {
        actionBtn.removeEventListener('focus', onActionFocus);
        actionBtn.removeEventListener('blur', onActionBlur);
        actionBtn.removeEventListener('click', onActionClick);
      }
    };

    function cleanupToast() {
      if (removed) return;
      removed = true;
      toast._clearTimers();
      removeToastElement(container, toast);
      const next = waitingToasts.shift();
      if (next) next.dismiss = renderToast(next.message, next.type, next.options);
      else syncToastState(container);
    }

    function finishExit() {
      if (removed || paused || !exiting) return;
      if (actionBtn && document.activeElement === actionBtn) {
        onActionFocus();
        return;
      }
      cleanupToast();
    }

    function onTransitionEnd() {
      finishExit();
    }

    function beginExit() {
      hideTimer = null;
      if (removed || paused || exiting) return;
      remaining = 0;
      if (actionBtn && document.activeElement === actionBtn) {
        onActionFocus();
        return;
      }
      exiting = true;
      if (toast.classList) toast.classList.remove('show');
      if (typeof toast.addEventListener === 'function') {
        toast.addEventListener('transitionend', onTransitionEnd);
      }
      removeTimer = setTimeout(finishExit, 350);
    }

    function toastClock() {
      return window.performance && typeof window.performance.now === 'function'
        ? window.performance.now() : Date.now();
    }

    function scheduleHide() {
      if (removed || paused || exiting || hideTimer !== null) return;
      if (remaining <= 0) {
        beginExit();
        return;
      }
      if (actionBtn) startedAt = toastClock();
      hideTimer = setTimeout(beginExit, remaining);
    }

    function onActionFocus() {
      if (removed || paused || actionInvoked) return;
      paused = true;
      if (hideTimer !== null) {
        remaining = Math.max(0, remaining - Math.max(0, toastClock() - startedAt));
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      if (exiting) {
        clearExit();
        exiting = false;
        if (toast.classList) toast.classList.add('show');
      }
    }

    function onActionBlur() {
      if (removed || !paused || actionInvoked) return;
      if (document.activeElement === actionBtn) return;
      paused = false;
      scheduleHide();
    }

    function onActionClick(e) {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      if (removed || actionInvoked) return;
      actionInvoked = true;
      actionBtn.disabled = true;
      cleanupToast();
      options.onAction();
    }

    if (actionBtn) {
      actionBtn.addEventListener('focus', onActionFocus);
      actionBtn.addEventListener('blur', onActionBlur);
      actionBtn.addEventListener('click', onActionClick);
      if (document.activeElement === actionBtn) onActionFocus();
    }

    scheduleHide();
    return cleanupToast;
  }

  const focusStack = [];

  function setRemindersBellExpanded(expanded) {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const val = expanded ? 'true' : 'false';
    const mobBell = document.getElementById('mobile-reminders-btn');
    const navBell = document.getElementById('reminders-nav-btn');
    if (mobBell && typeof mobBell.setAttribute === 'function') mobBell.setAttribute('aria-expanded', val);
    if (navBell && typeof navBell.setAttribute === 'function') navBell.setAttribute('aria-expanded', val);
  }

  let initialFocusTimer = null;

  function cancelInitialFocus() {
    if (initialFocusTimer !== null) {
      clearTimeout(initialFocusTimer);
      initialFocusTimer = null;
    }
  }

  function focusNoScroll(el) {
    if (!el || typeof el.focus !== 'function') return;
    try {
      el.focus({ preventScroll: true });
    } catch (e) {
      el.focus();
    }
  }

  // Pick what to focus when a modal opens and when. The note modal needs
  // special handling so the Android keyboard opens only once and only when
  // the user is about to write.
  function scheduleInitialFocus(modal, id) {
    cancelInitialFocus();
    let target = null;
    let delay = 60;
    if (id === 'modal-view-braindump') {
      const ds = modal.dataset || {};
      if (ds.isNew === 'true') {
        const title = modal.querySelector('#view-braindump-title');
        const firstItem = ds.type === 'checklist' ? modal.querySelector('.checklist-item-input') : null;
        target = firstItem || title;
        delay = prefersReducedMotion() ? 16 : 240;
      } else {
        target = modal;
      }
    } else {
      const preferred = modal.querySelector('[data-initial-focus]');
      target = (preferred && !preferred.disabled) ? preferred : getFocusableElements(modal)[0];
    }
    if (!target) return;
    initialFocusTimer = setTimeout(() => {
      initialFocusTimer = null;
      if (!modal.classList.contains('active')) return;
      const current = document.activeElement;
      if (current && current !== modal && current !== document.body && modal.contains(current)) return;
      focusNoScroll(target);
    }, delay);
  }

  function getDrawerReturnTarget(active) {
    if (!layers.length || layers[layers.length - 1].id !== 'drawer' || !active || !drawerTriggerEl ||
        typeof document.contains !== 'function' || !document.contains(drawerTriggerEl)) return null;
    const sidebar = document.getElementById('sidebar');
    return sidebar && sidebar.contains(active) && !sidebar.contains(drawerTriggerEl) ? drawerTriggerEl : null;
  }

  function showModalDOM(modalId) {
    const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
    if (!modal) return null;
    const id = typeof modalId === 'string' ? modalId : (modal.id || '');
    if (!modal.classList.contains('active')) {
      let active = document.activeElement;
      if (id === 'modal-settings' || id === 'modal-today-reminders') {
        // Once the drawer is replaced, its links are no longer visible.
        active = getDrawerReturnTarget(active) || active;
      }
      focusStack.push(active && active !== document.body && active !== document.documentElement ? active : null);
      modal.classList.add('active');
      modal.setAttribute('aria-hidden', 'false');
      if (id === 'modal-settings-unsaved' && document.body && document.body.classList) {
        document.body.classList.add('settings-unsaved-open');
      }
      if (id === 'modal-today-reminders') {
        setRemindersBellExpanded(true);
      }
      if (id === 'modal-settings' && window.Referrals && typeof window.Referrals.onSettingsOpened === 'function') {
        window.Referrals.onSettingsOpened();
      }
      if (window.I18n && typeof window.I18n.translateDOM === 'function') {
        window.I18n.translateDOM(modal);
      }
      if (id === 'modal-settings' && window.SettingsBackup && typeof window.SettingsBackup.updateStarterDataState === 'function') {
        window.SettingsBackup.updateStarterDataState();
      }

      scheduleInitialFocus(modal, id);
    }
    return id;
  }

  function hideModalDOM(modalId) {
    const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
    if (!modal || !modal.classList.contains('active')) return;
    const id = typeof modalId === 'string' ? modalId : (modal.id || '');

    let replacementOpener;
    if (id === 'modal-view-braindump' && window.BrainDump) {
      if (typeof window.BrainDump.commitModalIfDirty === 'function') {
        try {
          const result = window.BrainDump.commitModalIfDirty();
          if (result && result.blocked) return false;
        } catch (e) {
          showToast(tSafe('braindump.save_error', 'Could not save. Try again.'), 'error');
          return false;
        }
      }
      if (typeof window.BrainDump.onModalClosed === 'function') {
        replacementOpener = window.BrainDump.onModalClosed();
      }
    }

    cancelInitialFocus();
    modal.classList.remove('active');
    if (id === 'modal-ai-cloud-consent' && typeof modal.dismissCloudConsent === 'function') {
      modal.dismissCloudConsent();
    }
    if (id === 'modal-settings-unsaved' && document.body && document.body.classList) {
      document.body.classList.remove('settings-unsaved-open');
    }
    if (id === 'modal-today-reminders') {
      setRemindersBellExpanded(false);
    }
    if (id === 'modal-confirm') {
      confirmCallback = null; // Reset on close/cancel
      applyConfirmModalOptions();
    }
    if (id === 'modal-ai-writing-preview' && window.AIAssistant && window.AIAssistant.discardReview) {
      window.AIAssistant.discardReview();
    }
    if (id === 'modal-ai-actionable-tasks' && window.AIAssistant && window.AIAssistant.discardTaskReview) {
      window.AIAssistant.discardTaskReview();
    }
    if (id === 'modal-ai-organize-dump' && window.AIAssistant && window.AIAssistant.discardOrganizeReview) {
      window.AIAssistant.discardOrganizeReview();
    }
    if (id === 'modal-settings' && window.Settings && window.Settings.onModalClosed) {
      window.Settings.onModalClosed();
    }
    if (id === 'modal-restore-inspect' && window.Backup && typeof window.Backup.discardRestoreInspection === 'function') {
      window.Backup.discardRestoreInspection();
    }
    if (id === 'modal-import-markdown' && window.Backup && typeof window.Backup.discardMarkdownImport === 'function') {
      window.Backup.discardMarkdownImport();
    }
    if (id === 'modal-permissions' && window.PermissionsSheet && typeof window.PermissionsSheet.markSeen === 'function') {
      window.PermissionsSheet.markSeen();
    }
    const original = focusStack.pop();
    const returnTo = replacementOpener || original;
    if (returnTo && typeof document.contains === 'function' && document.contains(returnTo) && typeof returnTo.focus === 'function') {
      returnTo.focus();
    }
    modal.setAttribute('aria-hidden', 'true');
  }

  function openModal(modalId) {
    navigationOrOpenIntent++;
    const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
    if (!modal || modal.classList.contains('active')) return;
    const id = showModalDOM(modal);
    if (id) {
      openLayer(id, () => hideModalDOM(id));
    }
  }

  function closeModal(modalId) {
    const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
    const id = typeof modalId === 'string' ? modalId : (modal ? modal.id : '');
    if (id && hasLayer(id)) {
      closeLayer(id);
      return;
    }
    hideModalDOM(modalId);
  }

  function getActiveSection() {
    const activeSection = typeof document !== 'undefined' && typeof document.querySelector === 'function'
      ? document.querySelector('.section.active')
      : null;
    return activeSection && activeSection.id ? activeSection.id.replace('section-', '') : 'dashboard';
  }

  function applyConfirmModalOptions(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const titleEl = document.getElementById('confirm-modal-title');
    const descEl = document.getElementById('confirm-modal-desc');
    const btnEl = document.getElementById('confirm-delete-btn');
    if (titleEl) {
      titleEl.textContent = opts.title || tSafe('common.confirm_title', 'Are you sure?');
    }
    if (descEl) {
      descEl.textContent = opts.message || tSafe('common.confirm_desc', 'This action cannot be undone.');
    }
    if (btnEl) {
      btnEl.textContent = opts.confirmLabel || tSafe('common.delete', 'Delete');
    }
  }

  function confirmDelete(callback, options) {
    confirmCallback = !callback || (options && options.passKeyboardEvent) ? callback : () => callback();
    openModal('modal-confirm');
    applyConfirmModalOptions(options);
  }

  function captureListRects(containerEl) {
    const rects = new Map();
    if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return rects;
    const items = containerEl.querySelectorAll('[data-id]');
    for (let i = 0; i < items.length; i++) {
      const el = items[i];
      const id = el && el.dataset ? el.dataset.id : (el && typeof el.getAttribute === 'function' ? el.getAttribute('data-id') : '');
      if (!id || typeof el.getBoundingClientRect !== 'function') continue;
      const r = el.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) {
        rects.set(id, { left: r.left, top: r.top, width: r.width, height: r.height, el });
      }
    }
    return rects;
  }

  function animateListTransition(containerSelectorOrEl, renderFn, options) {
    if (typeof renderFn !== 'function') return;
    if (prefersReducedMotion()) {
      renderFn();
      return;
    }

    const opts = options && typeof options === 'object' ? options : {};
    if (typeof document !== 'undefined' && typeof document.startViewTransition === 'function') {
      document.startViewTransition(renderFn);
      return;
    }

    const containerEl = typeof containerSelectorOrEl === 'string'
      ? (typeof document !== 'undefined' && typeof document.querySelector === 'function' ? document.querySelector(containerSelectorOrEl) : null)
      : containerSelectorOrEl;
    const beforeRects = captureListRects(containerEl);

    let removedClone = null;
    let removedRect = null;
    if (opts.removedId && beforeRects.has(opts.removedId) && typeof document !== 'undefined' && document.body) {
      const info = beforeRects.get(opts.removedId);
      if (info && info.el && typeof info.el.cloneNode === 'function' && info.height > 0) {
        try {
          removedRect = info;
          removedClone = info.el.cloneNode(true);
          removedClone.setAttribute('aria-hidden', 'true');
          removedClone.removeAttribute('id');
          if (removedClone.classList) removedClone.classList.add('mj-list-removing-ghost');
          if (removedClone.style) {
            removedClone.style.position = 'fixed';
            removedClone.style.left = `${info.left}px`;
            removedClone.style.top = `${info.top}px`;
            removedClone.style.width = `${info.width}px`;
            removedClone.style.height = `${info.height}px`;
            removedClone.style.margin = '0';
            removedClone.style.pointerEvents = 'none';
            removedClone.style.zIndex = '20';
            removedClone.style.viewTransitionName = 'none';
          }
        } catch (e) {
          removedClone = null;
        }
      }
    }

    renderFn();

    if (removedClone && removedRect && document.body && typeof document.body.appendChild === 'function') {
      document.body.appendChild(removedClone);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (removedClone.style) {
            removedClone.style.transition = 'opacity 180ms ease, transform 180ms cubic-bezier(0.4, 0, 1, 1)';
            removedClone.style.opacity = '0';
            removedClone.style.transform = 'scale(0.95) translateY(-4px)';
          }
        });
      }
      setTimeout(() => {
        if (typeof removedClone.remove === 'function') removedClone.remove();
      }, 210);
    }

    const nextContainer = typeof containerSelectorOrEl === 'string'
      ? (typeof document !== 'undefined' && typeof document.querySelector === 'function' ? document.querySelector(containerSelectorOrEl) : null)
      : containerSelectorOrEl;
    if (!nextContainer || beforeRects.size === 0 || typeof requestAnimationFrame !== 'function') return;

    const afterItems = nextContainer.querySelectorAll ? nextContainer.querySelectorAll('[data-id]') : [];
    const animated = [];
    for (let i = 0; i < afterItems.length; i++) {
      const el = afterItems[i];
      const id = el && el.dataset ? el.dataset.id : (el && typeof el.getAttribute === 'function' ? el.getAttribute('data-id') : '');
      if (!id || !beforeRects.has(id) || typeof el.getBoundingClientRect !== 'function') continue;
      const oldR = beforeRects.get(id);
      const newR = el.getBoundingClientRect();
      const dx = oldR.left - newR.left;
      const dy = oldR.top - newR.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      if (el.style) {
        el.style.transition = 'none';
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        animated.push(el);
      }
    }
    if (animated.length > 0) {
      requestAnimationFrame(() => {
        for (let i = 0; i < animated.length; i++) {
          const el = animated[i];
          if (!el || !el.style) continue;
          el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
          el.style.transform = '';
          setTimeout(() => {
            if (el.style) el.style.transition = '';
          }, 240);
        }
      });
    }
  }

  function revealTextareaOnKeyboard(field, container, isMobileLayout) {
    if (!isMobileLayout() || !container.classList.contains('active') ||
        document.activeElement !== field || !container.contains(field)) return;
    const root = document.documentElement;
    const scroller = document.scrollingElement || root;
    const vv = window.visualViewport;
    const hasViewportEvents = vv && typeof vv.addEventListener === 'function';
    const startY = scroller.scrollTop;
    let timer;
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null;
    const expiry = setTimeout(stop, 2000);

    function stop() {
      clearTimeout(timer);
      clearTimeout(expiry);
      if (observer) observer.disconnect();
      field.removeEventListener('blur', stop);
      window.removeEventListener('scroll', cancelOnScroll);
      window.removeEventListener('touchmove', stop, true);
      window.removeEventListener('wheel', stop, true);
      window.removeEventListener('pagehide', stop);
      if (hasViewportEvents) {
        vv.removeEventListener('resize', schedule);
        vv.removeEventListener('scroll', schedule);
      }
    }

    function cancelOnScroll() {
      if (scroller.scrollTop !== startY) stop();
    }

    function stillWriting() {
      return isMobileLayout() && container.classList.contains('active') &&
        document.activeElement === field && container.contains(field) && field.getClientRects().length &&
        scroller.scrollTop === startY;
    }

    function schedule() {
      clearTimeout(timer);
      if (!stillWriting()) return stop();
      timer = setTimeout(() => {
        if (!stillWriting()) return stop();
        const inset = Math.max(0, parseFloat(root.style.getPropertyValue('--kb-inset')) || 0);
        if (!root.classList.contains('kb-open') && inset <= 120) return;
        const vvh = parseFloat(root.style.getPropertyValue('--vvh'));
        const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
        const header = document.getElementById('mobile-header');
        const top = Math.max(offset, header ? header.getBoundingClientRect().bottom : 0) + 8;
        const bottom = Math.min(window.innerHeight - inset,
          vv && vv.height > 0 ? offset + vv.height : window.innerHeight,
          vvh > 0 ? offset + vvh : window.innerHeight) - 8;
        if (bottom <= top) return;
        const rect = field.getBoundingClientRect();
        if (rect.height <= 0) return;
        const visible = Math.min(72, rect.height, bottom - top);
        const overlap = Math.max(0, Math.min(rect.bottom, bottom) - Math.max(rect.top, top));
        stop();
        if (overlap >= visible) return;
        const delta = rect.top > bottom - visible ? Math.ceil(rect.top - (bottom - visible)) :
          Math.floor(rect.bottom - (top + visible));
        if (delta) scroller.scrollTop += delta;
      }, 100);
    }

    if (observer) {
      observer.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-native-kb-inset'] });
      observer.observe(container, { attributes: true, attributeFilter: ['class'], childList: true });
    }
    field.addEventListener('blur', stop);
    window.addEventListener('scroll', cancelOnScroll);
    window.addEventListener('touchmove', stop, { capture: true, passive: true });
    window.addEventListener('wheel', stop, { capture: true, passive: true });
    window.addEventListener('pagehide', stop);
    if (hasViewportEvents) {
      vv.addEventListener('resize', schedule);
      vv.addEventListener('scroll', schedule);
    }
    schedule();
  }

  const AppApi = {
    init,
    navigate,
    renderListIcons,
    getNavDirection,
    _announceNoteSaved: announceNoteSaved,
    resolveSwipeSection,
    setupSwipeNavigation,
    trapFocusIn,
    getInitialSection,
    refreshActive,
    showToast,
    isToastSuppressed,
    openModal,
    closeModal,
    confirmDelete,
    completeSecondaryOption,
    animateListTransition,
    revealTextareaOnKeyboard,
    getActiveSection,
    getNavigationOrOpenIntent: () => navigationOrOpenIntent,
    openLayer,
    replaceLayer,
    closeLayer,
    hasLayer,
    openDrawer,
    closeDrawerDOM,
    getDrawerReturnTarget,
    stamp,
    getLayers: () => layers.map(l => ({ ...l })),
    resetLayers: (nextLayers = []) => {
      layers = Array.isArray(nextLayers) ? nextLayers.map(l => ({ ...l })) : [];
      suppressPops = 0;
    },
    handleBack,
    setupBackButtonListener,
    createBackStackHandler,
    prefersReducedMotion,
    getScrollBehavior
  };

  return AppApi;
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = window.App;
}
