window.Tasks = (function() {
  const container = document.getElementById('section-tasks');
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

  const DEFAULT_CATEGORY_KEYS = {
    work: 'categories.work',
    personal: 'categories.personal',
    health: 'categories.health',
    learning: 'categories.learning',
    career: 'categories.career',
    general: 'categories.general',
    ideas: 'categories.ideas',
    projects: 'categories.projects',
    finance: 'categories.finance'
  };

  function translateCategory(cat) {
    if (!cat) return '';
    const key = DEFAULT_CATEGORY_KEYS[String(cat).trim().toLowerCase()];
    return key ? t(key, cat) : cat;
  }

  function getDueDateLabel(value) {
    if (typeof value !== 'string') return value;
    return window.Calendar && typeof window.Calendar.getDateLabel === 'function'
      ? window.Calendar.getDateLabel(value) || value : value;
  }

  function getTaskDueDay(value) {
    // Date-only strings already compare as local civil days. Normalize supported older timestamps.
    if (typeof value !== 'string' || !value.includes('T')) return value;
    return window.Calendar && typeof window.Calendar.getCalendarDateKey === 'function'
      ? window.Calendar.getCalendarDateKey(value) || value : value;
  }

  function compareTaskDueDates(a, b) {
    const calendar = window.Calendar;
    if (calendar && typeof calendar.getCalendarDateKey === 'function') {
      const dayA = calendar.getCalendarDateKey(a.dueDate);
      const dayB = calendar.getCalendarDateKey(b.dueDate);
      if (dayA && dayB && dayA !== dayB) return dayA < dayB ? -1 : 1;
    }
    return new Date(a.dueDate) - new Date(b.dueDate);
  }

  function translateStatus(status) {
    if (status === 'todo') return t('tasks.status_todo', 'Todo');
    if (status === 'in-progress') return t('tasks.filter_inprogress', 'In Progress');
    if (status === 'done') return t('common.done', 'Done');
    return status || '';
  }

  function sampleBadgeHtml(item) {
    if (window.StarterContent && typeof window.StarterContent.getSampleBadgeHtml === 'function') {
      return window.StarterContent.getSampleBadgeHtml(item);
    }
    if (!item || (item.isStarter !== true && item.is_starter !== true)) return '';
    return '<span class="tag starter-badge" data-starter-badge="true">' + window.escapeHTML(t('starter.sample_badge', 'Sample')) + '</span>';
  }

  // A task can belong to one course. The chip is read-only here; the course itself
  // is picked in the task form and stored as courseId on the task record.
  function taskCourse(taskItem) {
    const id = taskItem && taskItem.courseId;
    if (!id || !window.Courses || typeof window.Courses.getCourse !== 'function') return null;
    try {
      return window.Courses.getCourse(id) || null;
    } catch (e) {
      return null;
    }
  }

  function courseChipHtml(taskItem) {
    const course = taskCourse(taskItem);
    if (!course || !course.name) return '';
    return '<span class="tag course-chip task-course-chip" dir="auto" style="background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem;" title="' + window.escapeHTML(course.name) + '">' +
      '<i data-lucide="graduation-cap" aria-hidden="true" style="width:12px;height:12px;color:' + window.escapeHTML(course.color || '#5B7FFF') + ';"></i> ' +
      window.escapeHTML(course.name) + '</span>';
  }

  function courseSelectOptions(selectedId) {
    const courses = (window.Courses && typeof window.Courses.getCourses === 'function')
      ? (window.Courses.getCourses() || [])
      : [];
    const active = selectedId || '';
    return '<option value="">' + window.escapeHTML(t('courses.no_course', 'No course')) + '</option>' +
      courses.map(c => '<option value="' + window.escapeHTML(c.id) + '"' + (c.id === active ? ' selected' : '') + '>' + window.escapeHTML(c.name) + '</option>').join('');
  }

  function getLocalDateStr(d = new Date()) {
    if (typeof window !== 'undefined' && typeof window.getLocalDateStr === 'function') {
      return window.getLocalDateStr(d);
    }
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.getLocalDateStr === 'function') {
      return window.MJStorage.getLocalDateStr(d);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.getLocalDateStr === 'function') {
      return globalThis.getLocalDateStr(d);
    }
    const date = (d instanceof Date) ? d : (d ? new Date(d) : new Date());
    if (isNaN(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  let currentFilter = 'all'; // all, todo, in-progress, done
  let filterRevision = 0;

  function selectFilter(filter) {
    if (currentFilter !== filter) filterRevision++;
    currentFilter = filter;
  }

  function leaveSection() {
    filterRevision++;
  }
  let currentSort = 'dueDate'; // dueDate, priority, createdAt
  let edit = null;

  function beginEdit(id, pencil) {
    const task = id && window.MJStorage.getItem('mj_tasks', id);
    if (!task) return null;
    // The cache returns live records. Also retain the original values for in-place changes.
    const live = window.MJStorage.getData('mj_tasks').includes(task);
    edit = { id, pencil, record: live ? task : null, base: JSON.stringify(task) };
    return edit;
  }

  function currentEditTarget() {
    const task = window.MJStorage.getItem('mj_tasks', edit.id);
    if (!task || (edit.record && task !== edit.record) || JSON.stringify(task) !== edit.base) return null;
    return task;
  }

  function discardTaskEdit() {
    if (!edit) return;
    edit = null;
    container.textContent = '';
    // Workspace replacements call this before swapping the collections.
    Promise.resolve().then(() => {
      if (!container.firstChild && container.classList.contains('active')) render();
    });
  }

  const DEFAULT_GROUP_EXPANDED = {
    'group-tasks-today': true,
    'group-tasks-upcoming': true,
    'group-tasks-done': false
  };
  let groupExpandedState = new Map(Object.entries(DEFAULT_GROUP_EXPANDED));
  let pendingCheckboxFocus = null;
  let skipNextDomSync = false;

  function isGroupExpanded(groupId) {
    if (groupExpandedState.has(groupId)) {
      return Boolean(groupExpandedState.get(groupId));
    }
    if (Object.prototype.hasOwnProperty.call(DEFAULT_GROUP_EXPANDED, groupId)) {
      return DEFAULT_GROUP_EXPANDED[groupId];
    }
    return true;
  }

  function syncGroupStateFromDom() {
    if (skipNextDomSync) {
      skipNextDomSync = false;
      return;
    }
    if (!container || typeof container.querySelectorAll !== 'function') return;
    const headers = container.querySelectorAll('.mobile-group-header[data-target]');
    if (!headers) return;
    const groups = container.querySelectorAll('.mobile-group-items');
    for (let i = 0; i < headers.length; i++) {
      const header = headers[i];
      const targetId = (header.dataset && header.dataset.target) ||
        (typeof header.getAttribute === 'function' ? header.getAttribute('data-target') : '');
      if (!targetId) continue;

      const headerCollapsed = Boolean(header.classList && header.classList.contains('collapsed'));
      const hasAria = typeof header.hasAttribute === 'function' && header.hasAttribute('aria-expanded');
      const ariaExpanded = typeof header.getAttribute === 'function' ? header.getAttribute('aria-expanded') : null;

      let itemsEl = null;
      if (groups) {
        for (let j = 0; j < groups.length; j++) {
          const g = groups[j];
          const gId = g.id || (typeof g.getAttribute === 'function' ? g.getAttribute('id') : '');
          if (gId === targetId) {
            itemsEl = g;
            break;
          }
        }
      }
      if (!itemsEl && typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        itemsEl = document.getElementById(targetId);
      }
      const itemsCollapsed = Boolean(itemsEl && itemsEl.classList && itemsEl.classList.contains('collapsed'));

      let isExpanded;
      if (headerCollapsed || ariaExpanded === 'false') {
        isExpanded = false;
      } else if (ariaExpanded === 'true' && !headerCollapsed) {
        isExpanded = true;
      } else if (itemsCollapsed) {
        isExpanded = false;
      } else if (hasAria || header.classList) {
        isExpanded = !itemsCollapsed;
      } else {
        continue;
      }

      groupExpandedState.set(targetId, isExpanded);
    }
  }

  function findTaskCheckboxById(taskId) {
    if (!container || !taskId) return null;
    const idStr = String(taskId);
    if (typeof container.querySelectorAll === 'function') {
      const items = container.querySelectorAll('.task-item');
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const itemId = (item.dataset && item.dataset.id) ||
          (typeof item.getAttribute === 'function' ? item.getAttribute('data-id') : '');
        if (String(itemId) === idStr && typeof item.querySelector === 'function') {
          return item.querySelector('.task-checkbox');
        }
      }
    }
    if (typeof container.querySelector === 'function') {
      const escapedId = idStr.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return container.querySelector(`.task-item[data-id="${escapedId}"] .task-checkbox`);
    }
    return null;
  }

  function restoreMobileCheckboxFocus(checkbox) {
    const group = checkbox && checkbox.closest('.mobile-group-items');
    const groupId = group ? group.id : 'group-tasks-done';
    const target = [
      checkbox,
      container.querySelector(`.mobile-group-header[data-target="${groupId}"]`),
      container.querySelector('.filter-btn[aria-selected="true"]'),
      container.querySelector('.empty-state-cta'),
      container.querySelector('#add-task-btn')
    ].find(el => el && !el.disabled && el.getClientRects().length &&
      window.getComputedStyle(el).visibility === 'visible');
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function enhanceSelects() {
    if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.enhance === 'function') {
      window.ThemedSelect.enhance(container);
    }
  }

  function isMobileLayout() {
    return window.MobileNav && typeof window.MobileNav.isMobile === 'function'
      ? window.MobileNav.isMobile()
      : (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768);
  }

  let lastAddedTaskId = null;

  function markRecentlyAdded(id) {
    lastAddedTaskId = id || null;
  }

  function withTransition(renderFn, options) {
    if (typeof window !== 'undefined' && window.App && typeof window.App.animateListTransition === 'function') {
      window.App.animateListTransition('#tasks-list', renderFn, options);
      return;
    }
    if (typeof document !== 'undefined' && document.startViewTransition) {
      document.startViewTransition(renderFn);
    } else {
      renderFn();
    }
  }

  function recordInitialTaskValues(controls) {
    controls.forEach(function (control) {
      if (control && typeof control.setAttribute === 'function') {
        control.setAttribute('data-initial-task-value', control.value);
      }
    });
  }

  function taskValueChanged(control) {
    const initial = control && typeof control.getAttribute === 'function'
      ? control.getAttribute('data-initial-task-value')
      : null;
    return typeof initial !== 'string' || control.value !== initial;
  }

  function revealReturnedTaskContext(card, pencil, keyboardCancel) {
    if (!isMobileLayout() || document.activeElement !== pencil) return;
    const title = card.querySelector('[data-task-title]');
    const filter = container.querySelector('.filter-bar');
    const scroller = document.scrollingElement || document.documentElement;
    if (!title || !filter || !scroller) return;
    const titleRect = title.getBoundingClientRect();
    const pencilRect = pencil.getBoundingClientRect();
    const filterRect = filter.getBoundingClientRect();
    if (pencilRect.height <= 0 || filterRect.height <= 0) return;
    const titleBehindFilter = titleRect.height > 0 &&
        titleRect.top < filterRect.bottom && titleRect.bottom > filterRect.top &&
        titleRect.left < filterRect.right && titleRect.right > filterRect.left;

    const header = document.getElementById('mobile-header');
    const headerRect = header ? header.getBoundingClientRect() : null;
    const top = Math.max(filterRect.bottom, headerRect ? headerRect.bottom : 0) + 8;
    const root = document.documentElement;
    const vv = window.visualViewport;
    const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
    const inset = Math.max(0, parseFloat(root.style.getPropertyValue('--kb-inset')) || 0);
    const vvh = parseFloat(root.style.getPropertyValue('--vvh'));
    let bottom = Math.min(window.innerHeight - inset,
      vv && vv.height > 0 ? offset + vv.height : window.innerHeight,
      root.classList.contains('kb-open') && vvh > 0 ? offset + vvh : window.innerHeight);
    const tabBar = document.getElementById('mobile-tab-bar');
    const toasts = document.getElementById('toast-container');
    [tabBar, toasts && toasts.childElementCount ? toasts : null].forEach(overlay => {
      if (!overlay) return;
      const rect = overlay.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.bottom > 0) {
        // Cancel does not show a toast, so allow for the tab bar sliding back into view.
        const topEdge = keyboardCancel && overlay === tabBar
          ? Math.min(rect.top, window.innerHeight - rect.height) : rect.top;
        bottom = Math.min(bottom, topEdge);
      }
    });
    const shift = Math.ceil(top - Math.min(titleRect.top, pencilRect.top));
    if (titleBehindFilter && shift > 0 && shift <= scroller.scrollTop &&
        Math.max(titleRect.bottom, pencilRect.bottom) + shift <= bottom - 8) {
      scroller.scrollTop -= shift;
      return;
    }
    // Keep the keyboard return target reachable when the complete card context cannot fit.
    const delta = Math.ceil(pencilRect.bottom - (bottom - 8));
    if (delta > 0 && pencilRect.top - delta >= top &&
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop >= delta) {
      scroller.scrollTop += delta;
      return;
    }
    if (pencilRect.width <= 0) return;
    const overlapsPencil = rect => rect && rect.width > 0 && rect.height > 0 &&
      pencilRect.left < rect.right && pencilRect.right > rect.left &&
      pencilRect.top < rect.bottom && pencilRect.bottom > rect.top;
    if (pencilRect.top >= offset && !overlapsPencil(filterRect) && !overlapsPencil(headerRect)) return;
    const pencilShift = Math.ceil(Math.max(top, offset + 8) - pencilRect.top);
    if (pencilShift > 0 && pencilShift <= scroller.scrollTop &&
        pencilRect.bottom + pencilShift <= bottom - 8) {
      scroller.scrollTop -= pencilShift;
    }
  }

  function revealKeywordTask(id, restoreAfterHistory) {
    if (!id || !container || !container.classList.contains('active') || container.querySelector('#task-title')) return;
    const findCard = () => Array.from(container.querySelectorAll('.task-item[data-id]'))
      .find(item => item.dataset.id === String(id));
    let card = findCard();
    const statuses = ['todo', 'in-progress', 'done'];
    const captureOpen = () => container.querySelector('.quick-capture-inline.is-expanded') ||
      (window.QuickCapture && typeof window.QuickCapture.isOpen === 'function' && window.QuickCapture.isOpen());
    let group;
    let changedFilter = false;
    if (!card && statuses.includes(currentFilter) && !captureOpen()) {
      const task = window.MJStorage.getItem('mj_tasks', id);
      if (!task || !statuses.includes(task.status) || task.status === currentFilter) return;
      selectFilter(task.status);
      render();
      changedFilter = true;
      card = findCard();
    } else {
      group = card && isMobileLayout() && card.closest('.mobile-group-items.collapsed');
      if (group) {
        if (!group.id || !container.contains(group)) return;
        const toggle = Array.from(container.querySelectorAll('.mobile-group-header.collapsed[data-target]'))
          .find(button => button.dataset.target === group.id);
        if (!toggle) return;
        toggle.click();
        if (group.classList.contains('collapsed')) return;
      }
    }
    if (!card || !card.getClientRects().length) return;
    const title = card.querySelector('[data-task-title]') || card;
    if (!group && !changedFilter) {
      if (captureOpen()) return;
      const rect = title.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const inset = Math.min(2, rect.height / 2);
      if ([rect.top + inset, rect.top + rect.height / 2, rect.bottom - inset]
          .every(y => title.contains(document.elementFromPoint(x, y)))) return;
    }
    try { card.focus({ preventScroll: true }); } catch (err) { card.focus(); }
    const revealTitle = () => title.scrollIntoView({ block: 'center', inline: 'nearest' });
    revealTitle();
    if (!restoreAfterHistory || document.activeElement !== card) return;

    // Same-section Search uses Back, which may restore the pre-search scroll.
    const inputEvents = ['pointerdown', 'touchmove', 'wheel', 'keydown'];
    let cancelled = false;
    function cancel() {
      cancelled = true;
      window.removeEventListener('popstate', afterHistory);
      inputEvents.forEach(type => document.removeEventListener(type, cancel, true));
    }
    function afterHistory() {
      window.removeEventListener('popstate', afterHistory);
      window.requestAnimationFrame(() => {
        if (!cancelled && container.classList.contains('active') && document.activeElement === card &&
            container.contains(card) && (!group || !group.classList.contains('collapsed'))) revealTitle();
        cancel();
      });
    }
    window.addEventListener('popstate', afterHistory);
    inputEvents.forEach(type => document.addEventListener(type, cancel, true));
    window.setTimeout(cancel, 1500);
  }

  function focusTaskPencil(id, revealAfterSave, keyboardCancel) {
    const items = container.querySelectorAll('.task-item');
    for (let i = 0; i < items.length; i++) {
      if (items[i].dataset.id !== id) continue;
      const pencil = items[i].querySelector('.edit-btn');
      if (pencil && pencil.getClientRects().length &&
          window.getComputedStyle(pencil).visibility === 'visible') {
        pencil.focus();
        if (revealAfterSave) {
          const rect = pencil.getBoundingClientRect();
          const x = rect.left + rect.width / 2;
          const obscured = [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2]
            .some(y => !pencil.contains(document.elementFromPoint(x, y)));
          if (obscured) pencil.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          revealReturnedTaskContext(items[i], pencil);
        } else if (keyboardCancel) {
          revealReturnedTaskContext(items[i], pencil, true);
        }
      }
      break;
    }
  }

  function saveTaskFromForm(keyboardSave) {
    if (!container) return;
    const titleEl = container.querySelector('#task-title');
    // A second Save during the close transition must never become an Add.
    if (titleEl && titleEl.hasAttribute('data-initial-task-value') && !edit) return;
    if (edit && !currentEditTarget()) return discardTaskEdit();
    const editingId = edit && edit.id;
    const title = titleEl ? titleEl.value.trim() : '';
    const descEl = container.querySelector('#task-desc');
    const description = descEl ? descEl.value.trim() : '';
    const catEl = container.querySelector('#task-cat');
    const category = catEl ? catEl.value.trim() : '';
    const dueEl = container.querySelector('#task-due');
    const dueDate = dueEl ? dueEl.value : '';
    const priorityEl = container.querySelector('#task-priority');
    const priority = priorityEl ? priorityEl.value : 'medium';
    const courseEl = container.querySelector('#task-course');
    const courseId = courseEl ? courseEl.value : '';

    if (!title) {
      window.App.showToast(t('tasks.title_required'), 'error');
      if (titleEl && document.activeElement !== titleEl) {
        try { titleEl.focus({ preventScroll: true }); }
        catch (err) { titleEl.focus(); }
        const rect = titleEl.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        if ([rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2]
            .some(y => document.elementFromPoint(x, y) !== titleEl)) {
          titleEl.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        }
      }
      return;
    }

    const formValues = [title, description, category, dueDate, priority];
    const storageBefore = typeof window.MJStorage.writeState === 'function' ? window.MJStorage.writeState() : null;
    const reopenForm = () => {
      if (!container) return;
      if (editingId && window.MJStorage.getItem('mj_tasks', editingId)) beginEdit(editingId);
      else edit = null;
      withTransition(() => renderForm(formValues));
      const reopened = container.querySelector('#task-title');
      if (reopened && typeof reopened.focus === 'function') {
        try { reopened.focus({ preventScroll: true }); }
        catch (err) { reopened.focus(); }
      }
    };

    if (editingId) {
      const updates = {};
      if (taskValueChanged(titleEl)) updates.title = title;
      if (taskValueChanged(descEl)) updates.description = description;
      if (taskValueChanged(catEl)) updates.category = category;
      if (taskValueChanged(priorityEl)) updates.priority = priority;
      if (taskValueChanged(dueEl)) updates.dueDate = dueDate;
      if (taskValueChanged(courseEl)) updates.courseId = courseId;
      window.MJStorage.updateItem('mj_tasks', editingId, updates);
    } else {
      const created = window.MJStorage.addItem('mj_tasks', { title, description, category, dueDate, priority, courseId, status: 'todo', tags: [] });
      if (created && created.id) markRecentlyAdded(created.id);
    }
    // Say it saved only once the write is confirmed. A refused write is undone in
    // storage, so the toast must not fire before the check below.
    const announceSaved = () => window.App.showToast(
      editingId ? t('tasks.task_updated') : t('tasks.task_created'), 'success');

    // A rejected write is undone in storage. Reopen the form instead of pretending it saved.
    const storageAfter = typeof window.MJStorage.writeState === 'function' ? window.MJStorage.writeState() : null;
    if (storageBefore && storageAfter && storageAfter.count > storageBefore.count) {
      reopenForm();
      return;
    }
    const pendingWrite = typeof window.MJStorage.pendingWrite === 'function' ? window.MJStorage.pendingWrite() : null;
    if (pendingWrite && typeof pendingWrite.then === 'function') {
      pendingWrite.then(function (ok) { if (!ok) reopenForm(); else announceSaved(); });
    } else {
      announceSaved();
    }
    const cancel = keyboardSave && container.querySelector('#cancel-task');
    const returnId = editingId && cancel && cancel._returnToTask === editingId ? editingId : null;
    edit = null;
    if (!returnId) {
      withTransition(render);
      return;
    }
    withTransition(() => {
      const restoreFocus = document.activeElement === keyboardSave &&
        container.classList.contains('active') && container.contains(keyboardSave);
      render();
      if (restoreFocus) focusTaskPencil(returnId, true);
    });
  }

  function openAddTaskFlow(fromEmptyState) {
    if (window.QuickCapture) {
      const filter = currentFilter;
      const revision = filterRevision;
      const onCreated = fromEmptyState === true && (filter === 'done' || filter === 'in-progress')
        ? () => {
          if (container.classList.contains('active') && currentFilter === filter && filterRevision === revision) {
            selectFilter('todo');
          }
        }
        : null;
      if (isMobileLayout() && typeof window.QuickCapture.open === 'function') {
        window.QuickCapture.open(onCreated ? { kind: 'task', source: 'tasks', onCreated } : { kind: 'task', source: 'tasks' });
        return;
      }
      if (!isMobileLayout() && typeof window.QuickCapture.focusInline === 'function') {
        window.QuickCapture.focusInline('task', onCreated ? { preventScroll: true, onCreated } : undefined);
        return;
      }
    }
    edit = null;
    withTransition(renderForm);
  }

  function init() {
    if (!container) return;

    function update(actionFn) {
      if (actionFn) actionFn();
      // Only run transitions if we are calling render() - not for renderForm
      // But wait, we can just transition renderForm too!
    }

    function toggleTaskDetails(taskCard) {
      if (!taskCard) return false;
      const details = taskCard.querySelector('.task-details');
      if (!details) return false;
      const willOpen = details.style.display === 'none';
      details.style.display = willOpen ? 'block' : 'none';
      details.classList.toggle('motion-detail-reveal', willOpen);
      if (typeof taskCard.setAttribute === 'function') {
        taskCard.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      }
      return true;
    }

    let keyboardCheckbox = null;
    container.addEventListener('click', function(e) {
      if (e.target.classList && e.target.classList.contains('task-checkbox')) {
        // Native Space activation sends a zero-detail click before change.
        keyboardCheckbox = e.detail === 0 && document.activeElement === e.target ? e.target : null;
      }
      const csvExport = e.target.closest('#export-tasks-csv-btn');
      if (csvExport) {
        if (window.App && window.App.completeSecondaryOption) window.App.completeSecondaryOption(csvExport);
        if (window.Backup) window.Backup.exportTasksCSV();
        return;
      }
      const emptyAdd = e.target.closest('.empty-state-cta[data-empty-action="add-task"]');
      if (e.target.closest('#add-task-btn') || emptyAdd) {
        openAddTaskFlow(Boolean(emptyAdd));
        return;
      }
      const cancelTask = e.target.closest('#cancel-task');
      if (cancelTask) {
        edit = null;
        if (e.detail === 0 && document.activeElement === cancelTask && cancelTask._returnToTask) {
          withTransition(() => {
            const returnId = document.activeElement === cancelTask &&
              container.classList.contains('active') && container.contains(cancelTask)
              ? cancelTask._returnToTask : null;
            render();
            if (returnId) focusTaskPencil(returnId, false, true);
          });
        } else {
          withTransition(render);
        }
      }
      const filterTab = e.target.closest('.filter-btn');
      if (filterTab) {
        selectFilter(filterTab.dataset.filter);
        const keyboardActivation = e.detail === 0 && container.classList.contains('active');
        withTransition(() => {
          const restoreFocus = keyboardActivation && document.activeElement === filterTab;
          render();
          if (restoreFocus) {
            const selected = container.querySelector('.filter-btn[aria-selected="true"]');
            if (selected) selected.focus({ preventScroll: true });
          }
        });
      }
      const saveTask = e.target.closest('#save-task');
      if (saveTask) {
        const keyboardSave = e.isTrusted && e.detail === 0 && document.activeElement === saveTask;
        saveTaskFromForm(keyboardSave ? saveTask : null);
      }
      const editBtn = e.target.closest('.edit-btn');
      if (editBtn) {
        e.stopPropagation();
        const originId = e.target.closest('.task-item').dataset.id;
        const target = beginEdit(originId, true);
        if (!target) return;
        if (e.detail === 0 && document.activeElement === editBtn) {
          withTransition(() => {
            const focusHeading = document.activeElement === editBtn &&
              container.classList.contains('active') && container.contains(editBtn);
            if (edit !== target) return;
            renderForm();
            if (focusHeading && edit === target) {
              const heading = container.querySelector('.section-header h2.section-title');
              if (heading) {
                heading.setAttribute('tabindex', '-1');
                heading.focus();
              }
            }
          });
        } else {
          const pointer = e.detail > 0;
          withTransition(() => {
            if (edit !== target) return;
            renderForm();
            if (!pointer || !isMobileLayout() || edit !== target ||
                !container.classList.contains('active')) return;
            const title = container.querySelector('#task-title');
            const header = document.getElementById('mobile-header');
            const scroller = document.scrollingElement || document.documentElement;
            if (!title || !scroller) return;
            const rect = title.getBoundingClientRect();
            const vv = window.visualViewport;
            const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
            const top = Math.max(offset, header ? header.getBoundingClientRect().bottom : 0) + 8;
            const inset = Math.max(0, parseFloat(document.documentElement.style.getPropertyValue('--kb-inset')) || 0);
            const bottom = Math.min(window.innerHeight - inset,
              vv && vv.height > 0 ? offset + vv.height : window.innerHeight) - 8;
            if (bottom <= top) return;
            const delta = rect.top < top ? Math.floor(rect.top - top) :
              rect.bottom > bottom && rect.height <= bottom - top ? Math.ceil(rect.bottom - bottom) : 0;
            if (delta) scroller.scrollTop += delta;
          });
        }
      }
      if (e.target.closest('.delete-btn')) {
        e.stopPropagation();
        const id = e.target.closest('.task-item').dataset.id;
        window.App.confirmDelete(() => {
          window.MJStorage.deleteItem('mj_tasks', id);
          withTransition(render, { removedId: id });
        });
      }
      if (e.target.closest('.task-main-row') && !e.target.closest('button, input, select, a, .status-badge, .task-checkbox-target')) {
        toggleTaskDetails(e.target.closest('.task-item'));
      }
      const badge = e.target.closest('.status-badge');
      if (badge) {
        e.stopPropagation();
        const id = e.target.closest('.task-item').dataset.id;
        const task = window.MJStorage.getItem('mj_tasks', id);
        const cycle = { 'todo': 'in-progress', 'in-progress': 'done', 'done': 'todo' };
        window.MJStorage.updateItem('mj_tasks', id, { status: cycle[task.status] });
        withTransition(() => {
          const restoreFocus = e.detail === 0 && document.activeElement === badge &&
            container.classList.contains('active');
          render();
          if (!restoreFocus || document.activeElement !== document.body ||
              !container.classList.contains('active')) return;
          const nextBadge = container.querySelector(`.task-item[data-id="${CSS.escape(id)}"] .status-badge`);
          const collapsedGroup = nextBadge && nextBadge.closest('.mobile-group-items.collapsed');
          const target = collapsedGroup
            ? container.querySelector(`.mobile-group-header[data-target="${collapsedGroup.id}"]`)
            : nextBadge || container.querySelector('.filter-btn[aria-selected="true"]');
          if (target && target.getClientRects().length) target.focus();
        });
      }
    });

    container.addEventListener('change', function(e) {
      if (e.target.id === 'sort-select') {
        currentSort = e.target.value;
        withTransition(render);
      }
      if (e.target.classList.contains('task-checkbox')) {
        const taskEl = typeof e.target.closest === 'function' ? e.target.closest('.task-item') : null;
        const id = (taskEl && taskEl.dataset && taskEl.dataset.id) ||
          (taskEl && typeof taskEl.getAttribute === 'function' ? taskEl.getAttribute('data-id') : null);
        if (!id) return;
        if (typeof window.MJStorage.getItem === 'function') {
          window.MJStorage.getItem('mj_tasks', id);
        }
        pendingCheckboxFocus = { id: String(id), keyboard: keyboardCheckbox === e.target, origin: e.target };
        keyboardCheckbox = null;
        window.MJStorage.updateItem('mj_tasks', id, { status: e.target.checked ? 'done' : 'todo' });
        withTransition(render);
      }
    });

    container.addEventListener('keydown', function(e) {
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
          ['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) !== -1 &&
          e.target && typeof e.target.matches === 'function' &&
          e.target.matches('[role="tablist"] > .filter-btn[role="tab"]')) {
        const list = e.target.parentElement;
        const tabs = Array.from(list.querySelectorAll('.filter-btn[role="tab"]'));
        let next = 0;
        if (e.key === 'End') next = tabs.length - 1;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const rtl = getComputedStyle(list).direction === 'rtl';
          const step = (e.key === 'ArrowRight') !== rtl ? 1 : -1;
          next = (tabs.indexOf(e.target) + step + tabs.length) % tabs.length;
        }
        e.preventDefault();
        if (tabs[next]) tabs[next].focus();
        return;
      }

      if ((e.key === 'Enter' || e.key === ' ') &&
          e.target &&
          e.target.classList &&
          e.target.classList.contains('task-item') &&
          typeof e.target.closest === 'function' &&
          !e.target.closest('button, input, select, a, .status-badge')) {
        if (e.preventDefault) e.preventDefault();
        const taskCard = e.target;
        if (!toggleTaskDetails(taskCard)) {
          const target = beginEdit(taskCard.dataset.id, false);
          if (target) withTransition(() => { if (edit === target) renderForm(); });
        }
      }
    });
  }

  function renderForm(values) {
    if (!container) return;
    syncGroupStateFromDom();
    pendingCheckboxFocus = null;
    const editingId = edit && edit.id;
    const task = edit ? currentEditTarget() : { title: '', description: '', category: '', dueDate: '', priority: 'medium' };

    if (!task) return discardTaskEdit();
    // A rejected save reopens the add form with what the user typed.
    if (!edit && Array.isArray(values)) {
      task.title = values[0] || '';
      task.description = values[1] || '';
      task.category = values[2] || '';
      task.dueDate = values[3] || '';
      task.priority = values[4] || 'medium';
    }
    const safeTitle = window.escapeHTML(task.title || '');
    const safeDesc = window.escapeHTML(task.description || '');
    const safeCat = window.escapeHTML(task.category || '');
    const editorDueDay = getTaskDueDay(task.dueDate) || '';
    const safeDue = window.escapeHTML(editorDueDay);

    let html = `
      <div class="section-header">
        <h2 class="section-title">${editingId ? t('tasks.edit_task') : t('tasks.new_task')}</h2>
      </div>
      <div class="card" style="padding: 1.5rem; margin-bottom: 2rem;">
        <div style="display: grid; gap: 1rem;">
          <input type="text" id="task-title" class="input" dir="auto" placeholder="${t('tasks.task_title_placeholder')}" aria-label="${window.escapeHTML(t('tasks.task_title_placeholder', 'Task Title'))}" value="${safeTitle}">
          <textarea id="task-desc" class="textarea" dir="auto" placeholder="${t('tasks.description_placeholder')}" aria-label="${window.escapeHTML(t('tasks.description_placeholder', 'Description'))}">${safeDesc}</textarea>
          <div class="responsive-form-grid">
            <input type="text" id="task-cat" class="input" dir="auto" placeholder="${t('tasks.category_placeholder')}" aria-label="${window.escapeHTML(t('tasks.category_placeholder', 'Category'))}" value="${safeCat}">
            <input type="date" id="task-due" class="input" aria-label="${window.escapeHTML(t('tasks.due_date', 'Due Date'))}" value="${safeDue}">
            <select id="task-priority" class="select" aria-label="${window.escapeHTML(t('tasks.priority_aria', 'Task priority'))}">
              <option value="low" ${task.priority === 'low' ? 'selected' : ''}>${t('tasks.priority_low')}</option>
              <option value="medium" ${task.priority === 'medium' ? 'selected' : ''}>${t('tasks.priority_medium')}</option>
              <option value="high" ${task.priority === 'high' ? 'selected' : ''}>${t('tasks.priority_high')}</option>
            </select>
            <select id="task-course" class="select" aria-label="${window.escapeHTML(t('courses.select_course', 'Course'))}">
              ${courseSelectOptions(task.courseId)}
            </select>
          </div>
          <div style="display: flex; gap: 1rem; justify-content: flex-end; margin-top: 1rem;">
            <button id="cancel-task" class="btn btn-secondary">${t('common.cancel')}</button>
            <button id="save-task" class="btn btn-primary">${t('tasks.save_task')}</button>
          </div>
        </div>
      </div>
    `;
    container.innerHTML = html;

    // Defense-in-depth: assign DOM properties directly to ensure values are exact
    const titleInput = container.querySelector('#task-title');
    if (titleInput) {
      titleInput.value = task.title || '';
      if (typeof titleInput.addEventListener === 'function') {
        titleInput.addEventListener('keydown', function(e) {
          if (container.querySelector('#task-title') !== titleInput) return;
          if (e.key === 'Enter' && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
              !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            if (e.isTrusted && editingId && document.activeElement === titleInput &&
                container.classList.contains('active') && container.contains(titleInput)) {
              saveTaskFromForm(titleInput);
              return;
            }
            const saveBtn = container.querySelector('#save-task');
            if (saveBtn && typeof saveBtn.click === 'function') {
              saveBtn.click();
            } else {
              saveTaskFromForm();
            }
          }
        });
      }
    }
    const descInput = container.querySelector('#task-desc');
    if (descInput) {
      descInput.value = task.description || '';
      if (typeof descInput.addEventListener === 'function') {
        descInput.addEventListener('focus', () => {
          Promise.resolve().then(() => {
            if (window.App && typeof window.App.revealTextareaOnKeyboard === 'function') {
              window.App.revealTextareaOnKeyboard(descInput, container, isMobileLayout);
            }
          });
        });
      }
    }
    const catInput = container.querySelector('#task-cat');
    if (catInput) {
      catInput.value = task.category || '';
      if (typeof catInput.addEventListener === 'function') {
        catInput.addEventListener('focus', () => {
          Promise.resolve().then(() => {
            if (window.App && typeof window.App.revealTextareaOnKeyboard === 'function') {
              window.App.revealTextareaOnKeyboard(catInput, container, isMobileLayout);
            }
          });
        });
      }
    }
    const dueInput = container.querySelector('#task-due');
    if (dueInput) dueInput.value = editorDueDay;
    const courseInput = container.querySelector('#task-course');
    if (courseInput) courseInput.value = task.courseId || '';

    enhanceSelects();
    if (edit) {
      const priority = container.querySelector('#task-priority');
      edit.controls = [titleInput, descInput, catInput, dueInput, priority, courseInput];
      recordInitialTaskValues(edit.controls);
      if (values) {
        edit.controls.forEach((control, i) => { control.value = values[i]; });
        if (window.ThemedSelect && window.ThemedSelect.sync) window.ThemedSelect.sync(priority);
      }
      if (edit.pencil) container.querySelector('#cancel-task')._returnToTask = editingId;
    }
    if (window.lucide) window.lucide.createIcons();
  }

  let renderedDay;

  function refreshDesktopOverdue() {
    if (!container || !container.classList.contains('active')) return;
    const today = getLocalDateStr();
    if (today === renderedDay) return;
    // The mobile list sorts tasks into Today/Overdue and Upcoming groups at render
    // time, so a new day has to regroup rather than restyle: patching tags would
    // leave yesterday's task sitting in Upcoming.
    if (isMobileLayout()) {
      render();
      return;
    }
    const list = container.querySelector('.task-list');
    // A grouped list needs an atomic regroup, even during a layout transition.
    if (!list || list.querySelector('.mobile-group-items')) {
      render();
      return;
    }
    list.querySelectorAll('[data-task-due]').forEach(tag => {
      const overdue = getTaskDueDay(tag.dataset.taskDue) < today;
      if (tag.classList.contains('text-danger') === overdue) return;
      tag.classList.toggle('text-danger', overdue);
      tag.style.color = overdue ? 'var(--priority-high)' : '';
      tag.style.fontWeight = overdue ? 'bold' : '';
      tag.closest('.task-item').style.background = overdue ? 'rgba(255,82,82,0.05)' : '';
    });
    renderedDay = today;
  }

  function render(options = {}) {
    if (!container) return;
    if (edit && edit.controls && edit.controls.some(taskValueChanged)) {
      return renderForm(edit.controls.map(control => control.value));
    }
    edit = null;
    const keyboardOwnedFocus = pendingCheckboxFocus && pendingCheckboxFocus.keyboard &&
      isMobileLayout() && container.classList.contains('active') &&
      document.activeElement === pendingCheckboxFocus.origin;
    syncGroupStateFromDom();

    const prevContainerScroll = typeof container.scrollTop === 'number' ? container.scrollTop : 0;
    const mainEl = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('main-content')
      : null;
    const prevMainScroll = mainEl && typeof mainEl.scrollTop === 'number' ? mainEl.scrollTop : 0;
    const hasWinScrollX = typeof window !== 'undefined' && typeof window.scrollX === 'number';
    const hasWinScrollY = typeof window !== 'undefined' && typeof window.scrollY === 'number';
    const prevWinScrollX = hasWinScrollX ? window.scrollX : 0;
    const prevWinScrollY = hasWinScrollY ? window.scrollY : 0;

    const tasks = window.MJStorage.getData('mj_tasks');
    let filtered = tasks;
    if (currentFilter !== 'all') {
      filtered = tasks.filter(t => t.status === currentFilter);
    }

    filtered.sort((a, b) => {
      if (currentSort === 'dueDate') {
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return compareTaskDueDates(a, b);
      } else if (currentSort === 'priority') {
        const val = { 'high': 3, 'medium': 2, 'low': 1 };
        return val[b.priority] - val[a.priority];
      } else {
        return new Date(b.createdAt) - new Date(a.createdAt);
      }
    });

    const todayStr = getLocalDateStr();
    renderedDay = todayStr;

    let html = `
      <div class="section-header secondary-options-header">
        <h2 class="section-title">${t('tasks.title')}</h2>
        <div style="display: flex; gap: 0.5rem; align-items: center;">
          <button id="add-task-btn" class="btn btn-primary">${t('tasks.add_task')}</button>
          ${tasks.length > 0 ? `
          <details class="secondary-options secondary-options-page">
            <summary aria-label="${window.escapeHTML(t('tasks.page_options', 'Task options'))}">${window.escapeHTML(t('common.page_options', 'Options'))}</summary>
            <div class="secondary-options-panel">
              <strong>${window.escapeHTML(t('tasks.page_options', 'Task options'))}</strong>
              <button type="button" id="export-tasks-csv-btn">${window.escapeHTML(t('common.export_spreadsheet', 'Export spreadsheet (CSV)'))}</button>
              <small>${window.escapeHTML(t('common.export_settings_hint', 'Also in Settings: Data & Backup.'))}</small>
            </div>
          </details>
          ` : ''}
        </div>
      </div>

      <div class="filter-bar" style="margin-bottom: 1rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem;">
        <div style="display: flex; gap: 1rem;" role="tablist" aria-label="${window.escapeHTML(t('tasks.title', 'Tasks'))}">
          <button type="button" class="btn filter-btn ${currentFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-filter="all" role="tab" aria-selected="${currentFilter === 'all'}" tabindex="${currentFilter === 'all' ? 0 : -1}">${t('tasks.filter_all')}</button>
          <button type="button" class="btn filter-btn ${currentFilter === 'todo' ? 'btn-primary' : 'btn-secondary'}" data-filter="todo" role="tab" aria-selected="${currentFilter === 'todo'}" tabindex="${currentFilter === 'todo' ? 0 : -1}">${t('tasks.filter_todo')}</button>
          <button type="button" class="btn filter-btn ${currentFilter === 'in-progress' ? 'btn-primary' : 'btn-secondary'}" data-filter="in-progress" role="tab" aria-selected="${currentFilter === 'in-progress'}" tabindex="${currentFilter === 'in-progress' ? 0 : -1}">${t('tasks.filter_inprogress')}</button>
          <button type="button" class="btn filter-btn ${currentFilter === 'done' ? 'btn-primary' : 'btn-secondary'}" data-filter="done" role="tab" aria-selected="${currentFilter === 'done'}" tabindex="${currentFilter === 'done' ? 0 : -1}">${t('tasks.filter_done')}</button>
        </div>
        <div>
          <select id="sort-select" class="select" aria-label="${window.escapeHTML(t('tasks.sort_by_aria', 'Sort tasks by'))}" style="width: auto;">
            <option value="dueDate" ${currentSort === 'dueDate' ? 'selected' : ''}>${t('tasks.sort_due')}</option>
            <option value="priority" ${currentSort === 'priority' ? 'selected' : ''}>${t('tasks.sort_priority')}</option>
            <option value="createdAt" ${currentSort === 'createdAt' ? 'selected' : ''}>${t('tasks.sort_created')}</option>
          </select>
        </div>
      </div>

      <div class="quick-capture-inline-host" data-qc-kind="task">${window.QuickCapture && typeof window.QuickCapture.getInlineHtml === 'function' ? window.QuickCapture.getInlineHtml('task') : ''}</div>

      <div class="task-list" style="display: flex; flex-direction: column; gap: 0.5rem;">
        ${(() => {
          function renderTask(taskItem) {
            const dueDay = getTaskDueDay(taskItem.dueDate);
            const dueAttr = dueDay && taskItem.status !== 'done' ? ` data-task-due="${window.escapeHTML(taskItem.dueDate)}"` : '';
            const isOverdue = dueDay && dueDay < todayStr && taskItem.status !== 'done';
            const priorityColor = taskItem.priority === 'high' ? 'var(--priority-high)' : taskItem.priority === 'medium' ? 'var(--priority-medium)' : 'var(--priority-low)';
            const taskAriaLabel = window.escapeHTML(t('cards.open_task', 'Task: {title}', { title: taskItem.title || '' }));
            const expandedAttr = taskItem.description ? ' aria-expanded="false"' : '';
            const toggleAriaLabel = window.escapeHTML(`${taskItem.status === 'done' ? t('braindump.mark_incomplete', 'Mark incomplete') : t('braindump.mark_complete', 'Mark complete')}: ${taskItem.title || ''}`);
            const editLabel = window.escapeHTML(t('common.edit', 'Edit'));
            const deleteLabel = window.escapeHTML(t('common.delete', 'Delete'));
            const categoryLabel = translateCategory(taskItem.category);
            const statusLabel = translateStatus(taskItem.status);
            const statusAriaLabel = window.escapeHTML(t('tasks.cycle_status', '{status}. Change status for {title}', {
              status: statusLabel, title: taskItem.title || ''
            }));
            return `
            <div class="task-item card${taskItem.id === lastAddedTaskId ? ' item-new-appear' : ''}" data-id="${window.escapeHTML(taskItem.id)}" role="button" tabindex="0" aria-label="${taskAriaLabel}"${expandedAttr} style="padding: 1rem; border-inline-start: 4px solid ${priorityColor}; ${isOverdue ? 'background: rgba(255,82,82,0.05);' : ''} view-transition-name: task-${window.escapeHTML(taskItem.id)};">
              <div class="task-main-row" style="display: flex; align-items: center; gap: 1rem; cursor: pointer;">
                <label class="task-checkbox-target">
                  <input type="checkbox" class="task-checkbox" ${taskItem.status === 'done' ? 'checked' : ''} aria-label="${toggleAriaLabel}" style="cursor: pointer; flex-shrink: 0;">
                </label>
                <div class="task-main-content" style="flex: 1; display: flex; align-items: center; gap: 1rem; flex-wrap: wrap;">
                  <span data-task-title style="font-weight: 500; font-size: 1.1rem; ${taskItem.status === 'done' ? 'text-decoration: line-through; opacity: 0.6;' : ''}" dir="auto">${window.escapeHTML(taskItem.title)}</span>
                  ${sampleBadgeHtml(taskItem)}
                  ${categoryLabel ? `<span class="tag task-category-tag" style="background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem;" dir="auto">${window.escapeHTML(categoryLabel)}</span>` : ''}
                  ${courseChipHtml(taskItem)}
                  ${taskItem.dueDate ? `<span${dueAttr} class="tag ${isOverdue ? 'text-danger' : ''}" style="background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem; ${isOverdue ? 'color: var(--priority-high); font-weight: bold;' : ''}"><i data-lucide="calendar" style="width:12px;height:12px;"></i> <bdi dir="auto">${window.escapeHTML(getDueDateLabel(taskItem.dueDate))}</bdi></span>` : ''}
                  <button type="button" aria-label="${statusAriaLabel}" class="status-badge ${window.escapeHTML(taskItem.status)}" style="line-height: inherit; background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem; text-transform: capitalize; cursor: pointer; user-select: none;">${window.escapeHTML(statusLabel)}</button>
                </div>
                <div style="display: flex; gap: 0.5rem; margin-inline-start: 1rem;">
                  <button class="btn-icon edit-btn" title="${editLabel}" aria-label="${editLabel} ${window.escapeHTML(taskItem.title)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="edit-2"></i></button>
                  <button class="btn-icon delete-btn" title="${deleteLabel}" aria-label="${deleteLabel} ${window.escapeHTML(taskItem.title)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="trash-2"></i></button>
                </div>
              </div>
              ${taskItem.description ? `
              <div class="task-details" style="display: none; margin-top: 1rem; padding-inline-start: 2.5rem; color: var(--text-secondary);" dir="auto">
                ${window.escapeHTML(taskItem.description)}
              </div>` : ''}
            </div>`;
          }

          if (filtered.length === 0) {
            const isEmptyWorkspace = tasks.length === 0;
            const emptyTitle = isEmptyWorkspace
              ? t('tasks.empty_title', 'No tasks yet')
              : t('tasks.no_tasks_found', 'No tasks found.');
            const emptySubtitle = isEmptyWorkspace
              ? t('tasks.empty_subtitle', 'Capture what needs doing so nothing slips through the cracks.')
              : t('tasks.empty_filtered_subtitle', 'No tasks match this filter right now.');
            return `
              <div class="empty-state empty-state-block">
                <i data-lucide="check-square" class="empty-state-icon" aria-hidden="true"></i>
                <h3 class="empty-state-title">${window.escapeHTML(emptyTitle)}</h3>
                <p class="empty-state-subtitle">${window.escapeHTML(emptySubtitle)}</p>
                <button type="button" class="btn btn-primary empty-state-cta" data-empty-action="add-task">${window.escapeHTML(t('tasks.add_task', 'Add Task'))}</button>
              </div>
            `;
          }

          if (isMobileLayout() && currentFilter === 'all') {
            const todayTasks = [];
            const upcomingTasks = [];
            const doneTasks = [];
            filtered.forEach(task => {
              if (task.status === 'done') {
                doneTasks.push(task);
                return;
              }
              const dueDay = getTaskDueDay(task.dueDate);
              if (dueDay && dueDay <= todayStr) todayTasks.push(task);
              else if (!dueDay || dueDay > todayStr) upcomingTasks.push(task);
            });

            function renderMobileGroup(groupId, labelText, groupTasks) {
              if (!groupTasks || groupTasks.length === 0) return '';
              const expanded = isGroupExpanded(groupId);
              const collapsedClass = expanded ? '' : ' collapsed';
              const ariaExpanded = expanded ? 'true' : 'false';
              return `
                <button type="button" class="mobile-group-header${collapsedClass}" data-target="${groupId}" aria-expanded="${ariaExpanded}">
                  <span>${labelText} (${groupTasks.length})</span>
                  <i data-lucide="chevron-down"></i>
                </button>
                <div class="mobile-group-items${collapsedClass}" id="${groupId}" style="display: flex; flex-direction: column; gap: 0.5rem;">
                  ${groupTasks.map(renderTask).join('')}
                </div>
              `;
            }

            let groupsHtml = '';
            groupsHtml += renderMobileGroup('group-tasks-today', t('mobile.today_overdue'), todayTasks);
            groupsHtml += renderMobileGroup('group-tasks-upcoming', t('mobile.upcoming'), upcomingTasks);
            groupsHtml += renderMobileGroup('group-tasks-done', t('mobile.done'), doneTasks);
            return groupsHtml || filtered.map(renderTask).join('');
          }
          return filtered.map(renderTask).join('');
        })()}
      </div>
    `;

    container.innerHTML = html;
    lastAddedTaskId = null;
    if (window.QuickCapture && typeof window.QuickCapture.initInline === 'function') {
      window.QuickCapture.initInline(container, 'task');
    }
    enhanceSelects();
    if (window.App && window.App.renderListIcons) window.App.renderListIcons(container);
    else if (window.lucide) window.lucide.createIcons({ root: container });

    if (typeof container.scrollTop === 'number') {
      container.scrollTop = prevContainerScroll;
    }
    if (mainEl && typeof mainEl.scrollTop === 'number') {
      mainEl.scrollTop = prevMainScroll;
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function' &&
        (prevWinScrollY > 0 || prevWinScrollX > 0 ||
          (hasWinScrollY && window.scrollY !== prevWinScrollY) ||
          (hasWinScrollX && window.scrollX !== prevWinScrollX))) {
      window.scrollTo(prevWinScrollX, prevWinScrollY);
    }

    if (pendingCheckboxFocus) {
      const { id, keyboard } = pendingCheckboxFocus;
      pendingCheckboxFocus = null;
      const checkbox = findTaskCheckboxById(id);
      if (keyboard && isMobileLayout()) {
        if (keyboardOwnedFocus) restoreMobileCheckboxFocus(checkbox);
        return;
      }
      if (checkbox && typeof checkbox.focus === 'function') {
        try {
          checkbox.focus({ preventScroll: true });
        } catch (err) {
          checkbox.focus();
        }
      }
    }
  }

  function _resetGroupStateForTesting() {
    groupExpandedState = new Map(Object.entries(DEFAULT_GROUP_EXPANDED));
    pendingCheckboxFocus = null;
    lastAddedTaskId = null;
    skipNextDomSync = true;
  }

  return { init, render, discardTaskEdit, refreshDesktopOverdue, revealKeywordTask, withTransition, markRecentlyAdded, leaveSection, getCategoryLabel: translateCategory, getDueDateLabel, compareTaskDueDates, _resetGroupStateForTesting };
})();
