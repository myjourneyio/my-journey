/* ============================================
 * Settings Module - Appearance & Notes Preferences
 * ============================================ */

window.SettingsAppearance = (function() {
  function syncControls(uiSettings, noteSettings) {
    if (!uiSettings || !noteSettings) return;

    // 1. Appearance
    const fontSelect = document.getElementById('ui-font-family');
    if (fontSelect) fontSelect.value = uiSettings.fontFamily;

    const sizeSelect = document.getElementById('ui-font-size');
    if (sizeSelect) sizeSelect.value = uiSettings.fontSize;

    const langSelect = document.getElementById('setting-language');
    if (langSelect && window.I18n) langSelect.value = window.I18n.getLocale();

    if (window.Theme && window.Theme.getMode) {
      const currentThemeMode = window.Theme.getMode();
      document.querySelectorAll('.theme-choice-card').forEach(card => {
        const active = card.dataset.themeChoice === currentThemeMode;
        card.classList.toggle('active', active);
        card.setAttribute('aria-pressed', String(active));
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

  }

  function readControls(uiSettings, noteSettings) {
    if (!uiSettings || !noteSettings) return;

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

  }

  function setupEventListeners(options) {
    const opts = options || {};
    const markSettingsDirty = opts.markSettingsDirty || function() {};
    const applySettings = opts.applySettings || function() {};
    const populateSettingsForm = opts.populateSettingsForm || function() {};
    const getUiSettings = opts.getUiSettings || function() { return (window.Settings && window.Settings.getSettings) ? window.Settings.getSettings() : {}; };
    const getNoteSettings = opts.getNoteSettings || function() { return (window.Settings && window.Settings.getNoteSettings) ? window.Settings.getNoteSettings() : {}; };
    const getAccessibilitySettings = opts.getAccessibilitySettings || function() { return (window.Settings && window.Settings.getAccessibilitySettings) ? window.Settings.getAccessibilitySettings() : {}; };

    const uiSettings = getUiSettings();
    const noteSettings = getNoteSettings();
    const accessibilitySettings = getAccessibilitySettings();
    let draftThemeMode = null;

    // 2. Theme Choice Cards
    document.querySelectorAll('.theme-choice-card').forEach(card => {
      card.addEventListener('click', () => {
        const choice = card.dataset.themeChoice;
        if (choice) {
          draftThemeMode = choice;
          if (opts.setDraftThemeMode) {
            opts.setDraftThemeMode(choice);
          } else {
            markSettingsDirty();
          }
          if (window.Theme && window.Theme.preview) {
            window.Theme.preview(choice);
          } else if (window.Theme && window.Theme.setMode) {
            window.Theme.setMode(choice);
          }
          document.querySelectorAll('.theme-choice-card').forEach(c => {
            const active = c === card;
            c.classList.toggle('active', active);
            c.setAttribute('aria-pressed', String(active));
          });
        }
      });
    });

    // 3. Accent Swatches
    document.querySelectorAll('.accent-swatch-btn[data-accent]').forEach(btn => {
      btn.addEventListener('click', () => {
        const accent = btn.dataset.accent || 'default';
        uiSettings.accentColor = accent;
        applySettings();
        document.querySelectorAll('.accent-swatch-btn[data-accent]').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        markSettingsDirty();
      });
    });

    // 4. Density Segmented Control
    document.querySelectorAll('.density-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const density = btn.dataset.density || 'comfortable';
        uiSettings.density = density;
        applySettings();
        document.querySelectorAll('.density-btn').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        markSettingsDirty();
      });
    });

    // 5. Typography selects (live preview)
    const fontSelect = document.getElementById('ui-font-family');
    if (fontSelect) {
      fontSelect.addEventListener('change', (e) => {
        uiSettings.fontFamily = e.target.value;
        applySettings();
        markSettingsDirty();
      });
    }

    const sizeSelect = document.getElementById('ui-font-size');
    if (sizeSelect) {
      sizeSelect.addEventListener('change', (e) => {
        uiSettings.fontSize = e.target.value;
        applySettings();
        markSettingsDirty();
      });
    }

    const langSelect = document.getElementById('setting-language');
    if (langSelect) {
      langSelect.addEventListener('change', (e) => {
        const nextLang = e.target.value;
        if (window.I18n) window.I18n.setLocale(nextLang);
        accessibilitySettings.textDirection = (nextLang === 'ar') ? 'rtl' : 'ltr';
        // setLocale persists language and direction. Other settings are still drafts.
        applySettings();
        populateSettingsForm();
      });
    }
    window.addEventListener('myjourney:locale-changed', (e) => {
      const loc = e.detail && e.detail.locale;
      const dir = (e.detail && e.detail.dir) || (loc === 'ar' ? 'rtl' : 'ltr');
      if (langSelect && loc) langSelect.value = loc;
      accessibilitySettings.textDirection = dir;
    });

    // 6. Notes Color Swatches
    document.querySelectorAll('#notes-default-color-swatches .accent-swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const color = btn.dataset.color || '#FFF9C4';
        noteSettings.defaultColor = color;
        document.querySelectorAll('#notes-default-color-swatches .accent-swatch-btn').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        markSettingsDirty();
      });
    });

    // Live Note Settings Listeners
    document.querySelectorAll('.view-choice-card').forEach(card => {
      card.addEventListener('click', () => {
        const choice = card.dataset.viewChoice;
        if (choice) {
          noteSettings.defaultView = choice;
          const hiddenInput = document.getElementById('notes-default-view');
          if (hiddenInput) hiddenInput.value = choice;
          document.querySelectorAll('.view-choice-card').forEach(c => {
            const active = c === card;
            c.classList.toggle('active', active);
            c.setAttribute('aria-pressed', String(active));
          });
          markSettingsDirty();
        }
      });
    });

    const noteViewSelect = document.getElementById('notes-default-view');
    if (noteViewSelect) {
      noteViewSelect.addEventListener('change', (e) => {
        noteSettings.defaultView = e.target.value;
        markSettingsDirty();
      });
    }

    const noteSortSelect = document.getElementById('notes-default-sort');
    if (noteSortSelect) {
      noteSortSelect.addEventListener('change', (e) => {
        noteSettings.defaultSort = e.target.value;
        markSettingsDirty();
      });
    }

    const previewToggle = document.getElementById('notes-show-preview');
    if (previewToggle) {
      previewToggle.addEventListener('change', (e) => {
        noteSettings.showPreview = e.target.checked;
        markSettingsDirty();
      });
    }

    const timestampToggle = document.getElementById('notes-show-timestamps');
    if (timestampToggle) {
      timestampToggle.addEventListener('change', (e) => {
        noteSettings.showTimestamps = e.target.checked;
        markSettingsDirty();
      });
    }

    const deleteToggle = document.getElementById('notes-confirm-delete');
    if (deleteToggle) {
      deleteToggle.addEventListener('change', (e) => {
        noteSettings.confirmDelete = e.target.checked;
        markSettingsDirty();
      });
    }
  }

  const module = {
    syncControls,
    readControls,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.appearance = module;
  }

  return module;
})();
