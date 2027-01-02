window.BrainDump = (function() {
  const container = typeof document !== 'undefined' ? document.getElementById('section-braindump') : null;

  // A note is only reported as moved, restored or undone once the write behind it has
  // landed; a refused write used to leave the user reading a message about a change that
  // did not happen.
  function announceAfterWrite(fn) {
    const run = typeof fn === 'function' ? fn : () => {};
    const pending = typeof window !== 'undefined' && window.MJStorage &&
      typeof window.MJStorage.pendingWrite === 'function' ? window.MJStorage.pendingWrite() : null;
    if (pending && typeof pending.then === 'function') {
      pending.then(ok => { if (ok) run(); }, () => {});
      return;
    }
    run();
  }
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
    return key;
  }

  function tCount(baseKey, count, params, fallback) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.tCount === 'function') {
      const counted = window.I18n.tCount(baseKey, count, params);
      if (counted && counted !== baseKey) return counted;
    }
    return t(baseKey, fallback, Object.assign({ count }, params || {}));
  }

  let currentFilter = 'all'; // all, pinned, archived, bin
  let currentFolder = null; // null for All Notes, otherwise the exact folder name
  let currentCourse = null; // null for every course, otherwise a course id
  let selectedColor = '#FFF9C4';
  let isFormVisible = false;
  let desktopEmptyCreateOrigin = null;
  let modalEmptyCreateOrigin = null;
  let composerType = 'note'; // 'note' or 'checklist'
  let draftChecklistItems = [];
  let convertedChecklistItems = null;
  let quillInstance = null;
  let openKeepMenu = null; // 'color' | 'ai' | null
  let desktopListenersAttached = false;
  let isInternalUpdate = false;
  let pendingDesktopKeepTransition = null;
  let desktopKeepTransitionState = null;

  function sampleBadgeHtml(item) {
    if (window.StarterContent && typeof window.StarterContent.getSampleBadgeHtml === 'function') {
      return window.StarterContent.getSampleBadgeHtml(item);
    }
    if (!item || (item.isStarter !== true && item.is_starter !== true)) return '';
    return '<span class="tag starter-badge" data-starter-badge="true">' + window.escapeHTML(t('starter.sample_badge', 'Sample')) + '</span>';
  }

  /* Courses: a note belongs to at most one course, and a course is a record with
   * an id rather than a folder name. Everything here reads the Courses module and
   * never writes to it, so a missing or failing course store can only hide a chip. */
  function coursesApi() {
    return (typeof window !== 'undefined' && window.Courses) ? window.Courses : null;
  }

  function courseList(includeArchived) {
    const api = coursesApi();
    if (!api || typeof api.getCourses !== 'function') return [];
    try {
      return api.getCourses(includeArchived ? { includeArchived: true } : undefined) || [];
    } catch (e) {
      return [];
    }
  }

  function courseById(id) {
    const api = coursesApi();
    if (!api || !id || typeof api.getCourse !== 'function') return null;
    try {
      return api.getCourse(id) || null;
    } catch (e) {
      return null;
    }
  }

  function courseName(course) {
    if (!course) return '';
    return String(course.name || course.code || '').trim();
  }

  // The chip carries the course colour on its icon only, so a pastel note card
  // keeps its own colour and the label stays readable in both themes.
  function courseChipHtml(course, extraClass) {
    if (!course) return '';
    const name = courseName(course);
    if (!name) return '';
    const color = course.color || '#5B7FFF';
    const title = course.code ? name + ' (' + course.code + ')' : name;
    return '<span class="course-chip' + (extraClass ? ' ' + extraClass : '') + '" dir="auto" title="' + window.escapeHTML(title) + '">' +
      '<i data-lucide="graduation-cap" aria-hidden="true" style="width: 11px; height: 11px; color: ' + window.escapeHTML(color) + ';"></i>' +
      ' <span class="course-chip-name">' + window.escapeHTML(name) + '</span></span>';
  }

  function filterNotesByCourse(list, courseId) {
    const items = Array.isArray(list) ? list : [];
    if (!courseId) return items.slice();
    return items.filter(t => t && (t.courseId || '') === courseId);
  }

  function populateCourseSelect(selectEl, selectedId) {
    if (!selectEl) return;
    const courses = courseList();
    const active = selectedId || '';
    const known = courses.some(c => c.id === active);
    selectEl.innerHTML = '<option value="">' + window.escapeHTML(t('courses.no_course', 'No course')) + '</option>' +
      courses.map(c => '<option value="' + window.escapeHTML(c.id) + '">' + window.escapeHTML(courseName(c)) + '</option>').join('');
    selectEl.value = known ? active : '';
    selectEl.disabled = courses.length === 0;
    // ThemedSelect wraps the select, so the host is the picker around the wrapper.
    const host = (typeof selectEl.closest === 'function' && selectEl.closest('.note-course-picker'))
      || selectEl.parentElement;
    if (host && host.style) host.style.display = courses.length ? '' : 'none';
    if (window.ThemedSelect && typeof window.ThemedSelect.sync === 'function') {
      window.ThemedSelect.sync(selectEl);
    }
  }

  function switchFromBinToAll() {
    if (currentFilter === 'bin') {
      currentFilter = 'all';
    }
  }

  function getEmptyCreateOrigin() {
    return currentFilter === 'pinned' || currentFilter === 'archived'
      ? { filter: currentFilter, folder: currentFolder }
      : null;
  }

  function revealEmptyStateCreation(origin, savedFolder) {
    if (!origin || !container || !container.classList.contains('active')) return;
    if (currentFilter !== origin.filter || currentFolder !== origin.folder) return;
    if (currentFolder !== null && (savedFolder || '') !== currentFolder) return;
    currentFilter = 'all';
  }

  function clearEmptyCreateOrigins() {
    modalEmptyCreateOrigin = null;
    desktopEmptyCreateOrigin = null;
  }

  function selectFilter(filter) {
    if (currentFilter !== filter) clearEmptyCreateOrigins();
    currentFilter = filter;
  }

  function selectFolder(folder) {
    if (currentFolder !== folder) clearEmptyCreateOrigins();
    currentFolder = folder;
  }

  function selectCourse(courseId) {
    if (currentCourse !== courseId) clearEmptyCreateOrigins();
    currentCourse = courseId;
  }

  let coursesManagerBound = false;
  function renderCoursesManagerList() {
    const listEl = typeof document !== 'undefined' ? document.getElementById('courses-manager-list') : null;
    if (!listEl || !window.Courses) return;
    const allCourses = window.Courses.getCourses({ includeArchived: true });
    const allNotes = window.MJStorage ? window.MJStorage.getData('mj_braindump') : [];
    if (!allCourses.length) {
      listEl.innerHTML = `<p style="color: var(--text-secondary); margin: 0.5rem 0; text-align: center;">${window.escapeHTML(t('courses.empty', 'No courses yet.'))}</p>`;
      return;
    }
    listEl.innerHTML = allCourses.map(c => {
      const count = allNotes.filter(n => n && !n.archived && (n.courseId || '') === c.id).length;
      const safeId = window.escapeHTML(c.id);
      const safeName = window.escapeHTML(c.name);
      const safeColor = window.escapeHTML(c.color || '#5B7FFF');
      return `
        <div class="course-manager-row" data-course-id="${safeId}" style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem; padding:0.5rem; border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--bg-primary); opacity:${c.archived ? '0.68' : '1'};">
          <span class="course-tab-dot" aria-hidden="true" style="background-color:${safeColor}; flex-shrink:0;"></span>
          <input type="text" class="input course-rename-input" dir="auto" maxlength="60" value="${safeName}" data-course-id="${safeId}" aria-label="${safeName}" style="flex:1 1 160px; min-width:0; padding:6px 8px; min-height:36px;">
          <span class="folder-count" style="flex-shrink:0;">${count}</span>
          ${c.archived ? `<span class="tag" style="font-size:0.7rem; flex-shrink:0;">${window.escapeHTML(t('courses.archived_badge', 'Archived'))}</span>` : ''}
          <button type="button" class="btn btn-secondary btn-sm course-rename-save" data-course-id="${safeId}" style="flex-shrink:0;">${window.escapeHTML(t('courses.rename', 'Rename'))}</button>
          <button type="button" class="btn btn-secondary btn-sm course-archive-toggle" data-course-id="${safeId}" data-archived="${c.archived ? 'true' : 'false'}" style="flex-shrink:0;">${window.escapeHTML(c.archived ? t('courses.restore', 'Restore') : t('courses.archive', 'Archive'))}</button>
        </div>
      `;
    }).join('');
  }

  function openCoursesManager() {
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-manage-courses') : null;
    if (!modal || !window.Courses) return;
    if (!coursesManagerBound) {
      coursesManagerBound = true;
      const form = modal.querySelector('#course-create-form');
      if (form) {
        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const input = modal.querySelector('#course-new-name');
          const name = input ? input.value.trim() : '';
          if (!name) {
            if (window.App && window.App.showToast) window.App.showToast(t('courses.name_required', 'Enter a course name.'), 'error');
            return;
          }
          window.Courses.createCourse({ name });
          if (input) input.value = '';
          renderCoursesManagerList();
          render();
        });
      }
      modal.addEventListener('click', (ev) => {
        const renameBtn = ev.target.closest('.course-rename-save');
        if (renameBtn) {
          const cid = renameBtn.dataset.courseId;
          const row = renameBtn.closest('.course-manager-row');
          const input = row ? row.querySelector('.course-rename-input') : null;
          const nextName = input ? input.value.trim() : '';
          if (!nextName) {
            if (window.App && window.App.showToast) window.App.showToast(t('courses.name_required', 'Enter a course name.'), 'error');
            return;
          }
          window.Courses.renameCourse(cid, nextName);
          renderCoursesManagerList();
          render();
          return;
        }
        const archBtn = ev.target.closest('.course-archive-toggle');
        if (archBtn) {
          const cid = archBtn.dataset.courseId;
          const isArchived = archBtn.dataset.archived === 'true';
          if (isArchived && typeof window.Courses.unarchiveCourse === 'function') {
            window.Courses.unarchiveCourse(cid);
          } else if (typeof window.Courses.archiveCourse === 'function') {
            window.Courses.archiveCourse(cid);
            if (currentCourse === cid) currentCourse = null;
          }
          renderCoursesManagerList();
          render();
        }
      });
    }
    renderCoursesManagerList();
    if (window.App && typeof window.App.openModal === 'function') {
      window.App.openModal('modal-manage-courses');
    }
  }

  function setFilter(nextFilter) {
    const allowed = ['all', 'pinned', 'archived', 'bin'];
    const normalized = allowed.includes(nextFilter) ? nextFilter : 'all';
    selectFilter(normalized);
    render();
  }
  let lifecycleListenersAttached = false;
  let suppressBarFocusExpand = false;
  let isCommittingDesktop = false;
  let pointerStartedInsideKeep = false;

  const composerColors = [
    ['#FFF9C4', 'braindump.color_yellow', 'Yellow'],
    ['#B3E5FC', 'braindump.color_blue', 'Blue'],
    ['#C8E6C9', 'braindump.color_green', 'Green'],
    ['#F8BBD0', 'braindump.color_pink', 'Pink'],
    ['#E1BEE7', 'braindump.color_purple', 'Purple'],
    ['#FFE0B2', 'braindump.color_orange', 'Orange']
  ];

  const DEFAULT_FOLDER_KEYS = {
    ideas: 'folders.sug_ideas',
    work: 'folders.sug_work',
    personal: 'folders.sug_personal',
    journal: 'folders.sug_journal',
    projects: 'folders.sug_projects',
    general: 'braindump.general_folder'
  };

  function translateFolderName(name) {
    if (!name) return '';
    const key = DEFAULT_FOLDER_KEYS[String(name).trim().toLowerCase()];
    return key ? t(key, name) : name;
  }

  function updateModalFolderLabel(label, folder) {
    if (!label) return;
    const key = folder ? DEFAULT_FOLDER_KEYS[String(folder).trim().toLowerCase()] : 'braindump.general_folder';
    if (typeof key === 'string' && typeof label.setAttribute === 'function') label.setAttribute('data-i18n', key);
    else if (typeof label.removeAttribute === 'function') label.removeAttribute('data-i18n');
    label.textContent = folder ? translateFolderName(folder) : t('braindump.general_folder', 'General');
  }

  function generateItemId() {
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.generateId === 'function') {
      return window.MJStorage.generateId();
    }
    return 'item_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 9);
  }

  function itemsToPlainText(items) {
    if (!Array.isArray(items)) return '';
    return items.map(it => `${it.completed ? '[x]' : '[ ]'} ${it.text || ''}`).join('\n');
  }

  function modalConversionItems(modal, item) {
    const id = modal.dataset.id;
    return getModalChecklistItems(modal, id, !id || modal.dataset.isNew === 'true', item)
      .map((it) => ({ ...it, text: String(it.text || '').trim().slice(0, 500) }))
      .filter((it) => it.text.length > 0).slice(0, 200);
  }

  function modalConvertedNoteHtml(items) {
    return items.map((it) => `<p>${window.escapeHTML(it.text)}</p>`).join('');
  }

  function restoreModalConversionItems(modal, items) {
    // Only reuse completion and identity from unchanged lines in this editor session.
    const matches = new Map();
    items.forEach((it) => {
      if (!matches.has(it.text)) matches.set(it.text, []);
      matches.get(it.text).push(it);
    });
    return getModalNotePlainText(modal).split(/\r?\n/).map((text) => text.trim().slice(0, 500))
      .filter(Boolean).slice(0, 200).map((text) => {
        const sameText = matches.get(text);
        return sameText && sameText.length ? sameText.shift() : { id: generateItemId(), text, completed: false };
      });
  }

  function plainTextToItems(text) {
    if (!text) return [];
    let raw = String(text);
    raw = raw.replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n');
    raw = raw.replace(/<br\s*\/?>/gi, '\n');
    raw = raw.replace(/<[^>]*>?/gm, ' ');
    raw = raw.replace(/&nbsp;/gi, ' ')
             .replace(/&amp;/gi, '&')
             .replace(/&lt;/gi, '<')
             .replace(/&gt;/gi, '>')
             .replace(/&quot;/gi, '"')
             .replace(/&#39;|&apos;/gi, "'");
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const incomplete = [];
    const completed = [];
    for (let line of lines) {
      if (incomplete.length + completed.length >= 200) break;
      let isCompleted = false;
      let itemText = line;
      const checkMatch = line.match(/^(?:[-*]\s*)?\[([ xX])\]\s*(.*)$/);
      if (checkMatch) {
        isCompleted = checkMatch[1].toLowerCase() === 'x';
        itemText = checkMatch[2];
      }
      itemText = itemText.trim().slice(0, 500);
      const item = {
        id: generateItemId(),
        text: itemText,
        completed: isCompleted
      };
      if (isCompleted) {
        completed.push(item);
      } else {
        incomplete.push(item);
      }
    }
    return [...incomplete, ...completed];
  }

  function reorderOnToggle(items, itemId) {
    if (!Array.isArray(items)) return [];
    const idx = items.findIndex(it => it.id === itemId);
    if (idx === -1) return items;
    const item = { ...items[idx], completed: !items[idx].completed };
    const remaining = items.filter(it => it.id !== itemId);
    if (item.completed) {
      return [...remaining, item];
    } else {
      const firstCompletedIdx = remaining.findIndex(it => it.completed);
      if (firstCompletedIdx === -1) {
        return [...remaining, item];
      }
      return [
        ...remaining.slice(0, firstCompletedIdx),
        item,
        ...remaining.slice(firstCompletedIdx)
      ];
    }
  }

  function formatProgress(items) {
    const list = Array.isArray(items) ? items : [];
    const done = list.filter(i => i.completed).length;
    const total = list.length;
    return t('braindump.checklist_progress', '{done}/{total}', { done, total });
  }

  // Single source for Quill toolbar names so they can be translated (Arabic later).
  const QUILL_TOOLBAR_LABELS = {
    bold: 'Bold',
    italic: 'Italic',
    underline: 'Underline',
    strike: 'Strikethrough',
    background: 'Background color',
    bullet: 'Bullet list',
    clean: 'Clear formatting',
    aiAssist: 'AI assist, improve selection',
    voiceDictate: 'Voice dictation'
  };

  const QUILL_BACKGROUND_SWATCHES = Object.freeze({
    '#000000': ['black', 'Black'],
    '#e60000': ['red', 'Red'],
    '#ff9900': ['orange', 'Orange'],
    '#ffff00': ['yellow', 'Yellow'],
    '#008a00': ['green', 'Green'],
    '#0066cc': ['blue', 'Blue'],
    '#9933ff': ['purple', 'Purple'],

    '':        ['none', 'No background color'],
    '#facccc': ['very_light_red', 'Very light red'],
    '#ffebcc': ['very_light_orange', 'Very light orange'],
    '#ffffcc': ['very_light_yellow', 'Very light yellow'],
    '#cce8cc': ['very_light_green', 'Very light green'],
    '#cce0f5': ['very_light_blue', 'Very light blue'],
    '#ebd6ff': ['very_light_purple', 'Very light purple'],

    '#bbbbbb': ['light_gray', 'Light gray'],
    '#f06666': ['light_red', 'Light red'],
    '#ffc266': ['light_orange', 'Light orange'],
    '#ffff66': ['light_yellow', 'Light yellow'],
    '#66b966': ['light_green', 'Light green'],
    '#66a3e0': ['light_blue', 'Light blue'],
    '#c285ff': ['light_purple', 'Light purple'],

    '#888888': ['medium_gray', 'Medium gray'],
    '#a10000': ['dark_red', 'Dark red'],
    '#b26b00': ['dark_orange', 'Dark orange'],
    '#b2b200': ['dark_yellow', 'Dark yellow'],
    '#006100': ['dark_green', 'Dark green'],
    '#0047b2': ['dark_blue', 'Dark blue'],
    '#6b24b2': ['dark_purple', 'Dark purple'],

    '#444444': ['dark_gray', 'Dark gray'],
    '#5c0000': ['very_dark_red', 'Very dark red'],
    '#663d00': ['very_dark_orange', 'Very dark orange'],
    '#666600': ['very_dark_yellow', 'Very dark yellow'],
    '#003700': ['very_dark_green', 'Very dark green'],
    '#002966': ['very_dark_blue', 'Very dark blue'],
    '#3d1466': ['very_dark_purple', 'Very dark purple']
  });

  function bindBackgroundEscape(toolbar, quill) {
    const pickers = quill && quill.theme && quill.theme.pickers;
    if (!toolbar || !Array.isArray(pickers)) return;
    const container = toolbar.querySelector('.ql-picker.ql-background');
    if (!container) return;
    const picker = pickers.find(item => item && item.container === container);
    if (!picker || typeof picker.close !== 'function') return;
    const { label, options } = picker;
    if (!label || !options || label.parentNode !== container || options.parentNode !== container) return;

    // Capture before Quill's escape() queues a focus that can undo the next Tab.
    container.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' && e.keyCode !== 27) return;
      if (!container.classList.contains('ql-expanded')) return;
      if (e.target !== label && !(options.contains(e.target) && e.target.matches('.ql-picker-item'))) return;

      e.preventDefault();
      e.stopPropagation();
      picker.close();
      try { label.focus({ preventScroll: true }); } catch (err) { label.focus(); }
    }, true);
  }

  function polishNotesFormatIcons(toolbar) {
    const lucide = window.lucide;
    if (!lucide || typeof lucide.createElement !== 'function') return;

    const icons = [
      ['button.ql-bold', 'Bold'],
      ['button.ql-italic', 'Italic'],
      ['button.ql-underline', 'Underline'],
      ['button.ql-strike', 'Strikethrough'],
      ['button.ql-list[value="bullet"]', 'List'],
      ['button.ql-clean', 'RemoveFormatting']
    ];

    icons.forEach(([selector, name]) => {
      const icon = lucide[name];
      const button = toolbar.querySelector(selector);
      const original = button && button.querySelector('svg');
      if (!icon || !original || original.classList.contains('notes-format-icon')) return;
      const svg = lucide.createElement(icon, {
        class: 'lucide notes-format-icon',
        width: 18,
        height: 18
      });
      button.replaceChild(svg, original);
      button.classList.add('notes-format-button');
    });
  }

  function labelQuillToolbar(toolbar) {
    if (!toolbar) return;
    polishNotesFormatIcons(toolbar);
    const isAr = window.I18n && window.I18n.getLocale() === 'ar';
    const labels = (isAr && window.I18n) ? {
      bold: window.I18n.t('quill.bold'),
      italic: window.I18n.t('quill.italic'),
      underline: window.I18n.t('quill.underline'),
      strike: window.I18n.t('quill.strike'),
      background: window.I18n.t('quill.background'),
      bullet: window.I18n.t('quill.bullet'),
      clean: window.I18n.t('quill.clean'),
      aiAssist: window.I18n.t('quill.ai_assist'),
      voiceDictate: window.I18n.t('quill.voice_dictate')
    } : QUILL_TOOLBAR_LABELS;
    const named = [
      ['.ql-bold', labels.bold],
      ['.ql-italic', labels.italic],
      ['.ql-underline', labels.underline],
      ['.ql-strike', labels.strike],
      ['.ql-list[value="bullet"], .ql-list[data-value="bullet"]', labels.bullet],
      ['.ql-clean', labels.clean],
      ['.ql-ai-assist', labels.aiAssist],
      ['.ql-voice-dictate', labels.voiceDictate]
    ];
    named.forEach(([selector, label]) => {
      toolbar.querySelectorAll(selector).forEach((el) => {
        el.setAttribute('aria-label', label);
        el.setAttribute('title', label);
      });
    });
    toolbar.querySelectorAll('.ql-background > .ql-picker-label').forEach((el) => {
      el.setAttribute('aria-label', labels.background);
      el.setAttribute('title', labels.background);
    });
    toolbar.querySelectorAll(
      '.ql-background .ql-picker-options .ql-picker-item'
    ).forEach((el) => {
      const value = (el.getAttribute('data-value') || '').trim();
      const hex = value.toLowerCase();
      const swatch = Object.prototype.hasOwnProperty.call(
        QUILL_BACKGROUND_SWATCHES, hex
      ) ? QUILL_BACKGROUND_SWATCHES[hex] : null;

      const label = swatch
        ? t(`quill.background_swatch.${swatch[0]}`, swatch[1])
        : t('quill.background_swatch.unknown',
            'Background color {code}', { code: value });

      el.setAttribute('aria-label', label);
    });
    toolbar.querySelectorAll('svg').forEach((svg) => {
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
    });
  }

  let modalNewChecklistItems = [];
  let lastAddedNoteId = null;
  let isPopulatingModal = false;
  let tickedSectionCollapsed = false;
  let checklistWriteTimer = null;
  let modalGlobalListenersAttached = false;
  let openedModalSnapshot = null;

  function getDefaultNoteColor() {
    if (typeof window !== 'undefined' && window.Settings && typeof window.Settings.getNoteSetting === 'function') {
      return window.Settings.getNoteSetting('defaultColor') || '#FFF9C4';
    }
    return '#FFF9C4';
  }

  function isActionsSheetOpen() {
    if (typeof document === 'undefined') return false;
    const sheet = document.getElementById('note-actions-sheet');
    return !!(sheet && ((sheet.classList && sheet.classList.contains('open')) || (sheet.style && sheet.style.display && sheet.style.display !== 'none')));
  }

  function setActionsSheetOpen(open) {
    if (typeof document === 'undefined') return;
    if (open) setAiToolbarOpen(false);
    const sheet = document.getElementById('note-actions-sheet');
    const btn = document.getElementById('note-more-actions-btn');
    if (sheet) {
      if (sheet.style) sheet.style.display = open ? 'flex' : 'none';
      if (sheet.classList) sheet.classList.toggle('open', !!open);
    }
    if (btn && typeof btn.setAttribute === 'function') {
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  }

  function isAiToolbarOpen() {
    if (typeof document === 'undefined') return false;
    const toolbar = document.getElementById('view-braindump-ai-toolbar');
    if (!toolbar) return false;
    if (toolbar.classList && typeof toolbar.classList.contains === 'function') {
      return toolbar.classList.contains('open');
    }
    return !!(toolbar.style && toolbar.style.display && toolbar.style.display !== 'none');
  }

  function setAiToolbarOpen(open) {
    if (typeof document === 'undefined') return;
    const toolbar = document.getElementById('view-braindump-ai-toolbar');
    const toggleBtn = document.getElementById('note-ai-toggle-btn');
    const modal = document.getElementById('modal-view-braindump');
    const isChecklist = !!(modal && modal.dataset && modal.dataset.type === 'checklist');
    const shouldOpen = !!open && !isChecklist;
    if (toolbar) {
      if ('hidden' in toolbar) toolbar.hidden = !shouldOpen;
      if (toolbar.style) toolbar.style.display = shouldOpen ? 'flex' : 'none';
      if (toolbar.classList && typeof toolbar.classList.toggle === 'function') {
        toolbar.classList.toggle('open', shouldOpen);
      }
    }
    if (toggleBtn && typeof toggleBtn.setAttribute === 'function') {
      toggleBtn.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
    }
  }

  function syncAiControlForType(isChecklist) {
    if (typeof document === 'undefined') return;
    const toggleBtn = document.getElementById('note-ai-toggle-btn');
    if (toggleBtn) {
      if ('hidden' in toggleBtn) toggleBtn.hidden = !!isChecklist;
      if (toggleBtn.style) toggleBtn.style.display = isChecklist ? 'none' : '';
    }
    // Keep AI actions collapsed under the secondary trigger on open and type switches.
    setAiToolbarOpen(false);
  }

  let noteStatusRevision = 0;
  function syncNoteSaveStatus(modal, state) {
    noteStatusRevision++;
    if (typeof document === 'undefined') return;
    const statusEl = document.getElementById('note-save-status');
    const discardBtn = document.getElementById('modal-discard-braindump');
    const targetModal = modal || document.getElementById('modal-view-braindump');
    const isDirty = state === 'dirty' || (!state && !!(targetModal && targetModal.dataset && targetModal.dataset.dirty === 'true'));
    if (statusEl) {
      if (state === 'saved') {
        statusEl.textContent = t('braindump.saved', 'Saved');
        if (statusEl.dataset) statusEl.dataset.state = 'saved';
      } else if (isDirty) {
        statusEl.textContent = t('braindump.unsaved_back_saves', 'Changes save on Back');
        if (statusEl.dataset) statusEl.dataset.state = 'dirty';
      } else {
        statusEl.textContent = '';
        if (statusEl.dataset) statusEl.dataset.state = 'clean';
      }
    }
    if (discardBtn) {
      const isNew = !targetModal || !targetModal.dataset || targetModal.dataset.isNew === 'true' || !targetModal.dataset.id;
      const canDiscard = isDirty || isNew;
      if ('hidden' in discardBtn) discardBtn.hidden = !canDiscard;
      if (discardBtn.style) discardBtn.style.display = canDiscard ? '' : 'none';
    }
  }

  function markModalDirty(modal) {
    if (!modal || !modal.dataset) return;
    modal.dataset.dirty = 'true';
    syncNoteSaveStatus(modal, 'dirty');
  }

  function syncEditorWritingPrompt(modal) {
    const prompt = t('braindump.start_writing', 'Start writing...');
    const targetModal = modal || (typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null);
    if (window.modalQuillInstance && window.modalQuillInstance.root) {
      const root = window.modalQuillInstance.root;
      if (typeof root.setAttribute === 'function') {
        root.setAttribute('data-placeholder', prompt);
      } else if (root.dataset) {
        root.dataset.placeholder = prompt;
      }
    }
    if (typeof document !== 'undefined') {
      const editorEl = (targetModal && typeof targetModal.querySelector === 'function')
        ? targetModal.querySelector('#view-braindump-editor')
        : document.getElementById('view-braindump-editor');
      const qlEditor = (editorEl && typeof editorEl.querySelector === 'function')
        ? editorEl.querySelector('.ql-editor')
        : null;
      if (qlEditor) {
        if (typeof qlEditor.setAttribute === 'function') {
          qlEditor.setAttribute('data-placeholder', prompt);
        } else if (qlEditor.dataset) {
          qlEditor.dataset.placeholder = prompt;
        }
      }
      if (editorEl && typeof editorEl.setAttribute === 'function' && !qlEditor) {
        editorEl.setAttribute('data-placeholder', prompt);
      }
    }
  }

  function captureModalSnapshot(item, isNew) {
    cancelChecklistWriteTimer();
    openedModalSnapshot = {
      isNew, id: item && item.id,
      expected: editorRevision(item), undo: {},
      base: item && JSON.parse(JSON.stringify(item)),
      draftItems: item && item.type === 'checklist' ? (item.items || []).map(it => ({ ...it })) : null
    };
  }

  function editorRevision(item) {
    if (!item || item.binnedAt || item.deletedAt || item.trashedAt || item.deleted || item.trashed) return null;
    return JSON.stringify([item.id, item.createdAt, item.updatedAt, item.type, item.items, item.text, item.keepAsNote]);
  }

  // Checklist writes and conversions are live. Never adopt a foreign revision.
  function writeEditorFields(id, patch, permanent = false) {
    const session = openedModalSnapshot;
    const current = window.MJStorage.getItem('mj_braindump', id);
    if (!current) return false;
    if (!session) return !!window.MJStorage.updateItem('mj_braindump', id, patch);
    if (session.id !== id || !session.expected || session.expected !== editorRevision(current)) return false;
    if (!permanent) {
      for (const key of Object.keys(patch)) {
        if (!(key in session.undo)) {
          const value = current[key];
          session.undo[key] = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
        }
      }
    }
    let saved;
    try {
      saved = window.MJStorage.updateItem('mj_braindump', id, patch);
    } catch (err) {
      return saveError(document.getElementById('modal-view-braindump'));
    }
    if (!saved) return saveError(document.getElementById('modal-view-braindump'));
    session.expected = editorRevision(saved);
    Object.assign(session.base, patch);
    if (patch.items && session.display) {
      session.display.items = JSON.stringify(patch.items.filter(it => (it.text || '').trim()));
    }
    return !!saved;
  }

  function requestDiscard(modal) {
    const dialog = document.getElementById('modal-note-discard');
    if (!modal.classList.contains('active') || !dialog || dialog.classList.contains('active')) return;
    if (modal.dataset.dirty !== 'true') {
      window.App.closeModal(modal.id);
      return;
    }
    setActionsSheetOpen(false);
    setAiToolbarOpen(false);
    const trigger = document.getElementById('note-more-actions-btn');
    if (trigger) trigger.focus();
    const session = openedModalSnapshot;
    const ready = Date.now() + 400;
    document.getElementById('confirm-note-discard').onclick = event => {
      if (!dialog.classList.contains('active') || (event.detail && Date.now() < ready)) return;
      window.App.closeModal(dialog.id);
      if (session && session === openedModalSnapshot && modal.classList.contains('active')) discardCurrentModal();
    };
    window.App.openModal(dialog.id);
  }

  function discardCurrentModal() {
    cancelChecklistWriteTimer();
    setActionsSheetOpen(false);
    setAiToolbarOpen(false);
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    if (!modal) return false;

    const snap = openedModalSnapshot;
    const isNew = snap ? !!snap.isNew : (!modal.dataset || modal.dataset.isNew === 'true' || !modal.dataset.id);
    const currentId = modal.dataset ? (modal.dataset.id || '') : '';

    let discarded = isNew && !currentId;

    if (isNew) {
      const titleInput = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-title') : null;
      if (titleInput) titleInput.value = '';
      isPopulatingModal = true;
      try {
        if (window.modalQuillInstance) {
          if (typeof window.modalQuillInstance.setText === 'function') {
            window.modalQuillInstance.setText('', 'silent');
          } else if (window.modalQuillInstance.root) {
            window.modalQuillInstance.root.innerHTML = '';
          }
          if (typeof window.modalQuillInstance.update === 'function') {
            window.modalQuillInstance.update('silent');
          }
          if (window.modalQuillInstance.history && typeof window.modalQuillInstance.history.clear === 'function') {
            window.modalQuillInstance.history.clear();
          }
        } else if (typeof document !== 'undefined') {
          const editor = document.getElementById('view-braindump-editor');
          if (editor) editor.innerHTML = '';
        }
      } finally {
        isPopulatingModal = false;
      }
      modalNewChecklistItems = [];
      if (modal.dataset) {
        modal.dataset.id = '';
        modal.dataset.isNew = 'true';
        modal.dataset.dirty = '';
        modal.dataset.type = 'note';
      }
    } else {
      modal.dataset.dirty = '';
      const revision = editorRevision(currentId && window.MJStorage.getItem('mj_braindump', currentId));
      if (snap && snap.id === currentId && snap.expected && revision === snap.expected) {
        discarded = !Object.keys(snap.undo).length ||
          !!window.MJStorage.updateItem('mj_braindump', currentId, snap.undo);
      }
    }

    try { if (typeof localStorage !== 'undefined' && localStorage) localStorage.removeItem('mj_note_draft'); } catch (e) {}
    syncNoteSaveStatus(modal, 'clean');
    if (container) render();
    if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
      window.Dashboard.render();
    }
    if (typeof window !== 'undefined' && window.App && typeof window.App.closeModal === 'function') {
      window.App.closeModal('modal-view-braindump');
    } else if (modal.classList) {
      modal.classList.remove('active');
    }
    if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
      let message = t('braindump.changes_discarded', 'Changes discarded');
      if (!discarded) {
        message = currentId && editorRevision(window.MJStorage.getItem('mj_braindump', currentId))
          ? t('braindump.saved_version_kept', 'Saved version kept')
          : t('braindump.note_unavailable', 'Note no longer available');
      }
      window.App.showToast(message, 'info');
    }
    return true;
  }

  const CARD_MENU_LAYER = 'note-card-menu';
  let cardMenuDocClick = null;
  let cardMenuDocKey = null;
  let cardMenuSkipRestoreFocus = false;
  let cardMenuScrollClose = null;
  let cardMenuViewportClose = null;
  let editorCard = null;
  let containerClickHandler = null;

  function cardIdFromTarget(target) {
    if (!target || typeof target.closest !== 'function') return '';
    const card = target.closest('.braindump-card');
    if (card && card.dataset) return card.dataset.id;
    const menu = target.closest('.card-actions-menu');
    return menu && menu.dataset ? (menu.dataset.cardId || '') : '';
  }

  function findOpenCardMenu() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
    return document.querySelector('.card-actions-menu:not([hidden])');
  }

  function resetCardMenuPosition(menu) {
    if (!menu || !menu.style) return;
    menu.style.position = '';
    menu.style.top = '';
    menu.style.left = '';
    menu.style.right = '';
    menu.style.bottom = '';
    menu.style.zIndex = '';
    menu.style.maxHeight = '';
    menu.style.overflowY = '';
  }

  function restoreCardMenuHome(menu) {
    if (!menu || !menu._mjHome) return;
    const home = menu._mjHome;
    delete menu._mjHome;
    if (menu.removeAttribute) menu.removeAttribute('dir');
    if (home.parent && typeof home.parent.insertBefore === 'function') {
      const ref = home.next && home.next.parentNode === home.parent ? home.next : null;
      home.parent.insertBefore(menu, ref);
    } else if (menu.parentNode && typeof menu.parentNode.removeChild === 'function') {
      menu.parentNode.removeChild(menu);
    }
  }

  function restoreCardAnimation(card) {
    if (!card || !Object.prototype.hasOwnProperty.call(card, '_mjAnim')) return;
    if (card.style) {
      card.style.animation = card._mjAnim.animation;
      card.style.transform = card._mjAnim.transform;
    }
    delete card._mjAnim;
  }

  function restoreCardMenuTransitionNames() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    document.querySelectorAll('.braindump-card').forEach((card) => {
      if (!card || !Object.prototype.hasOwnProperty.call(card, '_mjVt')) return;
      if (card.style) card.style.viewTransitionName = card._mjVt;
      delete card._mjVt;
    });
  }

  function closeCardMenuDOM(options) {
    if (typeof document === 'undefined') return;
    const skipRestoreFocus = cardMenuSkipRestoreFocus || !!(options && options.restoreFocus === false);
    cardMenuSkipRestoreFocus = false;
    const menu = findOpenCardMenu();
    const btn = menu && menu._mjBtn
      ? menu._mjBtn
      : (menu && menu.parentElement && typeof menu.parentElement.querySelector === 'function'
        ? menu.parentElement.querySelector('.card-more-btn')
        : null);
    const restoreFocus = !skipRestoreFocus && !!(btn && menu && typeof menu.contains === 'function' && document.activeElement && menu.contains(document.activeElement));
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.card-actions-menu').forEach((el) => {
        el.hidden = true;
        if (el.classList) el.classList.remove('open-up');
        resetCardMenuPosition(el);
        restoreCardMenuHome(el);
        delete el._mjBtn;
      });
      document.querySelectorAll('.braindump-card').forEach(restoreCardAnimation);
      document.querySelectorAll('.card-more-btn').forEach((el) => {
        if (el.setAttribute) el.setAttribute('aria-expanded', 'false');
      });
    }
    restoreCardMenuTransitionNames();
    if (cardMenuScrollClose) {
      document.removeEventListener('scroll', cardMenuScrollClose, true);
      cardMenuScrollClose = null;
    }
    if (cardMenuViewportClose) {
      const vv = typeof window !== 'undefined' ? window.visualViewport : null;
      if (vv && typeof vv.removeEventListener === 'function') {
        vv.removeEventListener('scroll', cardMenuViewportClose);
        vv.removeEventListener('resize', cardMenuViewportClose);
      }
      cardMenuViewportClose = null;
    }
    if (cardMenuDocClick) {
      document.removeEventListener('click', cardMenuDocClick);
      cardMenuDocClick = null;
    }
    if (cardMenuDocKey) {
      document.removeEventListener('keydown', cardMenuDocKey, true);
      cardMenuDocKey = null;
    }
    if (restoreFocus && typeof btn.focus === 'function') btn.focus();
  }

  function closeCardMenu(options) {
    if (options && options.restoreFocus === false) {
      cardMenuSkipRestoreFocus = true;
    }
    try {
      if (typeof window !== 'undefined' && window.App && typeof window.App.closeLayer === 'function') {
        const closed = window.App.closeLayer(CARD_MENU_LAYER, options || {});
        if (!closed) closeCardMenuDOM(options);
        return;
      }
      closeCardMenuDOM(options);
    } finally {
      cardMenuSkipRestoreFocus = false;
    }
  }

  const CARD_MENU_GAP = 4;
  const CARD_MENU_SIDE_MARGIN = 8;

  // Pure placement math. The menu stays right-aligned to the button in both
  // text directions because the dots live on the physical right.
  function computeCardMenuPosition(opts) {
    const o = opts || {};
    const btnRect = o.btnRect || { top: 0, bottom: 0, left: 0, right: 0 };
    const width = o.menuWidth || 200;
    const height = o.menuHeight || 196;
    const viewW = o.viewW || 0;
    const viewH = o.viewH || 0;
    const side = typeof o.sideMargin === 'number' ? o.sideMargin : CARD_MENU_SIDE_MARGIN;
    const topSafe = typeof o.topSafe === 'number' ? o.topSafe : side;
    const bottomSafe = typeof o.bottomSafe === 'number' ? o.bottomSafe : (viewH - side);
    const belowTop = btnRect.bottom + CARD_MENU_GAP;
    const spaceBelow = bottomSafe - belowTop;
    const spaceAbove = (btnRect.top - CARD_MENU_GAP) - topSafe;
    const band = Math.max(0, bottomSafe - topSafe);
    let top;
    let openUp = false;
    let maxHeight = null;
    if (height <= spaceBelow) {
      top = belowTop;
    } else if (height <= spaceAbove) {
      openUp = true;
      top = btnRect.top - CARD_MENU_GAP - height;
    } else {
      const effective = Math.min(height, band);
      openUp = spaceAbove > spaceBelow;
      const preferred = openUp ? (btnRect.top - CARD_MENU_GAP - effective) : belowTop;
      top = Math.min(Math.max(preferred, topSafe), bottomSafe - effective);
      if (height > band) maxHeight = band;
    }
    let left = btnRect.right - width;
    if (viewW) {
      if (left + width > viewW - side) left = viewW - side - width;
      if (left < side) left = side;
    }
    return { top, left, openUp, maxHeight };
  }

  function readCardMenuSafeArea(viewH) {
    let topSafe = CARD_MENU_SIDE_MARGIN;
    let bottomSafe = viewH - CARD_MENU_SIDE_MARGIN;
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') {
      return { topSafe, bottomSafe };
    }
    const rectOf = (sel) => {
      const el = document.querySelector(sel);
      if (!el || typeof el.getBoundingClientRect !== 'function') return null;
      const r = el.getBoundingClientRect();
      if (!r || !(r.width > 0) || !(r.height > 0)) return null;
      return r;
    };
    const header = rectOf('.mobile-header');
    if (header) topSafe = Math.max(topSafe, header.bottom + CARD_MENU_SIDE_MARGIN);
    const filter = rectOf('#section-braindump .filter-bar') || rectOf('.section.active .filter-bar');
    if (filter && filter.bottom > 0 && filter.top < viewH / 2) {
      topSafe = Math.max(topSafe, filter.bottom + CARD_MENU_SIDE_MARGIN);
    }
    const tabBar = rectOf('.mobile-tab-bar');
    if (tabBar && tabBar.top < viewH) bottomSafe = Math.min(bottomSafe, tabBar.top - CARD_MENU_SIDE_MARGIN);
    const fab = rectOf('.mobile-fab');
    if (fab && fab.top < viewH) bottomSafe = Math.min(bottomSafe, fab.top - CARD_MENU_SIDE_MARGIN);
    return { topSafe, bottomSafe };
  }

  function positionCardMenu(menu, btn) {
    if (!menu || !btn || typeof btn.getBoundingClientRect !== 'function' || typeof menu.getBoundingClientRect !== 'function') return;
    const card = typeof btn.closest === 'function' ? btn.closest('.braindump-card') : null;
    if (card && card.style && !Object.prototype.hasOwnProperty.call(card, '_mjVt')) {
      card._mjVt = card.style.viewTransitionName || '';
      card.style.viewTransitionName = 'none';
    }
    // A transform or running animation on the card (new notes use
    // item-new-appear) would become the containing block for fixed children.
    if (card && card.style && !Object.prototype.hasOwnProperty.call(card, '_mjAnim')) {
      card._mjAnim = { animation: card.style.animation || '', transform: card.style.transform || '' };
      card.style.animation = 'none';
      card.style.transform = 'none';
    }
    // Portal to the body so the card stacking context cannot trap the menu
    // under the header, tab bar or FAB.
    if (typeof document !== 'undefined' && document.body && menu.parentNode && menu.parentNode !== document.body) {
      menu._mjHome = { parent: menu.parentNode, next: menu.nextSibling };
      if (menu.dataset && card && card.dataset) menu.dataset.cardId = card.dataset.id;
      document.body.appendChild(menu);
      if (!menu._mjForward && typeof menu.addEventListener === 'function') {
        menu._mjForward = true;
        menu.addEventListener('click', function(e) {
          if (containerClickHandler && container) containerClickHandler.call(container, e);
        });
      }
    }
    menu._mjBtn = btn;
    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    const dir = docEl && docEl.getAttribute ? (docEl.getAttribute('dir') || 'ltr') : 'ltr';
    if (menu.setAttribute) menu.setAttribute('dir', dir);
    if (menu.style) {
      menu.style.position = 'fixed';
      menu.style.top = '0px';
      menu.style.left = '0px';
      menu.style.right = 'auto';
      menu.style.bottom = 'auto';
      menu.style.maxHeight = '';
      menu.style.overflowY = '';
      menu.style.zIndex = '120';
    }
    let btnRect = btn.getBoundingClientRect();
    if ((!btnRect || (btnRect.width === 0 && btnRect.height === 0)) && card && typeof card.getBoundingClientRect === 'function') {
      btnRect = card.getBoundingClientRect();
    }
    const menuRect = menu.getBoundingClientRect();
    const width = menuRect.width || menu.offsetWidth || 200;
    const height = menuRect.height || menu.offsetHeight || 196;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const viewW = (typeof window !== 'undefined' && window.innerWidth) || 0;
    const viewH = (vv && vv.height) || (typeof window !== 'undefined' && window.innerHeight) || 0;
    const safe = readCardMenuSafeArea(viewH);
    const pos = computeCardMenuPosition({
      btnRect, menuWidth: width, menuHeight: height, viewW, viewH,
      topSafe: safe.topSafe, bottomSafe: safe.bottomSafe, sideMargin: CARD_MENU_SIDE_MARGIN
    });
    if (menu.style) {
      menu.style.top = pos.top + 'px';
      menu.style.left = pos.left + 'px';
      if (pos.maxHeight) {
        menu.style.maxHeight = pos.maxHeight + 'px';
        menu.style.overflowY = 'auto';
      }
    }
    if (menu.classList) menu.classList.toggle('open-up', pos.openUp);
  }

  function getVisibleFocusableElements(root, anchorBtn) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const selector = [
      'a[href]',
      'button:not([disabled])',
      'textarea:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      '[tabindex]:not([tabindex="-1"])'
    ].join(', ');
    return Array.from(root.querySelectorAll(selector)).filter((el) => {
      if (!el || el.disabled) return false;
      if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') return false;
      if (typeof el.tabIndex === 'number' && el.tabIndex < 0) return false;
      if (typeof el.closest === 'function' && el.closest('.card-actions-menu')) return false;
      const hasClientRects = typeof el.getClientRects === 'function';
      if (hasClientRects && el.getClientRects().length === 0) return false;
      let node = el;
      while (node && node !== document.body && node !== document.documentElement) {
        if (node.hidden || (typeof node.hasAttribute === 'function' && (node.hasAttribute('hidden') || node.hasAttribute('inert')))) {
          return false;
        }
        if (node.inert === true) return false;
        if (typeof node.getAttribute === 'function' && node.getAttribute('aria-hidden') === 'true') {
          return false;
        }
        if (node.classList && node.classList.contains('section') && !node.classList.contains('active')) {
          return false;
        }
        const allowFakeMainContent = !hasClientRects && node.id === 'main-content' && anchorBtn && typeof node.contains === 'function' && node.contains(anchorBtn);
        if (!allowFakeMainContent) {
          if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
            const style = window.getComputedStyle(node);
            if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
          } else if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) {
            return false;
          }
        }
        node = node.parentElement;
      }
      return true;
    });
  }

  function openCardMenu(btn) {
    if (!btn || typeof document === 'undefined') return;
    const actions = typeof btn.closest === 'function' ? btn.closest('.braindump-card-actions') : null;
    const menu = actions && typeof actions.querySelector === 'function' ? actions.querySelector('.card-actions-menu') : null;
    if (!menu) return;
    if (btn.getAttribute && btn.getAttribute('aria-expanded') === 'true') {
      closeCardMenu();
      return;
    }
    closeCardMenuDOM();
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    positionCardMenu(menu, btn);
    if (typeof window !== 'undefined' && window.App && typeof window.App.openLayer === 'function') {
      window.App.openLayer(CARD_MENU_LAYER, closeCardMenuDOM);
    }
    const items = typeof menu.querySelectorAll === 'function' ? menu.querySelectorAll('[role="menuitem"]') : [];
    const first = items && items[0];
    if (first && typeof first.focus === 'function') {
      setTimeout(() => {
        if (!menu.hidden) first.focus();
      }, 0);
    }

    cardMenuScrollClose = (e) => {
      const target = e && e.target;
      if (target && typeof menu.contains === 'function' && target !== document && menu.contains(target)) return;
      closeCardMenu({ restoreFocus: false });
    };
    document.addEventListener('scroll', cardMenuScrollClose, true);
    const vvp = typeof window !== 'undefined' ? window.visualViewport : null;
    if (vvp && typeof vvp.addEventListener === 'function') {
      cardMenuViewportClose = () => closeCardMenu({ restoreFocus: false });
      vvp.addEventListener('scroll', cardMenuViewportClose);
      vvp.addEventListener('resize', cardMenuViewportClose);
    }

    if (cardMenuDocClick) document.removeEventListener('click', cardMenuDocClick);
    cardMenuDocClick = (e) => {
      const target = e && e.target;
      if (!target) return;
      if (typeof menu.contains === 'function' && menu.contains(target)) return;
      if (typeof btn.contains === 'function' && btn.contains(target)) return;
      closeCardMenu();
    };
    setTimeout(() => {
      if (menu.hidden || typeof document === 'undefined') return;
      document.addEventListener('click', cardMenuDocClick);
    }, 0);

    if (cardMenuDocKey) document.removeEventListener('keydown', cardMenuDocKey, true);
    cardMenuDocKey = (e) => {
      if (!e || menu.hidden) return;
      const list = Array.from(menu.querySelectorAll('[role="menuitem"]'));
      if (!list.length) return;
      const active = document.activeElement;
      const inMenu = (typeof menu.contains === 'function' && menu.contains(active)) || active === btn;
      if (!inMenu && e.key !== 'Escape' && e.key !== 'Tab') return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        if (e.preventDefault) e.preventDefault();
        const idx = list.indexOf(active);
        let next = 0;
        if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = list.length - 1;
        else if (e.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % list.length;
        else next = idx < 0 ? list.length - 1 : (idx - 1 + list.length) % list.length;
        if (list[next] && typeof list[next].focus === 'function') list[next].focus();
        return;
      }
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (e.preventDefault) e.preventDefault();
        if (e.stopPropagation) e.stopPropagation();
        closeCardMenu();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = getVisibleFocusableElements(document, btn);
        const btnIdx = focusables.indexOf(btn);
        const target = btnIdx !== -1
          ? (e.shiftKey ? focusables[btnIdx - 1] : focusables[btnIdx + 1])
          : null;
        if (e.preventDefault) e.preventDefault();
        closeCardMenu({ restoreFocus: false });
        if (target && typeof target.focus === 'function') {
          target.focus();
        } else {
          const currentActive = typeof document !== 'undefined' ? document.activeElement : null;
          if (currentActive && currentActive !== document.body && typeof currentActive.blur === 'function') {
            currentActive.blur();
          } else if (active && active !== document.body && typeof active.blur === 'function') {
            active.blur();
          }
        }
      }
    };
    document.addEventListener('keydown', cardMenuDocKey, true);
  }

  function handoffCardMenuToModal(modalId) {
    const hasMenuLayer = typeof window !== 'undefined' && window.App && typeof window.App.hasLayer === 'function' && window.App.hasLayer(CARD_MENU_LAYER);
    if (hasMenuLayer && typeof window.App.replaceLayer === 'function') {
      window.App.replaceLayer(CARD_MENU_LAYER, modalId, function() {
        if (modalId === 'modal-view-braindump') {
          try {
            if (typeof window !== 'undefined' && window.BrainDump && typeof window.BrainDump.onModalClosed === 'function') {
              window.BrainDump.onModalClosed();
            } else {
              onModalClosed();
            }
          } catch (e) {}
        }
        const modal = typeof document !== 'undefined' ? document.getElementById(modalId) : null;
        if (!modal) return;
        if (modal.classList) modal.classList.remove('active');
        if (modal.setAttribute) modal.setAttribute('aria-hidden', 'true');
      });
      return;
    }
    closeCardMenu({ consumeOnly: true });
  }

  function applyModalColor(modal, color) {
    if (!modal) return;
    const resolved = color || getDefaultNoteColor();
    if (modal.dataset) modal.dataset.color = resolved;

    const dot = typeof document !== 'undefined' ? document.getElementById('view-braindump-color-dot') : null;
    if (dot && dot.style) {
      dot.style.backgroundColor = resolved;
    }

    const picker = typeof document !== 'undefined' ? document.getElementById('note-color-picker') : null;
    if (picker && typeof picker.querySelectorAll === 'function') {
      picker.querySelectorAll('.color-dot').forEach((btn) => {
        const btnColor = btn.dataset ? btn.dataset.color : '';
        const isSelected = Boolean(btnColor && btnColor.toUpperCase() === resolved.toUpperCase());
        if (typeof btn.setAttribute === 'function') {
          btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
        }
        if (btn.classList) {
          btn.classList.toggle('selected', isSelected);
        }
      });
    }

    const modalContent = typeof modal.querySelector === 'function' ? modal.querySelector('.modal-content') : null;
    if (modalContent && modalContent.style) {
      const isDark = typeof document !== 'undefined' && (
        (document.body && document.body.dataset && document.body.dataset.theme === 'dark') ||
        (document.documentElement && document.documentElement.dataset && document.documentElement.dataset.theme === 'dark')
      );
      const isMobile = typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768;
      modalContent.style.borderLeft = 'none';
      if (isDark || isMobile) {
        modalContent.style.backgroundColor = 'var(--bg-secondary)';
        modalContent.style.color = 'var(--text-primary)';
      } else {
        modalContent.style.backgroundColor = resolved;
        modalContent.style.color = '#1a1a1a';
      }
    }
  }

  function updateConvertTypeButton(isChecklist) {
    if (typeof document === 'undefined') return;
    const convertBtn = document.getElementById('modal-convert-type-btn');
    const convertLabel = document.getElementById('modal-convert-type-label');
    if (!convertBtn || !convertLabel) return;

    const i18nKey = isChecklist ? 'braindump.convert_to_note' : 'braindump.convert_to_checklist';
    const labelText = t(i18nKey);
    const iconName = isChecklist ? 'file-text' : 'check-square';

    convertLabel.textContent = labelText;
    if (typeof convertLabel.setAttribute === 'function') {
      convertLabel.setAttribute('data-i18n', i18nKey);
    }
    if (typeof convertBtn.setAttribute === 'function') {
      convertBtn.setAttribute('title', labelText);
    }

    if (typeof convertBtn.querySelector === 'function') {
      const existingIcon = convertBtn.querySelector('i, svg');
      if (existingIcon) {
        if (existingIcon.tagName && existingIcon.tagName.toLowerCase() === 'svg' && typeof document.createElement === 'function' && existingIcon.parentNode) {
          const freshIcon = document.createElement('i');
          freshIcon.setAttribute('data-lucide', iconName);
          existingIcon.parentNode.replaceChild(freshIcon, existingIcon);
        } else if (typeof existingIcon.setAttribute === 'function') {
          existingIcon.setAttribute('data-lucide', iconName);
        }
      }
    }

    if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons({ root: convertBtn });
    }
  }

  function getModalNotePlainText(modal) {
    if (!modal) return '';
    if (typeof window !== 'undefined' && window.modalQuillInstance) {
      if (typeof window.modalQuillInstance.getText === 'function') {
        return String(window.modalQuillInstance.getText() || '').trim();
      }
      if (window.modalQuillInstance.root) {
        return String(window.modalQuillInstance.root.innerText || window.modalQuillInstance.root.textContent || '').trim();
      }
    }
    const editor = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-editor') : null;
    if (editor) {
      return String(editor.innerText || editor.textContent || '').trim();
    }
    return '';
  }

  function getModalNoteHtml(modal) {
    if (!modal) return '';
    if (typeof window !== 'undefined' && window.modalQuillInstance && window.modalQuillInstance.root) {
      return window.modalQuillInstance.root.innerHTML || '';
    }
    const editor = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-editor') : null;
    if (editor) {
      return editor.innerHTML || '';
    }
    return '';
  }

  function getModalChecklistItems(modal, id, isNew, currentItem) {
    const session = openedModalSnapshot;
    if (!isNew && session && session.id === id && session.draftItems) {
      currentItem = { items: session.draftItems };
    }
    let items = isNew
      ? modalNewChecklistItems.map(it => ({ ...it }))
      : (currentItem && Array.isArray(currentItem.items) ? currentItem.items.map(it => ({ ...it })) : []);
    if (!isNew && items.length === 0 && currentItem && currentItem.text && /\[([ xX])\]/.test(currentItem.text)) {
      items = plainTextToItems(currentItem.text);
    }
    const itemInputs = (modal && typeof modal.querySelectorAll === 'function')
      ? modal.querySelectorAll('.checklist-item-input')
      : [];
    if (itemInputs && itemInputs.length > 0) {
      itemInputs.forEach((input) => {
        const itemId = input.dataset ? input.dataset.itemId : null;
        const target = items.find(it => it.id === itemId);
        if (target) {
          target.text = (input.value || '').trim().slice(0, 500);
        }
      });
    }
    return items;
  }

  function asNodeList(nodes) {
    if (!nodes) return [];
    if (typeof nodes.length === 'number') {
      const list = [];
      for (let i = 0; i < nodes.length; i++) list.push(nodes[i]);
      return list;
    }
    return [];
  }

  function cancelChecklistWriteTimer() {
    if (checklistWriteTimer) {
      clearTimeout(checklistWriteTimer);
      checklistWriteTimer = null;
    }
  }

  function checklistTextsFromDom(modal) {
    const map = new Map();
    if (!modal || typeof modal.querySelectorAll !== 'function') return map;
    asNodeList(modal.querySelectorAll('.checklist-item-input')).forEach((input) => {
      const itemId = input.dataset ? input.dataset.itemId : null;
      if (!itemId) return;
      map.set(itemId, String(input.value || '').slice(0, 500));
    });
    return map;
  }

  function modalChecklistState(modal) {
    const id = modal && modal.dataset ? (modal.dataset.id || '') : '';
    const isNew = !modal || !modal.dataset || modal.dataset.isNew === 'true' || !id;
    const currentItem = (!isNew && window.MJStorage && typeof window.MJStorage.getItem === 'function')
      ? window.MJStorage.getItem('mj_braindump', id)
      : null;
    const items = getModalChecklistItems(modal, id, isNew, currentItem).map((it) => ({
      id: it.id,
      text: it.text || '',
      completed: !!it.completed
    }));
    return { id: id, isNew: isNew, currentItem: currentItem, items: items };
  }

  function refreshOpenChecklistSurfaces() {
    if (typeof document === 'undefined') return;
    const notes = document.getElementById('section-braindump');
    if (notes && notes.classList && notes.classList.contains('active')) render();
    const dash = document.getElementById('section-dashboard');
    if (dash && dash.classList && dash.classList.contains('active') && window.Dashboard && typeof window.Dashboard.render === 'function') {
      window.Dashboard.render();
    }
  }

  function moveChecklistItemStep(modal, itemId, delta, focusWhich, selection) {
    const state = modalChecklistState(modal);
    const idx = state.items.findIndex((it) => it.id === itemId);
    if (idx < 0) return;
    const completed = !!state.items[idx].completed;
    const target = idx + delta;
    const canMove = target >= 0 && target < state.items.length && !!state.items[target].completed === completed;
    if (!canMove) return;
    const next = state.items.map((it) => ({ ...it }));
    const swap = next[target];
    next[target] = next[idx];
    next[idx] = swap;
    if (modal.dataset) modal.dataset.dirty = 'true';
    commitModalChecklist(modal, next, { immediate: true });
    renderModalChecklist(state.isNew ? '' : state.id, { itemId: itemId, which: focusWhich === 'handle' ? 'handle' : 'input', selection: selection });
  }

  function insertChecklistLines(modal, itemId, lines) {
    const state = modalChecklistState(modal);
    const idx = state.items.findIndex((it) => it.id === itemId);
    if (idx < 0) return;
    const next = state.items.map((it) => ({ ...it }));
    next[idx].text = lines[0];
    const room = 200 - next.length;
    const extras = lines.slice(1);
    const accepted = extras.slice(0, Math.max(0, room));
    if (extras.length > accepted.length && window.App && window.App.showToast) {
      window.App.showToast(t('braindump.max_items_reached'), 'warning');
    }
    const created = accepted.map((text) => ({
      id: generateItemId(),
      text: text,
      completed: !!next[idx].completed
    }));
    if (modal && typeof modal.querySelectorAll === 'function') {
      asNodeList(modal.querySelectorAll('.checklist-item-input')).forEach((input) => {
        if (input.dataset && input.dataset.itemId === itemId) input.value = lines[0];
      });
    }
    next.splice(idx + 1, 0, ...created);
    if (modal.dataset) modal.dataset.dirty = 'true';
    commitModalChecklist(modal, next, { immediate: true });
    const focusId = created.length ? created[created.length - 1].id : itemId;
    renderModalChecklist(state.isNew ? '' : state.id, { itemId: focusId, which: 'input', caret: 0, revealCreatedInput: created.length > 0 });
  }

  function shareOpenNote() {
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    if (!modal || !window.Share || typeof window.Share.openCardModal !== 'function') return;
    const state = modalChecklistState(modal);
    const titleEl = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-title') : null;
    const title = titleEl ? String(titleEl.value || '').trim() : ((state.currentItem && state.currentItem.title) || '');
    const dateEl = typeof document !== 'undefined' ? document.getElementById('view-braindump-date') : null;
    const date = dateEl ? dateEl.textContent : '';
    const isChecklist = (modal.dataset && modal.dataset.type === 'checklist') || (state.currentItem && state.currentItem.type === 'checklist');
    if (isChecklist) {
      const nonempty = state.items.some((it) => it.text && it.text.trim());
      if (!nonempty && !title) {
        if (window.App && window.App.showToast) window.App.showToast(t('braindump.note_empty', 'Note cannot be empty'), 'error');
        return;
      }
      window.Share.openCardModal({
        title: title,
        text: itemsToPlainText(state.items),
        date: date,
        theme: 'yellow',
        items: state.items.map((it) => ({ text: it.text || '', completed: !!it.completed }))
      });
      return;
    }
    const text = getModalNoteHtml(modal);
    window.Share.openCardModal({
      title: title || ((state.currentItem && state.currentItem.title) || ''),
      text: text,
      date: date,
      theme: 'yellow'
    });
  }

  function commitModalChecklist(modal, items, options) {
    const immediate = !!(options && options.immediate);
    cancelChecklistWriteTimer();
    if (!modal) return [];
    const id = modal.dataset ? (modal.dataset.id || '') : '';
    const isNew = !modal.dataset || modal.dataset.isNew === 'true' || !id;
    const currentItem = (!isNew && window.MJStorage && typeof window.MJStorage.getItem === 'function')
      ? window.MJStorage.getItem('mj_braindump', id)
      : null;
    const source = Array.isArray(items)
      ? items
      : getModalChecklistItems(modal, id, isNew, currentItem);
    const texts = checklistTextsFromDom(modal);
    const next = source.map((it) => {
      const copy = { id: it.id, text: it.text || '', completed: !!it.completed };
      if (texts.has(it.id)) copy.text = texts.get(it.id).trim().slice(0, 500);
      else copy.text = String(copy.text || '').trim().slice(0, 500);
      return copy;
    });
    if (isNew) {
      modalNewChecklistItems = next.map((it) => ({ ...it }));
      return next;
    }
    if (openedModalSnapshot && openedModalSnapshot.id === id) openedModalSnapshot.draftItems = next;
    const write = () => {
      if (!window.MJStorage || typeof window.MJStorage.updateItem !== 'function') return;
      writeEditorFields(id, {
        items: next.map((it) => ({ id: it.id, text: it.text || '', completed: !!it.completed })),
        text: itemsToPlainText(next)
      });
    };
    if (immediate) write();
    else {
      checklistWriteTimer = setTimeout(() => {
        checklistWriteTimer = null;
        write();
      }, 400);
    }
    return next;
  }

  const measuredChecklistText = new WeakMap();
  const checklistTailOffsets = new WeakMap();

  function resizeChecklistInput(el) {
    if (!el || !el.style) return;
    el.style.height = 'auto';
    const next = el.scrollHeight;
    if (typeof next === 'number' && next > 0) el.style.height = next + 'px';
    measuredChecklistText.set(el, String(el.value || ''));
  }

  function resizeChecklistInputs(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const active = typeof document === 'undefined' ? null : document.activeElement;
    const keep = checklistTailOffsets.get(active);
    const restore = keep && root.contains(active) && keep.body.scrollTop === keep.y;
    asNodeList(root.querySelectorAll('.checklist-item-input')).forEach(resizeChecklistInput);
    // Measuring temporarily collapses textareas and can clamp a deep scroll offset.
    if (restore && keep.body.scrollTop !== keep.y) keep.body.scrollTop = keep.y;
  }

  function bindChecklistAutoresize(container) {
    if (!container) return;
    resizeChecklistInputs(container);
    if (container._mjChecklistResize) return;
    container._mjChecklistResize = true;
    if (typeof ResizeObserver === 'function') {
      try {
        const observer = new ResizeObserver(() => resizeChecklistInputs(container));
        observer.observe(container);
      } catch (err) {}
    }
  }

  function prefersReducedChecklistMotion() {
    try {
      const root = typeof document !== 'undefined' ? document.documentElement : null;
      if (root && typeof root.getAttribute === 'function' && root.getAttribute('data-reduced-motion') === 'true') return true;
      if (typeof document !== 'undefined' && document.body && document.body.dataset && document.body.dataset.reducedMotion === 'true') return true;
    } catch (err) {}
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mq && mq.matches) return true;
      } catch (err) {}
    }
    return false;
  }

  function createChecklistDrag(listEl, options) {
    const onDrop = options && options.onDrop;
    let session = null;

    function rows() {
      if (!listEl || typeof listEl.querySelectorAll !== 'function') return [];
      return asNodeList(listEl.querySelectorAll('.braindump-checklist-item'));
    }

    function rowId(row) {
      return row && row.dataset ? row.dataset.itemId : '';
    }

    function rowCompleted(row) {
      return !!(row && row.classList && row.classList.contains('is-completed'));
    }

    function groupRows(completed) {
      return rows().filter((row) => rowCompleted(row) === completed);
    }

    function rowHeight(row) {
      if (row && typeof row.getBoundingClientRect === 'function') {
        const rect = row.getBoundingClientRect();
        if (rect && typeof rect.height === 'number' && rect.height > 0) return rect.height;
      }
      return 48;
    }

    function clearMotion(row) {
      if (!row || !row.style) return;
      row.style.transform = '';
      row.style.transition = '';
      row.style.zIndex = '';
      row.style.boxShadow = '';
      if (row.classList) row.classList.remove('is-dragging');
    }

    function autoScroll(clientY) {
      const scroller = typeof document !== 'undefined' && typeof document.querySelector === 'function'
        ? document.querySelector('#modal-view-braindump .modal-body')
        : null;
      if (!scroller || typeof scroller.getBoundingClientRect !== 'function' || typeof scroller.scrollTop !== 'number') return;
      const rect = scroller.getBoundingClientRect();
      if (!rect || typeof rect.top !== 'number') return;
      if (clientY < rect.top + 48) scroller.scrollTop -= 12;
      else if (clientY > rect.bottom - 48) scroller.scrollTop += 12;
    }

    function applyShift(active) {
      const completed = rowCompleted(active.row);
      const group = groupRows(completed);
      const height = active.height || 48;
      const dy = active.lastY - active.originY;
      let shift = 0;
      if (dy > 0) {
        let traveled = 0;
        for (let i = active.fromIndex + 1; i < group.length; i++) {
          const rowH = rowHeight(group[i]) || height;
          traveled += rowH;
          if (dy >= traveled - rowH / 2) shift = i - active.fromIndex;
          else break;
        }
      } else if (dy < 0) {
        let traveled = 0;
        for (let i = active.fromIndex - 1; i >= 0; i--) {
          const rowH = rowHeight(group[i]) || height;
          traveled += rowH;
          if (-dy >= traveled - rowH / 2) shift = i - active.fromIndex;
          else break;
        }
      }
      active.shift = shift;
      const reduced = prefersReducedChecklistMotion();
      group.forEach((row, index) => {
        if (row === active.row) {
          if (row.style) {
            row.style.transition = 'none';
            row.style.transform = 'translateY(' + (active.lastY - active.originY) + 'px) scale(1.02)';
          }
          return;
        }
        let offset = 0;
        if (shift > 0 && index > active.fromIndex && index <= active.fromIndex + shift) offset = -height;
        if (shift < 0 && index < active.fromIndex && index >= active.fromIndex + shift) offset = height;
        if (row.style) {
          row.style.transition = reduced ? 'none' : 'transform 150ms ease';
          row.style.transform = offset ? 'translateY(' + offset + 'px)' : '';
        }
      });
    }

    function begin(active, clientY) {
      if (!active || active.active || active.aborted) return;
      active.active = true;
      active.originY = clientY;
      active.lastY = clientY;
      active.height = rowHeight(active.row);
      if (active.row.classList) active.row.classList.add('is-dragging');
      if (active.row.style) {
        active.row.style.zIndex = '5';
        active.row.style.boxShadow = '0 8px 20px rgba(0,0,0,0.16)';
        active.row.style.transform = 'translateY(0) scale(1.02)';
        active.row.style.transition = 'none';
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(10); } catch (err) {}
      }
    }

    function endSession(commit) {
      const active = session;
      session = null;
      if (!active) return;
      if (active.timer) clearTimeout(active.timer);
      const doc = typeof document !== 'undefined' ? document : null;
      if (doc && typeof doc.removeEventListener === 'function') {
        if (active.onMove) doc.removeEventListener('pointermove', active.onMove);
        if (active.onUp) doc.removeEventListener('pointerup', active.onUp);
        if (active.onCancel) doc.removeEventListener('pointercancel', active.onCancel);
        if (active.onKey) doc.removeEventListener('keydown', active.onKey);
      }
      const completed = rowCompleted(active.row);
      const group = groupRows(completed);
      rows().forEach(clearMotion);
      if (!commit || !active.active || !active.shift) return;
      const ids = group.map(rowId);
      const from = active.fromIndex;
      const to = from + active.shift;
      if (to === from || to < 0 || to >= ids.length) return;
      const moved = ids.splice(from, 1)[0];
      ids.splice(to, 0, moved);
      const other = groupRows(!completed).map(rowId);
      const full = completed ? other.concat(ids) : ids.concat(other);
      if (typeof onDrop === 'function') onDrop(full);
    }

    function onPointerDown(e) {
      const target = e && e.target;
      const handle = target && typeof target.closest === 'function' ? target.closest('.checklist-drag-handle') : null;
      if (!handle) return;
      const row = typeof handle.closest === 'function' ? handle.closest('.braindump-checklist-item') : null;
      if (!row) return;
      if (session) endSession(false);
      const type = e.pointerType || 'mouse';
      const group = groupRows(rowCompleted(row));
      const active = {
        pointerId: e.pointerId,
        type: type,
        row: row,
        handle: handle,
        startX: e.clientX || 0,
        startY: e.clientY || 0,
        lastY: e.clientY || 0,
        originY: e.clientY || 0,
        fromIndex: group.indexOf(row),
        shift: 0,
        active: false,
        aborted: false,
        timer: null
      };
      session = active;
      if (handle.setPointerCapture && e.pointerId != null) {
        try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      }
      const doc = typeof document !== 'undefined' ? document : null;
      active.onMove = onPointerMove;
      active.onUp = onPointerUp;
      active.onCancel = onPointerCancel;
      active.onKey = onKeyDown;
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('pointermove', onPointerMove);
        doc.addEventListener('pointerup', onPointerUp);
        doc.addEventListener('pointercancel', onPointerCancel);
        doc.addEventListener('keydown', onKeyDown);
      }
      if (type === 'touch' || type === 'pen') {
        active.timer = setTimeout(() => {
          if (session === active && !active.aborted) begin(active, active.startY);
        }, 180);
      }
    }

    function samePointer(e) {
      if (!session || !e) return false;
      if (session.pointerId == null || e.pointerId == null) return true;
      return session.pointerId === e.pointerId;
    }

    function onPointerMove(e) {
      if (!samePointer(e)) return;
      const x = e.clientX || 0;
      const y = e.clientY || 0;
      const dist = Math.hypot(x - session.startX, y - session.startY);
      if (!session.active) {
        if (session.type === 'mouse') {
          if (dist < 4) return;
          begin(session, y);
        } else {
          if (dist > 8) {
            session.aborted = true;
            if (session.timer) clearTimeout(session.timer);
          }
          return;
        }
      }
      session.lastY = y;
      applyShift(session);
      autoScroll(y);
    }

    function onPointerUp(e) {
      if (!samePointer(e)) return;
      endSession(true);
    }

    function onPointerCancel(e) {
      if (!samePointer(e)) return;
      endSession(false);
    }

    function onKeyDown(e) {
      if (!session || !e || e.key !== 'Escape') return;
      if (e.preventDefault) e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
      endSession(false);
    }

    if (listEl && typeof listEl.addEventListener === 'function' && !listEl._mjChecklistDrag) {
      listEl._mjChecklistDrag = true;
      listEl.addEventListener('pointerdown', onPointerDown);
    }
    return { cancel() { endSession(false); } };
  }

  function checklistRowHtml(it) {
    const safeId = window.escapeHTML(it.id);
    const safeText = window.escapeHTML(it.text || '');
    const dragLabel = window.escapeHTML(t('braindump.drag_to_reorder', 'Drag to reorder'));
    const deleteLabel = window.escapeHTML(t('braindump.delete_item', 'Delete item'));
    const deleteName = window.escapeHTML(checklistDeleteLabel(it.text));
    const placeholder = window.escapeHTML(t('braindump.item_placeholder', 'List item'));
    const checkLabel = window.escapeHTML(checklistCheckLabel(it));
    return `
      <div class="braindump-checklist-item ${it.completed ? 'is-completed' : ''}" data-item-id="${safeId}">
        <button type="button" class="checklist-drag-handle" data-item-id="${safeId}" aria-label="${dragLabel}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"><i data-lucide="grip-vertical" aria-hidden="true"></i></button>
        <input type="checkbox" class="checklist-item-check" data-item-id="${safeId}" ${it.completed ? 'checked' : ''} aria-label="${checkLabel}">
        <textarea rows="1" class="input checklist-item-input" data-item-id="${safeId}" placeholder="${placeholder}" dir="auto" maxlength="500" aria-label="${placeholder}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">${safeText}</textarea>
        <button type="button" class="btn-icon delete-item-btn" data-item-id="${safeId}" aria-label="${deleteName}" title="${deleteLabel}"><i data-lucide="x" aria-hidden="true"></i></button>
      </div>
    `;
  }

  function focusChecklistControl(container, focus) {
    if (!focus || !container || typeof container.querySelector !== 'function') return;
    if (focus.which === 'after-check' && document.activeElement !== document.body) return;
    let el = null;
    if (focus.which === 'ticked-toggle') {
      el = container.querySelector('.checklist-ticked-toggle');
    } else if (focus.which === 'add-item') {
      el = container.querySelector('#modal-add-checklist-item');
    } else if (focus.itemId && typeof container.querySelectorAll === 'function') {
      const sel = focus.which === 'after-check' ? '.checklist-item-check' :
        focus.which === 'handle' ? '.checklist-drag-handle' : '.checklist-item-input';
      el = asNodeList(container.querySelectorAll(sel)).find((node) => node.dataset && node.dataset.itemId === focus.itemId) || null;
    }
    if (!el && focus.which === 'after-check' && focus.hiddenByCollapse) {
      el = container.querySelector('.checklist-ticked-toggle');
    }
    if (!el || typeof el.focus !== 'function') return;
    try { el.focus({ preventScroll: !focus.afterDelete && focus.which !== 'after-check' }); } catch (err) { try { el.focus(); } catch (e2) {} }
    if (focus.which === 'input' && focus.selection && document.activeElement === el && typeof el.setSelectionRange === 'function') {
      const selection = focus.selection;
      try { el.setSelectionRange(selection.start, selection.end, selection.direction); } catch (err) {}
    } else if (focus.which !== 'handle' && typeof focus.caret === 'number' && typeof el.setSelectionRange === 'function') {
      try { el.setSelectionRange(focus.caret, focus.caret); } catch (err) {}
    }
  }

  function checklistKeyboardSpace(body, footer, root, vv, inset) {
    const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
    const vvh = parseFloat(root.style.getPropertyValue('--vvh'));
    const bodyRect = body.getBoundingClientRect();
    const footerRect = footer.getBoundingClientRect();
    return {
      top: Math.max(bodyRect.top, offset) + 8,
      bottom: Math.min(bodyRect.bottom, window.innerHeight - inset,
        vvh > 0 ? offset + vvh : window.innerHeight,
        vv && vv.height > 0 ? offset + vv.height : window.innerHeight,
        footerRect.height > 0 ? footerRect.top : bodyRect.bottom) - 8
    };
  }

  function revealChecklistRect(body, rect, space) {
    if (rect.height <= 0 || rect.height > space.bottom - space.top || rect.bottom <= space.bottom) return;
    const delta = Math.ceil(rect.bottom - space.bottom);
    if (delta <= body.scrollHeight - body.clientHeight - body.scrollTop + 1) body.scrollTop += delta;
  }

  function checklistAppendRect(row, rect, space) {
    const room = space.bottom - space.top;
    if (rect.height <= 0 || room <= 0) return null;
    if (rect.height <= room) return rect;
    const style = window.getComputedStyle(row);
    const line = parseFloat(style.lineHeight);
    const tail = line + parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth);
    if (!(line > 0 && tail > 0 && tail <= room)) return null;
    return { top: rect.bottom - tail, bottom: rect.bottom, height: tail };
  }

  function resizeChecklistInputAfterTyping(modal, e) {
    const row = e.target;
    const previous = measuredChecklistText.get(row);
    const root = document.documentElement;
    const inset = readKbInsetPx();
    let before, body, footer, priorTailY;
    const lastTail = checklistTailOffsets.get(row);
    checklistTailOffsets.delete(row);
    if (window.innerWidth <= 768 && modal.classList.contains('active') &&
        (inset > 0 || root.classList.contains('kb-open')) && document.activeElement === row &&
        e.isTrusted && !e.isComposing && e.inputType === 'insertText' && typeof e.data === 'string' && e.data &&
        typeof previous === 'string' && row.value === previous + e.data &&
        row.selectionStart === row.value.length && row.selectionEnd === row.value.length) {
      body = modal.querySelector('.modal-body');
      footer = modal.querySelector('.note-sheet-footer');
      if (body && footer && body.contains(row)) {
        const rect = row.getBoundingClientRect();
        const space = checklistKeyboardSpace(body, footer, root, window.visualViewport, inset);
        const visiblePart = checklistAppendRect(row, rect, space);
        if (visiblePart && visiblePart !== rect && lastTail && lastTail.body === body) priorTailY = body.scrollTop;
        if (visiblePart && visiblePart.top >= space.top && visiblePart.bottom <= space.bottom) {
          before = rect;
          if (visiblePart !== rect) priorTailY = body.scrollTop;
        }
      }
    }
    resizeChecklistInput(row);
    if (typeof priorTailY === 'number' && body.scrollTop !== priorTailY) body.scrollTop = priorTailY;
    if (!before) {
      if (typeof priorTailY === 'number') checklistTailOffsets.set(row, { body: body, y: body.scrollTop });
      return;
    }
    const after = row.getBoundingClientRect();
    const space = checklistKeyboardSpace(body, footer, root, window.visualViewport, inset);
    const visiblePart = checklistAppendRect(row, after, space);
    if (!visiblePart) return;
    const y = body.scrollTop;
    if (after.height > before.height) revealChecklistRect(body, visiblePart, space);
    if (visiblePart !== after && (body.scrollTop !== y || typeof priorTailY === 'number')) {
      checklistTailOffsets.set(row, { body: body, y: body.scrollTop });
    }
  }

  function describeChecklistTapLine(row, clientY) {
    if (row.scrollTop || !Number.isFinite(clientY)) return null;
    const rect = row.getBoundingClientRect();
    const style = window.getComputedStyle(row);
    const line = parseFloat(style.lineHeight);
    const start = row.clientTop + parseFloat(style.paddingTop);
    const y = clientY - rect.top - start;
    if (!(line > 0 && y >= 0)) return null;
    const offset = start + Math.floor(y / line) * line;
    if (offset + line > rect.height - parseFloat(style.paddingBottom) + 1) return null;
    return { offset: offset, line: line, width: rect.width, height: rect.height, value: row.value };
  }

  function currentChecklistTapLine(row, rect, tap) {
    if (!tap || typeof tap.caret !== 'number' || row.selectionStart !== tap.caret || row.selectionEnd !== tap.caret ||
        row.scrollTop || row.value !== tap.value || rect.width !== tap.width || rect.height !== tap.height) return null;
    const style = window.getComputedStyle(row);
    if (parseFloat(style.lineHeight) !== tap.line) return null;
    const top = rect.top + tap.offset;
    const bottom = Math.min(rect.bottom, top + tap.line + 3);
    return { top: top, bottom: bottom, height: bottom - top };
  }

  const checklistRowsWatchingKeyboard = new WeakSet();

  function revealCreatedChecklistRow(modal, container, focus) {
    if (!focus || !focus.revealCreatedInput || !modal || typeof window === 'undefined' ||
        window.innerWidth > 768 || !modal.classList.contains('active')) return;
    const row = document.activeElement;
    if (!row || !row.dataset || row.dataset.itemId !== focus.itemId ||
        !row.classList.contains('checklist-item-input') || !container.contains(row) || checklistRowsWatchingKeyboard.has(row)) return;
    const body = modal.querySelector('.modal-body');
    const footer = modal.querySelector('.note-sheet-footer');
    if (!body || !footer || !body.contains(row)) return;
    const root = document.documentElement;
    const vv = window.visualViewport;
    const hasViewportEvents = vv && typeof vv.addEventListener === 'function';
    const startY = body.scrollTop;
    let timer;
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null;
    const expiry = setTimeout(stop, 900);
    checklistRowsWatchingKeyboard.add(row);

    function stop() {
      checklistRowsWatchingKeyboard.delete(row);
      clearTimeout(timer);
      clearTimeout(expiry);
      if (observer) observer.disconnect();
      row.removeEventListener('blur', stop);
      body.removeEventListener('scroll', onScroll);
      body.removeEventListener('touchmove', stop, true);
      body.removeEventListener('wheel', stop, true);
      window.removeEventListener('pagehide', stop);
      if (hasViewportEvents) {
        vv.removeEventListener('resize', schedule);
        vv.removeEventListener('scroll', schedule);
      }
    }

    function onScroll() {
      if (body.scrollTop !== startY) stop();
    }

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (window.innerWidth > 768 || document.activeElement !== row ||
            !modal.classList.contains('active') || !modal.contains(body) || !body.contains(row) ||
            body.scrollTop !== startY) return stop();
        const inset = readKbInsetPx();
        if (!inset && !root.classList.contains('kb-open')) return;
        const space = checklistKeyboardSpace(body, footer, root, vv, inset);
        const rowRect = row.getBoundingClientRect();
        const target = rowRect.height > space.bottom - space.top
          ? currentChecklistTapLine(row, rowRect, focus.tapLine) : rowRect;
        stop();
        if (target) revealChecklistRect(body, target, space);
      }, 80);
    }

    if (observer) observer.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-native-kb-inset'] });
    row.addEventListener('blur', stop);
    body.addEventListener('scroll', onScroll);
    body.addEventListener('touchmove', stop, { capture: true, passive: true });
    body.addEventListener('wheel', stop, { capture: true, passive: true });
    window.addEventListener('pagehide', stop);
    if (hasViewportEvents) {
      vv.addEventListener('resize', schedule);
      vv.addEventListener('scroll', schedule);
    }
    schedule();
  }

  let checklistReflowId = 0;

  function pauseChecklistAnchoring(modal, focus) {
    if (!focus || !focus.revealCreatedInput || !modal || !modal.classList.contains('active') ||
        window.innerWidth > 768 || !document.documentElement.classList.contains('kb-open') ||
        typeof window.requestAnimationFrame !== 'function') return;
    const body = modal.querySelector('.modal-body');
    if (!body) return;
    const id = ++checklistReflowId;
    body.classList.add('checklist-row-reflow');
    // Let the new rows lay out before restoring ordinary browser anchoring.
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      if (id === checklistReflowId) body.classList.remove('checklist-row-reflow');
    }));
  }

  function renderModalChecklist(id, focus) {
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    const isNew = modal && (modal.dataset.isNew === 'true' || !id);
    let items = [];

    if (isNew) {
      items = modalNewChecklistItems;
    } else {
      const session = openedModalSnapshot;
      const item = session && session.id === id && session.draftItems
        ? { items: session.draftItems } : window.MJStorage.getItem('mj_braindump', id);
      if (!item) return;
      items = Array.isArray(item.items) ? item.items : [];
      if (item.type === 'checklist' && items.length === 0 && item.text && /\[([ xX])\]/.test(item.text)) {
        const rebuilt = plainTextToItems(item.text);
        if (rebuilt.length > 0) {
          window.MJStorage.updateItem('mj_braindump', id, { items: rebuilt });
          items = rebuilt;
        }
      }
    }

    const chkContainer = typeof document !== 'undefined' ? document.getElementById('view-braindump-checklist-container') : null;
    if (!chkContainer) return;

    const addLabel = window.escapeHTML(t('braindump.list_item', 'List item'));
    let html = '<div class="braindump-checklist-items-list">';
    items.forEach((it) => { html += checklistRowHtml(it); });
    html += `
      <button type="button" id="modal-add-checklist-item" class="checklist-add-item">
        <i data-lucide="plus" aria-hidden="true"></i>
        <span>${addLabel}</span>
      </button>
    `;
    html += '</div>';
    pauseChecklistAnchoring(modal, focus);
    chkContainer.innerHTML = html;
    if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons({ root: chkContainer });
    bindChecklistAutoresize(chkContainer);
    const listEl = typeof chkContainer.querySelector === 'function' ? chkContainer.querySelector('.braindump-checklist-items-list') : null;
    if (listEl && modal) {
      createChecklistDrag(listEl, {
        onDrop(orderedIds) {
          const current = getModalChecklistItems(modal, modal.dataset ? modal.dataset.id : '', modal.dataset && (modal.dataset.isNew === 'true' || !modal.dataset.id), window.MJStorage && modal.dataset && modal.dataset.id ? window.MJStorage.getItem('mj_braindump', modal.dataset.id) : null);
          const byId = new Map(current.map((it) => [it.id, it]));
          const next = [];
          orderedIds.forEach((itemId) => {
            if (byId.has(itemId)) next.push(byId.get(itemId));
          });
          current.forEach((it) => {
            if (!next.some((row) => row.id === it.id)) next.push(it);
          });
          if (modal.dataset) modal.dataset.dirty = 'true';
          commitModalChecklist(modal, next, { immediate: true });
          const noteId = modal.dataset && modal.dataset.isNew === 'true' ? '' : (modal.dataset ? modal.dataset.id : '');
          renderModalChecklist(noteId);
          refreshOpenChecklistSurfaces();
        }
      });
    }
    if (focus && focus.which === 'ticked-toggle' &&
        !(window.App && typeof window.App.prefersReducedMotion === 'function' && window.App.prefersReducedMotion())) {
      const chevron = chkContainer.querySelector('.checklist-ticked-chevron');
      if (chevron) {
        chevron.classList.add('motion-checklist-chevron');
        const finish = event => {
          if (event.animationName !== 'mjChecklistTurn') return;
          chevron.classList.remove('motion-checklist-chevron');
          chevron.removeEventListener('animationend', finish);
          chevron.removeEventListener('animationcancel', finish);
        };
        chevron.addEventListener('animationend', finish);
        chevron.addEventListener('animationcancel', finish);
      }
    }
    focusChecklistControl(chkContainer, focus);
    revealCreatedChecklistRow(modal, chkContainer, focus);
  }

  function saveError(modal, message = t('braindump.save_error', 'Could not save. Try again.')) {
    markModalDirty(modal);
    const status = document.getElementById('note-save-status');
    if (status) status.textContent = message;
    if (window.App && window.App.showToast) window.App.showToast(message, 'error');
    return false;
  }

  function bodyValue(html) {
    return /^\s*(?:<p>\s*(?:<br\s*\/?>)?\s*<\/p>\s*)*$/i.test(html || '') ? '' : html;
  }

  function checklistDraft(modal) {
    return getModalChecklistItems(modal, modal.dataset.id, false).filter(it => (it.text || '').trim());
  }

  // Quill can rewrite HTML on load. Compare intent against the rendered form.
  function rememberDisplay(modal) {
    const title = modal.querySelector('#view-braindump-title');
    const folder = modal.querySelector('#view-braindump-folder');
    const courseSelect = modal.querySelector('#view-braindump-course');
    openedModalSnapshot.display = {
      title: title ? (title.value || '').trim() : '', folder: (folder && folder.value) || '',
      courseId: courseSelect ? (courseSelect.value || '') : '',
      color: modal.dataset.color,
      text: bodyValue(getModalNoteHtml(modal)),
      items: JSON.stringify(checklistDraft(modal))
    };
  }

  function mergeEditor(modal, latest, title, folder, color, courseId) {
    const session = openedModalSnapshot;
    const conflict = () => saveError(modal, t('braindump.save_conflict', 'Conflicting edits. Copy your changes before discarding.'));
    if (!editorRevision(latest)) return saveError(modal, t('braindump.note_unavailable', 'Note no longer available'));
    if (!session || session.id !== latest.id || !session.display) return conflict();
    const { base, display } = session;
    const type = base.type || 'note';
    if (latest.createdAt !== base.createdAt || (latest.type || 'note') !== type ||
        (modal.dataset.type || 'note') !== type) return conflict();

    const patch = {};
    const local = { title, folder, color, courseId: courseId || '' };
    const fields = item => ({
      title: (item.title || '').trim(), folder: item.folder || '', color: item.color || '#FFF9C4',
      courseId: item.courseId || ''
    });
    const before = fields(base);
    const now = fields(latest);
    for (const key of Object.keys(local)) {
      if (local[key] === display[key] || local[key] === now[key]) continue;
      if (now[key] !== before[key]) return conflict();
      patch[key] = local[key];
    }

    const list = type === 'checklist';
    const items = list ? checklistDraft(modal) : [];
    const text = list ? itemsToPlainText(items) : bodyValue(getModalNoteHtml(modal));
    const changed = list ? JSON.stringify(items) !== display.items : text !== display.text;
    if (changed || 'text' in session.undo) {
      const content = item => JSON.stringify([bodyValue(item.text), item.items || [], !!item.keepAsNote]);
      const next = !changed ? {} : list ? { items, text } : { text };
      if (content(latest) !== content({ ...base, ...next })) {
        if (content(latest) !== content(base)) return conflict();
        Object.assign(patch, next);
      }
    }
    const merged = { ...latest, ...patch };
    if (!fields(merged).title && !(list ? (merged.items || []).length : bodyValue(merged.text))) {
      return saveError(modal, t('braindump.note_empty', 'Note cannot be empty'));
    }
    const saved = Object.keys(patch).length ? window.MJStorage.updateItem('mj_braindump', latest.id, patch) : latest;
    if (!saved || saved.id !== latest.id || Object.keys(patch).some(key =>
      JSON.stringify(saved[key]) !== JSON.stringify(patch[key]))) return saveError(modal);

    // Lifecycle autosave can leave the stale form open. Advance only edited fields.
    for (const key of Object.keys(local)) {
      if (local[key] !== display[key]) base[key] = local[key];
    }
    if (changed) Object.assign(base, list ? { items, text } : { text });
    session.undo = {};
    session.expected = editorRevision({ ...base, updatedAt: saved.updatedAt });
    rememberDisplay(modal);
    return true;
  }

  function saveModalChecklist(id, title, folder, color, options = {}) {
    const silent = options && options.silent === true;
    const courseId = options && options.courseId ? options.courseId : '';
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    const isNew = modal && (modal.dataset.isNew === 'true' || !id);
    let item = id ? window.MJStorage.getItem('mj_braindump', id) : null;
    if (!isNew) return mergeEditor(modal, item, title, folder, color, courseId);

    const items = getModalChecklistItems(modal, id, isNew, item);
    const validItems = items.filter(it => it.text && it.text.trim().length > 0);
    if (validItems.length === 0 && !title) {
      if (!silent && window.App && window.App.showToast) {
        window.App.showToast(t('braindump.note_empty', 'Note cannot be empty'), 'error');
      }
      if (!silent && modal.classList.contains('active')) {
        const container = modal.querySelector('#view-braindump-checklist-container');
        const row = container && asNodeList(container.querySelectorAll('.checklist-item-input'))
          .find(input => !input.disabled && !input.readOnly && input.dataset && input.dataset.itemId);
        if (row && document.activeElement !== row) {
          const itemId = row.dataset.itemId;
          focusChecklistControl(container, { which: 'input', itemId });
          revealCreatedChecklistRow(modal, container, { itemId, revealCreatedInput: true });
        }
      }
      return false;
    }

    const noteColor = color || (modal && modal.dataset && modal.dataset.color) || (item && item.color) || getDefaultNoteColor();
    const text = itemsToPlainText(validItems);
    if (isNew) {
      const created = window.MJStorage.addItem('mj_braindump', {
        title: title || '',
        folder: folder || '',
        courseId: courseId || '',
        type: 'checklist',
        items: validItems,
        text: text,
        color: noteColor,
        pinned: false,
        archived: false,
        tags: []
      });
      if (created && created.id) {
        lastAddedNoteId = created.id;
        revealEmptyStateCreation(modalEmptyCreateOrigin, folder);
        modalEmptyCreateOrigin = null;
        switchFromBinToAll();
        if (modal && modal.dataset) {
          modal.dataset.id = created.id;
          modal.dataset.isNew = 'false';
        }
      } else return saveError(modal);
    }
    if (modal && modal.dataset) {
      modal.dataset.dirty = '';
    }
    return true;
  }

  function saveCurrentModal(options = {}) {
    cancelChecklistWriteTimer();
    try {
      return persistModal(options);
    } catch (err) {
      return saveError(document.getElementById('modal-view-braindump'));
    }
  }

  function persistModal(options) {
    const silent = options && options.silent === true;
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    if (!modal) return false;

    const id = modal.dataset ? modal.dataset.id : '';
    const isNew = !modal.dataset || modal.dataset.isNew === 'true' || !id;
    const currentItem = (!isNew && id && window.MJStorage) ? window.MJStorage.getItem('mj_braindump', id) : null;
    const isChecklist = (modal.dataset && modal.dataset.type === 'checklist');

    const titleEl = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-title') : null;
    const title = titleEl ? String(titleEl.value || '').trim() : '';
    const folderEl = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-folder') : null;
    const folder = folderEl ? (folderEl.value || '') : '';
    const courseEl = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-course') : null;
    const courseId = courseEl ? (courseEl.value || '') : '';
    const color = (modal.dataset && modal.dataset.color) || getDefaultNoteColor();

    if (isChecklist) {
      const saved = saveModalChecklist(id, title, folder, color, { silent, courseId });
      if (saved) {
        if (modal.dataset) modal.dataset.dirty = '';
        const savedId = modal.dataset ? modal.dataset.id : '';
        const savedItem = (savedId && window.MJStorage && typeof window.MJStorage.getItem === 'function')
          ? window.MJStorage.getItem('mj_braindump', savedId)
          : null;
        if (isNew && savedItem) {
          captureModalSnapshot(savedItem, false);
          rememberDisplay(modal);
        }
        syncNoteSaveStatus(modal, 'clean');
        if (container) render();
        if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
          window.Dashboard.render();
        }
      }
      return saved;
    }

    const text = getModalNoteHtml(modal);
    const plainText = getModalNotePlainText(modal);

    if (isNew && !plainText && !title) {
      if (!silent && typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
        window.App.showToast(t('braindump.note_empty', 'Note cannot be empty'), 'error');
      }
      if (!silent) {
        const root = window.modalQuillInstance && window.modalQuillInstance.root;
        const body = root && root.isContentEditable && modal.contains(root)
          ? root : modal.querySelector('#view-braindump-editor');
        if (body && body.isContentEditable && document.activeElement !== body) {
          try { body.focus({ preventScroll: true }); }
          catch (err) { body.focus(); }
        }
      }
      return false;
    }

    if (isNew) {
      const created = window.MJStorage.addItem('mj_braindump', {
        title: title || '',
        text: text,
        folder: folder || '',
        courseId: courseId || '',
        type: 'note',
        ...(openedModalSnapshot && openedModalSnapshot.convertedChecklistItems ? { keepAsNote: true } : {}),
        color: color,
        pinned: false,
        archived: false,
        tags: []
      });
      if (created && created.id) {
        lastAddedNoteId = created.id;
        revealEmptyStateCreation(modalEmptyCreateOrigin, folder);
        modalEmptyCreateOrigin = null;
        switchFromBinToAll();
        if (modal.dataset) {
          modal.dataset.id = created.id;
          modal.dataset.isNew = 'false';
        }
      } else return saveError(modal);
      captureModalSnapshot(created, false);
      rememberDisplay(modal);
    } else if (!mergeEditor(modal, currentItem, title, folder, color, courseId)) {
      return false;
    }

    if (modal.dataset) modal.dataset.dirty = '';
    if (!silent) {
      try { if (typeof localStorage !== 'undefined' && localStorage) localStorage.removeItem('mj_note_draft'); } catch (e) {}
    } else if (window.MJStorage && typeof window.MJStorage.pendingWrite === 'function') {
      const pw = window.MJStorage.pendingWrite();
      if (pw && typeof pw.then === 'function') {
        pw.then(ok => {
          if (ok) try { if (typeof localStorage !== 'undefined' && localStorage) localStorage.removeItem('mj_note_draft'); } catch (e) {}
        });
      }
    }
    syncNoteSaveStatus(modal, 'clean');
    if (container) render();
    if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
      window.Dashboard.render();
    }
    return true;
  }

  function commitModalIfDirty() {
    cancelChecklistWriteTimer();
    setActionsSheetOpen(false);
    setAiToolbarOpen(false);
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    if (!modal || !modal.dataset || modal.dataset.dirty !== 'true') {
      return { saved: false };
    }

    const id = modal.dataset.id;
    const isNew = modal.dataset.isNew === 'true' || !id;
    const titleEl = modal.querySelector('#view-braindump-title');
    if (isNew && !(titleEl && (titleEl.value || '').trim())) {
      const empty = modal.dataset.type === 'checklist'
        ? !getModalChecklistItems(modal, id, true).some(it => it.text && it.text.trim())
        : !getModalNotePlainText(modal);
      if (empty) {
        modal.dataset.dirty = '';
        syncNoteSaveStatus(modal, 'clean');
        return { saved: false };
      }
    }

    const wasNew = isNew;
    const didSave = saveCurrentModal({ silent: true });
    if (didSave) {
      const revision = noteStatusRevision;
      const savedId = (modal && modal.dataset && modal.dataset.id) ? modal.dataset.id : '';
      // Keep what was just written. The write is not durable yet, and if the
      // storage layer rolls it back the modal is already closing: this copy is
      // what lets the editor come back with the user's text instead of losing it.
      let snapshot = null;
      if (savedId && window.MJStorage && typeof window.MJStorage.getItem === 'function') {
        const stored = window.MJStorage.getItem('mj_braindump', savedId);
        if (stored) {
          try { snapshot = JSON.parse(JSON.stringify(stored)); } catch (e) { snapshot = null; }
        }
      }
      const pending = window.MJStorage.pendingWrite && window.MJStorage.pendingWrite();
      if (pending) {
        pending.then(ok => {
          if (ok && revision === noteStatusRevision) syncNoteSaveStatus(modal, 'saved');
          else if (!ok && snapshot) reopenAfterFailedWrite(savedId, snapshot);
        });
      } else {
        syncNoteSaveStatus(modal, 'saved');
      }
      if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
        if (wasNew && savedId) {
          showBrainDumpUndoToast(t('braindump.saved', 'Saved'), savedId);
        } else {
          window.App.showToast(t('braindump.saved', 'Saved'), 'success');
        }
      }
      return { saved: true };
    }
    return { saved: false, blocked: true };
  }

  /**
   * A save the storage layer rejected leaves nothing in storage, so the editor is
   * reopened with the content that was typed. Another modal that is already open
   * wins, and a record that did survive is left to the normal open path.
   */
  function reopenAfterFailedWrite(id, snapshot) {
    if (!id || !snapshot || typeof document === 'undefined') return false;
    if (typeof document.querySelector === 'function' && document.querySelector('.modal-overlay.active')) return false;
    const stored = window.MJStorage && typeof window.MJStorage.getItem === 'function'
      ? window.MJStorage.getItem('mj_braindump', id)
      : null;
    if (stored) return false;
    openThoughtModal(id, snapshot);
    const modal = document.getElementById('modal-view-braindump');
    if (modal && modal.dataset) modal.dataset.dirty = 'true';
    return true;
  }

  function resetDesktopComposerDraft() {
    isFormVisible = false;
    desktopEmptyCreateOrigin = null;
    composerType = 'note';
    draftChecklistItems = [];
    convertedChecklistItems = null;
    selectedColor = getDefaultNoteColor();
    quillInstance = null;
    openKeepMenu = null;
  }

  function checklistCheckLabel(item) {
    const action = item.completed
      ? t('braindump.mark_incomplete', 'Mark incomplete')
      : t('braindump.mark_complete', 'Mark complete');
    const text = (item.text || '').trim();
    return text ? `${action}: ${text}` : action;
  }

  function checklistActionLabel(action, value) {
    const text = (value || '').trim();
    return text ? `${action}: ${text}` : action;
  }

  function checklistDeleteLabel(value) {
    return checklistActionLabel(t('braindump.delete_item', 'Delete item'), value);
  }

  function syncDraftChecklistInputs() {
    if (!container || typeof container.querySelectorAll !== 'function') return;
    const inputs = container.querySelectorAll('.composer-item-input');
    inputs.forEach((inp) => {
      const id = inp.dataset ? inp.dataset.itemId : null;
      const target = draftChecklistItems.find((it) => it.id === id);
      if (target) {
        target.text = String(inp.value || '').trim().slice(0, 500);
      }
    });
  }

  function getDesktopNoteContent() {
    let textHTML = '';
    let plainText = '';
    if (quillInstance) {
      textHTML = quillInstance.root ? (quillInstance.root.innerHTML || '') : '';
      if (typeof quillInstance.getText === 'function') {
        plainText = String(quillInstance.getText() || '').trim();
      } else if (quillInstance.root) {
        plainText = String(quillInstance.root.innerText || quillInstance.root.textContent || '').trim();
      }
    } else if (container && typeof container.querySelector === 'function') {
      const inputEl = container.querySelector('#thought-input');
      if (inputEl) {
        textHTML = inputEl.innerHTML || '';
        plainText = String(inputEl.innerText || inputEl.textContent || '').trim();
      }
    }
    if (!plainText) {
      textHTML = '';
    }
    return { textHTML, plainText };
  }

  function showBrainDumpUndoToast(message, createdId) {
    if (typeof window === 'undefined' || !window.App || typeof window.App.showToast !== 'function') return;
    function ownerId() {
      const user = window.Auth && typeof window.Auth.getUser === 'function' && window.Auth.getUser();
      return user ? user.id : null;
    }

    function savedRevision() {
      const storage = window.MJStorage;
      const row = createdId && storage && typeof storage.getItem === 'function' &&
        storage.getItem('mj_braindump', createdId);
      return editorRevision(row) ? JSON.stringify(row) : null;
    }

    const owner = ownerId();
    const expected = savedRevision();
    if (!expected) {
      window.App.showToast(message, 'success');
      return;
    }
    window.App.showToast(message, 'success', {
      actionLabel: t('common.undo', 'Undo'),
      onAction: () => {
        const current = ownerId() === owner ? savedRevision() : null;
        if (current !== expected || typeof window.MJStorage.deleteItem !== 'function') {
          window.App.showToast(current
            ? t('braindump.saved_version_kept', 'Saved version kept')
            : t('braindump.note_unavailable', 'Note no longer available'), 'info');
          return;
        }
        window.MJStorage.deleteItem('mj_braindump', createdId);
        if (container) render();
        if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
          window.Dashboard.render();
        }
        if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
          announceAfterWrite(() => window.App.showToast(t('quick_capture.undone', 'Undone'), 'info'));
        }
      }
    });
  }

  function runPostSaveNoteIntelligence(savedId, title, plainText) {
    if (!plainText || typeof window === 'undefined') return;

    if (window.AINotes && typeof window.AINotes.checkDuplicate === 'function') {
      try {
        Promise.resolve(window.AINotes.checkDuplicate(plainText)).then((dupe) => {
          if (!dupe) return;
          if (savedId && window.MJStorage && typeof window.MJStorage.getItem === 'function') {
            if (!window.MJStorage.getItem('mj_braindump', savedId)) return;
          }
          if (window.App && typeof window.App.showToast === 'function') {
            window.App.showToast(
              t('braindump.note_saved_similar_warning', 'Note saved! Warning: You might already have a similar note.'),
              'warning'
            );
          }
        }).catch(() => {});
      } catch (e) {}
    }

    if (window.AISearch && window.AISearch.isReady && typeof window.AISearch.updateEmbeddings === 'function') {
      try {
        window.AISearch.updateEmbeddings();
      } catch (e) {}
    }

    const aiSettings = window.AIProvider && typeof window.AIProvider.getSettings === 'function'
      ? window.AIProvider.getSettings()
      : null;
    if (window.AINotes && savedId && aiSettings && aiSettings.autoMetadata === true) {
      const promises = [];
      promises.push(window.AINotes.autoTag(plainText).catch(() => []));
      if (!title) {
        promises.push(window.AINotes.autoTitle(plainText).catch(() => ''));
      } else {
        promises.push(Promise.resolve(''));
      }
      Promise.all(promises).then(([suggestedTags, suggestedTitle]) => {
        if (window.MJStorage && typeof window.MJStorage.getItem === 'function' && !window.MJStorage.getItem('mj_braindump', savedId)) {
          return;
        }
        const hasTags = Array.isArray(suggestedTags) && suggestedTags.length > 0;
        const hasTitle = Boolean(suggestedTitle && String(suggestedTitle).trim());
        if (!hasTags && !hasTitle) return;

        if (window.AINotes && typeof window.AINotes.previewMetadata === 'function') {
          window.AINotes.previewMetadata({
            collection: 'mj_braindump',
            id: savedId,
            title: hasTitle ? String(suggestedTitle).trim() : null,
            tags: hasTags ? suggestedTags : null,
            onApply: () => {
              const brainEl = document.getElementById('section-braindump');
              if (brainEl && brainEl.classList.contains('active')) {
                render();
              }
              const dashEl = document.getElementById('section-dashboard');
              if (dashEl && dashEl.classList.contains('active')) {
                if (window.Dashboard && typeof window.Dashboard.render === 'function') {
                  window.Dashboard.render();
                }
              }
            }
          });
        }
      }).catch(() => {});
    }
  }

  function setKeepMenu(menuName) {
    if (menuName) cancelDesktopKeepTransition();
    openKeepMenu = menuName || null;
    if (!container || typeof container.querySelector !== 'function') return;
    const colorBtn = container.querySelector('#keep-color-btn');
    const colorMenu = container.querySelector('#keep-color-menu');
    const aiBtn = container.querySelector('#keep-ai-menu-btn');
    const aiMenu = container.querySelector('#keep-ai-menu');

    const isColor = openKeepMenu === 'color';
    const isAi = openKeepMenu === 'ai';

    function syncMenuTabOrder(menu, isOpen) {
      if (!menu || typeof menu.querySelectorAll !== 'function') return;
      const buttons = menu.querySelectorAll('button');
      for (let i = 0; i < buttons.length; i++) {
        const button = buttons[i];
        const savedAttr = 'data-keep-saved-tabindex';

        if (isOpen) {
          if (!button.hasAttribute(savedAttr)) continue;
          const saved = button.getAttribute(savedAttr);
          if (saved === 'none') {
            button.removeAttribute('tabindex');
          } else {
            button.setAttribute('tabindex', saved.slice(1));
          }
          button.removeAttribute(savedAttr);
        } else {
          if (!button.hasAttribute(savedAttr)) {
            const previous = button.getAttribute('tabindex');
            button.setAttribute(savedAttr, previous === null ? 'none' : ':' + previous);
          }
          button.setAttribute('tabindex', '-1');
        }
      }
    }

    if (colorBtn && typeof colorBtn.setAttribute === 'function') {
      colorBtn.setAttribute('aria-expanded', isColor ? 'true' : 'false');
    }
    if (colorMenu && colorMenu.classList) {
      syncMenuTabOrder(colorMenu, isColor);
      colorMenu.classList.toggle('active', isColor);
    }
    if (aiBtn && typeof aiBtn.setAttribute === 'function') {
      aiBtn.setAttribute('aria-expanded', isAi ? 'true' : 'false');
    }
    if (aiMenu && aiMenu.classList) {
      syncMenuTabOrder(aiMenu, isAi);
      aiMenu.classList.toggle('active', isAi);
    }
  }

  function closeQuickFolderMenu() {
    if (typeof document === 'undefined') return;
    const qMenu = (container && typeof container.querySelector === 'function' && container.querySelector('#quick-folder-dropdown-menu'))
      || document.getElementById('quick-folder-dropdown-menu');
    if (qMenu && qMenu.classList && qMenu.classList.contains('open')) {
      qMenu.classList.remove('open');
      const trigger = (container && typeof container.querySelector === 'function' && container.querySelector('#quick-folder-trigger'))
        || (typeof document.getElementById === 'function' && document.getElementById('quick-folder-trigger'));
      if (trigger && typeof trigger.setAttribute === 'function') trigger.setAttribute('aria-expanded', 'false');
    }
  }

  function openNewFolderForm() {
    const titleEl = document.getElementById('folder-form-modal-title');
    if (titleEl) {
      titleEl.dataset.i18n = 'braindump.new_folder';
      titleEl.textContent = t('braindump.new_folder');
    }
    const badgeIcon = document.getElementById('folder-form-modal-icon');
    if (badgeIcon) badgeIcon.setAttribute('data-lucide', 'folder-plus');
    document.getElementById('folder-name-input').value = '';
    document.getElementById('folder-old-name').value = '';
    window.App.openModal('modal-folder-form');
    if (window.lucide) window.lucide.createIcons();
  }

  function keepMotionDisabled() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.prefersReducedMotion === 'function') {
      return window.App.prefersReducedMotion();
    }
    if (typeof document !== 'undefined' && document.documentElement &&
        typeof document.documentElement.getAttribute === 'function' &&
        document.documentElement.getAttribute('data-reduced-motion') === 'true') {
      return true;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        return !!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch (err) {}
    }
    return false;
  }

  function measureDesktopKeepHeight(el) {
    if (!el) return 0;
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect && typeof rect.height === 'number' && rect.height > 0) return rect.height;
    }
    return typeof el.offsetHeight === 'number' && el.offsetHeight > 0 ? el.offsetHeight : 0;
  }

  function scrubClosingKeepGhost(node) {
    if (!node) return;
    if (typeof node.removeAttribute === 'function') {
      node.removeAttribute('id');
      node.removeAttribute('for');
      node.removeAttribute('aria-controls');
      node.removeAttribute('aria-labelledby');
      node.removeAttribute('contenteditable');
    }
    if ('disabled' in node) node.disabled = true;
    if ('tabIndex' in node) node.tabIndex = -1;
    if (typeof node.setAttribute === 'function') node.setAttribute('tabindex', '-1');
  }

  function createClosingKeepGhost(sourceComposer) {
    if (!sourceComposer || typeof sourceComposer.cloneNode !== 'function') return null;
    const ghost = sourceComposer.cloneNode(true);
    if (!ghost) return null;
    if (typeof sourceComposer.querySelectorAll === 'function' && typeof ghost.querySelectorAll === 'function') {
      const srcFields = sourceComposer.querySelectorAll('input, textarea');
      const dstFields = ghost.querySelectorAll('input, textarea');
      for (let i = 0; i < srcFields.length && i < dstFields.length; i++) {
        dstFields[i].value = srcFields[i].value;
      }
      const dstNodes = ghost.querySelectorAll('*');
      for (let i = 0; i < dstNodes.length; i++) {
        scrubClosingKeepGhost(dstNodes[i]);
      }
    }
    scrubClosingKeepGhost(ghost);
    if (ghost.classList) {
      ghost.classList.remove('is-expanding');
      ghost.classList.add('braindump-keep-closing-ghost');
    }
    if (typeof ghost.setAttribute === 'function') {
      ghost.setAttribute('aria-hidden', 'true');
    }
    return ghost;
  }

  function cancelDesktopKeepTransition() {
    const state = desktopKeepTransitionState;
    if (!state) return;
    desktopKeepTransitionState = null;
    if (state.timer) clearTimeout(state.timer);
    if (state.rafId && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(state.rafId);
    }
    if (state.wrap && state.onTransitionEnd && typeof state.wrap.removeEventListener === 'function') {
      state.wrap.removeEventListener('transitionend', state.onTransitionEnd);
    }
    if (state.animTarget && state.onAnimationEnd && typeof state.animTarget.removeEventListener === 'function') {
      state.animTarget.removeEventListener('animationend', state.onAnimationEnd);
    }
    if (state.wrap && state.wrap.style) {
      state.wrap.style.height = '';
      state.wrap.style.transition = '';
      state.wrap.style.overflow = '';
    }
    if (state.composer && state.composer.classList) {
      state.composer.classList.remove('is-expanding');
    }
    if (state.bar && state.bar.classList) {
      state.bar.classList.remove('is-collapsing');
    }
    if (state.ghost && typeof state.ghost.remove === 'function') {
      state.ghost.remove();
    }
  }

  function prepareDesktopKeepTransition(direction) {
    if (!container || keepMotionDisabled()) {
      pendingDesktopKeepTransition = null;
      return;
    }
    const wrap = typeof container.querySelector === 'function' ? container.querySelector('.braindump-keep-wrap') : null;
    const beforeHeight = measureDesktopKeepHeight(wrap);
    let ghost = null;
    if (direction === 'collapse' && beforeHeight > 0 && wrap && typeof wrap.querySelector === 'function') {
      const oldComposer = wrap.querySelector('.braindump-keep-composer');
      ghost = createClosingKeepGhost(oldComposer);
    }
    cancelDesktopKeepTransition();
    pendingDesktopKeepTransition = { direction, beforeHeight, ghost };
  }

  function finalizeDesktopKeepTransition(transition) {
    if (!transition || !container || keepMotionDisabled()) return;
    const wrap = typeof container.querySelector === 'function' ? container.querySelector('.braindump-keep-wrap') : null;
    if (!wrap) return;
    const composer = typeof wrap.querySelector === 'function' ? wrap.querySelector('.braindump-keep-composer') : null;
    const bar = typeof wrap.querySelector === 'function' ? wrap.querySelector('#braindump-keep-bar') : null;
    const animTarget = transition.direction === 'expand' ? composer : bar;
    const afterHeight = measureDesktopKeepHeight(wrap);
    const hasHeightDelta = transition.beforeHeight > 0 && afterHeight > 0 &&
      Math.abs(transition.beforeHeight - afterHeight) >= 2 &&
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function';

    const state = {
      wrap,
      composer,
      bar,
      animTarget,
      ghost: hasHeightDelta ? transition.ghost : null,
      timer: null,
      rafId: 0,
      onTransitionEnd: null,
      onAnimationEnd: null
    };
    desktopKeepTransitionState = state;

    const finish = () => {
      if (desktopKeepTransitionState === state) cancelDesktopKeepTransition();
    };

    if (animTarget && typeof animTarget.addEventListener === 'function') {
      const expectedName = transition.direction === 'expand' ? 'keepComposerExpand' : 'keepBarCollapseIn';
      state.onAnimationEnd = (e) => {
        if (e && e.animationName && e.animationName !== expectedName) return;
        if (!hasHeightDelta) finish();
        else if (animTarget.classList) animTarget.classList.remove(transition.direction === 'expand' ? 'is-expanding' : 'is-collapsing');
      };
      animTarget.addEventListener('animationend', state.onAnimationEnd);
    }

    if (!hasHeightDelta) {
      if (typeof setTimeout === 'function') {
        state.timer = setTimeout(finish, transition.direction === 'expand' ? 260 : 220);
      }
      return;
    }

    if (state.ghost && typeof wrap.appendChild === 'function') {
      wrap.appendChild(state.ghost);
    }
    if (wrap.style) {
      wrap.style.height = transition.beforeHeight + 'px';
      wrap.style.overflow = 'hidden';
      wrap.style.overflow = 'clip';
    }
    void wrap.offsetHeight;

    state.onTransitionEnd = (e) => {
      if (e && e.target === wrap && e.propertyName === 'height') finish();
    };
    if (typeof wrap.addEventListener === 'function') {
      wrap.addEventListener('transitionend', state.onTransitionEnd);
    }
    const durationMs = transition.direction === 'expand' ? 220 : 180;
    if (typeof setTimeout === 'function') {
      state.timer = setTimeout(finish, durationMs + 70);
    }

    state.rafId = window.requestAnimationFrame(() => {
      state.rafId = 0;
      if (desktopKeepTransitionState !== state) return;
      if (wrap.scrollTop) wrap.scrollTop = 0;
      if (wrap.style) {
        wrap.style.transition = transition.direction === 'expand'
          ? 'height var(--motion-in, 220ms) cubic-bezier(0.22, 1, 0.36, 1)'
          : 'height var(--motion-out, 180ms) var(--ease-in-out, cubic-bezier(0.4, 0, 0.2, 1))';
        wrap.style.height = afterHeight + 'px';
      }
      if (state.ghost && state.ghost.classList) {
        state.ghost.classList.add('is-fading-out');
      }
    });
  }

  function focusCollapsedKeepBarSafely() {
    if (!container || typeof container.querySelector !== 'function') return;
    const barTarget = container.querySelector('#keep-bar-trigger') || container.querySelector('#braindump-keep-bar');
    if (barTarget && typeof barTarget.focus === 'function') {
      suppressBarFocusExpand = true;
      try {
        try {
          barTarget.focus({ preventScroll: true });
        } catch (err) {
          barTarget.focus();
        }
      } finally {
        suppressBarFocusExpand = false;
      }
    }
  }

  function restoreDesktopChecklistFocus(itemId, selector) {
    if (!itemId || !isFormVisible || composerType !== 'checklist' || window.innerWidth <= 768 ||
        !container.classList.contains('active') || document.activeElement !== document.body) return;
    const composer = container.querySelector('.braindump-keep-composer[data-composer-type="checklist"]');
    const control = composer && asNodeList(composer.querySelectorAll(selector))
      .find(node => node.dataset && node.dataset.itemId === itemId);
    if (control) control.focus();
  }

  function focusDesktopComposer(targetType) {
    if (!container || typeof container.querySelector !== 'function') return;
    if (targetType === 'checklist') {
      const firstItem = container.querySelector('.composer-item-input');
      if (firstItem && typeof firstItem.focus === 'function') {
        firstItem.focus();
        return;
      }
    }
    if (quillInstance && typeof quillInstance.focus === 'function') {
      quillInstance.focus();
      return;
    }
    const titleInput = container.querySelector('#thought-title');
    if (titleInput && typeof titleInput.focus === 'function') {
      titleInput.focus();
    }
  }

  function expandDesktopComposer(targetType = 'note', emptyCreateOrigin = null) {
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    if (isMobile || !container) return;

    const nextType = targetType === 'checklist' ? 'checklist' : 'note';
    const wasVisible = isFormVisible;
    const prevType = composerType;

    let pendingConvertedText = null;
    if (wasVisible && prevType !== nextType) {
      if (nextType === 'checklist') {
        const { plainText } = getDesktopNoteContent();
        if (convertedChecklistItems) {
          // Match unchanged wording within this draft, including repeated lines.
          // Authored brackets and angle brackets are ordinary text in this path.
          const matches = new Map();
          convertedChecklistItems.forEach((it) => {
            if (!matches.has(it.text)) matches.set(it.text, []);
            matches.get(it.text).push(it);
          });
          draftChecklistItems = plainText.split(/\r?\n/).map((line) => line.trim().slice(0, 500))
            .filter(Boolean).slice(0, 200).map((text) => {
              const sameText = matches.get(text);
              return sameText && sameText.length ? sameText.shift() : { id: generateItemId(), text, completed: false };
            });
          convertedChecklistItems = null;
        } else if (plainText) {
          draftChecklistItems = plainTextToItems(plainText);
        }
      } else {
        syncDraftChecklistInputs();
        convertedChecklistItems = draftChecklistItems.filter((it) => it.text && it.text.trim().length > 0)
          .map((it) => ({ ...it }));
        pendingConvertedText = convertedChecklistItems.map((it) => it.text);
      }
    }

    isFormVisible = true;
    composerType = nextType;
    openKeepMenu = null;
    if (!wasVisible) {
      prepareDesktopKeepTransition('expand');
      desktopEmptyCreateOrigin = emptyCreateOrigin;
      selectedColor = getDefaultNoteColor();
    }
    if (composerType === 'checklist' && draftChecklistItems.length === 0) {
      draftChecklistItems = [{ id: generateItemId(), text: '', completed: false }];
    }

    render();

    if (pendingConvertedText && pendingConvertedText.length && composerType === 'note') {
      if (quillInstance && typeof quillInstance.setText === 'function') {
        quillInstance.setText(pendingConvertedText.join('\n'), 'silent');
      } else {
        const input = quillInstance && quillInstance.root ||
          (typeof container.querySelector === 'function' ? container.querySelector('#thought-input') : null);
        if (input) {
          pendingConvertedText.forEach((text) => {
            const paragraph = document.createElement('p');
            paragraph.textContent = text;
            input.appendChild(paragraph);
          });
        }
      }
    }

    focusDesktopComposer(composerType);
  }

  function commitDesktopComposerIfNonEmpty() {
    if (isCommittingDesktop) return { saved: false };
    if (!container || !isFormVisible) return { saved: false };
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    if (isMobile) return { saved: false };

    isCommittingDesktop = true;
    try {
      const titleEl = typeof container.querySelector === 'function' ? container.querySelector('#thought-title') : null;
      const title = titleEl ? String(titleEl.value || '').trim() : '';
      const folderEl = typeof container.querySelector === 'function' ? container.querySelector('#thought-folder') : null;
      const folder = folderEl ? (folderEl.value || '') : '';

      if (composerType === 'checklist') {
        syncDraftChecklistInputs();
        const validItems = draftChecklistItems
          .map((it) => ({
            ...it,
            text: String(it.text || '').trim().slice(0, 500)
          }))
          .filter((it) => it.text.length > 0);

        if (validItems.length === 0 && !title) {
          prepareDesktopKeepTransition('collapse');
          resetDesktopComposerDraft();
          render();
          return { saved: false };
        }

        const text = itemsToPlainText(validItems);
        const noteColor = selectedColor || getDefaultNoteColor();
        const created = window.MJStorage.addItem('mj_braindump', {
          title: title || '',
          text: text,
          type: 'checklist',
          items: validItems,
          color: noteColor,
          pinned: false,
          archived: false,
          folder: folder,
          courseId: currentCourse || '',
          tags: []
        });
        const savedId = created && created.id ? created.id : null;
        lastAddedNoteId = savedId;
        if (savedId) revealEmptyStateCreation(desktopEmptyCreateOrigin, folder);
        prepareDesktopKeepTransition('collapse');
        resetDesktopComposerDraft();
        switchFromBinToAll();
        render();
        if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
          window.Dashboard.render();
        }
        showBrainDumpUndoToast(t('quick_capture.note_saved', 'Note saved'), savedId);
        runPostSaveNoteIntelligence(savedId, title, text);
        return { saved: true, id: savedId };
      }

      const { textHTML, plainText } = getDesktopNoteContent();
      if (!plainText && !title) {
        prepareDesktopKeepTransition('collapse');
        resetDesktopComposerDraft();
        render();
        return { saved: false };
      }

      const noteColor = selectedColor || getDefaultNoteColor();
      const created = window.MJStorage.addItem('mj_braindump', {
        title: title || '',
        text: textHTML,
        color: noteColor,
        pinned: false,
        archived: false,
        folder: folder,
        courseId: currentCourse || '',
        tags: []
      });
      const savedId = created && created.id ? created.id : null;
      lastAddedNoteId = savedId;
      if (savedId) revealEmptyStateCreation(desktopEmptyCreateOrigin, folder);
      prepareDesktopKeepTransition('collapse');
      resetDesktopComposerDraft();
      switchFromBinToAll();
      render();
      if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
        window.Dashboard.render();
      }
      showBrainDumpUndoToast(t('quick_capture.note_saved', 'Note saved'), savedId);
      runPostSaveNoteIntelligence(savedId, title, plainText);
      return { saved: true, id: savedId };
    } finally {
      isCommittingDesktop = false;
    }
  }

  function bindGlobalDesktopAndLifecycleListeners() {
    if (!desktopListenersAttached && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      desktopListenersAttached = true;

      document.addEventListener('mousedown', function(e) {
        const target = e && e.target;
        if (!target || typeof target.closest !== 'function') {
          pointerStartedInsideKeep = false;
          return;
        }
        pointerStartedInsideKeep = Boolean(
          target.closest('.braindump-keep-composer') ||
          target.closest('#braindump-keep-bar')
        );
      }, true);

      document.addEventListener('mouseup', function() {
        if (!pointerStartedInsideKeep) return;
        setTimeout(() => {
          pointerStartedInsideKeep = false;
        }, 0);
      }, true);

      document.addEventListener('click', function(e) {
        const startedInside = pointerStartedInsideKeep;
        pointerStartedInsideKeep = false;
        const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
        if (isMobile || !isFormVisible || !container) return;
        if (startedInside || (e && e._mjKeepInternal)) return;
        const target = e && e.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('.braindump-keep-composer')) return;
        if (target.closest('#braindump-keep-bar')) return;
        if (target.closest('.modal-overlay')) return;
        if (target.closest('.toast') || target.closest('#toast-container')) return;
        if (target.closest('.themed-select-popover') || target.closest('.themed-select-scrim')) return;
        commitDesktopComposerIfNonEmpty();
      });

      document.addEventListener('keydown', function(e) {
        if (!e || e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
        const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
        if (isMobile || !isFormVisible || !container) return;
        if (e.defaultPrevented) return;
        if (typeof document.querySelector === 'function') {
          if (document.querySelector('.modal-overlay.active') ||
              document.querySelector('#search-overlay.active') ||
              document.querySelector('#mobile-create-menu.active')) {
            return;
          }
        }
        if (typeof window !== 'undefined' && window.App && typeof window.App.getLayers === 'function' && window.App.getLayers().length > 0) {
          return;
        }
        if (findOpenCardMenu()) return;

        if (openKeepMenu) {
          const returnSel = openKeepMenu === 'color' ? '#keep-color-btn' : '#keep-ai-menu-btn';
          const returnBtn = typeof container.querySelector === 'function' ? container.querySelector(returnSel) : null;
          if (e.preventDefault) e.preventDefault();
          if (e.stopPropagation) e.stopPropagation();
          setKeepMenu(null);
          if (returnBtn && typeof returnBtn.focus === 'function') returnBtn.focus();
          return;
        }

        const folderMenu = (typeof container.querySelector === 'function' && container.querySelector('#quick-folder-dropdown-menu'))
          || (typeof document.getElementById === 'function' && document.getElementById('quick-folder-dropdown-menu'));
        if (folderMenu && folderMenu.classList && folderMenu.classList.contains('open')) {
          if (e.preventDefault) e.preventDefault();
          if (e.stopPropagation) e.stopPropagation();
          folderMenu.classList.remove('open');
          const folderBtn = (typeof container.querySelector === 'function' && container.querySelector('#quick-folder-trigger'))
            || (typeof document.getElementById === 'function' && document.getElementById('quick-folder-trigger'));
          if (folderBtn && typeof folderBtn.setAttribute === 'function') folderBtn.setAttribute('aria-expanded', 'false');
          if (folderBtn && typeof folderBtn.focus === 'function') folderBtn.focus();
          return;
        }

        if (e.preventDefault) e.preventDefault();
        commitDesktopComposerIfNonEmpty();
        focusCollapsedKeepBarSafely();
      });
    }

    if (!lifecycleListenersAttached) {
      lifecycleListenersAttached = true;
      const NOTE_DRAFT_KEY = 'mj_note_draft';
      const saveNoteDraftSync = () => {
        const modal = typeof document !== 'undefined' && typeof document.getElementById === 'function'
          ? document.getElementById('modal-view-braindump')
          : null;
        if (!modal || !modal.classList || !modal.classList.contains('active') || !modal.dataset || modal.dataset.dirty !== 'true') {
          return;
        }
        try {
          if (typeof localStorage === 'undefined' || !localStorage) return;
          const id = modal.dataset.id || '';
          const isNew = modal.dataset.isNew === 'true' || !id;
          const type = modal.dataset.type === 'checklist' ? 'checklist' : 'note';
          const titleEl = modal.querySelector('#view-braindump-title');
          const folderEl = modal.querySelector('#view-braindump-folder');
          const courseEl = modal.querySelector('#view-braindump-course');
          const title = titleEl ? String(titleEl.value || '') : '';
          const text = type === 'note' ? getModalNoteHtml(modal) : '';
          const plain = type === 'note' ? getModalNotePlainText(modal) : '';
          // The draft must hold what the open checklist shows, including edits to an
          // existing checklist. Reading the "new items" list instead captured an
          // empty set for an existing checklist and the edits were lost.
          const items = type === 'checklist' ? modalChecklistState(modal).items : null;
          const hasBody = type === 'checklist'
            ? (Array.isArray(items) && items.some(it => it && it.text && it.text.trim()))
            : Boolean(plain && plain.trim());
          if (!title.trim() && !hasBody) {
            localStorage.removeItem(NOTE_DRAFT_KEY);
            return;
          }
          localStorage.setItem(NOTE_DRAFT_KEY, JSON.stringify({
            id,
            isNew,
            type,
            title,
            text,
            plain,
            items,
            folder: folderEl ? (folderEl.value || '') : '',
            courseId: courseEl ? (courseEl.value || '') : '',
            color: modal.dataset.color || getDefaultNoteColor(),
            updatedAt: Date.now()
          }));
        } catch (e) {}
      };
      const restoreNoteDraftIfNeeded = () => {
        try {
          if (typeof localStorage === 'undefined' || !localStorage) return;
          const raw = localStorage.getItem(NOTE_DRAFT_KEY);
          if (!raw) return;
          localStorage.removeItem(NOTE_DRAFT_KEY);
          const draft = JSON.parse(raw);
          if (!draft || typeof draft !== 'object') return;
          const existing = window.MJStorage ? window.MJStorage.getData('mj_braindump') : [];
          if (draft.isNew) {
            const alreadySaved = existing.some(n => n && (n.title || '') === (draft.title || '').trim() &&
              ((draft.type === 'checklist' && Array.isArray(n.items) && JSON.stringify(n.items.map(i => i.text)) === JSON.stringify((draft.items || []).map(i => i.text))) ||
               (draft.type !== 'checklist' && (n.text || '') === (draft.text || ''))));
            if (alreadySaved) return;
            openNewThoughtModal(draft.type === 'checklist' ? 'checklist' : 'note', draft.folder || undefined);
          } else if (draft.id && window.MJStorage && window.MJStorage.getItem('mj_braindump', draft.id)) {
            const stored = window.MJStorage.getItem('mj_braindump', draft.id);
            // A checklist edit usually leaves the title and text alone, so the rows
            // have to be part of "is this draft already saved".
            const sameRows = draft.type === 'checklist' && Array.isArray(draft.items)
              ? JSON.stringify((stored && Array.isArray(stored.items) ? stored.items : []).map(it => [it.id, it.text || '', !!it.completed]))
                === JSON.stringify(draft.items.map(it => [it.id, it.text || '', !!it.completed]))
              : true;
            if (stored && sameRows && (stored.title || '') === (draft.title || '').trim() && (stored.text || '') === (draft.text || '')) return;
            // Reopen the existing note with the draft's checklist rows, not the stored
            // ones: the editor renders an existing checklist from the record it opens.
            const restoredItems = draft.type === 'checklist' && Array.isArray(draft.items) && draft.items.length
              ? draft.items
              : null;
            openThoughtModal(draft.id, restoredItems ? { ...stored, items: restoredItems } : undefined);
          } else {
            return;
          }
          const modal = document.getElementById('modal-view-braindump');
          if (!modal) return;
          const titleEl = modal.querySelector('#view-braindump-title');
          if (titleEl) titleEl.value = draft.title || '';
          if (draft.type === 'checklist' && Array.isArray(draft.items) && draft.isNew) {
            modalNewChecklistItems = draft.items;
            renderModalChecklist('');
          } else if (draft.type === 'checklist' && Array.isArray(draft.items) && !draft.isNew) {
            // Already rendered from the draft by the open above; keep the row list in
            // the same place the rest of the checklist code reads it.
            renderModalChecklist(draft.id);
          } else if (window.modalQuillInstance && window.modalQuillInstance.clipboard) {
            window.modalQuillInstance.clipboard.dangerouslyPasteHTML(window.sanitizeHTML ? window.sanitizeHTML(draft.text || '') : (draft.text || ''), 'silent');
          } else {
            const ed = document.getElementById('view-braindump-editor');
            if (ed) ed.innerHTML = window.sanitizeHTML ? window.sanitizeHTML(draft.text || '') : (draft.text || '');
          }
          if (draft.color) applyModalColor(modal, draft.color);
          if (draft.courseId) populateCourseSelect(document.getElementById('view-braindump-course'), draft.courseId);
          markModalDirty(modal);
        } catch (e) {}
      };
      const handlePageLeave = () => {
        const modal = typeof document !== 'undefined' && typeof document.getElementById === 'function'
          ? document.getElementById('modal-view-braindump')
          : null;
        if (modal && modal.classList && modal.classList.contains('active') && modal.dataset && modal.dataset.dirty === 'true') {
          saveNoteDraftSync();
          commitModalIfDirty();
        }
        const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
        if (!isMobile && isFormVisible) {
          commitDesktopComposerIfNonEmpty();
        }
      };

      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', function() {
          if (document.visibilityState === 'hidden') {
            handlePageLeave();
          }
        });
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', handlePageLeave);
        window.addEventListener('beforeunload', saveNoteDraftSync);
        window.addEventListener('storage:ready', function() {
          if (container && container.classList && container.classList.contains('active')) {
            render();
          }
          restoreNoteDraftIfNeeded();
        });
        if (window.MJStorage && typeof window.MJStorage.isReady === 'function' && window.MJStorage.isReady()) {
          setTimeout(restoreNoteDraftIfNeeded, 0);
        }
        window.addEventListener('mj:data-changed', function(e) {
          const detail = e && e.detail;
          if (detail && detail.action === 'peer' && (detail.key === 'mj_braindump' || detail.key === '*')) {
            const session = openedModalSnapshot;
            if (session && session.id) {
              const latest = window.MJStorage.getItem('mj_braindump', session.id);
              const status = document.getElementById('note-save-status');
              if (status && JSON.stringify(latest) !== JSON.stringify(session.base)) {
                status.textContent = latest ? t('braindump.save_conflict') : t('braindump.note_unavailable');
              }
            }
            if (container && container.classList.contains('active')) render();
          } else if (container && !isInternalUpdate && detail && detail.key === 'mj_braindump_bin') {
            render();
          }
        });
      }
    }
  }

  function init() {
    function update(actionFn, cardMenuFocus, folderFocus) {
      if (actionFn) {
        isInternalUpdate = true;
        try {
          actionFn();
        } finally {
          isInternalUpdate = false;
        }
      }
      function renderUpdate() {
        // Menu close returns focus to the old trigger. A transition can delay render.
        const restore = cardMenuFocus && document.activeElement === cardMenuFocus.trigger &&
          container.classList.contains('active');
        const restoreFolder = folderFocus && document.activeElement === folderFocus &&
          container.classList.contains('active');
        render();
        if (document.activeElement !== document.body || !container.classList.contains('active')) return;
        if (restoreFolder) {
          const filter = container.querySelector('.folder-tab-pill[aria-pressed="true"]');
          if (filter && filter.getClientRects().length) filter.focus();
          return;
        }
        if (!restore) return;

        const card = Array.from(container.querySelectorAll('.braindump-card'))
          .find(el => el.dataset.id === cardMenuFocus.id);
        const target = card ? card.querySelector('.card-more-btn')
          : container.querySelector('.filter-btn[aria-selected="true"]');
        if (target && target.getClientRects().length) target.focus();
      }

      if (typeof document !== 'undefined' && document.startViewTransition) {
        document.startViewTransition(renderUpdate);
      } else {
        renderUpdate();
      }
    }

    bindGlobalDesktopAndLifecycleListeners();

    if (container) {
      container.addEventListener('focusin', function(e) {
        if (suppressBarFocusExpand) return;
        const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
        if (isMobile || isFormVisible) return;
        const target = e && e.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('#keep-bar-checklist-btn') || target.closest('#keep-bar-note-btn')) return;
        if (target.closest('#keep-bar-trigger') || target.id === 'braindump-keep-bar') {
          expandDesktopComposer('note');
        }
      });

      containerClickHandler = function(e) {
        if (e.target.closest('.empty-state-cta[data-empty-action="add-thought"]')) {
          e._mjKeepInternal = true;
          const isMobile = typeof window !== 'undefined' &&
            ((window.MobileNav && typeof window.MobileNav.isMobile === 'function' && window.MobileNav.isMobile()) ||
              window.innerWidth <= 768);
          const origin = getEmptyCreateOrigin();
          if (isMobile) {
            openNewThoughtModal('note', currentFolder, origin);
          } else {
            expandDesktopComposer('note', origin);
          }
          return;
        }
        if (e.target.closest('#keep-bar-checklist-btn')) {
          e._mjKeepInternal = true;
          expandDesktopComposer('checklist');
          return;
        }
        if (e.target.closest('#keep-bar-note-btn') || e.target.closest('#braindump-keep-bar')) {
          e._mjKeepInternal = true;
          expandDesktopComposer('note');
          return;
        }
        if (e.target.closest('#keep-close-btn')) {
          e._mjKeepInternal = true;
          setKeepMenu(null);
          closeQuickFolderMenu();
          commitDesktopComposerIfNonEmpty();
          focusCollapsedKeepBarSafely();
          return;
        }
        if (e.target.closest('#keep-toggle-type-btn')) {
          e._mjKeepInternal = true;
          setKeepMenu(null);
          closeQuickFolderMenu();
          expandDesktopComposer(composerType === 'checklist' ? 'note' : 'checklist');
          return;
        }
        if (e.target.closest('#keep-color-btn')) {
          e._mjKeepInternal = true;
          e.stopPropagation();
          closeQuickFolderMenu();
          setKeepMenu(openKeepMenu === 'color' ? null : 'color');
          return;
        }
        if (e.target.closest('#keep-ai-menu-btn')) {
          e._mjKeepInternal = true;
          e.stopPropagation();
          closeQuickFolderMenu();
          setKeepMenu(openKeepMenu === 'ai' ? null : 'ai');
          return;
        }
        if (e.target.closest('#keep-ai-menu .ai-toolbar-btn')) {
          e._mjKeepInternal = true;
          setKeepMenu(null);
          return;
        }
        if (e.target.closest('#composer-add-item-btn')) {
          e._mjKeepInternal = true;
          syncDraftChecklistInputs();
          if (draftChecklistItems.length >= 200) {
            window.App.showToast(t('braindump.max_items_reached'), 'warning');
            return;
          }
          const newItem = { id: generateItemId(), text: '', completed: false };
          draftChecklistItems.push(newItem);
          render();
          restoreDesktopChecklistFocus(newItem.id, '.composer-item-input');
          return;
        }
        if (e.target.closest('.composer-item-check')) {
          e._mjKeepInternal = true;
          syncDraftChecklistInputs();
          const check = e.target.closest('.composer-item-check');
          const itemId = check.dataset.itemId;
          const focusId = e.detail === 0 && document.activeElement === check ? itemId : null;
          draftChecklistItems = reorderOnToggle(draftChecklistItems, itemId);
          render();
          restoreDesktopChecklistFocus(focusId, '.composer-item-check');
          return;
        }
        if (e.target.closest('.composer-move-up-btn')) {
          e._mjKeepInternal = true;
          syncDraftChecklistInputs();
          const btn = e.target.closest('.composer-move-up-btn');
          const itemId = btn.dataset.itemId;
          const idx = draftChecklistItems.findIndex(it => it.id === itemId);
          if (idx > 0) {
            const temp = draftChecklistItems[idx - 1];
            draftChecklistItems[idx - 1] = draftChecklistItems[idx];
            draftChecklistItems[idx] = temp;
            const focusId = e.detail === 0 && document.activeElement === btn ? itemId : null;
            render();
            restoreDesktopChecklistFocus(focusId, '.composer-move-up-btn');
          }
          return;
        }
        if (e.target.closest('.composer-move-down-btn')) {
          e._mjKeepInternal = true;
          syncDraftChecklistInputs();
          const btn = e.target.closest('.composer-move-down-btn');
          const itemId = btn.dataset.itemId;
          const idx = draftChecklistItems.findIndex(it => it.id === itemId);
          if (idx >= 0 && idx < draftChecklistItems.length - 1) {
            const temp = draftChecklistItems[idx + 1];
            draftChecklistItems[idx + 1] = draftChecklistItems[idx];
            draftChecklistItems[idx] = temp;
            const focusId = e.detail === 0 && document.activeElement === btn ? itemId : null;
            render();
            restoreDesktopChecklistFocus(focusId, '.composer-move-down-btn');
          }
          return;
        }
        if (e.target.closest('.composer-delete-btn')) {
          e._mjKeepInternal = true;
          syncDraftChecklistInputs();
          const btn = e.target.closest('.composer-delete-btn');
          const itemId = btn.dataset.itemId;
          const restoreFocus = e.detail === 0 && document.activeElement === btn;
          const index = restoreFocus ? draftChecklistItems.findIndex(it => it.id === itemId) : -1;
          draftChecklistItems = draftChecklistItems.filter(it => it.id !== itemId);
          if (draftChecklistItems.length === 0) {
            draftChecklistItems = [{ id: generateItemId(), text: '', completed: false }];
          }
          const focusId = index < 0 ? null : draftChecklistItems[Math.min(index, draftChecklistItems.length - 1)].id;
          render();
          restoreDesktopChecklistFocus(focusId, '.composer-item-input');
          return;
        }
        if (e.target.closest('.color-circle')) {
          e._mjKeepInternal = true;
          e.stopPropagation();
          const circle = e.target.closest('.color-circle');
          selectedColor = circle.dataset.color;
          const colorMenu = container.querySelector('#keep-color-menu');
          const restoreFocus = openKeepMenu === 'color' && e.detail === 0 && document.activeElement === circle &&
            colorMenu && colorMenu.contains(circle);
          if (colorMenu && typeof colorMenu.querySelectorAll === 'function') {
            colorMenu.querySelectorAll('.color-circle').forEach((btn) => {
              const isMatch = btn.dataset && btn.dataset.color === selectedColor;
              if (btn.classList) btn.classList.toggle('selected', isMatch);
              if (typeof btn.setAttribute === 'function') btn.setAttribute('aria-checked', isMatch ? 'true' : 'false');
              if (btn.style) btn.style.border = isMatch ? '2px solid var(--text-primary)' : '1px solid var(--border)';
            });
          }
          const composerEl = container.querySelector('.braindump-keep-composer');
          if (composerEl && composerEl.dataset) {
            composerEl.dataset.color = selectedColor;
          }
          setKeepMenu(null);
          if (restoreFocus && (document.activeElement === document.body || document.activeElement === circle)) {
            const trigger = container.querySelector('#keep-color-btn');
            if (trigger && typeof trigger.focus === 'function') trigger.focus();
          }
          return;
        }
        if (e.target.closest('#open-add-folder-btn')) {
          openNewFolderForm();
          return;
        }
        if (e.target.closest('.rename-folder-btn')) {
          e.stopPropagation();
          const fName = e.target.closest('.rename-folder-btn').dataset.folder;
          const titleEl = document.getElementById('folder-form-modal-title');
          if (titleEl) {
            titleEl.dataset.i18n = 'braindump.rename_folder';
            titleEl.textContent = t('braindump.rename_folder', 'Rename Folder');
          }
          const badgeIcon = document.getElementById('folder-form-modal-icon');
          if (badgeIcon) badgeIcon.setAttribute('data-lucide', 'edit-2');
          document.getElementById('folder-name-input').value = fName;
          document.getElementById('folder-old-name').value = fName;
          window.App.openModal('modal-folder-form');
          if (window.lucide) window.lucide.createIcons();
          return;
        }
        if (e.target.closest('.delete-folder-btn')) {
          e.stopPropagation();
          const deleteTrigger = e.target.closest('.delete-folder-btn');
          const fName = deleteTrigger.dataset.folder;
          window.App.confirmDelete((keyboardEvent) => {
            const restoreFocus = keyboardEvent && document.activeElement === deleteTrigger &&
              container.classList.contains('active');
            window.Folders.deleteFolder(fName);
            window.App.showToast(t('braindump.folder_deleted', 'Folder "{name}" deleted. Notes moved to General.', { name: fName }), 'info');
            selectFolder(null);
            render();
            if (restoreFocus && document.activeElement === document.body && container.classList.contains('active') &&
                !document.querySelector('.modal-overlay.active, dialog[open]')) {
              const allFolders = container.querySelector('.folder-tab-pill[data-all-folders]');
              if (allFolders && visibleNotesTab(allFolders)) allFolders.focus();
            }
          }, { passKeyboardEvent: true });
          return;
        }
        if (e.target.closest('.folder-tab-pill')) {
          const pill = e.target.closest('.folder-tab-pill');
          update(() => {
            selectFolder(pill.hasAttribute('data-all-folders') ? null : pill.dataset.folder);
          }, null, pill);
          return;
        }
        if (e.target.closest('#open-courses-manager-btn')) {
          openCoursesManager();
          return;
        }
        if (e.target.closest('.course-tab-pill')) {
          const coursePill = e.target.closest('.course-tab-pill');
          update(() => {
            selectCourse(coursePill.hasAttribute('data-all-courses') ? null : coursePill.dataset.courseId);
          }, null, coursePill);
          return;
        }
        if (e.target.closest('.filter-btn')) {
          update(() => {
            selectFilter(e.target.closest('.filter-btn').dataset.filter);
          });
          return;
        }
        if (e.target.closest('.view-toggle-btn')) {
          const vBtn = e.target.closest('.view-toggle-btn');
          const view = vBtn.dataset.view;
          if (window.Settings && window.Settings.setNoteSetting) {
            window.Settings.setNoteSetting('defaultView', view);
          }
          update(() => render());
          return;
        }
        if (e.target.closest('.card-more-btn')) {
          e.stopPropagation();
          openCardMenu(e.target.closest('.card-more-btn'));
          return;
        }
        if (e.target.closest('.share-card-btn')) {
          e.stopPropagation();
          const id = cardIdFromTarget(e.target);
          const fromMenu = !!e.target.closest('.card-actions-menu');
          const item = window.MJStorage.getItem('mj_braindump', id);
          if (fromMenu) {
            if (item && window.Share) handoffCardMenuToModal('modal-share-card');
            else closeCardMenu();
          }
          if (item && window.Share) {
            const isChecklist = item.type === 'checklist' && Array.isArray(item.items);
            const items = isChecklist ? item.items.map((it) => ({ text: it.text || '', completed: !!it.completed })) : null;
            const nonempty = items ? items.some((it) => (it.text || '').trim()) : false;
            if (isChecklist && !nonempty && !(item.title || '').trim()) {
              if (window.App && window.App.showToast) window.App.showToast(t('braindump.note_empty', 'Note cannot be empty'), 'error');
            } else {
              const payload = {
                title: item.title || '',
                text: item.text,
                dateValue: item.createdAt,
                theme: 'yellow'
              };
              if (items) payload.items = items;
              window.Share.openCardModal(payload);
            }
          }
          return;
        }
        if (e.target.closest('.pin-btn')) {
          e.stopPropagation();
          const id = cardIdFromTarget(e.target);
          const menu = e.target.closest('.card-actions-menu');
          const pinFocus = menu && e.detail === 0 && menu.contains(document.activeElement) &&
            container.classList.contains('active') ? { id, trigger: menu._mjBtn } : null;
          if (menu) closeCardMenu();
          update(() => {
            const item = window.MJStorage.getItem('mj_braindump', id);
            window.MJStorage.updateItem('mj_braindump', id, { pinned: !item.pinned });
          }, pinFocus);
          return;
        }
        const archiveButton = e.target.closest('.archive-btn');
        if (archiveButton) {
          e.stopPropagation();
          const id = cardIdFromTarget(e.target);
          const menu = archiveButton.closest('.card-actions-menu');
          const archiveFocus = menu && e.detail === 0 && document.activeElement === archiveButton &&
            container.classList.contains('active') ? { id, trigger: menu._mjBtn } : null;
          if (menu) closeCardMenu();
          update(() => {
            const item = window.MJStorage.getItem('mj_braindump', id);
            window.MJStorage.updateItem('mj_braindump', id, { archived: !item.archived });
          }, archiveFocus);
          return;
        }
        if (e.target.closest('#btn-empty-bin')) {
          e.stopPropagation();
          const performEmpty = () => {
            update(() => {
              if (window.MJStorage && typeof window.MJStorage.emptyBin === 'function') {
                window.MJStorage.emptyBin();
              }
            });
          };
          if (window.App && typeof window.App.confirmDelete === 'function') {
            window.App.confirmDelete(performEmpty, {
              message: t('braindump.confirm_empty_bin', 'Delete all notes in the Bin forever? This cannot be undone.'),
              confirmLabel: t('braindump.empty_bin', 'Empty Bin')
            });
          } else {
            performEmpty();
          }
          return;
        }
        const restoreButton = e.target.closest('.bin-restore-btn');
        if (restoreButton) {
          e.stopPropagation();
          const id = cardIdFromTarget(e.target);
          const menu = restoreButton.closest('.card-actions-menu');
          const restoreFocus = menu && e.detail === 0 && document.activeElement === restoreButton &&
            container.classList.contains('active') ? { id, trigger: menu._mjBtn } : null;
          if (menu) closeCardMenu();
          let restored = false;
          update(() => {
            if (window.MJStorage && typeof window.MJStorage.restoreFromBin === 'function') {
              restored = window.MJStorage.restoreFromBin(id);
            }
          }, restoreFocus);
          if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
            window.Dashboard.render();
          }
          if (restored && window.App && typeof window.App.showToast === 'function') {
            window.App.showToast(t('braindump.restored', 'Note restored'), 'success');
          }
          return;
        }
        if (e.target.closest('.bin-delete-forever-btn')) {
          e.stopPropagation();
          const id = cardIdFromTarget(e.target);
          const fromMenu = !!e.target.closest('.card-actions-menu');
          const shouldConfirm = window.Settings ? (window.Settings.getNoteSetting('confirmDelete') !== false) : true;
          const performDeleteForever = () => {
            update(() => {
              if (window.MJStorage && typeof window.MJStorage.deleteFromBinForever === 'function') {
                window.MJStorage.deleteFromBinForever(id);
              }
            });
          };
          if (shouldConfirm && window.App && typeof window.App.confirmDelete === 'function') {
            if (fromMenu) handoffCardMenuToModal('modal-confirm');
            window.App.confirmDelete(performDeleteForever, {
              message: t('braindump.confirm_delete_forever', 'Delete this note forever? This cannot be undone.'),
              confirmLabel: t('braindump.delete_forever', 'Delete forever')
            });
          } else {
            if (fromMenu) closeCardMenu();
            performDeleteForever();
          }
          return;
        }
        const deleteButton = e.target.closest('.delete-btn');
        if (deleteButton) {
          e.stopPropagation();
          const id = cardIdFromTarget(e.target);
          const menu = deleteButton.closest('.card-actions-menu');
          const deleteFocus = menu && e.detail === 0 && document.activeElement === deleteButton &&
            container.classList.contains('active') ? { id, trigger: menu._mjBtn } : null;
          if (menu) closeCardMenu();
          let moved = false;
          let moveFailed = false;
          update(() => {
            if (window.MJStorage && typeof window.MJStorage.moveToBin === 'function') {
              try {
                moved = window.MJStorage.moveToBin('mj_braindump', id);
              } catch (err) {
                moveFailed = true;
                console.error('Move to bin failed:', err);
              }
            } else if (window.MJStorage && typeof window.MJStorage.deleteItem === 'function') {
              window.MJStorage.deleteItem('mj_braindump', id);
            }
          }, deleteFocus);
          if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
            window.Dashboard.render();
          }
          if (moveFailed) {
            if (window.App && typeof window.App.showToast === 'function') {
              window.App.showToast(t('braindump.bin_write_failed', 'Could not move note to Bin'), 'error');
            }
            return;
          }
          if (moved && typeof moved === 'object' && window.App && typeof window.App.showToast === 'function') {
            announceAfterWrite(() => window.App.showToast(t('braindump.moved_to_bin', 'Moved to Bin'), 'info', {
              actionLabel: t('common.undo', 'Undo'),
              onAction: () => {
                update(() => {
                  if (window.MJStorage && typeof window.MJStorage.restoreFromBin === 'function') {
                    window.MJStorage.restoreFromBin(id);
                  }
                });
                if (typeof window !== 'undefined' && window.Dashboard && typeof window.Dashboard.render === 'function') {
                  window.Dashboard.render();
                }
                if (window.App && typeof window.App.showToast === 'function') {
                  announceAfterWrite(() => window.App.showToast(t('braindump.restored', 'Note restored'), 'info'));
                }
              }
            }));
          } else if (moved === true && window.App && typeof window.App.showToast === 'function') {
            window.App.showToast(t('braindump.note_deleted', 'Note deleted'), 'info');
          }
          return;
        }
        if (e.target.closest('#quick-folder-trigger')) {
          e._mjKeepInternal = true;
          e.stopPropagation();
          cancelDesktopKeepTransition();
          setKeepMenu(null);
          const menu = (typeof container.querySelector === 'function' && container.querySelector('#quick-folder-dropdown-menu'))
            || document.getElementById('quick-folder-dropdown-menu');
          if (menu) {
            menu.classList.toggle('open');
            const trigger = e.target.closest('#quick-folder-trigger');
            if (trigger && typeof trigger.setAttribute === 'function' && typeof menu.classList.contains === 'function') {
              trigger.setAttribute('aria-expanded', String(menu.classList.contains('open')));
            }
          }
          return;
        }
        if (e.target.closest('#quick-folder-dropdown-menu .custom-folder-option')) {
          e._mjKeepInternal = true;
          e.stopPropagation();
          const opt = e.target.closest('.custom-folder-option');
          const selected = opt.dataset.folder;
          const hiddenInput = (typeof container.querySelector === 'function' && container.querySelector('#thought-folder'))
            || document.getElementById('thought-folder');
          const labelEl = (typeof container.querySelector === 'function' && container.querySelector('#quick-folder-selected-name'))
            || document.getElementById('quick-folder-selected-name');
          const menu = (typeof container.querySelector === 'function' && container.querySelector('#quick-folder-dropdown-menu'))
            || document.getElementById('quick-folder-dropdown-menu');
          if (hiddenInput) hiddenInput.value = selected;
          if (labelEl) labelEl.textContent = selected ? translateFolderName(selected) : t('braindump.general_folder', 'General');
          populateFolderDropdownMenu(menu, selected);
          if (menu && menu.classList) {
            menu.classList.remove('open');
            const folderBtn = (typeof container.querySelector === 'function' && container.querySelector('#quick-folder-trigger'))
              || (typeof document.getElementById === 'function' && document.getElementById('quick-folder-trigger'));
            if (folderBtn && typeof folderBtn.setAttribute === 'function') folderBtn.setAttribute('aria-expanded', 'false');
          }
          if (e.detail === 0) {
            const trigger = labelEl && labelEl.closest('button, [role="button"]');
            if (trigger && typeof trigger.focus === 'function') {
              try {
                trigger.focus({ preventScroll: true });
              } catch (err) {
                trigger.focus();
              }
            }
          }
          return;
        }
        if (e.target.closest('#quick-folder-dropdown-menu #dropdown-new-folder-action')) {
          e._mjKeepInternal = true;
          e.stopPropagation();
          closeQuickFolderMenu();
          if (window.innerWidth > 768) {
            const trigger = (typeof container.querySelector === 'function' && container.querySelector('#quick-folder-trigger'))
              || document.getElementById('quick-folder-trigger');
            if (trigger && typeof trigger.focus === 'function') {
              trigger.focus();
            }
          }
          openNewFolderForm();
          return;
        }
        if (!e.target.closest('#quick-folder-dropdown-container')) {
          closeQuickFolderMenu();
        }
        if (e.target.closest('.braindump-keep-composer')) {
          e._mjKeepInternal = true;
          if (!e.target.closest('.keep-popover-wrap')) {
            setKeepMenu(null);
          }
          return;
        }
        const clickedCard = e.target.closest('.braindump-card');
        if (clickedCard) {
          const openMenu = findOpenCardMenu();
          if (openMenu && !e.target.closest('.card-actions-menu') && !e.target.closest('.card-more-btn')) {
            closeCardMenu();
            return;
          }
          if ((clickedCard.classList && clickedCard.classList.contains('braindump-bin-card')) || (clickedCard.dataset && clickedCard.dataset.bin === 'true')) {
            const moreBtn = typeof clickedCard.querySelector === 'function' ? clickedCard.querySelector('.card-more-btn') : null;
            if (moreBtn) openCardMenu(moreBtn);
            return;
          }
          // App records the active element when opening the editor, including on card taps.
          const opener = typeof clickedCard.querySelector === 'function' ? clickedCard.querySelector('.braindump-card-open') : null;
          if (opener) {
            opener.focus({ preventScroll: true });
            editorCard = clickedCard;
          }
          openThoughtModal(clickedCard.dataset.id);
        }
      };
      container.addEventListener('click', containerClickHandler);

      container.addEventListener('input', function(e) {
        if (e.target.classList.contains('composer-item-input')) {
          const input = e.target;
          const itemId = input.dataset.itemId;
          const target = draftChecklistItems.find(it => it.id === itemId);
          if (target) {
            target.text = (input.value || '').slice(0, 500);
            const row = input.closest('.braindump-checklist-item');
            const checkbox = row && row.querySelector('.composer-item-check');
            if (checkbox) checkbox.setAttribute('aria-label', checklistCheckLabel(target));
            const deletion = row && row.querySelector('.composer-delete-btn');
            if (deletion) deletion.setAttribute('aria-label', checklistDeleteLabel(target.text));
            const moveUp = row && row.querySelector('.composer-move-up-btn');
            const moveDown = row && row.querySelector('.composer-move-down-btn');
            if (moveUp) moveUp.setAttribute('aria-label', checklistActionLabel(t('braindump.move_item_up'), target.text));
            if (moveDown) moveDown.setAttribute('aria-label', checklistActionLabel(t('braindump.move_item_down'), target.text));
          }
        }
      });

      container.addEventListener('keydown', function(e) {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter' && e.target.classList.contains('composer-item-input')) {
          if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
          e.preventDefault();
          if (e.repeat) return;
          if (draftChecklistItems.length >= 200) {
            window.App.showToast(t('braindump.max_items_reached'), 'warning');
            return;
          }
          const input = e.target;
          const itemId = input.dataset.itemId;
          const idx = draftChecklistItems.findIndex(it => it.id === itemId);
          const newItem = { id: generateItemId(), text: '', completed: false };
          if (idx !== -1) {
            draftChecklistItems.splice(idx + 1, 0, newItem);
          } else {
            draftChecklistItems.push(newItem);
          }
          render();
          restoreDesktopChecklistFocus(newItem.id, '.composer-item-input');
        }
      });
    }

    const viewModal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    if (viewModal) {
      viewModal.addEventListener('click', function(e) {
        const moreActionsTrigger = e.target.closest('#note-more-actions-btn');
        if (moreActionsTrigger) {
          e.stopPropagation();
          const folderMenu = document.getElementById('view-folder-dropdown-menu');
          if (folderMenu && folderMenu.classList) {
            folderMenu.classList.remove('open');
            const folderBtn = document.getElementById('view-folder-dropdown-trigger');
            if (folderBtn && typeof folderBtn.setAttribute === 'function') folderBtn.setAttribute('aria-expanded', 'false');
          }
          setAiToolbarOpen(false);
          const opening = !isActionsSheetOpen();
          const keyboardOpen = opening && e.detail === 0 && document.activeElement === moreActionsTrigger;
          setActionsSheetOpen(opening);
          if (keyboardOpen && document.activeElement === moreActionsTrigger) {
            const picker = document.getElementById('note-color-picker');
            if (picker && typeof picker.querySelectorAll === 'function') {
              const swatches = Array.prototype.slice.call(picker.querySelectorAll('.color-dot'))
                .filter(swatch => swatch.getClientRects().length > 0);
              const target = swatches.find(swatch => swatch.getAttribute('aria-checked') === 'true') || swatches[0];
              if (target) {
                try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
              }
            }
          }
          return;
        }

        if (e.target.closest('#note-ai-toggle-btn')) {
          e.stopPropagation();
          const folderMenu = document.getElementById('view-folder-dropdown-menu');
          if (folderMenu && folderMenu.classList) {
            folderMenu.classList.remove('open');
            const folderBtn = document.getElementById('view-folder-dropdown-trigger');
            if (folderBtn && typeof folderBtn.setAttribute === 'function') folderBtn.setAttribute('aria-expanded', 'false');
          }
          setActionsSheetOpen(false);
          setAiToolbarOpen(!isAiToolbarOpen());
          return;
        }

        if (e.target.closest('#view-braindump-ai-toolbar .ai-toolbar-btn')) {
          setAiToolbarOpen(false);
          return;
        }

        if (e.target.closest('#modal-discard-braindump')) {
          e.stopPropagation();
          requestDiscard(viewModal);
          return;
        }

        if (e.target.closest('#note-color-picker .color-dot')) {
          e.stopPropagation();
          const dot = e.target.closest('#note-color-picker .color-dot');
          const pickedColor = dot.dataset ? dot.dataset.color : '';
          if (pickedColor) {
            applyModalColor(viewModal, pickedColor);
            markModalDirty(viewModal);
          }
          return;
        }

        const exportButton = e.target.closest('#modal-export-md-braindump');
        if (exportButton) {
          const restoreFocus = e.detail === 0 && document.activeElement === exportButton &&
            viewModal.dataset && viewModal.dataset.id && isActionsSheetOpen();
          setActionsSheetOpen(false);
          if (restoreFocus && viewModal.classList.contains('active') &&
              (document.activeElement === document.body || document.activeElement === exportButton)) {
            const moreBtn = viewModal.querySelector('#note-more-actions-btn');
            if (moreBtn && typeof moreBtn.focus === 'function') {
              try { moreBtn.focus({ preventScroll: true }); } catch (err) { moreBtn.focus(); }
            }
          }
          return;
        }

        if (e.target.closest('#modal-share-braindump')) {
          setActionsSheetOpen(false);
          const moreBtn = viewModal.querySelector('#note-more-actions-btn');
          if (moreBtn && typeof moreBtn.focus === 'function') {
            try {
              moreBtn.focus({ preventScroll: true });
            } catch (err) {
              moreBtn.focus();
            }
          }
          shareOpenNote();
          if (e.stopPropagation) e.stopPropagation();
          return;
        }

        if (!e.target.closest('#note-actions-sheet') && !e.target.closest('#note-more-actions-btn')) {
          if (isActionsSheetOpen()) setActionsSheetOpen(false);
        }

        if (!e.target.closest('#view-braindump-ai-toolbar') && !e.target.closest('#note-ai-toggle-btn')) {
          if (isAiToolbarOpen()) setAiToolbarOpen(false);
        }

        if (e.target.closest('#view-folder-dropdown-trigger')) {
          e.stopPropagation();
          setActionsSheetOpen(false);
          setAiToolbarOpen(false);
          const menu = document.getElementById('view-folder-dropdown-menu');
          if (menu) {
            if (!menu.classList.contains('open')) {
              const selected = document.getElementById('view-braindump-folder');
              populateFolderDropdownMenu(menu, selected ? selected.value : '');
            }
            menu.classList.toggle('open');
            const trigger = e.target.closest('#view-folder-dropdown-trigger');
            if (trigger && typeof trigger.setAttribute === 'function' && typeof menu.classList.contains === 'function') {
              trigger.setAttribute('aria-expanded', String(menu.classList.contains('open')));
            }
          }
          return;
        }
        if (e.target.closest('#view-folder-dropdown-menu .custom-folder-option')) {
          e.stopPropagation();
          const opt = e.target.closest('.custom-folder-option');
          const selected = opt.dataset.folder;
          const hiddenInput = document.getElementById('view-braindump-folder');
          const labelEl = document.getElementById('view-folder-selected-name');
          if (hiddenInput) hiddenInput.value = selected;
          updateModalFolderLabel(labelEl, selected);
          populateFolderDropdownMenu(document.getElementById('view-folder-dropdown-menu'), selected);
          document.getElementById('view-folder-dropdown-menu').classList.remove('open');
          const folderBtn = document.getElementById('view-folder-dropdown-trigger');
          if (folderBtn && typeof folderBtn.setAttribute === 'function') folderBtn.setAttribute('aria-expanded', 'false');
          markModalDirty(viewModal);
          if (e.detail === 0) {
            const trigger = labelEl && labelEl.closest('button, [role="button"]');
            if (trigger && typeof trigger.focus === 'function') {
              try {
                trigger.focus({ preventScroll: true });
              } catch (err) {
                trigger.focus();
              }
            }
          }
          return;
        }
        if (e.target.closest('#view-folder-dropdown-menu #dropdown-new-folder-action')) {
          e.stopPropagation();
          document.getElementById('view-folder-dropdown-menu').classList.remove('open');
          const folderTrigger = document.getElementById('view-folder-dropdown-trigger');
          if (folderTrigger && typeof folderTrigger.setAttribute === 'function') folderTrigger.setAttribute('aria-expanded', 'false');
          if (folderTrigger) {
            try {
              folderTrigger.focus({ preventScroll: true });
            } catch (err) {
              folderTrigger.focus();
            }
          }
          const titleEl = document.getElementById('folder-form-modal-title');
          if (titleEl) {
            titleEl.dataset.i18n = 'braindump.new_folder';
            titleEl.textContent = t('braindump.new_folder', 'New Folder');
          }
          const badgeIcon = document.getElementById('folder-form-modal-icon');
          if (badgeIcon) badgeIcon.setAttribute('data-lucide', 'folder-plus');
          document.getElementById('folder-name-input').value = '';
          document.getElementById('folder-old-name').value = '';
          window.App.openModal('modal-folder-form');
          if (window.lucide) window.lucide.createIcons();
          return;
        }
        if (!e.target.closest('#view-folder-dropdown-container')) {
          const menu = document.getElementById('view-folder-dropdown-menu');
          if (menu) {
            menu.classList.remove('open');
            const trigger = document.getElementById('view-folder-dropdown-trigger');
            if (trigger && typeof trigger.setAttribute === 'function') trigger.setAttribute('aria-expanded', 'false');
          }
        }

        if (e.target.closest('.checklist-ticked-toggle')) {
          const state = modalChecklistState(viewModal);
          commitModalChecklist(viewModal, state.items, { immediate: true });
          tickedSectionCollapsed = !tickedSectionCollapsed;
          renderModalChecklist(state.isNew ? '' : state.id, { which: 'ticked-toggle' });
          return;
        }

        if (e.target.closest('.checklist-item-check')) {
          const check = e.target.closest('.checklist-item-check');
          const state = modalChecklistState(viewModal);
          const itemId = check.dataset.itemId;
          const keyboardToggle = e.detail === 0 && document.activeElement === check;
          markModalDirty(viewModal);
          const next = state.items.map(it => it && it.id === itemId ? { ...it, completed: !it.completed } : it);
          commitModalChecklist(viewModal, next, { immediate: true });
          const focus = keyboardToggle ? { itemId: itemId, which: 'after-check', hiddenByCollapse: false }
            : { itemId: itemId, which: 'input' };
          renderModalChecklist(state.isNew ? '' : state.id, focus);
          refreshOpenChecklistSurfaces();
          return;
        }

        if (e.target.closest('#modal-add-checklist-item')) {
          const state = modalChecklistState(viewModal);
          markModalDirty(viewModal);
          if (state.items.length >= 200) {
            if (window.App && window.App.showToast) window.App.showToast(t('braindump.max_items_reached'), 'warning');
            return;
          }
          const newItem = { id: generateItemId(), text: '', completed: false };
          const next = state.items.map((it) => ({ ...it }));
          const firstCompletedIdx = next.findIndex((it) => it.completed);
          if (firstCompletedIdx === -1) next.push(newItem);
          else next.splice(firstCompletedIdx, 0, newItem);
          commitModalChecklist(viewModal, next, { immediate: true });
          renderModalChecklist(state.isNew ? '' : state.id, { itemId: newItem.id, which: 'input', caret: 0, revealCreatedInput: true });
          return;
        }

        if (e.target.closest('.delete-item-btn')) {
          const btn = e.target.closest('.delete-item-btn');
          const state = modalChecklistState(viewModal);
          const itemId = btn.dataset.itemId;
          markModalDirty(viewModal);
          const next = state.items.filter((it) => it.id !== itemId);
          let focus;
          if (e.detail === 0 && document.activeElement === btn && next.length < state.items.length) {
            const checklist = btn.closest('#view-braindump-checklist-container');
            const deletes = checklist ? asNodeList(checklist.querySelectorAll('.delete-item-btn')) : [];
            const index = deletes.indexOf(btn);
            if (index >= 0) {
              const ordered = deletes.slice(index + 1).concat(deletes.slice(0, index).reverse());
              const survivor = ordered.find(control => next.some(it => it.id === control.dataset.itemId));
              focus = survivor ? { which: 'input', itemId: survivor.dataset.itemId, afterDelete: true }
                : { which: 'add-item', afterDelete: true };
            }
          }
          commitModalChecklist(viewModal, next, { immediate: true });
          renderModalChecklist(state.isNew ? '' : state.id, focus);
          refreshOpenChecklistSurfaces();
          return;
        }

        if (e.target.closest('#modal-convert-type-btn')) {
          setActionsSheetOpen(false);
          setAiToolbarOpen(false);
          const id = viewModal.dataset.id;
          const isNew = viewModal.dataset.isNew === 'true' || !id;

          if (isNew) {
            const isChecklist = viewModal.dataset.type === 'checklist';
            const editorContainer = document.getElementById('view-braindump-editor-container');
            const chkContainer = document.getElementById('view-braindump-checklist-container');

            if (viewModal.classList) viewModal.classList.remove('reorder-mode');

            if (isChecklist) {
              const source = modalConversionItems(viewModal, null);
              if (openedModalSnapshot) openedModalSnapshot.convertedChecklistItems = source;
              viewModal.dataset.type = 'note';
              updateConvertTypeButton(false);
              if (chkContainer) chkContainer.style.display = 'none';
              if (editorContainer) editorContainer.style.display = 'flex';
              syncAiControlForType(false);
              ensureModalQuill(viewModal);
              syncEditorWritingPrompt(viewModal);
              isPopulatingModal = true;
              try {
                const convertedHtml = modalConvertedNoteHtml(source);
                if (window.modalQuillInstance) {
                  if (window.modalQuillInstance.clipboard && typeof window.modalQuillInstance.clipboard.convert === 'function' && typeof window.modalQuillInstance.setContents === 'function') {
                    window.modalQuillInstance.setContents(window.modalQuillInstance.clipboard.convert(convertedHtml), 'silent');
                  } else if (window.modalQuillInstance.root) {
                    window.modalQuillInstance.root.innerHTML = convertedHtml;
                  }
                  if (typeof window.modalQuillInstance.update === 'function') {
                    window.modalQuillInstance.update('silent');
                  }
                } else {
                  const editor = document.getElementById('view-braindump-editor');
                  if (editor) editor.innerHTML = convertedHtml;
                }
              } finally {
                isPopulatingModal = false;
              }
            } else {
              const editor = viewModal.querySelector ? viewModal.querySelector('#view-braindump-editor') : null;
              let currentText = '';
              if (window.modalQuillInstance && typeof window.modalQuillInstance.getText === 'function') {
                currentText = window.modalQuillInstance.getText();
              } else if (editor) {
                currentText = editor.innerText || editor.textContent || '';
              }
              const converted = openedModalSnapshot && openedModalSnapshot.convertedChecklistItems;
              modalNewChecklistItems = converted ? restoreModalConversionItems(viewModal, converted) : plainTextToItems(currentText);
              if (openedModalSnapshot) openedModalSnapshot.convertedChecklistItems = null;
              if (modalNewChecklistItems.length === 0) {
                modalNewChecklistItems = [{ id: generateItemId(), text: '', completed: false }];
              }
              viewModal.dataset.type = 'checklist';
              updateConvertTypeButton(true);
              if (editorContainer) editorContainer.style.display = 'none';
              syncAiControlForType(true);
              if (chkContainer) {
                chkContainer.style.display = 'flex';
                renderModalChecklist('');
              }
            }
            markModalDirty(viewModal);
            if (window.lucide) window.lucide.createIcons({ root: viewModal });
            return;
          }

          const item = window.MJStorage.getItem('mj_braindump', id);
          if (!item) return;

          if (item.type === 'checklist') {
            const priorSnapshot = openedModalSnapshot;
            const source = modalConversionItems(viewModal, item);
            if (!writeEditorFields(id, {
              type: 'note',
              items: [],
              text: modalConvertedNoteHtml(source),
              keepAsNote: true
            })) return;
            openThoughtModal(id);
            if (priorSnapshot && priorSnapshot.id === id && openedModalSnapshot && openedModalSnapshot.id === id) {
              openedModalSnapshot.undo = priorSnapshot.undo;
              openedModalSnapshot.convertedChecklistItems = source;
            }
            markModalDirty(viewModal);
            if (document.getElementById('section-braindump') && document.getElementById('section-braindump').classList.contains('active')) render();
            if (document.getElementById('section-dashboard') && document.getElementById('section-dashboard').classList.contains('active') && window.Dashboard) window.Dashboard.render();
          } else {
            const priorSnapshot = openedModalSnapshot;
            const editor = viewModal.querySelector ? viewModal.querySelector('#view-braindump-editor') : null;
            let currentText = '';
            if (window.modalQuillInstance && typeof window.modalQuillInstance.getText === 'function') {
              currentText = window.modalQuillInstance.getText();
            } else if (window.modalQuillInstance && window.modalQuillInstance.root) {
              currentText = window.modalQuillInstance.root.innerHTML;
            } else if (editor) {
              currentText = editor.innerHTML;
            } else {
              currentText = item.text || '';
            }
            if (!currentText || !currentText.trim()) {
              currentText = item.text || '';
            }
            const converted = priorSnapshot && priorSnapshot.id === id && priorSnapshot.convertedChecklistItems;
            const newItems = converted ? restoreModalConversionItems(viewModal, converted) : plainTextToItems(currentText);
            const fallbackText = itemsToPlainText(newItems);
            if (!writeEditorFields(id, {
              type: 'checklist',
              items: newItems,
              text: fallbackText,
              keepAsNote: false
            })) return;
            openThoughtModal(id);
            if (priorSnapshot && priorSnapshot.id === id) openedModalSnapshot.undo = priorSnapshot.undo;
            markModalDirty(viewModal);
            if (document.getElementById('section-braindump') && document.getElementById('section-braindump').classList.contains('active')) render();
            if (document.getElementById('section-dashboard') && document.getElementById('section-dashboard').classList.contains('active') && window.Dashboard) window.Dashboard.render();
          }
          return;
        }
      });

      let checklistTap = null;
      function cancelChecklistTap() { checklistTap = null; }
      viewModal.addEventListener('pointerdown', function(e) {
        cancelChecklistTap();
        const row = e.target;
        if (!e.isTrusted || !e.isPrimary || e.button !== 0 || e.pointerType !== 'touch' ||
            window.innerWidth > 768 || !viewModal.classList.contains('active') ||
            !row.classList || !row.classList.contains('checklist-item-input') ||
            readKbInsetPx() > 0 || document.documentElement.classList.contains('kb-open')) return;
        const body = viewModal.querySelector('.modal-body');
        if (body) checklistTap = {
          row: row, body: body, startY: body.scrollTop, at: Date.now(), line: describeChecklistTapLine(row, e.clientY)
        };
      }, true);
      viewModal.addEventListener('pointercancel', cancelChecklistTap, true);
      viewModal.addEventListener('touchmove', cancelChecklistTap, { capture: true, passive: true });
      viewModal.addEventListener('wheel', cancelChecklistTap, { capture: true, passive: true });
      viewModal.addEventListener('click', function(e) {
        const tap = checklistTap;
        cancelChecklistTap();
        if (!tap || !e.isTrusted || !e.detail || e.target !== tap.row || document.activeElement !== tap.row ||
            Date.now() - tap.at > 900 || tap.body.scrollTop !== tap.startY) return;
        const container = viewModal.querySelector('#view-braindump-checklist-container');
        if (container && container.contains(tap.row) && tap.row.dataset.itemId) {
          if (tap.line && tap.row.selectionStart === tap.row.selectionEnd) tap.line.caret = tap.row.selectionStart;
          revealCreatedChecklistRow(viewModal, container, {
            itemId: tap.row.dataset.itemId, revealCreatedInput: true, tapLine: tap.line
          });
        }
      }, true);

      viewModal.addEventListener('input', function(e) {
        if (e.target && e.target.id === 'view-braindump-title') {
          markModalDirty(viewModal);
          return;
        }

        if (e.target && e.target.classList && e.target.classList.contains('checklist-item-input')) {
          markModalDirty(viewModal);
          const input = e.target;
          const row = input.closest('.braindump-checklist-item');
          const checkbox = row && row.querySelector('.checklist-item-check');
          if (checkbox) {
            checkbox.setAttribute('aria-label', checklistCheckLabel({ completed: checkbox.checked, text: input.value }));
          }
          const deletion = row && row.querySelector('.delete-item-btn');
          if (deletion) deletion.setAttribute('aria-label', checklistDeleteLabel(input.value));
          resizeChecklistInputAfterTyping(viewModal, e);
          const isNew = !viewModal.dataset || viewModal.dataset.isNew === 'true' || !viewModal.dataset.id;
          commitModalChecklist(viewModal, null, { immediate: !!isNew });
        }
      });

      viewModal.addEventListener('focusout', function(e) {
        if (!e.target || !e.target.classList || !e.target.classList.contains('checklist-item-input')) return;
        const isNew = !viewModal.dataset || viewModal.dataset.isNew === 'true' || !viewModal.dataset.id;
        if (isNew) {
          commitModalChecklist(viewModal, null, { immediate: true });
          return;
        }
        if (checklistWriteTimer) commitModalChecklist(viewModal, null, { immediate: true });
      });

      viewModal.addEventListener('paste', function(e) {
        const input = e.target;
        if (!input || !input.classList || !input.classList.contains('checklist-item-input')) return;
        let pasted = '';
        if (e.clipboardData && typeof e.clipboardData.getData === 'function') {
          pasted = e.clipboardData.getData('text/plain') || e.clipboardData.getData('text') || '';
        }
        if (!pasted || pasted.indexOf('\n') === -1) return;
        if (e.preventDefault) e.preventDefault();
        const normalized = String(pasted).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const parts = normalized.split('\n');
        if (parts.length && parts[parts.length - 1] === '') parts.pop();
        if (parts.length <= 1) return;
        const value = input.value || '';
        const start = typeof input.selectionStart === 'number' ? input.selectionStart : value.length;
        const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : start;
        const before = value.slice(0, start);
        const after = value.slice(end);
        const lines = parts.map((line, index) => {
          if (index === 0) return (before + line).slice(0, 500);
          if (index === parts.length - 1) return (line + after).slice(0, 500);
          return line.slice(0, 500);
        });
        insertChecklistLines(viewModal, input.dataset ? input.dataset.itemId : '', lines);
      });

      viewModal.addEventListener('change', function(e) {
        if (e.target && e.target.classList && e.target.classList.contains('checklist-item-check')) {
          markModalDirty(viewModal);
        }
      });

      viewModal.addEventListener('keydown', function(e) {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        // Leave native button activation intact, but not repeats after a checklist redraw.
        if (e.key === 'Enter' && e.repeat && e.target && e.target.classList &&
            e.target.classList.contains('checklist-ticked-toggle')) {
          e.preventDefault();
          return;
        }
        const onInput = e.target && e.target.classList && e.target.classList.contains('checklist-item-input');
        const onHandle = e.target && e.target.classList && e.target.classList.contains('checklist-drag-handle');
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey && (onInput || onHandle)) {
          if (e.preventDefault) e.preventDefault();
          const itemId = e.target.dataset ? e.target.dataset.itemId : '';
          const input = e.target;
          const selection = onInput && document.activeElement === input &&
            typeof input.selectionStart === 'number' && typeof input.selectionEnd === 'number'
            ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection } : null;
          moveChecklistItemStep(viewModal, itemId, e.key === 'ArrowDown' ? 1 : -1, onHandle ? 'handle' : 'input', selection);
          return;
        }
        if (e.key === 'Enter' && onInput) {
          if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
          if (e.preventDefault) e.preventDefault();
          if (e.repeat) return;
          const state = modalChecklistState(viewModal);
          if (state.items.length >= 200) {
            if (window.App && window.App.showToast) window.App.showToast(t('braindump.max_items_reached'), 'warning');
            return;
          }
          const itemId = e.target.dataset ? e.target.dataset.itemId : '';
          const next = state.items.map((it) => ({ ...it }));
          const currentIdx = next.findIndex((it) => it.id === itemId);
          const newItem = { id: generateItemId(), text: '', completed: currentIdx !== -1 ? !!next[currentIdx].completed : false };
          if (currentIdx !== -1) next.splice(currentIdx + 1, 0, newItem);
          else next.push(newItem);
          markModalDirty(viewModal);
          commitModalChecklist(viewModal, next, { immediate: true });
          renderModalChecklist(state.isNew ? '' : state.id, { itemId: newItem.id, which: 'input', caret: 0, revealCreatedInput: true });
        }
      });

      if (!modalGlobalListenersAttached && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        modalGlobalListenersAttached = true;
        document.addEventListener('click', function(e) {
          if (isActionsSheetOpen() && !e.target.closest('#note-actions-sheet') && !e.target.closest('#note-more-actions-btn')) {
            setActionsSheetOpen(false);
          }
          if (isAiToolbarOpen() && !e.target.closest('#view-braindump-ai-toolbar') && !e.target.closest('#note-ai-toggle-btn')) {
            setAiToolbarOpen(false);
          }
        });
        document.addEventListener('keydown', function(e) {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape' && viewModal.classList && viewModal.classList.contains('active')) {
            if (!e.defaultPrevented) {
              const menu = document.getElementById('view-folder-dropdown-menu');
              const trigger = document.getElementById('view-folder-dropdown-trigger');
              if (menu && menu.classList.contains('open') && trigger) {
                const app = window.App;
                const layers = app && typeof app.getLayers === 'function' ? app.getLayers() : [];
                const topLayer = layers[layers.length - 1];
                const ownsEscape = topLayer
                  ? topLayer.id === viewModal.id && viewModal.contains(e.target)
                  : e.target === trigger || menu.contains(e.target);
                if (ownsEscape) {
                  e.preventDefault();
                  e.stopPropagation();
                  menu.classList.remove('open');
                  if (typeof trigger.setAttribute === 'function') trigger.setAttribute('aria-expanded', 'false');
                  if (typeof trigger.focus === 'function') {
                    try {
                      trigger.focus({ preventScroll: true });
                    } catch (_) {
                      trigger.focus();
                    }
                  }
                  return;
                }
              }
            }
            if (isActionsSheetOpen()) {
              e.preventDefault();
              e.stopPropagation();
              setActionsSheetOpen(false);
              const moreBtn = document.getElementById('note-more-actions-btn');
              if (moreBtn && typeof moreBtn.focus === 'function') moreBtn.focus();
              return;
            }
            if (isAiToolbarOpen()) {
              e.preventDefault();
              e.stopPropagation();
              setAiToolbarOpen(false);
              const aiBtn = document.getElementById('note-ai-toggle-btn');
              if (aiBtn && typeof aiBtn.focus === 'function') aiBtn.focus();
            }
          }
        }, true);
      }
    }
  }

  function captureNoteReviewSource(modal, quill) {
    const intent = editorIntent;
    const noteId = modal.dataset.id;
    const sourceSection = window.App.getActiveSection();
    const ownerId = () => window.Auth && typeof window.Auth.getUser === 'function'
      ? (window.Auth.getUser() || {}).id : undefined;
    const owner = ownerId();
    const contents = JSON.stringify(quill.getContents().ops);
    return () => intent === editorIntent && ownerId() === owner &&
      window.App.getActiveSection() === sourceSection &&
      document.getElementById('modal-view-braindump') === modal &&
      modal.classList.contains('active') && modal.dataset.id === noteId &&
      modal.dataset.type !== 'checklist' && window.modalQuillInstance === quill &&
      modal.contains(quill.root) && JSON.stringify(quill.getContents().ops) === contents;
  }

  function captureWritingReview(quill) {
    const modal = document.getElementById('modal-view-braindump');
    if (!modal || !quill) return null;
    const isCurrent = captureNoteReviewSource(modal, quill);
    return isCurrent() ? isCurrent : null;
  }

  function captureQuickWritingReview(quill) {
    const composer = container && container.querySelector('.braindump-keep-composer');
    if (!quill || quill !== quillInstance || !quill.root || !composer) return null;
    const ownerId = () => window.Auth && typeof window.Auth.getUser === 'function'
      ? (window.Auth.getUser() || {}).id : undefined;
    const owner = ownerId();
    const root = quill.root;
    const contents = JSON.stringify(quill.getContents().ops);
    const isCurrent = () => isFormVisible && composerType === 'note' &&
      container.classList.contains('active') && window.App.getActiveSection() === 'braindump' &&
      quillInstance === quill && quill.root === root && root.isConnected &&
      composer.contains(root) && ownerId() === owner &&
      JSON.stringify(quill.getContents().ops) === contents;
    return isCurrent() ? isCurrent : null;
  }

  async function replaceSelectionWithReview(quill, triggerEl, modal) {
    if (!quill) return;
    const range = quill.getSelection();
    if (!range || range.length === 0) {
      window.App.showToast(t('braindump.highlight_text_ai', 'Highlight some text first to use AI assist.'), 'warning');
      return;
    }

    const textToImprove = quill.getText(range.index, range.length);
    if (!textToImprove.trim()) return;
    const index = range.index;
    const length = range.length;

    if (!window.AIProvider || typeof window.AIProvider.improve !== 'function') {
      window.App.showToast(t('braindump.ai_unavailable', 'AI is unavailable. The text was not changed.'), 'error');
      return;
    }

    const isCurrent = modal ? captureNoteReviewSource(modal, quill) : captureQuickWritingReview(quill);
    if (!isCurrent || !isCurrent()) return;
    const assistant = window.AIAssistant;
    if (!assistant || typeof assistant.startWritingRequest !== 'function' || typeof assistant.reviewTextChange !== 'function') {
      window.App.showToast(t('braindump.review_open_failed', 'Could not open review. The text was not changed.'), 'error');
      return;
    }
    const isLatest = assistant.startWritingRequest();
    window.App.showToast(t('braindump.ai_improving', 'AI is improving text...'), 'success');

    try {
      const improvedText = await window.AIProvider.improve(textToImprove);
      if (!isLatest() || !isCurrent()) return;
      if (triggerEl && typeof triggerEl.focus === 'function') triggerEl.focus();
      assistant.reviewTextChange({
        before: textToImprove,
        after: improvedText,
        subtitle: t('braindump.review_selection_subtitle', 'Highlighted text stays as it is until you choose Apply.'),
        onApply(finalText) {
          if (!isCurrent()) {
            window.App.showToast(t('braindump.review_source_changed', 'This edit no longer matches the note. No text was changed.'), 'warning');
            return false;
          }
          quill.deleteText(index, length);
          quill.insertText(index, finalText, { 'background': '#FFF9C4' });
        }
      });
    } catch (err) {
      if (!isLatest() || !isCurrent()) return;
      if (err && (err.cancelled || err.fallbackAttempted || err.byokFailed || err.rateLimited || err.idempotentReplay || err.requiresAuth)) {
        return;
      }
      window.App.showToast(err.message, 'error');
    }
  }

  async function handleAIAssist(e) {
    e.preventDefault();
    await replaceSelectionWithReview(quillInstance, e.currentTarget);
  }

  function populateFolderDropdownMenu(menuEl, activeFolder, folderChoices) {
    if (!menuEl) return;
    const folders = folderChoices || (window.Folders ? window.Folders.getFolders() : ['Ideas', 'Work', 'Personal']);
    const active = activeFolder || '';

    menuEl.innerHTML = `
      <button type="button" class="custom-folder-option ${!active ? 'active' : ''}"${!active ? ' aria-current="true"' : ''} data-folder="">
        <span class="opt-left"><i data-lucide="inbox"></i> ${window.escapeHTML(t('braindump.general_folder', 'General'))}</span>
        ${!active ? '<i data-lucide="check" class="opt-check"></i>' : ''}
      </button>
      ${folders.map(f => `
        <button type="button" class="custom-folder-option ${active === f ? 'active' : ''}"${active === f ? ' aria-current="true"' : ''} data-folder="${window.escapeHTML(f)}">
          <span class="opt-left" dir="auto"><i data-lucide="folder"></i> ${window.escapeHTML(translateFolderName(f))}</span>
          ${active === f ? '<i data-lucide="check" class="opt-check"></i>' : ''}
        </button>
      `).join('')}
      <div class="custom-folder-divider"></div>
      <button type="button" class="custom-folder-new-action" id="dropdown-new-folder-action">
        <i data-lucide="plus"></i> ${window.escapeHTML(t('braindump.new_folder', 'New Folder'))}...
      </button>
    `;

    if (window.lucide) window.lucide.createIcons({ root: menuEl });
  }

  function editorHost(modal) {
    if (modal && typeof modal.querySelector === 'function') {
      const inModal = modal.querySelector('#view-braindump-editor-container') || modal.querySelector('.ql-container');
      if (inModal) return inModal;
    }
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      return document.getElementById('view-braindump-editor-container');
    }
    return null;
  }

  function tapIsBelowEditorText(editor, event) {
    if (!editor || typeof editor.querySelectorAll !== 'function') return false;
    const y = event && typeof event.clientY === 'number' ? event.clientY : null;
    if (y == null) return false;
    const blocks = asNodeList(editor.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, pre, blockquote'));
    const last = blocks.length ? blocks[blocks.length - 1] : editor.lastElementChild;
    if (!last || typeof last.getBoundingClientRect !== 'function') return false;
    const rect = last.getBoundingClientRect();
    if (!rect || typeof rect.bottom !== 'number') return false;
    return y > rect.bottom + 1;
  }

  function bindTapBelowText(modal) {
    const host = editorHost(modal);
    if (!host || host._mjTapToEndBound || typeof host.addEventListener !== 'function') return;
    host._mjTapToEndBound = true;
    host.addEventListener('pointerup', function(e) {
      const quill = window.modalQuillInstance;
      if (!quill || typeof quill.focus !== 'function' || typeof quill.setSelection !== 'function' || typeof quill.getLength !== 'function') return;
      const target = e && e.target;
      if (target && typeof target.closest === 'function') {
        if (target.closest('.ql-toolbar')) return;
        if (target.closest('button, a, input, textarea, select, label')) return;
        const editor = target.closest('.ql-editor');
        if (editor && !tapIsBelowEditorText(editor, e)) return;
      }
      quill.focus();
      const len = quill.getLength();
      quill.setSelection(typeof len === 'number' ? len : 0, 0, 'user');
    });
  }

  function readKbInsetPx() {
    if (typeof document === 'undefined' || !document.documentElement || !document.documentElement.style || typeof document.documentElement.style.getPropertyValue !== 'function') {
      return 0;
    }
    const val = parseFloat(document.documentElement.style.getPropertyValue('--kb-inset'));
    return Number.isFinite(val) && val > 0 ? val : 0;
  }

  let activeCaretKbObserver = null;
  let activeCaretVvTarget = null;
  let activeCaretVvHandler = null;
  let activeCaretRafFrame = 0;

  function disconnectCaretKbObserver() {
    if (activeCaretRafFrame && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      try {
        window.cancelAnimationFrame(activeCaretRafFrame);
      } catch (e) {}
      activeCaretRafFrame = 0;
    }
    if (activeCaretKbObserver && typeof activeCaretKbObserver.disconnect === 'function') {
      try {
        activeCaretKbObserver.disconnect();
      } catch (e) {}
    }
    activeCaretKbObserver = null;
    if (activeCaretVvTarget && activeCaretVvHandler && typeof activeCaretVvTarget.removeEventListener === 'function') {
      try {
        activeCaretVvTarget.removeEventListener('resize', activeCaretVvHandler);
      } catch (e) {}
    }
    activeCaretVvTarget = null;
    activeCaretVvHandler = null;
  }

  function bindCaretAboveKeyboard(quill) {
    if (!quill || typeof quill.on !== 'function') return;
    disconnectCaretKbObserver();

    if (!quill._mjScheduleCaret) {
      function keepCaretVisible() {
        if (typeof quill.getSelection !== 'function' || typeof quill.getBounds !== 'function') return;
        const hasVv = typeof window !== 'undefined' && window.visualViewport && typeof window.visualViewport.height === 'number';
        const hasInnerH = typeof window !== 'undefined' && typeof window.innerHeight === 'number';
        if (!hasVv && !hasInnerH) return;
        const range = quill.getSelection();
        if (!range || typeof range.index !== 'number') return;
        const bounds = quill.getBounds(range.index);
        if (!bounds || typeof bounds.bottom !== 'number') return;
        // Quill 1.3.7 getBounds is relative to quill.container, so the caret's
        // viewport position uses that box. The limit is the visible ceiling above
        // the scrolling container bottom, translated sheet footer, and keyboard inset.
        const origin = (quill.container && typeof quill.container.getBoundingClientRect === 'function')
          ? quill.container
          : quill.root;
        if (!origin || typeof origin.getBoundingClientRect !== 'function') return;
        const originRect = origin.getBoundingClientRect();
        if (!originRect || typeof originRect.top !== 'number') return;
        const caretBottom = originRect.top + bounds.bottom;

        const vvH = hasVv ? window.visualViewport.height : window.innerHeight;
        const layoutH = hasInnerH ? window.innerHeight : vvH;
        const kbInset = readKbInsetPx();
        const effectiveViewportH = kbInset > 0 ? Math.min(vvH, Math.max(0, layoutH - kbInset)) : vvH;
        const vvLimit = effectiveViewportH - 16;

        const scroller = (quill.scrollingContainer && quill.scrollingContainer !== quill.root && typeof quill.scrollingContainer.scrollTop === 'number')
          ? quill.scrollingContainer
          : (typeof document !== 'undefined' && typeof document.querySelector === 'function'
            ? document.querySelector('#modal-view-braindump .modal-body')
            : null);
        let limit = vvLimit;
        if (scroller && typeof scroller.getBoundingClientRect === 'function') {
          const scrollRect = scroller.getBoundingClientRect();
          if (scrollRect && typeof scrollRect.bottom === 'number') limit = Math.min(limit, scrollRect.bottom - 8);
        }

        if (kbInset > 0) {
          const footerEl = (typeof document !== 'undefined' && typeof document.querySelector === 'function')
            ? document.querySelector('#modal-view-braindump .note-sheet-footer')
            : null;
          const footerRect = footerEl && typeof footerEl.getBoundingClientRect === 'function'
            ? footerEl.getBoundingClientRect()
            : null;
          if (footerRect && typeof footerRect.top === 'number' && footerRect.height > 0) {
            limit = Math.min(limit, footerRect.top - 8);
          } else {
            const footerHeight = (footerEl && typeof footerEl.offsetHeight === 'number' && footerEl.offsetHeight > 0)
              ? footerEl.offsetHeight
              : 56;
            limit = Math.min(limit, effectiveViewportH - footerHeight - 8);
          }
        }

        if (!scroller || typeof scroller.scrollTop !== 'number') return;
        if (kbInset > 0 && window.innerWidth <= 768 && typeof bounds.top === 'number' &&
            typeof quill.getModule === 'function') {
          const toolbar = quill.getModule('toolbar');
          const toolbarEl = toolbar && toolbar.container;
          if (toolbarEl && typeof toolbarEl.getBoundingClientRect === 'function') {
            const toolbarRect = toolbarEl.getBoundingClientRect();
            if (toolbarRect.height > 0) {
              const upper = toolbarRect.bottom + 3;
              const caretTop = originRect.top + bounds.top;
              if (limit - upper < caretBottom - caretTop) return;
              if (caretTop < upper) {
                scroller.scrollTop -= Math.ceil(upper - caretTop);
                return;
              }
            }
          }
        }
        if (caretBottom <= limit) return;
        scroller.scrollTop += caretBottom - limit;
      }

      quill._mjScheduleCaret = function scheduleKeepCaretVisible() {
        if (activeCaretRafFrame) return;
        const run = () => {
          activeCaretRafFrame = 0;
          keepCaretVisible();
        };
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          activeCaretRafFrame = window.requestAnimationFrame(run) || 1;
        } else {
          run();
        }
      };
    }

    const scheduleKeepCaretVisible = quill._mjScheduleCaret;

    if (!quill._mjCaretBound) {
      quill._mjCaretBound = true;
      quill.on('selection-change', function(range, _oldRange, source) {
        if (source !== 'user' || !range) return;
        scheduleKeepCaretVisible();
      });
      quill.on('text-change', function(_delta, _oldDelta, source) {
        if (source !== 'user') return;
        scheduleKeepCaretVisible();
      });
      if (quill.root && typeof quill.root.addEventListener === 'function') {
        quill.root.addEventListener('focus', function() {
          scheduleKeepCaretVisible();
        });
      }
    }

    if (typeof window !== 'undefined' && window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
      activeCaretVvTarget = window.visualViewport;
      activeCaretVvHandler = scheduleKeepCaretVisible;
      window.visualViewport.addEventListener('resize', scheduleKeepCaretVisible);
    }
    if (typeof document !== 'undefined' && document.documentElement && typeof MutationObserver === 'function') {
      let lastKb = readKbInsetPx();
      activeCaretKbObserver = new MutationObserver(() => {
        const nextKb = readKbInsetPx();
        if (nextKb !== lastKb) {
          lastKb = nextKb;
          if (typeof quill.hasFocus !== 'function' || quill.hasFocus()) {
            scheduleKeepCaretVisible();
          }
        }
      });
      activeCaretKbObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style']
      });
    }
  }

  function onModalClosed() {
    cancelChecklistWriteTimer();
    disconnectCaretKbObserver();
    setActionsSheetOpen(false);
    setAiToolbarOpen(false);
    const menu = document.getElementById('view-folder-dropdown-menu');
    if (menu) {
      menu.classList.remove('open');
      const trigger = document.getElementById('view-folder-dropdown-trigger');
      if (trigger && typeof trigger.setAttribute === 'function') trigger.setAttribute('aria-expanded', 'false');
    }
    openedModalSnapshot = null;
    syncNoteSaveStatus(null, 'clean');

    // Saving can replace the opener before App restores its focus stack.
    const card = editorCard;
    editorCard = null;
    if (card && container && !container.contains(card)) {
      const id = card.dataset.id;
      if (!container.classList.contains('active')) return;
      const replacement = Array.from(container.querySelectorAll('.braindump-card')).find(el => el.dataset.id === id);
      return replacement && replacement.querySelector('.braindump-card-open');
    }
  }

  // Leave Tab traversal to the browser and the existing modal focus trap.
  const noteKeyboard = { bindings: {
    tab: false, 'remove tab': false, indent: false, outdent: false,
    'indent code-block': false, 'outdent code-block': false
  } };

  function ensureModalQuill(modal) {
    if (window.Quill && !window.modalQuillInstance) {
      window.modalQuillInstance = new Quill('#view-braindump-editor', {
        theme: 'snow',
        scrollingContainer: '#modal-view-braindump .modal-body',
        placeholder: t('braindump.start_writing', 'Start writing...'),
        modules: {
          keyboard: noteKeyboard,
          toolbar: [
            ['bold', 'italic', 'underline', 'strike'],
            [{ 'background': [] }],
            [{ 'list': 'bullet' }],
            ['clean'],
            ['ai-assist', 'voice-dictate']
          ]
        }
      });
      window.modalQuillInstance.root.setAttribute('dir', 'auto');

      const toolbar = modal.querySelector('.ql-toolbar');
      if (toolbar) {
        toolbar.style.border = 'none';
        toolbar.style.borderBottom = 'none';

        const backgroundPicker = toolbar.querySelector('.ql-picker.ql-background');
        if (backgroundPicker) {
          const syncBackgroundPicker = () => {
            toolbar.classList.toggle(
              'ql-background-open',
              backgroundPicker.classList.contains('ql-expanded')
            );
          };

          new MutationObserver(syncBackgroundPicker).observe(backgroundPicker, {
            attributes: true,
            attributeFilter: ['class']
          });

          syncBackgroundPicker();
        }
      }
      const container = modal.querySelector('.ql-container');
      if (container) container.style.border = 'none';

      const aiBtn = modal.querySelector('.ql-ai-assist');
      if (aiBtn) {
        aiBtn.innerHTML = '<i data-lucide="sparkles" style="width: 14px; height: 14px; pointer-events: none; color: inherit;"></i>';
        aiBtn.style.display = 'flex';
        aiBtn.style.alignItems = 'center';
        aiBtn.style.justifyContent = 'center';
        aiBtn.addEventListener('click', (evt) => {
          evt.preventDefault();
          replaceSelectionWithReview(window.modalQuillInstance, aiBtn, modal);
        });
      }

      const voiceBtn = modal.querySelector('.ql-voice-dictate');
      if (voiceBtn && window.Voice && window.Voice.isSupported) {
        voiceBtn.innerHTML = '<i data-lucide="mic" style="width: 14px; height: 14px; pointer-events: none; color: inherit;"></i>';
        voiceBtn.style.display = 'flex';
        voiceBtn.style.alignItems = 'center';
        voiceBtn.style.justifyContent = 'center';
        voiceBtn.addEventListener('click', (evt) => {
          evt.preventDefault();
          if (window.Voice.isRecording) {
            window.Voice.stop();
            voiceBtn.classList.remove('recording');
            voiceBtn.style.color = '';
          } else {
            voiceBtn.classList.add('recording');
            voiceBtn.style.color = 'red';
            window.App.showToast(t('braindump.listening', 'Listening...'), 'info');
            window.Voice.start((final, interim) => {
              if (final && !interim) {
                const range = window.modalQuillInstance.getSelection(true);
                window.modalQuillInstance.insertText(range.index, final + ' ');
              }
            }, () => {
              voiceBtn.classList.remove('recording');
              voiceBtn.style.color = '';
            });
          }
        });
      }

      if (window.lucide) window.lucide.createIcons({ root: toolbar });
      labelQuillToolbar(toolbar);
      bindBackgroundEscape(toolbar, window.modalQuillInstance);
    }
    bindTapBelowText(modal);
    bindCaretAboveKeyboard(window.modalQuillInstance);
    syncEditorWritingPrompt(modal);
    if (window.modalQuillInstance && typeof window.modalQuillInstance.on === 'function' && !window.modalQuillInstance._mjDirtyBound) {
      window.modalQuillInstance._mjDirtyBound = true;
      window.modalQuillInstance.on('text-change', function(_delta, _oldDelta, source) {
        if (!isPopulatingModal && source !== 'api' && source !== 'silent') {
          const targetModal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
          markModalDirty(targetModal);
        }
      });
    }
    return window.modalQuillInstance;
  }

  let editorIntent = 0;

  function openThoughtModal(id, overrideItem) {
    const editor = ++editorIntent;
    // overrideItem carries the content of a save the storage layer rejected: the
    // record is gone from storage, but the user's text must not be.
    let item = overrideItem || window.MJStorage.getItem('mj_braindump', id);
    if (!item) return;
    modalEmptyCreateOrigin = null;

    if (item.type === 'checklist') {
      const curItems = Array.isArray(item.items) ? item.items : [];
      if (curItems.length === 0 && item.text && /\[([ xX])\]/.test(item.text)) {
        const rebuilt = plainTextToItems(item.text);
        if (rebuilt.length > 0) {
          window.MJStorage.updateItem('mj_braindump', id, { items: rebuilt });
          item = window.MJStorage.getItem('mj_braindump', id) || { ...item, items: rebuilt };
        }
      }
    } else if (item.text && !item.keepAsNote) {
      // A plain note whose every non-empty line is a "[ ]"/"[x]" marker is a checklist
      // saved as text (typed or pasted markdown). Open it as an interactive checklist
      // instead of showing the raw markers.
      const plainLines = String(item.text)
        .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>?/gm, ' ')
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);
      if (plainLines.length > 0 && plainLines.every(l => /^(?:[-*]\s*)?\[[ xX]\]/.test(l))) {
        const rebuilt = plainTextToItems(item.text);
        if (rebuilt.length > 0) {
          window.MJStorage.updateItem('mj_braindump', id, { type: 'checklist', items: rebuilt });
          item = window.MJStorage.getItem('mj_braindump', id) || { ...item, type: 'checklist', items: rebuilt };
        }
      }
    }

    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    if (!modal) return;
    if (modal.classList) modal.classList.remove('reorder-mode');
    setActionsSheetOpen(false);
    captureModalSnapshot(item, false);
    if (modal.dataset) {
      modal.dataset.id = id;
      modal.dataset.isNew = 'false';
      modal.dataset.type = item.type || 'note';
      modal.dataset.dirty = '';
    }
    const titleInput = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-title') : null;
    if (titleInput) titleInput.value = item.title || '';

    const isChecklist = item.type === 'checklist';
    const editorContainer = document.getElementById('view-braindump-editor-container');
    const chkContainer = document.getElementById('view-braindump-checklist-container');

    updateConvertTypeButton(isChecklist);
    syncAiControlForType(isChecklist);

    if (isChecklist) {
      if (editorContainer && editorContainer.style) editorContainer.style.display = 'none';
      if (chkContainer && chkContainer.style) {
        chkContainer.style.display = 'flex';
        renderModalChecklist(id);
      }
    } else {
      if (chkContainer && chkContainer.style) chkContainer.style.display = 'none';
      if (editorContainer && editorContainer.style) editorContainer.style.display = 'flex';

      ensureModalQuill(modal);
      syncEditorWritingPrompt(modal);

      isPopulatingModal = true;
      try {
        const cleanHtml = window.sanitizeHTML(item.text || '');
        if (window.modalQuillInstance) {
          if (window.modalQuillInstance.clipboard && typeof window.modalQuillInstance.clipboard.convert === 'function' && typeof window.modalQuillInstance.setContents === 'function') {
            const delta = window.modalQuillInstance.clipboard.convert(cleanHtml);
            window.modalQuillInstance.setContents(delta, 'silent');
          } else if (window.modalQuillInstance.root) {
            window.modalQuillInstance.root.innerHTML = cleanHtml;
          }
          if (typeof window.modalQuillInstance.update === 'function') {
            window.modalQuillInstance.update('silent');
          }
          if (window.modalQuillInstance.history && typeof window.modalQuillInstance.history.clear === 'function') {
            window.modalQuillInstance.history.clear();
          }
        } else {
          const editorEl = document.getElementById('view-braindump-editor');
          if (editorEl) editorEl.innerHTML = cleanHtml;
        }
      } finally {
        isPopulatingModal = false;
      }
    }

    const dateEl = document.getElementById('view-braindump-date');
    if (dateEl) {
      dateEl.textContent = (window.I18n && typeof window.I18n.formatDate === 'function')
        ? window.I18n.formatDate(item.createdAt)
        : new Date(item.createdAt).toLocaleDateString();
    }

    const modalMenu = document.getElementById('view-folder-dropdown-menu');
    const modalHidden = document.getElementById('view-braindump-folder');
    const modalLabel = document.getElementById('view-folder-selected-name');
    if (modalHidden && modalLabel) {
      modalHidden.value = item.folder || '';
      updateModalFolderLabel(modalLabel, item.folder);
      populateFolderDropdownMenu(modalMenu, item.folder || '');
    }
    populateCourseSelect(document.getElementById('view-braindump-course'), item.courseId || '');

    applyModalColor(modal, item.color || '#FFF9C4');
    rememberDisplay(modal);

    const relatedContainer = document.getElementById('view-braindump-related');
    const relatedList = document.getElementById('view-braindump-related-list');
    if (relatedContainer && relatedContainer.style) relatedContainer.style.display = 'none';
    if (relatedList) relatedList.innerHTML = '';
    if (!isChecklist && relatedContainer && relatedList && window.AINotes && typeof window.AINotes.findRelated === 'function') {
      const requestId = id;
      const app = window.App;
      const sourceSection = app && typeof app.getActiveSection === 'function' ? app.getActiveSection() : undefined;
      const ownerId = () => window.Auth && typeof window.Auth.getUser === 'function'
        ? (window.Auth.getUser() || {}).id : undefined;
      const sourceOwner = ownerId();
      const isSource = () => editor === editorIntent && ownerId() === sourceOwner &&
        document.getElementById('modal-view-braindump') === modal &&
        modal.dataset.id === requestId && modal.dataset.type !== 'checklist' &&
        sourceSection && app.getActiveSection() === sourceSection;
      window.AINotes.findRelated(item.text, id, 3).then(related => {
        if (!isSource() || !modal.classList.contains('active')) return;
        if (!Array.isArray(related) || related.length === 0) {
          relatedContainer.style.display = 'none';
          relatedList.innerHTML = '';
          return;
        }
        relatedContainer.style.display = 'block';
        const formatMatchPercent = score => {
          const rounded = Math.round(score * 100);
          const formatted = window.I18n && window.I18n.formatNumber(rounded / 100, {
            style: 'percent', maximumFractionDigits: 0
          });
          return formatted && formatted !== String(rounded / 100) ? formatted : rounded + '%';
        };
        relatedList.innerHTML = related.map((r, index) => `
              <button type="button" class="related-thought-item" data-id="${window.escapeHTML(r.id)}"
                aria-labelledby="related-note-title-${index}" dir="auto">
                <strong dir="auto" style="display:block; margin-bottom: 2px;"><span id="related-note-title-${index}">${window.escapeHTML((r.rawItem && r.rawItem.title) || t('braindump.untitled_note', 'Untitled Note'))}</span> <bdi dir="auto" style="font-size: 0.7rem; font-weight: normal; white-space: nowrap;">(${window.escapeHTML(t('journal.match_pct', 'Match: {pct}', { pct: formatMatchPercent(r.score) }))})</bdi></strong>
                <span dir="auto" style="display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${window.escapeHTML((r.rawItem && r.rawItem.text) ? r.rawItem.text.replace(/<[^>]*>?/gm, '') : r.text)}</span>
              </button>
            `).join('');
        relatedList.onclick = (evt) => {
          const itemEl = evt.target.closest('.related-thought-item');
          if (itemEl && itemEl.dataset.id) {
            const targetId = itemEl.dataset.id;
            if (!isSource() || !modal.classList.contains('active')) return;

            const layers = app.getLayers();
            if (layers.length && layers[layers.length - 1].id !== modal.id) return;
            const intent = app.getNavigationOrOpenIntent();
            if (app.closeModal('modal-view-braindump') === false) return;
            // closeModal normally returns void. A refused close must never arm a timer.
            const canOpen = () => intent === app.getNavigationOrOpenIntent() &&
              isSource() && modal.dataset.dirty !== 'true' &&
              !modal.classList.contains('active') && !app.hasLayer('modal-view-braindump') &&
              !document.querySelector('.modal-overlay.active');
            if (!canOpen()) return;
            setTimeout(() => {
              if (canOpen()) window.BrainDump.openThoughtModal(targetId);
            }, 300);
          }
        };
      }).catch(() => {});
    }

    if (modal.dataset) modal.dataset.dirty = '';
    syncNoteSaveStatus(modal, 'clean');
    if (window.lucide) window.lucide.createIcons({ root: modal });
    if (window.App && typeof window.App.openModal === 'function') {
      window.App.openModal('modal-view-braindump');
    }
  }

  function isRtlDocument() {
    if (typeof document === 'undefined' || !document.documentElement || typeof document.documentElement.getAttribute !== 'function') return false;
    return document.documentElement.getAttribute('dir') === 'rtl';
  }

  function masonryMeasureOptions() {
    let compact = false;
    if (typeof document !== 'undefined' && document.documentElement && typeof document.documentElement.getAttribute === 'function') {
      compact = document.documentElement.getAttribute('data-density') === 'compact';
    }
    return {
      narrowMax: 300,
      mobileMax: 768,
      minCol: compact ? 240 : 280,
      gap: compact ? 12 : 24
    };
  }

  function masonryAvailableWidth() {
    if (container && typeof container.querySelector === 'function') {
      const grid = container.querySelector('.braindump-grid');
      if (grid && grid.clientWidth) return grid.clientWidth;
    }
    if (container && container.clientWidth) return container.clientWidth;
    if (typeof window !== 'undefined' && window.innerWidth) return window.innerWidth;
    return 0;
  }

  function masonryColumnCount(width, options) {
    const opts = options || {};
    const w = Math.max(0, Number(width) || 0);
    const narrowMax = opts.narrowMax != null ? opts.narrowMax : 300;
    const mobileMax = opts.mobileMax != null ? opts.mobileMax : 768;
    const minCol = opts.minCol != null ? opts.minCol : 280;
    const gap = opts.gap != null ? opts.gap : 24;
    if (w < narrowMax) return 1;
    if (w < mobileMax) return 2;
    const count = Math.floor((w + gap) / (minCol + gap));
    return Math.max(1, count);
  }

  function distributeMasonry(heights, columnCount) {
    const n = Math.max(1, columnCount | 0);
    const columns = [];
    const colHeights = [];
    for (let c = 0; c < n; c++) {
      columns.push([]);
      colHeights.push(0);
    }
    const list = Array.isArray(heights) ? heights : [];
    for (let i = 0; i < list.length; i++) {
      let target = 0;
      for (let c = 1; c < n; c++) {
        if (colHeights[c] < colHeights[target]) target = c;
      }
      columns[target].push(i);
      const raw = Number(list[i]);
      colHeights[target] += Number.isFinite(raw) && raw > 0 ? raw : 1;
    }
    return columns;
  }

  function mirrorMasonryColumns(columns) {
    return (Array.isArray(columns) ? columns : []).map(col => (Array.isArray(col) ? col.slice() : [])).reverse();
  }

  function buildMasonryMarkup(cardMarkupList, options) {
    const opts = options || {};
    const viewMode = opts.viewMode || 'grid';
    const items = Array.isArray(cardMarkupList) ? cardMarkupList : [];
    if (viewMode === 'list') {
      return `<div class="braindump-grid braindump-list-view">${items.join('')}</div>`;
    }
    if (!items.length) {
      return `<div class="braindump-grid">${opts.emptyHtml || ''}</div>`;
    }
    const width = Number(opts.width);
    const measured = Number.isFinite(width) ? width : masonryAvailableWidth();
    const count = masonryColumnCount(measured, opts);
    const heights = Array.isArray(opts.heights) && opts.heights.length === items.length
      ? opts.heights
      : items.map(() => 0);
    const columns = distributeMasonry(heights, count);
    const rtlAttr = opts.rtl ? ' data-masonry-rtl="true"' : '';
    const cols = columns.map((idxs, colIndex) => {
      const inner = idxs.map(i => items[i]).join('');
      return `<div class="braindump-masonry-col" data-masonry-col="${colIndex}">${inner}</div>`;
    }).join('');
    return `<div class="braindump-grid braindump-masonry"${rtlAttr}>${cols}</div>`;
  }

  let cardMenuStateSequence = 0;

  function renderBinActionsMarkup(menuId, moreLabel, cardAriaLabel) {
    const restoreLabel = window.escapeHTML(t('braindump.restore', 'Restore'));
    const deleteForeverLabel = window.escapeHTML(t('braindump.delete_forever', 'Delete forever'));
    return `
      <div class="braindump-card-actions" style="display: flex; gap: 0.5rem; margin-inline-start: auto;">
        <button type="button" class="btn-icon card-more-btn" aria-label="${cardAriaLabel}" title="${moreLabel}" aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}"><i data-lucide="more-horizontal" aria-hidden="true"></i></button>
        <div class="card-actions-menu" id="${menuId}" role="menu" aria-label="${moreLabel}" hidden>
          <button type="button" class="card-action-item bin-restore-btn" role="menuitem" tabindex="-1"><i data-lucide="rotate-ccw" aria-hidden="true"></i><span>${restoreLabel}</span></button>
          <button type="button" class="card-action-item bin-delete-forever-btn" role="menuitem" tabindex="-1"><i data-lucide="trash-2" aria-hidden="true"></i><span>${deleteForeverLabel}</span></button>
        </div>
      </div>
    `;
  }

  function renderThoughtCard(thought, index, viewMode, showPreview, showTimestamps, options = {}) {
    const isBin = Boolean(options && options.isBin);
    const isChecklist = thought.type === 'checklist' && Array.isArray(thought.items);
    const progressStr = isChecklist ? formatProgress(thought.items) : '';
    const orderAttr = ` data-masonry-index="${index}"`;
    const cleanSnippet = isChecklist
      ? thought.items.map(it => (it.text || '').trim()).filter(Boolean).join(', ')
      : (thought.text || '').replace(/<[^>]*>?/gm, ' ').replace(/\s+/g, ' ').trim();
    const ariaSnippet = isChecklist
      ? thought.items.map(it => it.text || '').filter(Boolean).join(' ').trim().slice(0, 45)
      : cleanSnippet.slice(0, 45).trim();
    const ariaTitle = (thought.title || ariaSnippet || t('braindump.untitled_note', 'Untitled Note')).trim();
    const moreLabel = window.escapeHTML(t('braindump.more_actions', 'More actions'));
    const cardAriaLabel = isBin
      ? window.escapeHTML(`${moreLabel}: ${ariaTitle}`)
      : window.escapeHTML(t('cards.open_note', 'Open note: {title}', { title: ariaTitle }));

    const openControl = (text, className = '') => `<button type="button" class="braindump-card-open${className}" aria-label="${cardAriaLabel}" dir="auto">${text}</button>`;
    const shareLabel = window.escapeHTML(t('braindump.share_card', 'Share as card'));
    const pinLabel = window.escapeHTML(thought.pinned ? t('braindump.unpin', 'Unpin') : t('braindump.pin', 'Pin'));
    const archiveLabel = window.escapeHTML(thought.archived ? t('braindump.unarchive', 'Unarchive') : t('braindump.archive', 'Archive'));
    const deleteLabel = window.escapeHTML(t('common.delete', 'Delete'));
    const folderLabel = thought.folder ? translateFolderName(thought.folder) : '';
    const courseChip = courseChipHtml(courseById(thought.courseId));
    const menuId = (isBin ? 'bin-card-menu-' : 'card-menu-') + window.escapeHTML(thought.id);
    const displayDate = thought.createdAt || thought.binnedAt;
    const formattedDate = (showTimestamps && displayDate)
      ? ((window.I18n && typeof window.I18n.formatDate === 'function')
          ? window.I18n.formatDate(displayDate)
          : new Date(displayDate).toLocaleDateString())
      : '';

    if (viewMode === 'list') {
      const displayTitle = thought.title ? window.escapeHTML(thought.title) : (cleanSnippet ? window.escapeHTML(cleanSnippet.slice(0, 45)) : window.escapeHTML(t('braindump.untitled_note', 'Untitled Note')));
      const snippetText = thought.title ? cleanSnippet : cleanSnippet.slice(45);
      const pinnedTitle = window.escapeHTML(t('braindump.pinned', 'Pinned'));
      const actionsMarkup = isBin ? renderBinActionsMarkup(menuId, moreLabel, cardAriaLabel) : `
                <div class="list-item-actions">
                  <button class="btn-icon share-card-btn" title="${shareLabel}" aria-label="${shareLabel}" style="background:none;border:none;cursor:pointer;"><i data-lucide="share-2"></i></button>
                  <button class="btn-icon pin-btn ${thought.pinned ? 'is-pinned' : ''}" title="${pinLabel}" aria-label="${pinLabel}" style="background:none;border:none;cursor:pointer;"><i data-lucide="pin" style="${thought.pinned ? 'fill: currentColor;' : ''}"></i></button>
                  <button class="btn-icon archive-btn ${thought.archived ? 'is-archived' : ''}" title="${archiveLabel}" aria-label="${archiveLabel}" style="background:none;border:none;cursor:pointer;"><i data-lucide="archive" style="color: ${thought.archived ? 'var(--accent-primary)' : 'inherit'}"></i></button>
                  <button class="btn-icon delete-btn" title="${deleteLabel}" aria-label="${deleteLabel}" style="background:none;border:none;cursor:pointer;"><i data-lucide="trash-2"></i></button>
                </div>`;
      return `
            <div class="braindump-card braindump-list-item ${isBin ? 'braindump-bin-card ' : ''}card ${!isBin && thought.id === lastAddedNoteId ? 'item-new-appear' : ''}" data-id="${window.escapeHTML(thought.id)}"${isBin ? ' data-bin="true"' : ''}${orderAttr} style="border-inline-start-color: ${window.escapeHTML(thought.color || '#FFF9C4')}; cursor: pointer; position: relative; view-transition-name: braindump-${window.escapeHTML(thought.id)};">
              <div class="list-item-left">
                ${!isBin && thought.pinned ? `<span class="list-pin-indicator" title="${pinnedTitle}"><i data-lucide="pin" style="width: 13px; height: 13px; fill: currentColor;"></i></span>` : ''}
                ${isBin ? `<span class="list-item-title" dir="auto">${displayTitle}</span>` : openControl(displayTitle, ' list-item-title')}
                ${isChecklist ? `<span class="checklist-progress-badge" style="margin-inline: 4px;">${progressStr}</span>` : ''}
                ${snippetText ? `
                  <span class="list-item-separator">-</span>
                  <span class="list-item-snippet" dir="auto">${window.escapeHTML(snippetText)}</span>
                ` : ''}
              </div>
              <div class="list-item-right">
                ${sampleBadgeHtml(thought)}
                ${courseChip || (folderLabel ? `<span class="thought-folder-tag" dir="auto"><i data-lucide="folder" style="width: 11px; height: 11px;"></i> ${window.escapeHTML(folderLabel)}</span>` : '')}
                ${showTimestamps ? `<span class="list-item-date">${window.escapeHTML(formattedDate)}</span>` : ''}
                ${actionsMarkup}
              </div>
            </div>
            `;
    }

    let cardContentHtml = '';
    if (isChecklist) {
      const untickedPreview = thought.items.filter(it => !it.completed);
      const tickedCount = thought.items.filter(it => it.completed).length;
      const shown = untickedPreview.slice(0, 8);
      const extraUnticked = untickedPreview.length > 8;
      const tickedLine = tickedCount > 0
        ? tCount('braindump.ticked_items_count', tickedCount, { count: tickedCount }, '+ {count} ticked items')
        : '';
      cardContentHtml = `
              <div class="braindump-checklist-preview bd-check-preview">
                ${shown.map(it => `
                  <div class="bd-check-preview-row">
                    <span class="bd-check-box" aria-hidden="true"></span>
                    <span class="bd-check-text" dir="auto">${window.escapeHTML(it.text || '')}</span>
                  </div>
                `).join('')}
                ${extraUnticked ? '<div class="bd-check-more" aria-hidden="true">...</div>' : ''}
                ${tickedLine ? `<div class="bd-check-more">${window.escapeHTML(tickedLine)}</div>` : ''}
              </div>
            `;
    } else if (showPreview) {
      cardContentHtml = `<div class="braindump-content quill-content" style="margin-bottom: 1rem;" dir="auto">${window.sanitizeHTML(thought.text)}</div>`;
    }

    const stateId = isBin ? '' : options.stateId || `note-menu-state-${++cardMenuStateSequence}`;
    const topActionsHtml = isBin ? renderBinActionsMarkup(menuId, moreLabel, cardAriaLabel) : `
              ${thought.pinned ? `<div class="braindump-pin-badge" style="display: inline-flex; align-items: center; gap: 4px; background: rgba(0,0,0,0.08); padding-inline: 8px; padding-block: 4px; border-radius: 12px; font-size: 0.75rem; font-weight: 600; color: var(--text-primary); margin-bottom: 0.5rem;"><i data-lucide="pin" style="width: 12px; height: 12px; fill: currentColor;"></i> ${window.escapeHTML(t('braindump.pinned', 'Pinned'))}</div>` : ''}
              <div class="braindump-card-actions" style="display: flex; gap: 0.5rem; margin-inline-start: auto;">
                <button type="button" class="btn-icon card-more-btn" aria-label="${moreLabel}" title="${moreLabel}" aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}"><i data-lucide="more-horizontal" aria-hidden="true"></i></button>
                <div class="card-actions-menu" id="${menuId}" role="menu" aria-label="${moreLabel}" hidden>
                  <button type="button" class="card-action-item share-card-btn" role="menuitem" tabindex="-1"><i data-lucide="share-2" aria-hidden="true"></i><span>${shareLabel}</span></button>
                  <button type="button" class="card-action-item pin-btn" role="menuitem" tabindex="-1" aria-describedby="${stateId}-pin"><i data-lucide="pin" aria-hidden="true"></i><span>${pinLabel}</span></button>
                  <span hidden id="${stateId}-pin">${window.escapeHTML(thought.pinned ? t('braindump.pinned', 'Pinned') : t('braindump.not_pinned', 'Not pinned'))}</span>
                  <button type="button" class="card-action-item archive-btn" role="menuitem" tabindex="-1" aria-describedby="${stateId}-archive"><i data-lucide="archive" aria-hidden="true"></i><span>${archiveLabel}</span></button>
                  <span hidden id="${stateId}-archive">${window.escapeHTML(thought.archived ? t('braindump.archived', 'Archived') : t('braindump.not_archived', 'Not archived'))}</span>
                  <button type="button" class="card-action-item delete-btn" role="menuitem" tabindex="-1"><i data-lucide="trash-2" aria-hidden="true"></i><span>${deleteLabel}</span></button>
                </div>
                <button type="button" class="btn-icon card-action-icon share-card-btn" title="${shareLabel}" aria-label="${shareLabel}" style="background:none;border:none;cursor:pointer;"><i data-lucide="share-2" aria-hidden="true"></i></button>
                <button type="button" class="btn-icon card-action-icon pin-btn" title="${pinLabel}" aria-label="${pinLabel}" style="${thought.pinned ? 'background: var(--text-primary); color: var(--bg-primary);' : 'background:none;border:none;cursor:pointer;'}"><i data-lucide="pin" aria-hidden="true" style="${thought.pinned ? 'fill: currentColor;' : ''}"></i></button>
                <button type="button" class="btn-icon card-action-icon archive-btn" title="${archiveLabel}" aria-label="${archiveLabel}" style="background:none;border:none;cursor:pointer;"><i data-lucide="archive" aria-hidden="true" style="color: ${thought.archived ? 'var(--accent-primary)' : 'inherit'}"></i></button>
                <button type="button" class="btn-icon card-action-icon delete-btn" title="${deleteLabel}" aria-label="${deleteLabel}" style="background:none;border:none;cursor:pointer;"><i data-lucide="trash-2" aria-hidden="true"></i></button>
              </div>`;

    return `
          <div class="braindump-card ${isBin ? 'braindump-bin-card ' : ''}card ${!isBin && thought.id === lastAddedNoteId ? 'item-new-appear' : ''}" data-id="${window.escapeHTML(thought.id)}"${isBin ? ' data-bin="true"' : ''}${orderAttr} style="background-color: ${window.escapeHTML(thought.color || '#FFF9C4')}; cursor: pointer; position: relative; view-transition-name: braindump-${window.escapeHTML(thought.id)};">
            <div class="braindump-card-top" style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.5rem;">
              ${topActionsHtml}
            </div>
            ${thought.title || !isBin ? `<h3 style="margin-top: 0; margin-bottom: 0.5rem; font-size: 1.2rem;" dir="auto">${isBin ? window.escapeHTML(thought.title) : openControl(window.escapeHTML(thought.title || t('braindump.untitled_note', 'Untitled Note')))}</h3>` : ''}
            ${cardContentHtml}
            <div class="braindump-card-meta" style="display: flex; justify-content: space-between; align-items: center; opacity: 0.8; font-size: 0.8rem; flex-wrap: wrap; gap: 0.5rem;">
              ${showTimestamps ? `<span style="opacity: 0.7;">${window.escapeHTML(formattedDate)}</span>` : '<span></span>'}
              <div style="display: inline-flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
                ${sampleBadgeHtml(thought)}
                ${courseChip || (folderLabel ? `<span class="thought-folder-tag" dir="auto"><i data-lucide="folder" style="width: 11px; height: 11px;"></i> ${isBin ? window.escapeHTML(folderLabel) : `<span class="thought-folder-label">${window.escapeHTML(folderLabel)}</span>`}</span>` : '')}
              </div>
            </div>
          </div>
        `;
  }

  function renderBinArea(binEntries, viewMode, showPreview, showTimestamps) {
    const list = Array.isArray(binEntries) ? binEntries : [];
    if (!list.length) {
      const listClass = viewMode === 'list' ? ' braindump-list-view' : '';
      const empty = `
        <div class="empty-state empty-state-block" style="grid-column: 1 / -1; width: 100%;">
          <i data-lucide="trash-2" class="empty-state-icon" aria-hidden="true"></i>
          <h3 class="empty-state-title">${window.escapeHTML(t('braindump.bin_empty_title', 'The Bin is empty'))}</h3>
          <p class="empty-state-subtitle">${window.escapeHTML(t('braindump.bin_hint', 'Deleted notes stay in the Bin on this device until you delete them forever.'))}</p>
        </div>
      `;
      return `<div class="braindump-grid${listClass}">${empty}</div>`;
    }
    const cards = list.map((thought, index) => renderThoughtCard(thought, index, viewMode, showPreview, showTimestamps, { isBin: true }));
    return buildMasonryMarkup(cards, Object.assign({
      viewMode,
      width: masonryAvailableWidth(),
      rtl: isRtlDocument()
    }, masonryMeasureOptions()));
  }

  // Keep the measured grid only while its cards and their DOM are unchanged.
  const gridSnapshots = new WeakMap();

  function rememberGrid(grid, snapshot) {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      gridSnapshots.delete(grid);
    });
    observer.observe(grid, { subtree: true, attributes: true, childList: true, characterData: true });
    gridSnapshots.set(grid, { ...snapshot, observer });
  }

  function renderNotesArea(thoughts, viewMode, showPreview, showTimestamps, totalThoughtsCount, plan) {
    const list = Array.isArray(thoughts) ? thoughts : [];
    if (!list.length) {
      const listClass = viewMode === 'list' ? ' braindump-list-view' : '';
      const isEmptyWorkspace = totalThoughtsCount === 0;
      const emptyTitle = isEmptyWorkspace
        ? t('braindump.empty_title', 'No notes yet')
        : t('braindump.no_thoughts_found', 'No notes found.');
      const emptySubtitle = isEmptyWorkspace
        ? t('braindump.empty_subtitle', 'Jot down a quick note, checklist, or idea before it slips away.')
        : t('braindump.empty_filtered_subtitle', 'No notes match this folder or filter yet.');
      const empty = `
        <div class="empty-state empty-state-block notes-empty-create" style="grid-column: 1 / -1; width: 100%;">
          <i data-lucide="lightbulb" class="empty-state-icon" aria-hidden="true"></i>
          <h3 class="empty-state-title">${window.escapeHTML(emptyTitle)}</h3>
          <p class="empty-state-subtitle">${window.escapeHTML(emptySubtitle)}</p>
          <button type="button" class="btn btn-primary empty-state-cta" data-empty-action="add-thought">${window.escapeHTML(t('braindump.new_note', 'New note'))}</button>
        </div>
      `;
      return `<div class="braindump-grid${listClass}">${empty}</div>`;
    }
    const pinned = list.filter(thought => thought && thought.pinned);
    const others = list.filter(thought => thought && !thought.pinned);
    const groups = (pinned.length && others.length)
      ? [
          { label: t('braindump.section_pinned', 'Pinned'), items: pinned },
          { label: t('braindump.section_others', 'Others'), items: others }
        ]
      : [{ label: '', items: list }];
    if (list.length >= 50 && groups.length === 1 && viewMode === 'grid' &&
        typeof MutationObserver === 'function' && container.insertAdjacentHTML) {
      const grid = container.lastElementChild;
      const old = gridSnapshots.get(grid);
      const added = old ? list.length - old.cards.length : 0;
      const reuse = old && (added === 0 || added === 1) && !grid.contains(document.activeElement) &&
        !old.observer.takeRecords().length;
      if (old) {
        old.observer.disconnect();
        gridSnapshots.delete(grid);
      }
      const keys = list.map(item => item.id);
      const at = reuse && added ? keys.findIndex((key, i) => key !== old.keys[i]) : -1;
      const ids = keys.map((_, i) => {
        if (reuse && i !== at) return old.ids[at >= 0 && i > at ? i - 1 : i];
        return `note-menu-state-${++cardMenuStateSequence}`;
      });
      const cards = list.map((item, i) => renderThoughtCard(item, i, viewMode, showPreview, showTimestamps, { stateId: ids[i] }));
      plan.snapshot = { cards, ids, keys };
      if (reuse && (!added || at >= 0) && old.cards.every((card, i) => {
        if (at < 0 || i < at) return cards[i] === card;
        return cards[i + 1] === card.replace(` data-masonry-index="${i}"`, ` data-masonry-index="${i + 1}"`);
      })) {
        plan.grid = grid;
        plan.at = at;
        return '';
      }
      return buildMasonryMarkup(cards, Object.assign({
        viewMode, width: masonryAvailableWidth(), rtl: isRtlDocument()
      }, masonryMeasureOptions()));
    }
    const markup = groups.map(group => {
      const cards = group.items.map((thought, index) => renderThoughtCard(thought, index, viewMode, showPreview, showTimestamps));
      const grid = buildMasonryMarkup(cards, Object.assign({
        viewMode,
        width: masonryAvailableWidth(),
        rtl: isRtlDocument()
      }, masonryMeasureOptions()));
      if (!group.label) return grid;
      return `<h3 class="braindump-section-heading">${window.escapeHTML(group.label)}</h3>${grid}`;
    }).join('');
    if (groups.length > 1) return `<div class="braindump-note-sections">${markup}</div>`;
    return markup;
  }

  let masonryResizeBound = false;
  let masonryFontBound = false;
  let masonryObserver = null;
  let masonryFrame = 0;
  let masonryApplying = false;
  const masonryPasses = new Map();

  function cardMasonryIndex(card) {
    if (!card || typeof card.getAttribute !== 'function') return 0;
    const value = Number(card.getAttribute('data-masonry-index'));
    return Number.isFinite(value) ? value : 0;
  }

  function cardOffsetHeight(card) {
    if (!card) return 0;
    const h = Number(card.offsetHeight);
    if (Number.isFinite(h) && h > 0) return h;
    if (typeof card.getBoundingClientRect === 'function') {
      const rect = card.getBoundingClientRect();
      if (rect && Number(rect.height) > 0) return Number(rect.height);
    }
    return 0;
  }

  function masonryColumnsOf(grid) {
    return Array.from(grid.children || []).filter(el => el.classList && el.classList.contains('braindump-masonry-col'));
  }

  function readMasonryAssignment(grid) {
    return masonryColumnsOf(grid).map(col => {
      return Array.from(col.children || [])
        .filter(el => el.classList && el.classList.contains('braindump-card'))
        .map(cardMasonryIndex);
    });
  }

  function assignmentKey(columns) {
    return columns.map(col => col.join('.')).join('|');
  }

  function syncMasonryRtlFlag(grid) {
    if (!grid || typeof grid.setAttribute !== 'function') return;
    if (isRtlDocument()) {
      if (grid.getAttribute('data-masonry-rtl') !== 'true') grid.setAttribute('data-masonry-rtl', 'true');
    }
    else if (typeof grid.removeAttribute === 'function') grid.removeAttribute('data-masonry-rtl');
  }

  function applyMasonryColumns(grid, cards, columns) {
    const doc = (grid && grid.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    let cols = masonryColumnsOf(grid);
    while (cols.length < columns.length) {
      if (!doc || typeof doc.createElement !== 'function') return;
      const col = doc.createElement('div');
      col.className = 'braindump-masonry-col';
      if (typeof col.setAttribute === 'function') col.setAttribute('data-masonry-col', String(cols.length));
      grid.appendChild(col);
      cols.push(col);
    }
    while (cols.length > columns.length) {
      const extra = cols.pop();
      Array.from(extra.children || []).forEach(child => {
        if (cols[0] && typeof cols[0].appendChild === 'function') cols[0].appendChild(child);
      });
      if (extra.parentElement && typeof extra.parentElement.removeChild === 'function') {
        extra.parentElement.removeChild(extra);
      }
    }
    columns.forEach((idxs, colIndex) => {
      const col = cols[colIndex];
      if (!col) return;
      if (typeof col.setAttribute === 'function') col.setAttribute('data-masonry-col', String(colIndex));
      if (typeof col.insertBefore === 'function' && cards.length >= 50) {
        // Columns already follow source order. Move only cards changing columns.
        let next = null;
        for (let i = idxs.length - 1; i >= 0; i--) {
          const card = cards[idxs[i]];
          if (card.parentElement !== col || (next && (card.compareDocumentPosition(next) & 2))) {
            col.insertBefore(card, next);
          }
          next = card;
        }
      } else {
        idxs.forEach(index => {
          const card = cards[index];
          if (card && typeof col.appendChild === 'function') col.appendChild(card);
        });
      }
    });
    syncMasonryRtlFlag(grid);
  }

  function rebalanceGrid(grid) {
    if (!grid || !grid.classList || !grid.classList.contains('braindump-masonry')) return;
    if (grid.classList.contains('braindump-list-view')) return;
    const cards = [];
    masonryColumnsOf(grid).forEach(col => {
      Array.from(col.children || []).forEach(child => {
        if (child.classList && child.classList.contains('braindump-card')) cards.push(child);
      });
    });
    if (!cards.length) return;
    cards.sort((a, b) => cardMasonryIndex(a) - cardMasonryIndex(b));
    // A hidden section has no measurable heights. Keep its last assignment.
    if (grid.clientWidth === 0 && !container.classList.contains('active')) return;
    const width = grid.clientWidth || masonryAvailableWidth();
    const widthKey = String(Math.round(Number(width) || 0));
    const heights = cards.map(cardOffsetHeight);
    const columns = distributeMasonry(heights, masonryColumnCount(width, masonryMeasureOptions()));
    syncMasonryRtlFlag(grid);
    const nextKey = widthKey + ':' + assignmentKey(columns);
    const sameShape = masonryColumnsOf(grid).length === columns.length
      && assignmentKey(readMasonryAssignment(grid)) === assignmentKey(columns);
    if (sameShape) {
      masonryPasses.delete(nextKey);
      return;
    }
    const passes = masonryPasses.get(nextKey) || 0;
    if (passes >= 3) return;
    masonryPasses.set(nextKey, passes + 1);
    if (findOpenCardMenu()) closeCardMenu();
    applyMasonryColumns(grid, cards, columns);
  }

  function rebalanceMasonryGrids() {
    if (masonryApplying || !container || typeof container.querySelectorAll !== 'function') return;
    masonryApplying = true;
    try {
      const grids = container.querySelectorAll('.braindump-grid.braindump-masonry');
      const list = grids && typeof grids.forEach === 'function' ? grids : Array.from(grids || []);
      list.forEach(rebalanceGrid);
    } finally {
      masonryApplying = false;
    }
  }

  function scheduleMasonry() {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      if (masonryFrame) return;
      masonryFrame = window.requestAnimationFrame(() => {
        masonryFrame = 0;
        rebalanceMasonryGrids();
      });
      return;
    }
    rebalanceMasonryGrids();
  }

  function handleMasonryResize() {
    if (findOpenCardMenu()) closeCardMenu();
    scheduleMasonry();
  }

  function bindMasonryWatchers() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !masonryResizeBound) {
      masonryResizeBound = true;
      window.addEventListener('resize', handleMasonryResize);
    }
    if (typeof document !== 'undefined' && document.fonts && !masonryFontBound) {
      masonryFontBound = true;
      if (typeof document.fonts.addEventListener === 'function') {
        document.fonts.addEventListener('loadingdone', scheduleMasonry);
      }
      if (document.fonts.ready && typeof document.fonts.ready.then === 'function') {
        document.fonts.ready.then(() => scheduleMasonry()).catch(() => {});
      }
    }
    if (typeof ResizeObserver === 'function' && container && !masonryObserver) {
      let lastObservedWidth = null;
      masonryObserver = new ResizeObserver((entries) => {
        const entry = entries && entries[0];
        const nextWidth = entry && entry.contentRect
          ? Math.round(entry.contentRect.width)
          : Math.round(container.clientWidth || 0);
        if (lastObservedWidth !== null && nextWidth !== lastObservedWidth) {
          if (findOpenCardMenu()) closeCardMenu();
        }
        lastObservedWidth = nextWidth;
        scheduleMasonry();
      });
      masonryObserver.observe(container);
    }
  }

  function notesSurfaceIsMobile() {
    const width = (typeof window !== 'undefined' && typeof window.innerWidth === 'number') ? window.innerWidth : 0;
    if (width > 768) return false;
    if (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function') {
      try {
        if (window.Capacitor.isNativePlatform()) return true;
      } catch (err) {}
    }
    if (typeof window !== 'undefined' && window.MobileNav && typeof window.MobileNav.isMobile === 'function') {
      try {
        return !!window.MobileNav.isMobile();
      } catch (err) {}
    }
    return typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768;
  }

  const notesTabList = '.filter-bar > [role="tablist"]';

  function visibleNotesTab(tab) {
    return !tab.disabled && !tab.closest('[hidden], [inert], [aria-hidden="true"]') &&
      tab.getClientRects().length && getComputedStyle(tab).visibility === 'visible';
  }

  function focusNotesTab(tab) {
    tab.focus({ preventScroll: true });
    if (document.activeElement !== tab) return;

    // Only pan the horizontal row, leaving the page and section in place.
    const row = tab.closest('[role="tablist"]');
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const bounds = row.getBoundingClientRect();
    const rect = tab.getBoundingClientRect();
    if (rect.left < bounds.left) row.scrollLeft += Math.floor(rect.left - bounds.left);
    else if (rect.right > bounds.right) row.scrollLeft += Math.ceil(rect.right - bounds.right);
  }

  function bindNotesTabs(previous) {
    if (typeof container.querySelectorAll !== 'function') return;
    container.querySelectorAll(notesTabList).forEach(list => {
      const tabs = Array.from(list.querySelectorAll('button[role="tab"]'));
      const selected = tabs.find(tab => tab.getAttribute('aria-selected') === 'true') || tabs[0];
      function setStop(stop) {
        tabs.forEach(tab => { tab.tabIndex = tab === stop ? 0 : -1; });
      }
      setStop(selected);
      list.addEventListener('focusin', e => {
        if (tabs.includes(e.target)) setStop(e.target);
      });
      list.addEventListener('focusout', e => {
        if (!list.contains(e.relatedTarget)) setStop(selected);
      });
      list.addEventListener('keydown', e => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
            !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        const available = tabs.filter(visibleNotesTab);
        const index = available.indexOf(e.target);
        if (index < 0) return;
        e.preventDefault();
        const count = available.length;
        const rtl = getComputedStyle(list).direction === 'rtl';
        const step = (e.key === 'ArrowRight') !== rtl ? 1 : -1;
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 :
          (index + step + count) % count;
        focusNotesTab(available[next]);
      });

      if (previous && document.activeElement === document.body) {
        const replacement = tabs.find(tab => tab.dataset.filter === previous.filter &&
          tab.dataset.view === previous.view);
        if (replacement && visibleNotesTab(replacement)) focusNotesTab(replacement);
      }
    });
  }

  function render(rename) {
    if (!container) return;
    const isMobile = notesSurfaceIsMobile();
    const folders = window.Folders ? window.Folders.getFolders() : ['Ideas', 'Work', 'Personal'];
    const courses = courseList();
    // An archived or deleted course must not leave the list stuck on an empty filter.
    if (currentCourse !== null && !courses.some(c => c.id === currentCourse)) currentCourse = null;
    const activeRename = rename && currentFolder !== null && rename.renamedFrom === currentFolder &&
      typeof rename.renamedTo === 'string' && !folders.includes(currentFolder) && folders.includes(rename.renamedTo);
    const renameTrigger = activeRename ? document.activeElement : null;
    const restoreRenamedFolderFocus = renameTrigger && renameTrigger.classList.contains('rename-folder-btn') &&
      renameTrigger.dataset.folder === currentFolder && container.contains(renameTrigger);
    if (activeRename) selectFolder(rename.renamedTo);
    const allThoughts = window.MJStorage.getData('mj_braindump');

    const existingTitleEl = typeof container.querySelector === 'function' ? container.querySelector('#thought-title') : null;
    const existingFolderEl = typeof container.querySelector === 'function' ? container.querySelector('#thought-folder') : null;
    const hadRenderedComposer = !isMobile && isFormVisible && Boolean(existingTitleEl);
    const oldQuickFolderTrigger = hadRenderedComposer
      ? container.querySelector('.braindump-keep-composer #quick-folder-trigger')
      : null;
    const hadQuickFolderFocus = Boolean(oldQuickFolderTrigger)
      && document.activeElement === oldQuickFolderTrigger;
    const draftTitle = hadRenderedComposer ? existingTitleEl.value : '';
    let draftHtml = '';
    if (!isMobile && isFormVisible) {
      if (quillInstance && quillInstance.root) {
        draftHtml = quillInstance.root.innerHTML;
      } else if (typeof container.querySelector === 'function') {
        const rawThoughtInput = container.querySelector('#thought-input');
        if (rawThoughtInput) draftHtml = rawThoughtInput.innerHTML || '';
      }
      if (composerType === 'checklist') {
        syncDraftChecklistInputs();
      }
    }
    const draftFolder = hadRenderedComposer && existingFolderEl ? existingFolderEl.value : undefined;

    const isBinView = currentFilter === 'bin';
    const sortMode = window.Settings ? (window.Settings.getNoteSetting('defaultSort') || 'created_desc') : 'created_desc';
    const viewMode = window.Settings ? (window.Settings.getNoteSetting('defaultView') || 'grid') : 'grid';
    const showPreview = window.Settings ? (window.Settings.getNoteSetting('showPreview') !== false) : true;
    const showTimestamps = window.Settings ? (window.Settings.getNoteSetting('showTimestamps') !== false) : true;

    let filtered = [];
    let binEntries = [];
    if (isBinView) {
      binEntries = (window.MJStorage && typeof window.MJStorage.listBin === 'function')
        ? window.MJStorage.listBin()
        : ((window.MJStorage && window.MJStorage.getData('mj_braindump_bin')) || []).slice().sort((a, b) => {
            const tA = Date.parse((a && (a.binnedAt || a.updatedAt || a.createdAt)) || '') || 0;
            const tB = Date.parse((b && (b.binnedAt || b.updatedAt || b.createdAt)) || '') || 0;
            return tB - tA;
          });
    } else {
      filtered = allThoughts;
      if (currentFolder !== null) {
        filtered = filtered.filter(t => (t.folder || '') === currentFolder);
      }
      filtered = filterNotesByCourse(filtered, currentCourse);

      if (currentFilter === 'all') filtered = filtered.filter(t => !t.archived);
      if (currentFilter === 'pinned') filtered = filtered.filter(t => t.pinned && !t.archived);
      if (currentFilter === 'archived') filtered = filtered.filter(t => t.archived);

      filtered.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (sortMode === 'edited_desc') {
          const timeA = new Date(a.updatedAt || a.createdAt);
          const timeB = new Date(b.updatedAt || b.createdAt);
          return timeB - timeA;
        }
        if (sortMode === 'alpha_asc') {
          const titleA = (a.title || a.text || '').replace(/<[^>]*>?/gm, '').toLowerCase();
          const titleB = (b.title || b.text || '').replace(/<[^>]*>?/gm, '').toLowerCase();
          return titleA.localeCompare(titleB);
        }
        return new Date(b.createdAt) - new Date(a.createdAt);
      });
    }

    const activeThoughts = allThoughts.filter(t => !t.archived);
    const allCount = activeThoughts.length;
    const plan = {};
    const binBannerHtml = isBinView ? `
      <div class="braindump-bin-banner">
        <p class="braindump-bin-hint">${window.escapeHTML(t('braindump.bin_hint', 'Deleted notes stay in the Bin on this device until you delete them forever.'))}</p>
        ${binEntries.length > 0 ? `<button type="button" id="btn-empty-bin" class="btn btn-danger btn-sm braindump-empty-bin-btn"><i data-lucide="trash-2" aria-hidden="true"></i> <span>${window.escapeHTML(t('braindump.empty_bin', 'Empty Bin'))}</span></button>` : ''}
      </div>
    ` : '';

    const activeKeepTransition = (!isMobile && !keepMotionDisabled()) ? pendingDesktopKeepTransition : null;
    pendingDesktopKeepTransition = null;
    cancelDesktopKeepTransition();
    const keepBarClassExtra = activeKeepTransition && activeKeepTransition.direction === 'collapse' ? ' is-collapsing' : '';
    const keepComposerClassExtra = activeKeepTransition && activeKeepTransition.direction === 'expand' ? ' is-expanding' : '';

    let html = `
      <div class="section-header" style="align-items: flex-start;">
        <div>
          <h2 class="section-title">
            <span class="desktop-only-braindump-title">${t('braindump.title')}</span>
            <span class="mobile-only-notes-title">${t('nav.notes', 'Notes')}</span>
          </h2>
          <p class="desktop-only-braindump-title" style="color: var(--text-secondary); margin-top: 0.5rem; max-width: 600px; font-size: 0.95rem;">${t('braindump.subtitle')}</p>
          <p class="section-subtitle-mobile">${t('braindump.title')}</p>
        </div>
      </div>

      <!-- Folder Bar -->
      <div class="folder-bar-container">
        <div class="folder-tabs-strip">
          <button type="button" class="folder-tab-pill ${currentFolder === null ? 'active' : ''}" aria-pressed="${currentFolder === null}" data-all-folders>
            <i data-lucide="layout-grid" style="width: 14px; height: 14px;"></i>
            ${t('braindump.all_notes')}
            <span class="folder-count">${allCount}</span>
          </button>
          ${folders.map(f => {
            const count = activeThoughts.filter(t => t.folder === f).length;
            const isActive = currentFolder === f;
            const safeFolderAttr = window.escapeHTML(f);
            const displayFolderName = window.escapeHTML(translateFolderName(f));
            const renameLabel = window.escapeHTML(t('braindump.rename_folder', 'Rename Folder'));
            const deleteLabel = window.escapeHTML(t('braindump.delete_folder', 'Delete Folder'));
            const filter = `
              <button type="button" class="folder-tab-pill ${isActive ? 'active' : ''}" aria-pressed="${isActive}" data-folder="${safeFolderAttr}">
                <i data-lucide="folder" aria-hidden="true" style="width: 14px; height: 14px;"></i>
                <span dir="auto">${displayFolderName}</span>
                <span class="folder-count">${count}</span>
              </button>`;
            if (!isActive) return filter;
            return `
              <div class="folder-tab-chip" role="group" aria-label="${displayFolderName}">
                ${filter}
                <button type="button" class="folder-tab-action rename-folder-btn" data-folder="${safeFolderAttr}" aria-label="${renameLabel}" title="${renameLabel}">
                  <i data-lucide="edit-2" aria-hidden="true" style="width: 12px; height: 12px;"></i>
                </button>
                <button type="button" class="folder-tab-action delete-folder-btn" data-folder="${safeFolderAttr}" aria-label="${deleteLabel}" title="${deleteLabel}">
                  <i data-lucide="trash-2" aria-hidden="true" style="width: 12px; height: 12px;"></i>
                </button>
              </div>
            `;
          }).join('')}
          <button id="open-add-folder-btn" class="add-folder-pill" title="${window.escapeHTML(t('braindump.new_folder', 'New Folder'))}">
            <i data-lucide="plus" style="width: 13px; height: 13px;"></i>
            ${t('braindump.new_folder', 'New Folder')}
          </button>
        </div>
      </div>

      <!-- Course Bar -->
      <div class="course-bar-container">
        <div class="course-tabs-strip" role="group" aria-label="${window.escapeHTML(t('courses.filter_label', 'Filter by course'))}">
          ${courses.length ? `
          <button type="button" class="course-tab-pill ${currentCourse === null ? 'active' : ''}" aria-pressed="${currentCourse === null}" data-all-courses>
            <i data-lucide="graduation-cap" aria-hidden="true" style="width: 14px; height: 14px;"></i>
            <span>${window.escapeHTML(t('courses.all_courses', 'All courses'))}</span>
          </button>
          ${courses.map(c => {
            const count = activeThoughts.filter(n => (n.courseId || '') === c.id).length;
            const isActive = currentCourse === c.id;
            return `
              <button type="button" class="course-tab-pill ${isActive ? 'active' : ''}" aria-pressed="${isActive}" data-course-id="${window.escapeHTML(c.id)}">
                <span class="course-tab-dot" aria-hidden="true" style="background-color: ${window.escapeHTML(c.color || '#5B7FFF')};"></span>
                <span dir="auto">${window.escapeHTML(courseName(c))}</span>
                <span class="folder-count">${count}</span>
              </button>`;
          }).join('')}
          ` : ''}
          <button type="button" id="open-courses-manager-btn" class="add-folder-pill">
            <i data-lucide="graduation-cap" aria-hidden="true" style="width: 13px; height: 13px;"></i>
            <span>${window.escapeHTML(t('courses.manage', 'Courses'))}</span>
          </button>
        </div>
      </div>

      ${!isMobile ? `
      <div class="braindump-keep-wrap">
        ${!isFormVisible ? `
        <div class="braindump-keep-bar${keepBarClassExtra}" id="braindump-keep-bar">
          <button type="button" id="keep-bar-trigger" class="keep-bar-prompt" style="min-height: 44px;">${window.escapeHTML(t('quick_capture.take_note', 'Take a note...'))}</button>
          <div class="keep-bar-actions">
            <button type="button" id="keep-bar-checklist-btn" class="keep-icon-btn" title="${window.escapeHTML(t('braindump.add_checklist', 'New Checklist'))}" aria-label="${window.escapeHTML(t('braindump.add_checklist', 'New Checklist'))}">
              <i data-lucide="check-square" aria-hidden="true"></i>
            </button>
            <button type="button" id="keep-bar-note-btn" class="keep-icon-btn" title="${window.escapeHTML(t('braindump.add_thought', 'Add Thought'))}" aria-label="${window.escapeHTML(t('braindump.add_thought', 'Add Thought'))}">
              <i data-lucide="plus" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        ` : `
        <div class="card braindump-keep-composer${keepComposerClassExtra}" data-composer-type="${composerType}" data-color="${window.escapeHTML(selectedColor)}">
          <input type="text" id="thought-title" class="input keep-title-input" dir="auto" placeholder="${window.escapeHTML(t('braindump.thought_title_placeholder', 'Title'))}">

          ${composerType === 'checklist' ? `
            <div id="quick-braindump-checklist-container" style="margin-bottom: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border); padding: 0.85rem; background: var(--bg-primary);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem;">
                <span class="checklist-progress-badge">${formatProgress(draftChecklistItems)}</span>
                <button type="button" id="composer-add-item-btn" class="btn btn-secondary btn-sm" style="display: flex; align-items: center; gap: 4px;">
                  <i data-lucide="plus" style="width: 14px; height: 14px;"></i> <span>${t('braindump.add_item')}</span>
                </button>
              </div>
              <div class="composer-checklist-items" style="display: flex; flex-direction: column; gap: 0.5rem;">
                ${draftChecklistItems.map((it, index) => `
                  <div class="braindump-checklist-item ${it.completed ? 'is-completed' : ''}" data-item-id="${window.escapeHTML(it.id)}" style="display: flex; align-items: center; gap: 0.5rem; width: 100%;">
                    <input type="checkbox" class="composer-item-check" data-item-id="${window.escapeHTML(it.id)}" ${it.completed ? 'checked' : ''} aria-label="${window.escapeHTML(checklistCheckLabel(it))}" style="cursor: pointer; width: 16px; height: 16px;">
                    <input type="text" class="input composer-item-input" data-item-id="${window.escapeHTML(it.id)}" value="${window.escapeHTML(it.text || '')}" placeholder="${t('braindump.item_placeholder')}" dir="auto" maxlength="500" aria-label="${t('braindump.item_placeholder')}" style="flex: 1 1 auto; min-width: 0; padding-inline: 8px; padding-block: 4px; font-size: 0.95rem; ${it.completed ? 'text-decoration: line-through; opacity: 0.6;' : ''}">
                    <div style="display: flex; gap: 2px;">
                      <button type="button" class="btn-icon composer-move-up-btn"${index === 0 ? ' aria-disabled="true"' : ''} data-item-id="${window.escapeHTML(it.id)}" aria-label="${window.escapeHTML(checklistActionLabel(t('braindump.move_item_up'), it.text))}" title="${t('braindump.move_item_up')}" style="background:none;border:none;cursor:pointer;padding:2px;"><i data-lucide="chevron-up" style="width:14px;height:14px;"></i></button>
                      <button type="button" class="btn-icon composer-move-down-btn"${index === draftChecklistItems.length - 1 ? ' aria-disabled="true"' : ''} data-item-id="${window.escapeHTML(it.id)}" aria-label="${window.escapeHTML(checklistActionLabel(t('braindump.move_item_down'), it.text))}" title="${t('braindump.move_item_down')}" style="background:none;border:none;cursor:pointer;padding:2px;"><i data-lucide="chevron-down" style="width:14px;height:14px;"></i></button>
                      <button type="button" class="btn-icon composer-delete-btn" data-item-id="${window.escapeHTML(it.id)}" aria-label="${window.escapeHTML(checklistDeleteLabel(it.text))}" title="${t('braindump.delete_item')}" style="background:none;border:none;cursor:pointer;padding:2px;"><i data-lucide="trash-2" style="width:14px;height:14px;"></i></button>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : `
            <div id="thought-input-container" style="margin-bottom: 0.75rem; border-radius: var(--radius-sm); border: 1px solid var(--border); overflow: hidden; background: var(--bg-primary);">
              <div id="thought-input" style="min-height: 100px; font-family: var(--font-body); font-size: 1rem;" dir="auto"></div>
            </div>
          `}

          <div class="keep-bottom-bar">
            <div class="keep-toolbar-actions">
              <button type="button" id="keep-toggle-type-btn" class="keep-icon-btn" title="${window.escapeHTML(composerType === 'checklist' ? t('braindump.convert_to_note', 'Convert to note') : t('quick_capture.checklist', 'Checklist'))}" aria-label="${window.escapeHTML(composerType === 'checklist' ? t('braindump.convert_to_note', 'Convert to note') : t('quick_capture.checklist', 'Checklist'))}">
                <i data-lucide="${composerType === 'checklist' ? 'file-text' : 'check-square'}" aria-hidden="true"></i>
              </button>

              <div class="keep-popover-wrap">
                <button type="button" id="keep-color-btn" class="keep-icon-btn" aria-expanded="${openKeepMenu === 'color' ? 'true' : 'false'}" aria-controls="keep-color-menu" title="${window.escapeHTML(t('quick_capture.color', 'Colour'))}" aria-label="${window.escapeHTML(t('quick_capture.color', 'Colour'))}">
                  <i data-lucide="palette" aria-hidden="true"></i>
                </button>
                <div class="keep-popover-menu keep-color-menu${openKeepMenu === 'color' ? ' active' : ''}" id="keep-color-menu" role="radiogroup" aria-label="${window.escapeHTML(t('note.color_label', 'Note color'))}">
                  ${composerColors.map(([c, colorKey, colorFallback]) => `
                    <button type="button" class="color-circle ${c === selectedColor ? 'selected' : ''}" data-color="${c}" role="radio" aria-checked="${c === selectedColor}"${openKeepMenu === 'color' ? '' : ' tabindex="-1" data-keep-saved-tabindex="none"'} aria-label="${window.escapeHTML(t(colorKey, colorFallback))}" style="background-color: ${c}; border: ${c === selectedColor ? '2px solid var(--text-primary)' : '1px solid var(--border)'};"></button>
                  `).join('')}
                </div>
              </div>

              <div class="custom-folder-dropdown" id="quick-folder-dropdown-container">
                <button type="button" class="custom-folder-trigger" id="quick-folder-trigger" aria-labelledby="quick-folder-action-label quick-folder-selected-name" aria-expanded="false" aria-controls="quick-folder-dropdown-menu" title="${window.escapeHTML(t('braindump.select_folder', 'Select folder'))}">
                  <i data-lucide="folder"></i>
                  <span id="quick-folder-action-label" class="sr-only">${window.escapeHTML(t('braindump.select_folder', 'Select folder'))}</span>
                  <span id="quick-folder-selected-name">${window.escapeHTML(currentFolder === null ? t('braindump.general_folder', 'General') : translateFolderName(currentFolder))}</span>
                  <i data-lucide="chevron-down" id="quick-folder-chevron"></i>
                </button>
                <div class="custom-folder-menu open-up" id="quick-folder-dropdown-menu"></div>
                <input type="hidden" id="thought-folder" value="${window.escapeHTML(currentFolder === null ? '' : currentFolder)}">
              </div>

              <div class="keep-popover-wrap"${composerType === 'checklist' ? ' hidden style="display: none;"' : ''}>
                <button type="button" id="keep-ai-menu-btn" class="keep-icon-btn" aria-haspopup="menu" aria-expanded="${openKeepMenu === 'ai' ? 'true' : 'false'}" aria-controls="keep-ai-menu" title="${window.escapeHTML(t('quick_capture.ai_menu', 'AI actions'))}" aria-label="${window.escapeHTML(t('quick_capture.ai_menu', 'AI actions'))}">
                  <i data-lucide="sparkles" aria-hidden="true"></i>
                </button>
                <div class="keep-popover-menu keep-ai-menu${openKeepMenu === 'ai' ? ' active' : ''}" id="keep-ai-menu" role="menu" aria-label="${window.escapeHTML(t('quick_capture.ai_menu', 'AI actions'))}">
                  <button type="button" class="ai-toolbar-btn" role="menuitem"${openKeepMenu === 'ai' ? '' : ' tabindex="-1" data-keep-saved-tabindex="none"'} data-ai-action="grammar" data-target="quick-add" title="${window.escapeHTML(t('braindump.fix_grammar', 'Fix Grammar'))}">
                    <i data-lucide="check-check" aria-hidden="true"></i> <span>${t('braindump.fix_grammar', 'Fix Grammar')}</span>
                  </button>
                  <button type="button" class="ai-toolbar-btn" role="menuitem"${openKeepMenu === 'ai' ? '' : ' tabindex="-1" data-keep-saved-tabindex="none"'} data-ai-action="refine" data-target="quick-add" title="${window.escapeHTML(t('braindump.refine_voice', 'Refine Voice'))}">
                    <i data-lucide="sparkles" aria-hidden="true"></i> <span>${t('braindump.refine_voice', 'Refine Voice')}</span>
                  </button>
                  <button type="button" class="ai-toolbar-btn" role="menuitem"${openKeepMenu === 'ai' ? '' : ' tabindex="-1" data-keep-saved-tabindex="none"'} data-ai-action="summarize" data-target="quick-add" title="${window.escapeHTML(t('braindump.summarize', 'Summarize'))}">
                    <i data-lucide="file-text" aria-hidden="true"></i> <span>${t('braindump.summarize', 'Summarize')}</span>
                  </button>
                  <button type="button" class="ai-toolbar-btn" role="menuitem"${openKeepMenu === 'ai' ? '' : ' tabindex="-1" data-keep-saved-tabindex="none"'} data-ai-action="expand" data-target="quick-add" title="${window.escapeHTML(t('braindump.expand_idea', 'Expand Idea'))}">
                    <i data-lucide="maximize-2" aria-hidden="true"></i> <span>${t('braindump.expand_idea', 'Expand Idea')}</span>
                  </button>
                  <button type="button" class="ai-toolbar-btn" role="menuitem"${openKeepMenu === 'ai' ? '' : ' tabindex="-1" data-keep-saved-tabindex="none"'} data-ai-action="tasks" data-target="quick-add" title="${window.escapeHTML(t('braindump.extract_tasks', 'Extract Tasks'))}">
                    <i data-lucide="list-todo" aria-hidden="true"></i> <span>${t('braindump.extract_tasks', 'Extract Tasks')}</span>
                  </button>
                </div>
              </div>
            </div>
            <button type="button" id="keep-close-btn" class="btn btn-secondary btn-sm keep-close-btn">${window.escapeHTML(t('quick_capture.close', 'Close'))}</button>
          </div>
        </div>
        `}
      </div>
      ` : ''}

      <div class="filter-bar" style="margin-bottom: 1.5rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem;">
        <div style="display: flex; gap: 0.5rem;" role="tablist" aria-label="${window.escapeHTML(t('braindump.title', 'Brain Dump'))}">
          <button type="button" class="btn filter-btn ${currentFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-filter="all" role="tab" aria-selected="${currentFilter === 'all'}">${t('braindump.filter_all', 'All')}</button>
          <button type="button" class="btn filter-btn ${currentFilter === 'pinned' ? 'btn-primary' : 'btn-secondary'}" data-filter="pinned" role="tab" aria-selected="${currentFilter === 'pinned'}">${t('braindump.filter_pinned')}</button>
          <button type="button" class="btn filter-btn ${currentFilter === 'archived' ? 'btn-primary' : 'btn-secondary'}" data-filter="archived" role="tab" aria-selected="${currentFilter === 'archived'}">${t('braindump.filter_archived')}</button>
          <button type="button" class="btn filter-btn braindump-filter-bin-btn ${currentFilter === 'bin' ? 'btn-primary' : 'btn-secondary'}" data-filter="bin" role="tab" aria-selected="${currentFilter === 'bin'}"><i data-lucide="trash-2" aria-hidden="true" style="width: 14px; height: 14px;"></i> <span>${window.escapeHTML(t('braindump.filter_bin', 'Bin'))}</span></button>
        </div>
        <div class="view-toggle-container" role="tablist" aria-label="${window.escapeHTML(t('braindump.view_grid', 'Grid'))}" style="display: flex; align-items: center; gap: 4px; background: var(--bg-tertiary); padding: 3px; border-radius: var(--radius-sm); border: 1px solid var(--border);">
          <button type="button" class="view-toggle-btn ${viewMode === 'grid' ? 'active' : ''}" data-view="grid" title="${window.escapeHTML(t('braindump.view_grid', 'Grid'))}" role="tab" aria-selected="${viewMode === 'grid'}" aria-label="${window.escapeHTML(t('braindump.view_grid', 'Grid'))}" style="display: inline-flex; align-items: center; gap: 4px; padding-inline: 10px; padding-block: 4px; border-radius: 4px; border: none; font-size: 0.8rem; font-weight: 500; cursor: pointer; background: ${viewMode === 'grid' ? 'var(--bg-secondary)' : 'transparent'}; color: var(--text-primary); box-shadow: ${viewMode === 'grid' ? 'var(--shadow-sm)' : 'none'};">
            <i data-lucide="layout-grid" style="width: 14px; height: 14px;"></i>
            <span>${t('braindump.view_grid')}</span>
          </button>
          <button type="button" class="view-toggle-btn ${viewMode === 'list' ? 'active' : ''}" data-view="list" title="${window.escapeHTML(t('braindump.view_list', 'List'))}" role="tab" aria-selected="${viewMode === 'list'}" aria-label="${window.escapeHTML(t('braindump.view_list', 'List'))}" style="display: inline-flex; align-items: center; gap: 4px; padding-inline: 10px; padding-block: 4px; border-radius: 4px; border: none; font-size: 0.8rem; font-weight: 500; cursor: pointer; background: ${viewMode === 'list' ? 'var(--bg-secondary)' : 'transparent'}; color: var(--text-primary); box-shadow: ${viewMode === 'list' ? 'var(--shadow-sm)' : 'none'};">
            <i data-lucide="list" style="width: 14px; height: 14px;"></i>
            <span>${t('braindump.view_list')}</span>
          </button>
        </div>
      </div>

      ${binBannerHtml}
      ${isBinView ? renderBinArea(binEntries, viewMode, showPreview, showTimestamps) : renderNotesArea(filtered, viewMode, showPreview, showTimestamps, allThoughts.length, plan)}
    `;

    // Sample focus inside the actual render, even when a transition deferred it.
    const active = document.activeElement;
    const previousTab = active && active.matches && active.matches(notesTabList + ' > button[role="tab"]') &&
      container.contains(active) && visibleNotesTab(active) ? active.dataset : null;
    if (plan.grid) {
      closeCardMenu({ restoreFocus: false });
      // Replace the header and composer without detaching the measured cards.
      const grid = plan.grid;
      while (grid.previousSibling) grid.previousSibling.remove();
      grid.insertAdjacentHTML('beforebegin', html);
      if (plan.at >= 0) {
        let next;
        grid.querySelectorAll('.braindump-card').forEach(card => {
          const i = cardMasonryIndex(card);
          if (i === plan.at) next = card;
          if (i >= plan.at) card.setAttribute('data-masonry-index', String(i + 1));
        });
        const html = plan.snapshot.cards[plan.at];
        if (next) next.insertAdjacentHTML('beforebegin', html);
        else grid.firstElementChild.insertAdjacentHTML('beforeend', html);
        plan.inserted = next ? next.previousElementSibling : grid.firstElementChild.lastElementChild;
      }
    } else {
      closeCardMenu({ restoreFocus: false });
      container.innerHTML = html;
    }
    bindNotesTabs(previousTab);
    // For large grids, measure once the icons have their final dimensions.
    const largeGrid = (isBinView ? binEntries : filtered).length >= 50;
    if (!largeGrid) rebalanceMasonryGrids();
    lastAddedNoteId = null;
    if (plan.grid && window.lucide) {
      for (const root of container.children) {
        if (root !== plan.grid) window.lucide.createIcons({ root });
      }
      if (plan.inserted) window.lucide.createIcons({ root: plan.inserted });
    } else if (window.App && window.App.renderListIcons) window.App.renderListIcons(container);
    else if (window.lucide) window.lucide.createIcons({ root: container });
    if (largeGrid) rebalanceMasonryGrids();
    if (plan.snapshot) rememberGrid(container.lastElementChild, plan.snapshot);
    bindMasonryWatchers();
    scheduleMasonry();

    if (!isMobile && isFormVisible) {
      if (draftTitle) {
        const titleInput = container.querySelector('#thought-title');
        if (titleInput) titleInput.value = draftTitle;
      }
      const activeFolder = draftFolder !== undefined ? draftFolder : (currentFolder === null ? '' : currentFolder);
      const folderInput = container.querySelector('#thought-folder') || document.getElementById('thought-folder');
      const folderLabel = container.querySelector('#quick-folder-selected-name') || document.getElementById('quick-folder-selected-name');
      if (folderInput) folderInput.value = activeFolder;
      if (folderLabel) folderLabel.textContent = activeFolder ? translateFolderName(activeFolder) : t('braindump.general_folder', 'General');
      populateFolderDropdownMenu(
        container.querySelector('#quick-folder-dropdown-menu') || document.getElementById('quick-folder-dropdown-menu'),
        activeFolder
      );

      if (composerType === 'note') {
        if (window.Quill) {
          quillInstance = new Quill('#thought-input', {
            theme: 'snow',
            placeholder: t('braindump.quill_placeholder', "What's on your mind?"),
            modules: {
              keyboard: noteKeyboard,
              toolbar: [
                ['bold', 'italic', 'underline', 'strike'],
                [{ 'background': [] }],
                [{ 'list': 'bullet' }],
                ['clean'],
                ['ai-assist', 'voice-dictate']
              ]
            }
          });
          quillInstance.root.setAttribute('dir', 'auto');

          if (draftHtml && draftHtml !== '<p><br></p>') {
            quillInstance.root.innerHTML = draftHtml;
          }

          const qlToolbar = container.querySelector('.ql-toolbar');
          if (qlToolbar) {
            qlToolbar.style.border = 'none';
            qlToolbar.style.borderBottom = 'none';
          }
          const qlContainer = container.querySelector('.ql-container');
          if (qlContainer) qlContainer.style.border = 'none';

          const aiBtn = container.querySelector('.ql-ai-assist') || document.querySelector('.ql-ai-assist');
          if (aiBtn) {
            aiBtn.innerHTML = '<i data-lucide="sparkles" style="width: 14px; height: 14px; pointer-events: none; color: inherit;"></i>';
            aiBtn.style.display = 'flex';
            aiBtn.style.alignItems = 'center';
            aiBtn.style.justifyContent = 'center';
            aiBtn.addEventListener('click', handleAIAssist);
          }

          const voiceBtn = container.querySelector('.ql-voice-dictate') || document.querySelector('.ql-voice-dictate');
          if (voiceBtn && window.Voice && window.Voice.isSupported) {
            voiceBtn.innerHTML = '<i data-lucide="mic" style="width: 14px; height: 14px; pointer-events: none; color: inherit;"></i>';
            voiceBtn.style.display = 'flex';
            voiceBtn.style.alignItems = 'center';
            voiceBtn.style.justifyContent = 'center';
            voiceBtn.addEventListener('click', (evt) => {
              evt.preventDefault();
              if (window.Voice.isRecording) {
                window.Voice.stop();
                voiceBtn.classList.remove('recording');
                voiceBtn.style.color = '';
              } else {
                voiceBtn.classList.add('recording');
                voiceBtn.style.color = 'red';
                window.App.showToast(t('braindump.listening', 'Listening...'), 'info');
                window.Voice.start((final, interim) => {
                  if (final && !interim) {
                    const range = quillInstance.getSelection(true);
                    quillInstance.insertText(range.index, final + ' ');
                  }
                }, () => {
                  voiceBtn.classList.remove('recording');
                  voiceBtn.style.color = '';
                });
              }
            });
          }

          if (window.lucide) window.lucide.createIcons({ root: qlToolbar || document.querySelector('.ql-toolbar') });
          labelQuillToolbar(qlToolbar);
          bindBackgroundEscape(qlToolbar, quillInstance);
        } else {
          quillInstance = null;
          if (draftHtml) {
            const rawThoughtInput = container.querySelector('#thought-input');
            if (rawThoughtInput) rawThoughtInput.innerHTML = draftHtml;
          }
        }
      } else {
        quillInstance = null;
      }
    } else {
      quillInstance = null;
    }
    finalizeDesktopKeepTransition(activeKeepTransition);
    if (restoreRenamedFolderFocus && container.classList.contains('active') &&
        document.activeElement === document.body && !document.querySelector('.modal-overlay.active, dialog[open]')) {
      const selectedFilter = container.querySelector('.folder-tab-pill[aria-pressed="true"]');
      if (selectedFilter && selectedFilter.getClientRects().length) selectedFilter.focus();
    }
    if (hadQuickFolderFocus && !isMobile && isFormVisible && container.classList.contains('active')
        && (!document.activeElement || document.activeElement === document.body)
        && !document.querySelector('.modal-overlay.active, dialog[open]')) {
      const newQuickFolderTrigger = container.querySelector('.braindump-keep-composer #quick-folder-trigger');
      if (newQuickFolderTrigger && typeof newQuickFolderTrigger.focus === 'function') {
        try {
          newQuickFolderTrigger.focus({ preventScroll: true });
        } catch (_) {
          newQuickFolderTrigger.focus();
        }
      }
    }
  }

  function openNewThoughtModal(type = 'note', initialFolder, emptyCreateOrigin = null) {
    editorIntent++;
    const modal = typeof document !== 'undefined' ? document.getElementById('modal-view-braindump') : null;
    if (!modal) return;
    modalEmptyCreateOrigin = emptyCreateOrigin;

    if (modal.classList) modal.classList.remove('reorder-mode');
    setActionsSheetOpen(false);
    if (modal.dataset) {
      modal.dataset.id = '';
      modal.dataset.isNew = 'true';
      modal.dataset.type = type;
      modal.dataset.dirty = '';
    }

    const titleInput = typeof modal.querySelector === 'function' ? modal.querySelector('#view-braindump-title') : null;
    if (titleInput) titleInput.value = '';

    setActionsSheetOpen(false);
    captureModalSnapshot(null, true);
    const isChecklist = type === 'checklist';
    const editorContainer = document.getElementById('view-braindump-editor-container');
    const chkContainer = document.getElementById('view-braindump-checklist-container');

    updateConvertTypeButton(isChecklist);
    syncAiControlForType(isChecklist);

    if (isChecklist) {
      if (editorContainer && editorContainer.style) editorContainer.style.display = 'none';
      if (chkContainer && chkContainer.style) {
        chkContainer.style.display = 'flex';
        modalNewChecklistItems = [{ id: generateItemId(), text: '', completed: false }];
        renderModalChecklist('');
      }
    } else {
      if (chkContainer && chkContainer.style) chkContainer.style.display = 'none';
      if (editorContainer && editorContainer.style) editorContainer.style.display = 'flex';

      ensureModalQuill(modal);
      syncEditorWritingPrompt(modal);
      isPopulatingModal = true;
      try {
        if (window.modalQuillInstance) {
          if (typeof window.modalQuillInstance.setText === 'function') {
            window.modalQuillInstance.setText('', 'silent');
          } else if (window.modalQuillInstance.root) {
            window.modalQuillInstance.root.innerHTML = '';
          }
          if (typeof window.modalQuillInstance.update === 'function') {
            window.modalQuillInstance.update('silent');
          }
          if (window.modalQuillInstance.history && typeof window.modalQuillInstance.history.clear === 'function') {
            window.modalQuillInstance.history.clear();
          }
        } else {
          const editor = document.getElementById('view-braindump-editor');
          if (editor) editor.innerHTML = '';
        }
      } finally {
        isPopulatingModal = false;
      }
    }

    const relatedContainer = document.getElementById('view-braindump-related');
    const relatedList = document.getElementById('view-braindump-related-list');
    if (relatedContainer && relatedContainer.style) {
      relatedContainer.style.display = 'none';
    }
    if (relatedList) relatedList.innerHTML = '';

    const dateEl = document.getElementById('view-braindump-date');
    if (dateEl) {
      dateEl.textContent = (window.I18n && typeof window.I18n.formatDate === 'function')
        ? window.I18n.formatDate(new Date())
        : new Date().toLocaleDateString();
    }

    const modalMenu = document.getElementById('view-folder-dropdown-menu');
    const modalHidden = document.getElementById('view-braindump-folder');
    const modalLabel = document.getElementById('view-folder-selected-name');
    const effectiveInitialFolder = initialFolder === undefined ? currentFolder : initialFolder;
    let selectedFolder = '';
    if (modalHidden && modalLabel) {
      const initialChoices = effectiveInitialFolder && window.Folders ? window.Folders.getFolders() : null;
      selectedFolder = initialChoices && initialChoices.includes(effectiveInitialFolder) ? effectiveInitialFolder : '';
      modalHidden.value = selectedFolder;
      updateModalFolderLabel(modalLabel, selectedFolder);
      populateFolderDropdownMenu(modalMenu, selectedFolder, initialChoices);
    }
    let preselectedCourse = currentCourse || '';
    if (!preselectedCourse && selectedFolder && window.Courses && typeof window.Courses.findByFolderName === 'function') {
      const linkedCourse = window.Courses.findByFolderName(selectedFolder);
      if (linkedCourse && linkedCourse.id && !linkedCourse.archived) preselectedCourse = linkedCourse.id;
    }
    populateCourseSelect(document.getElementById('view-braindump-course'), preselectedCourse);

    applyModalColor(modal, getDefaultNoteColor());
    if (modal.dataset) modal.dataset.dirty = '';
    syncNoteSaveStatus(modal, 'clean');

    if (window.lucide) window.lucide.createIcons({ root: modal });

    if (window.App && typeof window.App.openModal === 'function') {
      window.App.openModal('modal-view-braindump');
    }
  }

  function openForm(type = 'note') {
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
    if (isMobile) {
      return;
    }
    const targetType = type === 'checklist' ? 'checklist' : 'note';
    if (!isFormVisible || composerType !== targetType) {
      expandDesktopComposer(targetType);
    } else {
      focusDesktopComposer(targetType);
    }
  }

  return {
    init,
    render,
    openThoughtModal,
    _announceAfterWrite: announceAfterWrite,
    reopenAfterFailedWrite,
    _openedModalSnapshot: () => openedModalSnapshot,
    openNewThoughtModal,
    renderModalChecklist,
    openForm,
    getFilter: () => currentFilter,
    getFolderLabel: translateFolderName,
    getCourse: () => currentCourse,
    selectCourse,
    filterNotesByCourse,
    setFilter,
    getQuillInstance: () => quillInstance,
    itemsToPlainText,
    plainTextToItems,
    reorderOnToggle,
    formatProgress,
    masonryColumnCount,
    computeCardMenuPosition,
    distributeMasonry,
    mirrorMasonryColumns,
    buildMasonryMarkup,
    saveModalChecklist,
    saveCurrentModal,
    discardCurrentModal: () => requestDiscard(document.getElementById('modal-view-braindump')),
    commitModalIfDirty,
    commitModalChecklist,
    isAiToolbarOpen,
    captureWritingReview,
    captureQuickWritingReview,
    setAiToolbarOpen,
    onModalClosed,
    handoffCardMenuToModal,
    createChecklistDrag,
    commitDesktopComposerIfNonEmpty
  };
})();
