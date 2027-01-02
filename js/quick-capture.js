/* ============================================
 * Quick Capture Module - My Journey
 * Lightweight title-first capture for Tasks and Goals
 * Mobile bottom sheet + Desktop inline capture row
 * ============================================ */

window.QuickCapture = (function() {
  'use strict';

  const PARSE_DEBOUNCE_MS = 120;

  function createEmptyInlinePersist() {
    return {
      expanded: false,
      category: '',
      shouldRestoreFocus: false,
      onCreated: null,
      title: '',
      dueDate: '',
      dateMode: 'none',
      priority: 'medium',
      priorityMode: 'default',
      noteOpen: false,
      desc: '',
      detailsOpen: false,
      goalDesc: '',
      goalPitfalls: '',
      goalCat: '',
      goalDeadline: '',
      milestones: [],
      ignoredRanges: []
    };
  }

  const sheetDrafts = { task: null, goal: null };
  // A draft whose write was refused, kept separately so typing the next item does not
  // bury it. Offered back the next time the sheet opens with nothing newer in it.
  const failedDrafts = { task: null, goal: null };
  const SHEET_DRAFTS_KEY = 'mj.quickCapture.sheetDrafts';

  // Android can kill the process while the sheet is open, so the drafts live in
  // localStorage, the same way the journal and brain-dump editors keep theirs.
  function persistSheetDrafts() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      const payload = {
        owner: sheetDraftOwner(),
        task: sheetDrafts.task,
        goal: sheetDrafts.goal,
        failedTask: failedDrafts.task,
        failedGoal: failedDrafts.goal
      };
      if (!payload.task && !payload.goal && !payload.failedTask && !payload.failedGoal) {
        localStorage.removeItem(SHEET_DRAFTS_KEY);
        return;
      }
      localStorage.setItem(SHEET_DRAFTS_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function hydrateSheetDrafts() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      const raw = localStorage.getItem(SHEET_DRAFTS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;
      if (saved.task && !sheetDrafts.task) sheetDrafts.task = saved.task;
      if (saved.goal && !sheetDrafts.goal) sheetDrafts.goal = saved.goal;
      if (saved.failedTask && !failedDrafts.task) failedDrafts.task = saved.failedTask;
      if (saved.failedGoal && !failedDrafts.goal) failedDrafts.goal = saved.failedGoal;
    } catch (e) {}
  }

  hydrateSheetDrafts();
  const inlinePersist = {
    task: createEmptyInlinePersist(),
    goal: createEmptyInlinePersist()
  };

  function syncInlinePersist(ctx) {
    if (!ctx || ctx.isSheet) return;
    const p = inlinePersist[ctx.kind];
    if (!p) return;
    p.expanded = Boolean(ctx.rootEl && ctx.rootEl.classList && ctx.rootEl.classList.contains('is-expanded')) || p.expanded;
    p.category = ctx.category || '';
    p.title = (ctx.refs && ctx.refs.titleInput) ? (ctx.refs.titleInput.value || '') : '';
    p.dueDate = ctx.dueDate || '';
    p.dateMode = ctx.dateMode || 'none';
    p.ignoredRanges = Array.isArray(ctx.ignoredRanges) ? ctx.ignoredRanges.map((r) => ({ ...r })) : [];

    if (ctx.kind === 'task') {
      p.priority = ctx.priority || 'medium';
      p.priorityMode = ctx.priorityMode || 'default';
      p.noteOpen = Boolean(ctx.noteOpen);
      p.desc = (ctx.refs && ctx.refs.descInput) ? (ctx.refs.descInput.value || '') : '';
    } else {
      p.detailsOpen = Boolean(ctx.detailsOpen);
      p.goalDesc = (ctx.refs && ctx.refs.goalDesc) ? (ctx.refs.goalDesc.value || '') : '';
      p.goalPitfalls = (ctx.refs && ctx.refs.goalPitfalls) ? (ctx.refs.goalPitfalls.value || '') : '';
      p.goalCat = (ctx.refs && ctx.refs.goalCat) ? (ctx.refs.goalCat.value || '') : '';
      p.goalDeadline = (ctx.refs && ctx.refs.goalDeadline) ? (ctx.refs.goalDeadline.value || '') : '';
      const msContainer = ctx.refs ? ctx.refs.milestonesContainer : null;
      const msInputs = msContainer && typeof msContainer.querySelectorAll === 'function'
        ? Array.from(msContainer.querySelectorAll('.milestone-input'))
        : [];
      p.milestones = msInputs.map((inp) => ({
        id: (inp.dataset && inp.dataset.id) || '',
        text: inp.value || ''
      }));
    }
  }

  function clearInlineDraftPersist(kind, keepExpandedAndCategory) {
    const prev = inlinePersist[kind];
    const next = createEmptyInlinePersist();
    if (keepExpandedAndCategory && prev) {
      next.expanded = prev.expanded;
      next.category = prev.category;
      next.shouldRestoreFocus = prev.shouldRestoreFocus;
    } else if (prev) {
      next.category = prev.category;
    }
    inlinePersist[kind] = next;
  }

  let scrimEl = null;
  let sheetEl = null;
  let sheetCtx = null;
  let isSheetOpen = false;
  let stopPendingWritingFieldReveal = null;
  let stopSheetUndoPlacement = null;
  let restoreFocusEl = null;
  let mainInertApplied = false;
  let sheetDocKeydownHandler = null;
  let sheetDocClickHandler = null;
  let localeChangeHandler = null;
  let sheetDraftAuthHandler = null;
  let inlineInstances = { task: null, goal: null };
  // A capture whose local write failed may already have reached the cloud under the id
  // it was given. The retry reuses that id so the cloud upserts one record, not two.
  const failedCaptureIds = {};

  function t(key, fallback, params) {
    let actualFallback = typeof fallback === 'string' ? fallback : undefined;
    let actualParams = (typeof fallback === 'object' && fallback !== null) ? fallback : params;
    const i18n = (typeof window !== 'undefined' && window.I18n) || (typeof globalThis !== 'undefined' && globalThis.I18n);
    if (i18n && typeof i18n.t === 'function') {
      const val = i18n.t(key, actualParams);
      if (val && val !== key) return val;
    }
    if (typeof actualFallback === 'string') {
      if (actualParams && typeof actualParams === 'object') {
        return actualFallback.replace(/\{(\w+)\}/g, (m, k) => (k in actualParams ? String(actualParams[k]) : m));
      }
      return actualFallback;
    }
    return key;
  }

  function escapeHtml(str) {
    if (typeof window !== 'undefined' && typeof window.escapeHTML === 'function') {
      return window.escapeHTML(str);
    }
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getLocalDateStr(d) {
    const input = d === undefined ? new Date() : d;
    if (typeof window !== 'undefined' && typeof window.getLocalDateStr === 'function') {
      return window.getLocalDateStr(input);
    }
    if (typeof window !== 'undefined' && typeof window.formatLocalDate === 'function') {
      return window.formatLocalDate(input);
    }
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.getLocalDateStr === 'function') {
      return window.MJStorage.getLocalDateStr(input);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.getLocalDateStr === 'function') {
      return globalThis.getLocalDateStr(input);
    }
    const date = (input instanceof Date) ? input : (input ? new Date(input) : new Date());
    if (isNaN(date.getTime())) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function addDaysLocal(days) {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12, 0, 0);
    return getLocalDateStr(d);
  }

  function parseYMDLocal(ymd) {
    if (!ymd || typeof ymd !== 'string') return null;
    const parts = ymd.split('-');
    if (parts.length !== 3) return null;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (isNaN(y) || isNaN(m) || isNaN(d)) return null;
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    if (isNaN(dt.getTime())) return null;
    return dt;
  }

  function formatDateDisplay(ymd) {
    if (!ymd) return '';
    const dt = parseYMDLocal(ymd);
    if (!dt) return ymd;
    const i18n = (typeof window !== 'undefined' && window.I18n) || (typeof globalThis !== 'undefined' && globalThis.I18n);
    const fmtOpts = { weekday: 'short', day: 'numeric', month: 'short' };
    if (i18n && typeof i18n.formatDate === 'function') {
      try {
        const res = i18n.formatDate(dt, fmtOpts);
        if (res) return res;
      } catch (e) {}
    }
    try {
      return dt.toLocaleDateString(undefined, fmtOpts);
    } catch (e) {
      return ymd;
    }
  }

  function formatDueChipText(ctx) {
    if (!ctx.dueDate) {
      return ctx.kind === 'goal'
        ? t('goals.deadline', 'Target Deadline')
        : t('quick_capture.due', 'Due date');
    }
    const todayStr = addDaysLocal(0);
    const tomorrowStr = addDaysLocal(1);
    const formatted = formatDateDisplay(ctx.dueDate);
    if (ctx.dueDate === todayStr) {
      return formatted ? `${t('quick_capture.today', 'Today')}, ${formatted}` : t('quick_capture.today', 'Today');
    }
    if (ctx.dueDate === tomorrowStr) {
      return formatted ? `${t('quick_capture.tomorrow', 'Tomorrow')}, ${formatted}` : t('quick_capture.tomorrow', 'Tomorrow');
    }
    return formatted || ctx.dueDate;
  }

  function generateId() {
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.generateId === 'function') {
      return window.MJStorage.generateId();
    }
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function getActiveSection() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.getActiveSection === 'function') {
      return window.App.getActiveSection();
    }
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const activeEl = document.querySelector('.section.active');
      if (activeEl && activeEl.id) {
        return activeEl.id.replace('section-', '');
      }
    }
    return 'dashboard';
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      try {
        const cs = window.getComputedStyle(el);
        if (cs) {
          if (cs.display === 'none' || cs.visibility === 'hidden') return false;
          return true;
        }
      } catch (e) {}
    }
    if (el.style && el.style.display === 'none') return false;
    return true;
  }

  function isTasksTodayExpanded() {
    if (typeof document === 'undefined') return false;
    const tasksSec = typeof document.getElementById === 'function' ? document.getElementById('section-tasks') : null;
    if (tasksSec && tasksSec.style && tasksSec.style.display === 'none') return false;
    const groupEl = (tasksSec && typeof tasksSec.querySelector === 'function')
      ? tasksSec.querySelector('#group-tasks-today')
      : (typeof document.getElementById === 'function' ? document.getElementById('group-tasks-today') : null);
    if (!groupEl || !isElementVisible(groupEl)) return false;
    if (groupEl.classList && groupEl.classList.contains('collapsed')) return false;

    const headerEl = (tasksSec && typeof tasksSec.querySelector === 'function')
      ? tasksSec.querySelector('.mobile-group-header[data-target="group-tasks-today"]')
      : (typeof document.querySelector === 'function'
        ? document.querySelector('.mobile-group-header[data-target="group-tasks-today"]')
        : null);
    if (headerEl) {
      if (headerEl.classList && headerEl.classList.contains('collapsed')) return false;
      if (typeof headerEl.getAttribute === 'function' && headerEl.getAttribute('aria-expanded') === 'false') {
        return false;
      }
    }
    return true;
  }

  function isNodeInDocument(node) {
    if (!node || typeof document === 'undefined') return false;
    if (typeof node.isConnected === 'boolean') return node.isConnected;
    if (typeof document.contains === 'function') return document.contains(node);
    return Boolean(node.parentNode);
  }

  function focusSafe(el, opts) {
    if (!el || typeof el.focus !== 'function') return;
    try {
      el.focus(opts || { preventScroll: true });
    } catch (e) {
      try { el.focus(); } catch (err) {}
    }
  }

  function createIconsSafe(rootEl) {
    if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
      try {
        window.lucide.createIcons(rootEl ? { root: rootEl } : undefined);
      } catch (e) {
        try { window.lucide.createIcons(); } catch (err) {}
      }
    }
  }

  function getExistingTaskCategories() {
    if (typeof window === 'undefined' || !window.MJStorage || typeof window.MJStorage.getData !== 'function') {
      return [];
    }
    const tasks = window.MJStorage.getData('mj_tasks') || [];
    const seen = new Set();
    const list = [];
    for (let i = 0; i < tasks.length; i++) {
      const raw = tasks[i] && tasks[i].category ? String(tasks[i].category).trim() : '';
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(raw);
      if (list.length >= 6) break;
    }
    return list;
  }

  function createContextState(kind, isSheet) {
    return {
      kind: kind === 'goal' ? 'goal' : 'task',
      isSheet: Boolean(isSheet),
      source: '',
      onCreated: null,
      dueDate: '',
      dateMode: 'none', // 'none' | 'manual' | 'parsed' | 'smart-today'
      priority: 'medium',
      priorityMode: 'default', // 'default' | 'manual' | 'parsed'
      category: '',
      noteOpen: false,
      detailsOpen: false,
      ignoredRanges: [], // Array<{ start, end, text }>
      parsedDateMatch: null,
      parsedPriorityMatch: null,
      parseTimer: null,
      openPopoverKind: null,
      syncingSelect: false,
      docClickHandler: null,
      rootEl: null,
      refs: {}
    };
  }

  function sheetDraftOwner() {
    const auth = typeof window !== 'undefined' && window.Auth;
    const user = auth && typeof auth.getUser === 'function' && auth.getUser();
    return user && user.id ? user.id : null;
  }

  function captureSheetDraft(ctx) {
    const refs = ctx.refs;
    const title = refs.titleInput.value || '';
    if (ctx.draftOwner !== sheetDraftOwner()) {
      sheetDrafts[ctx.kind] = null;
      persistSheetDrafts();
      return;
    }
    const draft = {
      owner: ctx.draftOwner,
      title,
      manualDate: ctx.dateMode === 'manual' ? ctx.dueDate : '',
      ignoredRanges: ctx.ignoredRanges.map((range) => ({ ...range }))
    };
    if (ctx.kind === 'task') {
      draft.desc = refs.descInput ? refs.descInput.value : '';
      draft.noteOpen = ctx.noteOpen;
      draft.category = ctx.category;
      draft.batchCategory = ctx.batchCategory;
      draft.dateCleared = Boolean(ctx.dateCleared);
      draft.manualPriority = ctx.priorityMode === 'manual' ? ctx.priority : '';
      draft.course = refs.courseSelect ? (refs.courseSelect.value || '') : '';
    } else {
      draft.detailsOpen = ctx.detailsOpen;
      draft.goalDesc = refs.goalDesc ? refs.goalDesc.value : '';
      draft.goalPitfalls = refs.goalPitfalls ? refs.goalPitfalls.value : '';
      draft.goalCat = refs.goalCat ? refs.goalCat.value : '';
      const rows = refs.milestonesContainer ? refs.milestonesContainer.querySelectorAll('.milestone-input') : [];
      draft.milestones = Array.from(rows, (input) => ({ id: input.dataset.id, text: input.value }));
    }
    const hasDetails = ctx.kind === 'task'
      ? draft.desc.trim() || draft.manualPriority || draft.course || (draft.category && draft.category !== ctx.batchCategory)
      : draft.goalDesc.trim() || draft.goalPitfalls.trim() || draft.goalCat.trim() ||
        draft.milestones.some(row => row.text.trim());
    sheetDrafts[ctx.kind] = title.trim() || draft.manualDate || hasDetails ? draft : null;
    persistSheetDrafts();
  }

  function discardSheetDrafts() {
    if (isSheetOpen && sheetCtx) {
      sheetCtx.draftOwner = undefined;
      close();
    }
    sheetDrafts.task = null;
    sheetDrafts.goal = null;
  }

  function clearSheetDraftsAfterAccountChange() {
    const owner = sheetDraftOwner();
    Object.keys(sheetDrafts).forEach((kind) => {
      if (sheetDrafts[kind] && sheetDrafts[kind].owner !== owner) sheetDrafts[kind] = null;
    });
    persistSheetDrafts();
    if (isSheetOpen && sheetCtx && sheetCtx.draftOwner !== owner) close();
  }

  function restoreSheetDraft(ctx) {
    ctx.draftOwner = sheetDraftOwner();
    if (!sheetDrafts[ctx.kind] && failedDrafts[ctx.kind] && failedDrafts[ctx.kind].owner === ctx.draftOwner) {
      sheetDrafts[ctx.kind] = failedDrafts[ctx.kind];
      failedDrafts[ctx.kind] = null;
      persistSheetDrafts();
    }
    const draft = sheetDrafts[ctx.kind];
    if (!draft || draft.owner !== ctx.draftOwner) {
      sheetDrafts[ctx.kind] = null;
      return '';
    }
    const refs = ctx.refs;
    ctx.ignoredRanges = draft.ignoredRanges.map((range) => ({ ...range }));
    if (draft.manualDate) {
      ctx.dueDate = draft.manualDate;
      ctx.dateMode = 'manual';
    }
    if (ctx.kind === 'task') {
      if (refs.descInput) refs.descInput.value = draft.desc;
      ctx.noteOpen = draft.noteOpen;
      ctx.category = draft.category;
      ctx.batchCategory = draft.batchCategory;
      ctx.dateCleared = draft.dateCleared;
      if (draft.manualPriority) {
        ctx.priority = draft.manualPriority;
        ctx.priorityMode = 'manual';
      }
      if (draft.course && refs.courseSelect) refs.courseSelect.value = draft.course;
    } else {
      ctx.detailsOpen = draft.detailsOpen;
      if (refs.goalDesc) refs.goalDesc.value = draft.goalDesc;
      if (refs.goalPitfalls) refs.goalPitfalls.value = draft.goalPitfalls;
      if (refs.goalCat) refs.goalCat.value = draft.goalCat;
      draft.milestones.forEach((row) => {
        const input = addMilestoneRow(ctx, row.text, { animate: false });
        if (input && row.id) input.dataset.id = row.id;
      });
    }
    return draft.title;
  }

  function clearParseTimer(ctx) {
    if (ctx && ctx.parseTimer !== null) {
      clearTimeout(ctx.parseTimer);
      ctx.parseTimer = null;
    }
  }

  function getPriorityActiveLabel(priority) {
    if (priority === 'high') return t('tasks.priority_high', 'High Priority');
    if (priority === 'low') return t('tasks.priority_low', 'Low Priority');
    return t('tasks.priority_medium', 'Medium Priority');
  }

  function syncPrioritySelectOptions(ctx) {
    const sel = ctx && ctx.refs ? ctx.refs.prioritySelect : null;
    if (!sel || typeof sel.querySelectorAll !== 'function') return;
    const opts = sel.querySelectorAll('option');
    let changed = false;
    for (let i = 0; i < opts.length; i++) {
      const opt = opts[i];
      const val = opt.getAttribute ? opt.getAttribute('value') : opt.value;
      let nextText = null;
      if (val === 'low') nextText = t('tasks.priority_low', 'Low Priority');
      else if (val === 'medium') nextText = t('tasks.priority_medium', 'Medium Priority');
      else if (val === 'high') nextText = t('tasks.priority_high', 'High Priority');
      if (nextText !== null && opt.textContent !== nextText) {
        opt.textContent = nextText;
        changed = true;
      }
    }
    if (changed && typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.sync === 'function') {
      window.ThemedSelect.sync(sel);
      if (typeof Promise === 'function') {
        Promise.resolve().then(() => {
          if (ctx.rootEl && isNodeInDocument(ctx.rootEl)) {
            syncPriorityChipUI(ctx);
          }
        });
      }
    }
  }

  function enhancePrioritySelect(ctx) {
    if (!ctx || ctx.kind !== 'task') return;
    const sel = ctx.refs.prioritySelect;
    const fallbackBtn = ctx.refs.priorityFallbackBtn;
    if (!sel) return;

    if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.enhance === 'function') {
      window.ThemedSelect.enhance(sel);
      const wrapper = sel.parentElement;
      const trigger = wrapper && typeof wrapper.querySelector === 'function'
        ? wrapper.querySelector('.themed-select-trigger')
        : null;
      if (trigger) {
        if (trigger.classList) {
          trigger.classList.add('qc-chip', 'qc-chip-priority');
        }
        ctx.refs.priorityChipBtn = trigger;
        if (fallbackBtn) {
          fallbackBtn.hidden = true;
          if (fallbackBtn.style) fallbackBtn.style.display = 'none';
        }
        return;
      }
    }

    if (fallbackBtn) {
      fallbackBtn.hidden = false;
      if (fallbackBtn.style) fallbackBtn.style.display = '';
      ctx.refs.priorityChipBtn = fallbackBtn;
    }
  }

  function syncPriorityChipUI(ctx) {
    if (!ctx || ctx.kind !== 'task') return;
    const sel = ctx.refs.prioritySelect;
    const chipBtn = ctx.refs.priorityChipBtn || ctx.refs.priorityFallbackBtn;
    const removeBtn = ctx.refs.priorityRemoveBtn;
    const val = ctx.priority || 'medium';

    if (sel && sel.value !== val) {
      ctx.syncingSelect = true;
      try {
        sel.value = val;
        if (typeof sel.querySelectorAll === 'function') {
          const opts = sel.querySelectorAll('option');
          for (let i = 0; i < opts.length; i++) {
            const oVal = opts[i].getAttribute ? opts[i].getAttribute('value') : opts[i].value;
            opts[i].selected = (oVal === val);
          }
        }
        if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.sync === 'function') {
          window.ThemedSelect.sync(sel);
        }
      } finally {
        ctx.syncingSelect = false;
      }
    }

    const isParsed = ctx.priorityMode === 'parsed';
    const isActive = isParsed || val !== 'medium';
    const labelText = isActive
      ? getPriorityActiveLabel(val)
      : t('quick_capture.priority', 'Priority');

    if (chipBtn) {
      const tsVal = typeof chipBtn.querySelector === 'function' ? chipBtn.querySelector('.themed-select-value') : null;
      const qcLbl = typeof chipBtn.querySelector === 'function' ? chipBtn.querySelector('.qc-chip-label') : null;
      if (tsVal) {
        tsVal.textContent = labelText;
      } else if (qcLbl) {
        qcLbl.textContent = labelText;
      } else {
        chipBtn.textContent = labelText;
      }
      const valueLabel = tsVal || qcLbl;
      if (valueLabel && sel && sel.id && isActive) {
        valueLabel.id = sel.id + (tsVal ? '-value-label' : '-fallback-value-label');
        chipBtn.setAttribute('aria-describedby', valueLabel.id);
      } else {
        chipBtn.removeAttribute('aria-describedby');
      }
      if (chipBtn.classList) {
        chipBtn.classList.toggle('is-active', isActive);
        chipBtn.classList.toggle('is-parsed', isParsed);
      }
    }

    if (removeBtn) {
      removeBtn.hidden = !isParsed;
      if (removeBtn.style) removeBtn.style.display = isParsed ? '' : 'none';
      if (typeof removeBtn.setAttribute === 'function') {
        removeBtn.setAttribute('aria-label', t('quick_capture.keep_priority_as_text', 'Keep priority marker as text'));
      }
    }
  }

  function syncDueChipUI(ctx) {
    const dueBtn = ctx.refs.dueChipBtn;
    const removeBtn = ctx.refs.dueRemoveBtn;
    const dateInput = ctx.refs.popoverDateInput;
    const goalDeadlineInput = ctx.refs.goalDeadline;

    const isParsed = ctx.dateMode === 'parsed' && Boolean(ctx.dueDate);
    const isSmartToday = ctx.dateMode === 'smart-today' && Boolean(ctx.dueDate);
    const isActive = Boolean(ctx.dueDate);
    const text = formatDueChipText(ctx);

    if (dueBtn) {
      const lbl = typeof dueBtn.querySelector === 'function' ? dueBtn.querySelector('.qc-chip-label') : null;
      if (lbl) lbl.textContent = text;
      else dueBtn.textContent = text;
      if (dueBtn.classList) {
        dueBtn.classList.toggle('is-active', isActive);
        dueBtn.classList.toggle('is-parsed', isParsed);
      }
    }

    if (removeBtn) {
      const showRemove = isParsed || isSmartToday;
      removeBtn.hidden = !showRemove;
      if (removeBtn.style) removeBtn.style.display = showRemove ? '' : 'none';
      if (typeof removeBtn.setAttribute === 'function') {
        const keepAsText = ctx.kind === 'task'
          ? t('quick_capture.keep_date_as_text', 'Keep date phrase as text')
          : t('quick_capture.remove_match', 'Keep as text');
        const clearName = ctx.kind === 'task' && isSmartToday
          ? t('quick_capture.clear_due_date', 'Clear due date')
          : t('quick_capture.clear', 'Clear');
        removeBtn.setAttribute('aria-label', isParsed ? keepAsText : clearName);
      }
    }

    if (dateInput && dateInput.value !== (ctx.dueDate || '')) {
      dateInput.value = ctx.dueDate || '';
    }
    if (goalDeadlineInput && goalDeadlineInput.value !== (ctx.dueDate || '')) {
      goalDeadlineInput.value = ctx.dueDate || '';
    }
  }

  function syncCategoryChipUI(ctx) {
    if (!ctx || ctx.kind !== 'task') return;
    const catBtn = ctx.refs.catChipBtn;
    const removeBtn = ctx.refs.catRemoveBtn;
    const hasCat = Boolean(ctx.category && ctx.category.trim());
    const label = hasCat ? ctx.category.trim() : t('quick_capture.category', 'Category');

    if (catBtn) {
      const lbl = typeof catBtn.querySelector === 'function' ? catBtn.querySelector('.qc-chip-label') : null;
      if (lbl) lbl.textContent = label;
      else catBtn.textContent = label;
      if (catBtn.classList) {
        catBtn.classList.toggle('is-active', hasCat);
      }
    }

    if (removeBtn) {
      removeBtn.hidden = !hasCat;
      if (removeBtn.style) removeBtn.style.display = hasCat ? '' : 'none';
      if (typeof removeBtn.setAttribute === 'function') {
        removeBtn.setAttribute('aria-label', t('quick_capture.clear_category', 'Clear category'));
      }
    }
  }

  function syncNoteUI(ctx) {
    if (!ctx || ctx.kind !== 'task') return;
    const noteBtn = ctx.refs.noteChipBtn;
    const descWrap = ctx.refs.descWrap;
    const descInput = ctx.refs.descInput;
    const hasText = Boolean(descInput && descInput.value && descInput.value.trim());

    if (descWrap) {
      descWrap.hidden = !ctx.noteOpen;
      if (descWrap.style) descWrap.style.display = ctx.noteOpen ? '' : 'none';
    }
    if (noteBtn) {
      if (typeof noteBtn.setAttribute === 'function') {
        noteBtn.setAttribute('aria-expanded', ctx.noteOpen ? 'true' : 'false');
      }
      if (noteBtn.classList) {
        noteBtn.classList.toggle('is-active', ctx.noteOpen || hasText);
      }
    }
  }

  function syncGoalDetailsUI(ctx) {
    if (!ctx || ctx.kind !== 'goal') return;
    const toggleBtn = ctx.refs.detailsToggleBtn;
    const panel = ctx.refs.detailsPanel;

    if (panel) {
      panel.hidden = !ctx.detailsOpen;
      if (panel.style) panel.style.display = ctx.detailsOpen ? '' : 'none';
    }
    if (toggleBtn) {
      if (typeof toggleBtn.setAttribute === 'function') {
        toggleBtn.setAttribute('aria-expanded', ctx.detailsOpen ? 'true' : 'false');
      }
      if (toggleBtn.classList) {
        toggleBtn.classList.toggle('is-active', ctx.detailsOpen);
      }
      const lbl = typeof toggleBtn.querySelector === 'function' ? toggleBtn.querySelector('.qc-chip-label') : null;
      const text = ctx.detailsOpen
        ? t('quick_capture.hide_details', 'Hide details')
        : t('quick_capture.add_details', 'Add details');
      if (lbl) lbl.textContent = text;
    }
  }

  function syncAddButton(ctx) {
    const titleInput = ctx && ctx.refs ? ctx.refs.titleInput : null;
    const addBtn = ctx && ctx.refs ? ctx.refs.addBtn : null;
    if (!addBtn) return;
    const trimmed = titleInput && titleInput.value ? titleInput.value.trim() : '';
    addBtn.disabled = !trimmed;
  }

  function syncAllChips(ctx) {
    syncDueChipUI(ctx);
    if (ctx.kind === 'task') {
      syncPriorityChipUI(ctx);
      syncCategoryChipUI(ctx);
      syncNoteUI(ctx);
    } else {
      syncGoalDetailsUI(ctx);
    }
    syncAddButton(ctx);
  }

  function getActiveIgnoredRanges(ctx, rawText) {
    if (!rawText) {
      ctx.ignoredRanges = [];
      return [];
    }
    ctx.ignoredRanges = ctx.ignoredRanges.filter((r) => {
      if (!r || typeof r.start !== 'number' || typeof r.end !== 'number') return false;
      return rawText.slice(r.start, r.end) === r.text;
    });
    return ctx.ignoredRanges.map((r) => [r.start, r.end]);
  }

  function keepCurrentDatePhrasesAsText(ctx) {
    const title = ctx.refs.titleInput ? ctx.refs.titleInput.value || '' : '';
    const parser = window.QuickParse;
    if (!title || !parser || typeof parser.getDateMatches !== 'function') return;
    const ignore = getActiveIgnoredRanges(ctx, title);
    const matches = parser.getDateMatches(title, { now: new Date(), ignore });
    matches.forEach(({ start, end, text }) => ctx.ignoredRanges.push({ start, end, text }));
  }

  function applyLiveParse(ctx) {
    if (!ctx || !ctx.refs || !ctx.refs.titleInput) return;
    const rawText = ctx.refs.titleInput.value || '';
    if (typeof window === 'undefined' || !window.QuickParse || typeof window.QuickParse.parse !== 'function') {
      if (!rawText) {
        if (ctx.dateMode === 'parsed') {
          ctx.dueDate = '';
          ctx.dateMode = 'none';
          ctx.parsedDateMatch = null;
        }
        if (ctx.priorityMode === 'parsed') {
          ctx.priority = 'medium';
          ctx.priorityMode = 'default';
          ctx.parsedPriorityMatch = null;
        }
        syncAllChips(ctx);
      }
      return;
    }

    const ignore = getActiveIgnoredRanges(ctx, rawText);
    const parsed = window.QuickParse.parse(rawText, {
      now: new Date(),
      kind: ctx.kind,
      ignore
    }) || { title: rawText.trim(), dueDate: '', priority: '', matches: [] };

    const matches = Array.isArray(parsed.matches) ? parsed.matches : [];
    const dateMatch = matches.find((m) => m && m.type === 'date') || null;
    const priorityMatch = matches.find((m) => m && m.type === 'priority') || null;

    if (ctx.dateMode !== 'manual') {
      if (parsed.dueDate) {
        ctx.dueDate = parsed.dueDate;
        ctx.dateMode = 'parsed';
        ctx.parsedDateMatch = dateMatch;
      } else if (ctx.dateMode === 'parsed') {
        ctx.dueDate = '';
        ctx.dateMode = 'none';
        ctx.parsedDateMatch = null;
      }
    }

    if (ctx.kind === 'task' && ctx.priorityMode !== 'manual') {
      if (parsed.priority) {
        ctx.priority = parsed.priority;
        ctx.priorityMode = 'parsed';
        ctx.parsedPriorityMatch = priorityMatch;
      } else if (ctx.priorityMode === 'parsed') {
        ctx.priority = 'medium';
        ctx.priorityMode = 'default';
        ctx.parsedPriorityMatch = null;
      }
    }

    syncAllChips(ctx);
    syncInlinePersist(ctx);
  }

  function scheduleLiveParse(ctx) {
    clearParseTimer(ctx);
    ctx.parseTimer = setTimeout(() => {
      ctx.parseTimer = null;
      applyLiveParse(ctx);
    }, PARSE_DEBOUNCE_MS);
  }

  function computeSubmitPayload(ctx, rawTitle) {
    const trimmedRaw = (rawTitle || '').trim();
    if (!trimmedRaw) return null;

    let finalTitle = trimmedRaw;
    let parsedDue = '';
    let parsedPriority = '';

    if (typeof window !== 'undefined' && window.QuickParse && typeof window.QuickParse.parse === 'function') {
      const baseIgnore = getActiveIgnoredRanges(ctx, rawTitle);
      let effectiveIgnore = baseIgnore.slice();

      let parsed = window.QuickParse.parse(rawTitle, {
        now: new Date(),
        kind: ctx.kind,
        ignore: effectiveIgnore
      });

      if (parsed && Array.isArray(parsed.matches)) {
        let needsReparse = false;
        if (ctx.dateMode === 'manual') {
          const dm = parsed.matches.find((m) => m && m.type === 'date');
          if (dm) {
            effectiveIgnore.push([dm.start, dm.end]);
            needsReparse = true;
          }
        }
        if (ctx.kind === 'task' && ctx.priorityMode === 'manual') {
          const pm = parsed.matches.find((m) => m && m.type === 'priority');
          if (pm) {
            effectiveIgnore.push([pm.start, pm.end]);
            needsReparse = true;
          }
        }
        if (needsReparse) {
          parsed = window.QuickParse.parse(rawTitle, {
            now: new Date(),
            kind: ctx.kind,
            ignore: effectiveIgnore
          });
        }
      }

      if (parsed) {
        finalTitle = (parsed.title || '').trim() || trimmedRaw;
        parsedDue = parsed.dueDate || '';
        parsedPriority = parsed.priority || '';
      }
    }

    // A date that came from the text must come from the text at submit time too: the live
    // parse is debounced, so removing "tomorrow" and pressing Enter at once used to save
    // the date the deleted word had set.
    const finalDueDate = ctx.dateMode === 'manual'
      ? (ctx.dueDate || '')
      : (parsedDue || (ctx.dateMode === 'parsed' ? '' : (ctx.dueDate || '')));

    if (ctx.kind === 'goal') {
      const description = ctx.refs.goalDesc ? ctx.refs.goalDesc.value.trim() : '';
      const pitfalls = ctx.refs.goalPitfalls ? ctx.refs.goalPitfalls.value.trim() : '';
      const category = ctx.refs.goalCat ? ctx.refs.goalCat.value.trim() : '';
      const deadlineInputVal = ctx.refs.goalDeadline ? ctx.refs.goalDeadline.value : '';
      const deadline = ctx.dateMode === 'manual'
        ? (deadlineInputVal || finalDueDate || '')
        : (finalDueDate || deadlineInputVal || '');

      const msContainer = ctx.refs.milestonesContainer;
      const msInputs = msContainer && typeof msContainer.querySelectorAll === 'function'
        ? Array.from(msContainer.querySelectorAll('.milestone-input'))
        : [];
      const milestones = msInputs
        .map((inp) => ({
          id: (inp.dataset && inp.dataset.id) || generateId(),
          text: (inp.value || '').trim(),
          completed: false
        }))
        .filter((m) => m.text);

      return {
        collection: 'mj_goals',
        item: {
          title: finalTitle,
          description,
          pitfalls,
          category,
          deadline,
          status: 'active',
          milestones,
          tags: []
        }
      };
    }

    const finalPriority = ctx.priorityMode === 'manual'
      ? (ctx.priority || 'medium')
      : (parsedPriority || (ctx.priorityMode === 'parsed' ? 'medium' : (ctx.priority || 'medium')));
    const description = ctx.refs.descInput ? ctx.refs.descInput.value.trim() : '';
    const category = ctx.category ? ctx.category.trim() : '';

    return {
      collection: 'mj_tasks',
      item: {
        title: finalTitle,
        description,
        category,
        dueDate: finalDueDate,
        priority: finalPriority,
        courseId: (ctx.refs && ctx.refs.courseSelect) ? (ctx.refs.courseSelect.value || '') : '',
        status: 'todo',
        tags: []
      }
    };
  }

  function renderAfterDataChange(kind, options) {
    if (typeof window === 'undefined') return;
    const opts = options && typeof options === 'object' ? options : {};
    const addedId = opts.addedId || null;
    const removedId = opts.removedId || null;
    if (kind === 'goal') {
      if (window.Goals) {
        if (addedId && typeof window.Goals.markRecentlyAdded === 'function') {
          window.Goals.markRecentlyAdded(addedId);
        }
        if (typeof window.Goals.withTransition === 'function' && typeof window.Goals.render === 'function') {
          window.Goals.withTransition(() => window.Goals.render(), removedId ? { removedId } : undefined);
        } else if (typeof window.Goals.render === 'function') {
          window.Goals.render();
        }
      }
      if ((addedId || removedId) && window.Progress && typeof window.Progress.refreshGoalsProgressList === 'function') {
        window.Progress.refreshGoalsProgressList();
      }
    } else {
      if (window.Tasks) {
        if (addedId && typeof window.Tasks.markRecentlyAdded === 'function') {
          window.Tasks.markRecentlyAdded(addedId);
        }
        if (typeof window.Tasks.withTransition === 'function' && typeof window.Tasks.render === 'function') {
          window.Tasks.withTransition(() => window.Tasks.render(), removedId ? { removedId } : undefined);
        } else if (typeof window.Tasks.render === 'function') {
          window.Tasks.render();
        }
      }
    }
    if (window.Dashboard && typeof window.Dashboard.render === 'function') {
      window.Dashboard.render();
    }
    if (window.Reminders && typeof window.Reminders.updateRemindersBadge === 'function') {
      window.Reminders.updateRemindersBadge();
    }
  }

  function resetContextAfterSave(ctx) {
    clearParseTimer(ctx);
    // A new capture begins here, which retires anything still in flight for the last one.
    ctx.captureSerial = (ctx.captureSerial || 0) + 1;
    if (ctx.refs.titleInput) {
      ctx.refs.titleInput.value = '';
    }
    if (ctx.isSheet) {
      sheetDrafts[ctx.kind] = null;
      persistSheetDrafts();
    }

    ctx.dueDate = '';
    ctx.dateMode = 'none';
    ctx.dateCleared = false;
    ctx.parsedDateMatch = null;
    ctx.ignoredRanges = [];

    if (ctx.kind === 'task') {
      ctx.priority = 'medium';
      ctx.priorityMode = 'default';
      ctx.parsedPriorityMatch = null;
      ctx.noteOpen = false;
      if (ctx.refs.descInput) ctx.refs.descInput.value = '';
      // The course clears with the task: the next quick task is a different assignment.
      if (ctx.refs.courseSelect) ctx.refs.courseSelect.value = '';
      // Category stays intentionally for batch entry!
      if (ctx.isSheet) ctx.batchCategory = ctx.category;
    } else {
      ctx.detailsOpen = false;
      if (ctx.refs.goalDesc) ctx.refs.goalDesc.value = '';
      if (ctx.refs.goalPitfalls) ctx.refs.goalPitfalls.value = '';
      if (ctx.refs.goalCat) ctx.refs.goalCat.value = '';
      if (ctx.refs.goalDeadline) ctx.refs.goalDeadline.value = '';
      if (ctx.refs.milestonesContainer) ctx.refs.milestonesContainer.innerHTML = '';
    }

    closePopover(ctx, false);
    syncAllChips(ctx);
    if (!ctx.isSheet) {
      clearInlineDraftPersist(ctx.kind, true);
    }
  }

  // A failed write must not cost the user what they typed. Snapshot the composer
  // before it is reset, and put it back if the write is rejected.
  function captureComposerState(ctx) {
    const refs = (ctx && ctx.refs) || {};
    const msContainer = refs.milestonesContainer;
    const msInputs = msContainer && typeof msContainer.querySelectorAll === 'function'
      ? Array.from(msContainer.querySelectorAll('.milestone-input'))
      : [];
    return {
      title: refs.titleInput ? (refs.titleInput.value || '') : '',
      desc: refs.descInput ? (refs.descInput.value || '') : '',
      goalDesc: refs.goalDesc ? (refs.goalDesc.value || '') : '',
      goalPitfalls: refs.goalPitfalls ? (refs.goalPitfalls.value || '') : '',
      goalCat: refs.goalCat ? (refs.goalCat.value || '') : '',
      goalDeadline: refs.goalDeadline ? (refs.goalDeadline.value || '') : '',
      milestones: msInputs.map((input) => input.value || ''),
      category: ctx.category || '',
      course: refs.courseSelect ? (refs.courseSelect.value || '') : '',
      dueDate: ctx.dueDate || '',
      dateMode: ctx.dateMode || 'none',
      dateCleared: Boolean(ctx.dateCleared),
      parsedDateMatch: ctx.parsedDateMatch || null,
      ignoredRanges: Array.isArray(ctx.ignoredRanges) ? ctx.ignoredRanges.map((range) => ({ ...range })) : [],
      priority: ctx.priority || 'medium',
      priorityMode: ctx.priorityMode || 'default',
      parsedPriorityMatch: ctx.parsedPriorityMatch || null,
      noteOpen: Boolean(ctx.noteOpen),
      detailsOpen: Boolean(ctx.detailsOpen)
    };
  }

  function restoreComposerAfterFailedSave(ctx, state) {
    if (!ctx || !ctx.refs || !state) return;
    const refs = ctx.refs;
    // If the user has already started another capture, the failed one's details must
    // not be grafted onto it: a fresh title would inherit the old description, goal
    // details and dates.
    const currentTitle = refs.titleInput ? (refs.titleInput.value || '') : '';
    if (currentTitle && currentTitle !== state.title) return;
    if (refs.titleInput) refs.titleInput.value = state.title;
    if (refs.courseSelect) refs.courseSelect.value = state.course || '';
    if (refs.descInput) refs.descInput.value = state.desc;
    if (ctx.kind === 'goal') {
      if (refs.goalDesc) refs.goalDesc.value = state.goalDesc;
      if (refs.goalPitfalls) refs.goalPitfalls.value = state.goalPitfalls;
      if (refs.goalCat) refs.goalCat.value = state.goalCat;
      if (refs.goalDeadline) refs.goalDeadline.value = state.goalDeadline;
      if (refs.milestonesContainer) {
        refs.milestonesContainer.innerHTML = '';
        state.milestones.forEach((text) => {
          if (text.trim()) addMilestoneRow(ctx, text, { animate: false, deferKeyboardReveal: true });
        });
      }
    }
    ctx.category = state.category;
    ctx.dueDate = state.dueDate;
    ctx.dateMode = state.dateMode;
    ctx.dateCleared = state.dateCleared;
    ctx.parsedDateMatch = state.parsedDateMatch;
    ctx.ignoredRanges = state.ignoredRanges.map((range) => ({ ...range }));
    ctx.priority = state.priority;
    ctx.priorityMode = state.priorityMode;
    ctx.parsedPriorityMatch = state.parsedPriorityMatch;
    ctx.noteOpen = state.noteOpen;
    ctx.detailsOpen = state.detailsOpen;

    if (!ctx.isSheet) inlinePersist[ctx.kind].expanded = true;
    syncAllChips(ctx);
    if (ctx.isSheet) captureSheetDraft(ctx);
    else syncInlinePersist(ctx);

    // The row the list briefly showed is gone again, so redraw it.
    renderAfterDataChange(ctx.kind, {});
    focusSafe(refs.titleInput, { preventScroll: true });
  }

  function submitCtx(ctx) {
    if (!ctx || !ctx.refs || !ctx.refs.titleInput) return false;
    if (ctx.isSheet && ctx.draftOwner !== sheetDraftOwner()) return false;
    clearParseTimer(ctx);

    const rawTitle = ctx.refs.titleInput.value || '';
    if (!rawTitle.trim()) return false;

    const payload = computeSubmitPayload(ctx, rawTitle);
    if (!payload) return false;
    const retryId = failedCaptureIds[ctx.kind] || '';

    const composerState = captureComposerState(ctx);
    const storageBefore = typeof window !== 'undefined' && window.MJStorage &&
      typeof window.MJStorage.writeState === 'function' ? window.MJStorage.writeState() : null;

    let created = null;
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.addItem === 'function') {
      created = retryId
        ? window.MJStorage.addItem(payload.collection, payload.item, { id: retryId })
        : window.MJStorage.addItem(payload.collection, payload.item);
    }

    const savedKind = ctx.kind;
    const savedCategory = ctx.category;
    const createdId = created && created.id ? created.id : null;
    const capture = ctx.isSheet ? ctx : inlinePersist[savedKind];
    const onCreated = capture.onCreated;
    if (onCreated && !createdId) {
      if (window.App && typeof window.App.showToast === 'function') {
        window.App.showToast(t('braindump.save_error', 'Could not save. Try again.'), 'error');
      }
      return false;
    }
    capture.onCreated = null;
    if (onCreated) onCreated();

    const storageAfter = typeof window !== 'undefined' && window.MJStorage &&
      typeof window.MJStorage.writeState === 'function' ? window.MJStorage.writeState() : null;
    if (storageBefore && storageAfter && storageAfter.count > storageBefore.count) {
      if (createdId) failedCaptureIds[savedKind] = createdId;
      restoreComposerAfterFailedSave(ctx, composerState);
      return false;
    }

    // Everything below clears the sheet and announces the save, so it waits for the
    // write to land: a refused write used to leave the user with an empty composer and
    // no way back to what they had typed once they started the next item.
    const finishCapture = () => {
      if (createdId && failedCaptureIds[savedKind] === createdId) delete failedCaptureIds[savedKind];
      resetContextAfterSave(ctx);
      announceCapture(ctx, savedKind, savedCategory, createdId, payload);
    };

    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.pendingWrite === 'function') {
      const pending = window.MJStorage.pendingWrite();
      if (pending && typeof pending.then === 'function') {
        pending.then((ok) => {
          if (ok) {
            finishCapture();
            return;
          }
          // The draft stays exactly as typed, and the retry reuses the failed id.
          if (createdId) failedCaptureIds[savedKind] = createdId;
          if (ctx.isSheet && ctx.refs && ctx.refs.titleInput) {
            captureSheetDraft(ctx);
            failedDrafts[savedKind] = sheetDrafts[savedKind];
            persistSheetDrafts();
          }
        }, () => {});
        return true;
      }
    }

    finishCapture();
    return true;
  }

  function announceCapture(ctx, savedKind, savedCategory, createdId, payload) {
    if (!ctx.isSheet) {
      inlinePersist[savedKind].expanded = true;
      inlinePersist[savedKind].category = savedCategory;
      inlinePersist[savedKind].shouldRestoreFocus = true;
    }

    renderAfterDataChange(savedKind, { addedId: createdId });

    if (ctx.isSheet) {
      focusSafe(ctx.refs.titleInput, { preventScroll: true });
    } else {
      const currentInline = inlineInstances[savedKind];
      if (currentInline && currentInline.refs && currentInline.refs.titleInput) {
        if (inlinePersist[savedKind].shouldRestoreFocus) {
          inlinePersist[savedKind].shouldRestoreFocus = false;
          focusSafe(currentInline.refs.titleInput, { preventScroll: true });
        }
      } else {
        inlinePersist[savedKind].shouldRestoreFocus = false;
        focusSafe(ctx.refs.titleInput, { preventScroll: true });
      }
    }

    if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
      const toastMsg = savedKind === 'goal'
        ? t('quick_capture.goal_added', 'Goal added')
        : t('quick_capture.task_added', 'Task added');
      window.App.showToast(toastMsg, 'success', {
        source: ctx.isSheet ? 'quick-capture-sheet-save' : undefined,
        actionLabel: t('common.undo', 'Undo'),
        onAction: () => {
          if (createdId && window.MJStorage && typeof window.MJStorage.deleteItem === 'function') {
            window.MJStorage.deleteItem(payload.collection, createdId);
          }
          renderAfterDataChange(savedKind, { removedId: createdId });
          if (window.App && typeof window.App.showToast === 'function') {
            window.App.showToast(t('quick_capture.undone', 'Undone'), 'info');
          }
        }
      });
      if (ctx.isSheet) watchSheetUndoPlacement(ctx);
    }
  }

  function watchSheetUndoPlacement(ctx) {
    if (stopSheetUndoPlacement) stopSheetUndoPlacement();
    if (typeof window.MutationObserver !== 'function' || typeof window.ResizeObserver !== 'function' ||
        sheetCtx !== ctx || !isSheetOpen || !sheetEl) return;
    const stack = document.getElementById('toast-container');
    const header = document.getElementById('mobile-header');
    if (!stack || !header) return;
    const sheet = sheetEl;
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const clear = () => {
      stack.classList.remove('qc-undo-above-sheet');
      stack.style.removeProperty('--qc-undo-top');
    };
    const overlaps = (a, b) => b.width > 0 && b.height > 0 &&
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const place = () => {
      clear();
      if (sheetCtx !== ctx || !sheet.classList.contains('active') ||
          !stack.querySelector('[data-qc-sheet-save]')) {
        stop();
        return;
      }
      if (window.innerWidth > 768 || !root.classList.contains('kb-open') ||
          !Array.prototype.every.call(stack.children, toast => toast.hasAttribute('data-qc-sheet-save'))) return;
      const normal = stack.getBoundingClientRect();
      const height = stack.offsetHeight;
      if (!height || !Array.prototype.some.call(
        sheet.querySelectorAll('.qc-sheet-close, .qc-title-input, .qc-add-btn'),
        control => overlaps(normal, control.getBoundingClientRect())
      )) return;
      const safeInset = Math.max(0, parseFloat(window.getComputedStyle(header).paddingTop) || 0);
      const viewportTop = viewport ? Math.max(0, viewport.offsetTop || 0) : 0;
      const top = Math.floor(sheet.getBoundingClientRect().top - 8 - height);
      if (top < viewportTop + safeInset + 8) return;
      stack.style.setProperty('--qc-undo-top', top + 'px');
      stack.classList.add('qc-undo-above-sheet');
    };
    let frame = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        place();
      });
    };
    const mutations = new window.MutationObserver(schedule);
    const resize = new window.ResizeObserver(schedule);
    function stop() {
      mutations.disconnect();
      resize.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      if (viewport) {
        viewport.removeEventListener('resize', schedule);
        viewport.removeEventListener('scroll', schedule);
      }
      clear();
      if (stopSheetUndoPlacement === stop) stopSheetUndoPlacement = null;
    }
    stopSheetUndoPlacement = stop;
    mutations.observe(stack, { childList: true });
    mutations.observe(root, { attributes: true, attributeFilter: ['class', 'style'] });
    mutations.observe(sheet, { attributes: true, attributeFilter: ['class'] });
    resize.observe(sheet);
    resize.observe(stack);
    window.addEventListener('resize', schedule);
    if (viewport) {
      viewport.addEventListener('resize', schedule);
      viewport.addEventListener('scroll', schedule);
    }
    place();
  }

  function renderCategoryPills(ctx) {
    const pillsHost = ctx.refs.categoryPills;
    if (!pillsHost || typeof document === 'undefined') return;
    pillsHost.innerHTML = '';

    const categories = getExistingTaskCategories();
    const activeLower = (ctx.category || '').trim().toLowerCase();

    categories.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qc-category-pill';
      // Follow a written label's direction; leave number-only and neutral labels in the picker direction.
      if (/[\p{L}\u061c\u200e\u200f]/u.test(cat)) btn.setAttribute('dir', 'auto');
      if (activeLower && cat.toLowerCase() === activeLower) {
        btn.classList.add('is-active');
      }
      btn.setAttribute('data-category', cat);
      btn.textContent = cat;
      pillsHost.appendChild(btn);
    });
  }

  function syncPopoverLabel(ctx) {
    if (!ctx || !ctx.refs || !ctx.refs.popover || !ctx.openPopoverKind) return;
    const popover = ctx.refs.popover;
    if (typeof popover.setAttribute !== 'function') return;
    const label = ctx.openPopoverKind === 'category'
      ? t('quick_capture.category', 'Category')
      : ctx.kind === 'goal'
        ? t('goals.deadline', 'Target Deadline')
        : t('quick_capture.due', 'Due date');
    popover.setAttribute('aria-label', label);
  }

  function revealInSharedOptions(ctx, target, keepVisible, allowKeyboard) {
    if (!ctx.isSheet || !target || typeof window === 'undefined' ||
        typeof window.getComputedStyle !== 'function' ||
        (!allowKeyboard && document.documentElement.classList.contains('kb-open'))) return;
    const popover = ctx.refs.popover;
    const options = popover.parentElement;
    if (!options || !options.classList.contains('qc-sheet-options') || !options.contains(target) ||
        !options.clientHeight || options.scrollHeight <= options.clientHeight ||
        window.getComputedStyle(options).overflowY !== 'auto') return;
    const top = options.getBoundingClientRect().top + options.clientTop;
    const bottom = top + options.clientHeight;
    const bounds = target.getBoundingClientRect();
    if (!bounds.height) return;
    let shift = 0;
    if (bounds.top < top || bounds.height > options.clientHeight) {
      shift = Math.floor(bounds.top - top);
    } else if (bounds.bottom > bottom) {
      shift = Math.ceil(bounds.bottom - bottom);
    }
    // Keep the Details disclosure visible on especially short sheets.
    if (shift > 0 && keepVisible) {
      shift = Math.min(shift, Math.max(0, Math.floor(keepVisible.getBoundingClientRect().top - top)));
    }
    if (shift) options.scrollTop += shift;
  }

  function revealSheetWritingField(sheet, input) {
    if (!sheet || !input || document.activeElement !== input || !sheet.contains(input)) return;
    for (let scroller = input.parentElement; scroller && scroller !== sheet; scroller = scroller.parentElement) {
      if (!scroller.clientHeight || scroller.scrollHeight <= scroller.clientHeight) continue;
      const overflowY = window.getComputedStyle(scroller).overflowY;
      if (overflowY !== 'auto' && overflowY !== 'scroll') continue;
      const rect = input.getBoundingClientRect();
      const top = scroller.getBoundingClientRect().top + scroller.clientTop;
      const bottom = top + scroller.clientHeight;
      if (rect.height > scroller.clientHeight || rect.top < top) {
        scroller.scrollTop += Math.floor(rect.top - top);
      } else if (rect.bottom > bottom) {
        scroller.scrollTop += Math.ceil(rect.bottom - bottom);
      }
    }
  }

  function revealQuickNoteTail(field, options, startHeight) {
    const value = field.value;
    if (!value.includes('\n') || field.selectionStart !== value.length || field.selectionEnd !== value.length ||
        window.getComputedStyle(options).overflowY !== 'auto') return;
    const box = field.getBoundingClientRect();
    const style = window.getComputedStyle(field);
    const lineHeight = parseFloat(style.lineHeight);
    if (!(lineHeight > 0) || !options.clientHeight) return;
    const padTop = parseFloat(style.paddingTop) || 0;
    const padBottom = parseFloat(style.paddingBottom) || 0;
    const lineEnd = field.scrollHeight > field.clientHeight + 1
      ? field.scrollHeight - padBottom
      : padTop + value.split('\n').length * lineHeight;
    const textBottom = box.top + field.clientTop + lineEnd - field.scrollTop;
    // Only scroll the outer options if the end is already inside the writer's own viewport.
    if (textBottom > box.top + field.clientTop + field.clientHeight + 1 || textBottom <= box.top) return;
    const optionsTop = options.getBoundingClientRect().top + options.clientTop;
    if (textBottom > optionsTop + startHeight + 1) return;
    const optionsBottom = optionsTop + options.clientHeight;
    const shift = Math.min(Math.ceil(textBottom - optionsBottom), options.scrollHeight - options.clientHeight - options.scrollTop);
    if (shift > 0) options.scrollTop += shift;
  }

  function revealWritingFieldAfterKeyboard(ctx, sheet, field) {
    if (stopPendingWritingFieldReveal) stopPendingWritingFieldReveal();
    const isTaskNote = ctx.kind === 'task' && ctx.refs.descInput === field;
    if (!ctx.isSheet || (!isTaskNote && ctx.kind !== 'goal') || typeof MutationObserver !== 'function') return;
    const root = document.documentElement;
    const options = field.closest('.qc-sheet-options');
    const keyboardOpen = () => root.classList.contains('kb-open');
    const isCurrent = () => isOpen() && sheetCtx === ctx && sheet === sheetEl &&
      document.activeElement === field && options && sheet.contains(options) && options.contains(field) &&
      field.getClientRects().length && options.getClientRects().length;
    if (keyboardOpen() || !isCurrent()) return;

    const startY = options.scrollTop;
    const startHeight = options.clientHeight;
    const observer = new MutationObserver(schedule);
    const expiry = setTimeout(stop, 1500);
    let timer;
    let stopped = false;

    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(expiry);
      clearTimeout(timer);
      observer.disconnect();
      field.removeEventListener('blur', stop);
      if (isTaskNote) field.removeEventListener('compositionstart', stop);
      sheet.removeEventListener('touchmove', stop, true);
      sheet.removeEventListener('wheel', stop, true);
      options.removeEventListener('scroll', onScroll);
      if (stopPendingWritingFieldReveal === stop) stopPendingWritingFieldReveal = null;
    }

    function onScroll() {
      if (options.scrollTop !== startY) stop();
    }

    function schedule() {
      if (stopped) return;
      clearTimeout(timer);
      if (!isCurrent()) return stop();
      if (!keyboardOpen()) return;
      const noteText = isTaskNote ? field.value : '';
      const noteSelection = isTaskNote ? [field.selectionStart, field.selectionEnd] : [];
      timer = setTimeout(() => {
        if (!isCurrent() || !keyboardOpen() || options.scrollTop !== startY) return stop();
        stop();
        if (isTaskNote) {
          if (field.value === noteText && field.selectionStart === noteSelection[0] &&
              field.selectionEnd === noteSelection[1] && options.clientHeight < startHeight) {
            revealQuickNoteTail(field, options, startHeight);
          }
        } else {
          // This helper scrolls only overflow ancestors inside the sheet.
          revealSheetWritingField(sheet, field);
        }
      }, 100);
    }

    stopPendingWritingFieldReveal = stop;
    field.addEventListener('blur', stop);
    if (isTaskNote) field.addEventListener('compositionstart', stop);
    sheet.addEventListener('touchmove', stop, { capture: true, passive: true });
    sheet.addEventListener('wheel', stop, { capture: true, passive: true });
    options.addEventListener('scroll', onScroll);
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-native-kb-inset'] });
    observer.observe(sheet, { childList: true, subtree: true });
    schedule();
  }

  function bindMilestoneKeyboardReveal(ctx, input) {
    if (!ctx.isSheet || ctx.kind !== 'goal') return;
    input.addEventListener('focus', () => revealWritingFieldAfterKeyboard(ctx, sheetEl, input));
  }

  function stopSheetPopoverReveal(ctx) {
    if (ctx.sheetPopoverObserver) {
      ctx.sheetPopoverObserver.disconnect();
      ctx.sheetPopoverObserver = null;
    }
    ctx.refs.popover.classList.remove('qc-sheet-options-popover-open');
  }

  function watchSheetPopoverReveal(ctx, kind, target) {
    const popover = ctx.refs.popover;
    const options = popover.parentElement;
    popover.classList.add('qc-sheet-options-popover-open');
    let revealedDue = false;
    const reveal = () => {
      if (sheetCtx !== ctx || ctx.openPopoverKind !== kind ||
          !document.documentElement.classList.contains('kb-open')) return;
      if (kind === 'category') {
        if (document.activeElement !== target) return;
      } else {
        if (revealedDue || ctx.refs.popoverDuePane.contains(document.activeElement) ||
            typeof target.getClientRects !== 'function' || !target.getClientRects().length) return;
        revealedDue = true;
      }
      revealInSharedOptions(ctx, target, null, true);
    };
    if (options && typeof window.ResizeObserver === 'function') {
      ctx.sheetPopoverObserver = new window.ResizeObserver(reveal);
      ctx.sheetPopoverObserver.observe(options);
    }
    reveal();
  }

  function openPopover(ctx, popKind) {
    if (!ctx || !ctx.refs || !ctx.refs.popover) return;
    if (ctx.openPopoverKind === popKind) {
      closePopover(ctx, false);
      return;
    }

    if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.isOpen === 'function' && window.ThemedSelect.isOpen()) {
      window.ThemedSelect.close({ restoreFocus: false });
    }

    if (ctx.isSheet && ctx.openPopoverKind) stopSheetPopoverReveal(ctx);

    const popover = ctx.refs.popover;
    const duePane = ctx.refs.popoverDuePane;
    const catPane = ctx.refs.popoverCatPane;

    ctx.openPopoverKind = popKind;
    syncPopoverLabel(ctx);
    const raisesInline = (ctx.kind === 'goal' && popKind === 'due') ||
      (ctx.kind === 'task' && (popKind === 'due' || popKind === 'category'));
    if (!ctx.isSheet && raisesInline && ctx.rootEl && ctx.rootEl.classList) {
      ctx.rootEl.classList.add('is-inline-popover-open');
    }
    popover.hidden = false;
    if (popover.style) popover.style.display = '';
    if (popover.classList) popover.classList.add('active');

    if (duePane) {
      const showDue = popKind === 'due';
      duePane.hidden = !showDue;
      if (duePane.style) duePane.style.display = showDue ? '' : 'none';
    }
    if (catPane) {
      const showCat = popKind === 'category';
      catPane.hidden = !showCat;
      if (catPane.style) catPane.style.display = showCat ? '' : 'none';
    }

    if (ctx.refs.dueChipBtn && typeof ctx.refs.dueChipBtn.setAttribute === 'function') {
      ctx.refs.dueChipBtn.setAttribute('aria-expanded', popKind === 'due' ? 'true' : 'false');
    }
    if (ctx.refs.catChipBtn && typeof ctx.refs.catChipBtn.setAttribute === 'function') {
      ctx.refs.catChipBtn.setAttribute('aria-expanded', popKind === 'category' ? 'true' : 'false');
    }

    if (popKind === 'due') {
      if (ctx.refs.popoverDateInput) {
        ctx.refs.popoverDateInput.value = ctx.dueDate || '';
      }
      const todayBtn = duePane && duePane.querySelector('[data-due-preset="today"]');
      revealInSharedOptions(ctx, todayBtn);
      if (ctx.isSheet && todayBtn) watchSheetPopoverReveal(ctx, 'due', todayBtn);
    } else if (popKind === 'category') {
      renderCategoryPills(ctx);
      if (ctx.refs.popoverCatInput) {
        ctx.refs.popoverCatInput.value = ctx.category || '';
        focusSafe(ctx.refs.popoverCatInput, { preventScroll: true });
        revealInSharedOptions(ctx, ctx.refs.popoverCatInput);
        if (ctx.isSheet && ctx.kind === 'task') watchSheetPopoverReveal(ctx, 'category', ctx.refs.popoverCatInput);
      }
    }
  }

  function closePopover(ctx, restoreFocusToTrigger) {
    if (!ctx || !ctx.refs || !ctx.refs.popover) return;
    const prevKind = ctx.openPopoverKind;
    ctx.openPopoverKind = null;
    if (ctx.isSheet && prevKind) stopSheetPopoverReveal(ctx);
    if (!ctx.isSheet && ctx.rootEl && ctx.rootEl.classList) {
      ctx.rootEl.classList.remove('is-inline-popover-open');
    }

    const popover = ctx.refs.popover;
    popover.hidden = true;
    if (popover.style) popover.style.display = 'none';
    if (popover.classList) popover.classList.remove('active');

    if (ctx.refs.popoverDuePane) {
      ctx.refs.popoverDuePane.hidden = true;
      if (ctx.refs.popoverDuePane.style) ctx.refs.popoverDuePane.style.display = 'none';
    }
    if (ctx.refs.popoverCatPane) {
      ctx.refs.popoverCatPane.hidden = true;
      if (ctx.refs.popoverCatPane.style) ctx.refs.popoverCatPane.style.display = 'none';
    }

    if (ctx.refs.dueChipBtn && typeof ctx.refs.dueChipBtn.setAttribute === 'function') {
      ctx.refs.dueChipBtn.setAttribute('aria-expanded', 'false');
    }
    if (ctx.refs.catChipBtn && typeof ctx.refs.catChipBtn.setAttribute === 'function') {
      ctx.refs.catChipBtn.setAttribute('aria-expanded', 'false');
    }

    if (restoreFocusToTrigger) {
      if (prevKind === 'due' && ctx.refs.dueChipBtn) {
        revealInSharedOptions(ctx, ctx.refs.dueChipBtn);
        focusSafe(ctx.refs.dueChipBtn, { preventScroll: true });
      } else if (prevKind === 'category' && ctx.refs.catChipBtn) {
        revealInSharedOptions(ctx, ctx.refs.catChipBtn);
        focusSafe(ctx.refs.catChipBtn, { preventScroll: true });
      }
    }
  }

  function setMilestoneRemoveName(button, index) {
    const i18n = window.I18n;
    const number = i18n && typeof i18n.formatNumber === 'function'
      ? i18n.formatNumber(index) : String(index);
    const label = t('quick_capture.remove_milestone_numbered', 'Remove milestone {number}', { number });
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
  }

  function syncMilestoneRemoveNames(ctx) {
    const milestones = ctx && ctx.refs && ctx.refs.milestonesContainer;
    if (!milestones) return;
    const buttons = milestones.querySelectorAll('.remove-ms-btn');
    for (let i = 0; i < buttons.length; i++) setMilestoneRemoveName(buttons[i], i + 1);
  }

  function addMilestoneRow(ctx, initialText, options) {
    const msContainer = ctx && ctx.refs ? ctx.refs.milestonesContainer : null;
    if (!msContainer || typeof document === 'undefined') return null;

    const opts = options && typeof options === 'object' ? options : {};
    const shouldAnimate = opts.animate !== false;
    const id = generateId();
    const row = document.createElement('div');
    row.className = 'qc-milestone-row' + (shouldAnimate ? ' item-new-appear' : '');
    if (row.style) {
      row.style.display = 'flex';
      row.style.gap = '0.5rem';
      row.style.marginBottom = '0.5rem';
    }

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'input milestone-input';
    inp.setAttribute('dir', 'auto');
    inp.setAttribute('data-id', id);
    const label = t('goals.milestone_placeholder', 'Milestone');
    inp.setAttribute('placeholder', label);
    inp.setAttribute('aria-label', label);
    inp.value = initialText || '';
    if (inp.style) inp.style.flex = '1';

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'btn btn-icon remove-ms-btn';
    setMilestoneRemoveName(rmBtn, msContainer.children.length + 1);
    rmBtn.innerHTML = '<i data-lucide="x" aria-hidden="true"></i>';

    row.appendChild(inp);
    row.appendChild(rmBtn);
    msContainer.appendChild(row);
    createIconsSafe(row);
    if (!opts.deferKeyboardReveal) bindMilestoneKeyboardReveal(ctx, inp);
    return inp;
  }

  function handleAiGoalPlanClick(ctx) {
    if (!ctx || !ctx.refs) return;
    if (ctx.isSheet && typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const plannerModal = document.getElementById('modal-ai-goal-planner');
      if (plannerModal && plannerModal.style) {
        plannerModal.style.zIndex = '1150';
      }
      const previewModal = document.getElementById('modal-ai-writing-preview');
      if (previewModal && previewModal.style) {
        previewModal.style.zIndex = '1160';
      }
    }

    const getValues = () => {
      const refs = ctx.refs;
      const rawTitle = refs.titleInput ? refs.titleInput.value : '';
      let parsedTitle = rawTitle.trim();
      if (parsedTitle && typeof window !== 'undefined' && window.QuickParse && typeof window.QuickParse.parse === 'function') {
        const parsed = window.QuickParse.parse(rawTitle, {
          now: new Date(),
          kind: 'goal',
          ignore: getActiveIgnoredRanges(ctx, rawTitle)
        });
        if (parsed && parsed.title && parsed.title.trim()) {
          parsedTitle = parsed.title.trim();
        }
      }
      const msInputs = refs.milestonesContainer && typeof refs.milestonesContainer.querySelectorAll === 'function'
        ? Array.from(refs.milestonesContainer.querySelectorAll('.milestone-input'))
        : [];
      const milestones = msInputs.map((el) => (el.value || '').trim()).filter(Boolean);

      return {
        title: parsedTitle,
        description: refs.goalDesc ? refs.goalDesc.value.trim() : '',
        pitfalls: refs.goalPitfalls ? refs.goalPitfalls.value.trim() : '',
        category: refs.goalCat ? refs.goalCat.value.trim() : '',
        deadline: (refs.goalDeadline && refs.goalDeadline.value) ? refs.goalDeadline.value : (ctx.dueDate || ''),
        milestones
      };
    };

    const isCurrentSheet = () => isOpen() && sheetCtx === ctx && ctx.draftOwner === sheetDraftOwner();
    const focusTitle = () => {
      const title = ctx.refs.titleInput;
      if (!isNodeInDocument(title) || (ctx.isSheet && !isCurrentSheet())) return;
      focusSafe(title, { preventScroll: ctx.isSheet });
    };
    const applyPlan = (planUpdate) => {
      if (ctx.isSheet && !isCurrentSheet()) return;
      const refs = ctx.refs;
      if (refs.titleInput && planUpdate && planUpdate.title) {
        refs.titleInput.value = planUpdate.title;
        syncAddButton(ctx);
      }
      if (refs.goalPitfalls && planUpdate && planUpdate.pitfalls) {
        refs.goalPitfalls.value = planUpdate.pitfalls;
      }
      if (refs.milestonesContainer && planUpdate && Array.isArray(planUpdate.milestones)) {
        refs.milestonesContainer.innerHTML = '';
        planUpdate.milestones.forEach((msTitle) => {
          addMilestoneRow(ctx, msTitle);
        });
      }
      syncInlinePersist(ctx);
    };

    if (typeof window !== 'undefined' && window.Goals && typeof window.Goals.launchGoalPlanner === 'function') {
      const plannerContext = { getValues, applyPlan, focusTitle };
      if (ctx.isSheet) {
        // The sheet keeps the same context after a save, so being the open sheet is not
        // enough: a plan requested for the previous goal must not land on the next one.
        const serialAtRequest = ctx.captureSerial || 0;
        plannerContext.isCurrentGoalForm = () => isCurrentSheet() && (ctx.captureSerial || 0) === serialAtRequest;
      }
      window.Goals.launchGoalPlanner(plannerContext);
      return;
    }

    const vals = getValues();
    if (!vals.title) {
      focusTitle();
      if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
        window.App.showToast(t('goals.enter_title_first', 'Please enter a goal title first.'), 'warning');
      }
      return;
    }
    if (typeof window !== 'undefined' && window.AIProvider && typeof window.AIProvider.planGoal === 'function') {
      if (window.App && typeof window.App.showToast === 'function') {
        window.App.showToast(t('goals.generating_plan', 'Generating action plan for your goal...'), 'info');
      }
      window.AIProvider.planGoal(vals.title, {
        description: vals.description,
        category: vals.category,
        deadline: vals.deadline
      }).catch(() => {});
    }
  }

  function buildPopoverHtml(kind, prefix) {
    const duePaneHtml = `
      <div class="qc-popover-due" hidden>
        <button type="button" class="qc-popover-option" data-due-preset="today">${escapeHtml(t('quick_capture.today', 'Today'))}</button>
        <button type="button" class="qc-popover-option" data-due-preset="tomorrow">${escapeHtml(t('quick_capture.tomorrow', 'Tomorrow'))}</button>
        <button type="button" class="qc-popover-option" data-due-preset="next_week">${escapeHtml(t('quick_capture.next_week', 'Next week'))}</button>
        <label class="qc-popover-date-row">
          <span class="qc-popover-date-label">${escapeHtml(t('quick_capture.pick_date', 'Pick a date'))}</span>
          <input type="date" class="input qc-date-input" aria-label="${escapeHtml(t('quick_capture.pick_date', 'Pick a date'))}" />
        </label>
        <button type="button" class="qc-popover-option qc-popover-clear" data-due-preset="clear">${escapeHtml(t('quick_capture.clear', 'Clear'))}</button>
      </div>
    `;

    const catPaneHtml = kind === 'task' ? `
      <div class="qc-popover-category" hidden>
        <div class="qc-category-pills"></div>
        <div class="qc-category-input-row">
          <input type="text" class="input qc-category-input" dir="auto" placeholder="${escapeHtml(t('quick_capture.new_category', 'New category'))}" aria-label="${escapeHtml(t('quick_capture.new_category', 'New category'))}" />
          <button type="button" class="btn btn-secondary btn-sm qc-category-clear-btn">${escapeHtml(t('quick_capture.clear', 'Clear'))}</button>
        </div>
      </div>
    ` : '';

    return `<div id="${prefix}-picker" class="qc-popover" role="dialog" hidden>${duePaneHtml}${catPaneHtml}</div>`;
  }

  function buildChipsHtml(kind, prefix) {
    if (kind === 'goal') {
      const detailsId = `${prefix}-details-panel`;
      return `
        <div class="qc-chips-row">
          <span class="qc-chip-group qc-due-group">
            <button type="button" class="qc-chip qc-chip-due" aria-haspopup="dialog" aria-expanded="false" aria-controls="${prefix}-picker">
              <i data-lucide="calendar" aria-hidden="true"></i>
              <span class="qc-chip-label">${escapeHtml(t('goals.deadline', 'Target Deadline'))}</span>
            </button>
            <button type="button" class="qc-chip-remove qc-due-remove" hidden aria-label="${escapeHtml(t('quick_capture.remove_match', 'Keep as text'))}">x</button>
          </span>
          <button type="button" class="qc-chip qc-details-toggle" aria-expanded="false" aria-controls="${detailsId}">
            <i data-lucide="sliders-horizontal" aria-hidden="true"></i>
            <span class="qc-chip-label">${escapeHtml(t('quick_capture.add_details', 'Add details'))}</span>
          </button>
        </div>
      `;
    }

    const selectId = `${prefix}-priority`;
    const courseOptions = (typeof window !== 'undefined' && window.Courses && typeof window.Courses.getCourses === 'function')
      ? (window.Courses.getCourses() || [])
      : [];
    // No courses yet means no course chip: a picker with one option is noise.
    const courseGroupHtml = courseOptions.length ? `
        <span class="qc-chip-group qc-course-group">
          <select class="qc-course-select" style="width: auto;" aria-label="${escapeHtml(t('courses.select_course', 'Course'))}">
            <option value="">${escapeHtml(t('courses.no_course', 'No course'))}</option>
            ${courseOptions.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </span>` : '';
    return `
      <div class="qc-chips-row">
        <span class="qc-chip-group qc-due-group">
          <button type="button" class="qc-chip qc-chip-due" aria-haspopup="dialog" aria-expanded="false" aria-controls="${prefix}-picker">
            <i data-lucide="calendar" aria-hidden="true"></i>
            <span class="qc-chip-label">${escapeHtml(t('quick_capture.due', 'Due date'))}</span>
          </button>
          <button type="button" class="qc-chip-remove qc-due-remove" hidden aria-label="${escapeHtml(t('quick_capture.keep_date_as_text', 'Keep date phrase as text'))}">x</button>
        </span>
        <span class="qc-chip-group qc-priority-group">
          <select id="${selectId}" class="qc-priority-select" style="width: auto;" aria-label="${escapeHtml(t('quick_capture.priority', 'Priority'))}">
            <option value="low">${escapeHtml(t('tasks.priority_low', 'Low Priority'))}</option>
            <option value="medium" selected>${escapeHtml(t('tasks.priority_medium', 'Medium Priority'))}</option>
            <option value="high">${escapeHtml(t('tasks.priority_high', 'High Priority'))}</option>
          </select>
          <button type="button" class="qc-chip qc-chip-priority qc-priority-fallback" aria-label="${escapeHtml(t('quick_capture.priority', 'Priority'))}">
            <i data-lucide="flag" aria-hidden="true"></i>
            <span class="qc-chip-label">${escapeHtml(t('quick_capture.priority', 'Priority'))}</span>
          </button>
          <button type="button" class="qc-chip-remove qc-priority-remove" hidden aria-label="${escapeHtml(t('quick_capture.keep_priority_as_text', 'Keep priority marker as text'))}">x</button>
        </span>
        <span class="qc-chip-group qc-category-group">
          <button type="button" class="qc-chip qc-chip-category" aria-haspopup="dialog" aria-expanded="false" aria-controls="${prefix}-picker">
            <i data-lucide="tag" aria-hidden="true"></i>
            <span class="qc-chip-label">${escapeHtml(t('quick_capture.category', 'Category'))}</span>
          </button>
          <button type="button" class="qc-chip-remove qc-category-remove" hidden aria-label="${escapeHtml(t('quick_capture.clear_category', 'Clear category'))}">x</button>
        </span>
        <button type="button" class="qc-chip qc-chip-note" aria-expanded="false" aria-controls="${prefix}-desc-panel">
          <i data-lucide="file-text" aria-hidden="true"></i>
          <span class="qc-chip-label">${escapeHtml(t('quick_capture.note', 'Note'))}</span>
        </button>
        ${courseGroupHtml}
      </div>
    `;
  }

  function buildGoalDetailsHtml(prefix) {
    const panelId = `${prefix}-details-panel`;
    const descId = `${prefix}-goal-desc`;
    const pitfallsId = `${prefix}-goal-pitfalls`;
    const catId = `${prefix}-goal-cat`;
    const msId = `${prefix}-goal-milestones`;

    return `
      <div id="${panelId}" class="qc-details-panel" hidden>
        <textarea id="${descId}" class="textarea qc-goal-desc" rows="2" dir="auto" placeholder="${escapeHtml(t('goals.description_placeholder', 'Description'))}" aria-label="${escapeHtml(t('goals.description_placeholder', 'Description'))}"></textarea>
        <div class="qc-goal-field">
          <label for="${pitfallsId}" class="qc-field-label">${escapeHtml(t('quick_capture.pitfalls_optional', 'What might get in the way? (optional)'))}</label>
          <textarea id="${pitfallsId}" class="textarea qc-goal-pitfalls" rows="2" dir="auto" placeholder="${escapeHtml(t('goals.pitfalls_placeholder', 'List the traps, distractions, and anti-goals you need to avoid to make this successful.'))}"></textarea>
        </div>
        <div class="qc-goal-meta-row">
          <input type="text" id="${catId}" class="input qc-goal-cat" dir="auto" placeholder="${escapeHtml(t('goals.category_placeholder', 'Category'))}" aria-label="${escapeHtml(t('goals.category_placeholder', 'Category'))}" />
        </div>
        <div class="qc-milestones-block">
          <div class="qc-milestones-header">
            <span>${escapeHtml(t('goals.milestones', 'Milestones'))}</span>
            <button type="button" class="btn btn-secondary btn-sm qc-ai-goal-plan-btn">
              <i data-lucide="sparkles" aria-hidden="true"></i>
              <span>${escapeHtml(t('goals.ai_action_planner', 'AI Action Planner'))}</span>
            </button>
          </div>
          <div id="${msId}" class="qc-milestones-container"></div>
          <button type="button" class="btn btn-secondary btn-sm qc-add-milestone-btn">${escapeHtml(t('goals.add_milestone', 'Add Milestone'))}</button>
        </div>
      </div>
    `;
  }

  function buildTaskDescHtml(prefix) {
    return `
      <div id="${prefix}-desc-panel" class="qc-desc-wrap" hidden>
        <textarea id="${prefix}-desc" class="textarea qc-desc-textarea" rows="3" dir="auto" placeholder="${escapeHtml(t('tasks.description_placeholder', 'Description'))}" aria-label="${escapeHtml(t('tasks.description_placeholder', 'Description'))}"></textarea>
      </div>
    `;
  }

  function collectRefs(rootEl, ctx) {
    const q = (sel) => (rootEl && typeof rootEl.querySelector === 'function' ? rootEl.querySelector(sel) : null);
    ctx.rootEl = rootEl;
    ctx.refs = {
      titleInput: q('.qc-title-input'),
      addBtn: q('.qc-add-btn'),
      dueChipBtn: q('.qc-chip-due'),
      dueRemoveBtn: q('.qc-due-remove'),
      prioritySelect: q('.qc-priority-select'),
      courseSelect: q('.qc-course-select'),
      priorityFallbackBtn: q('.qc-priority-fallback'),
      priorityChipBtn: q('.qc-priority-fallback'),
      priorityRemoveBtn: q('.qc-priority-remove'),
      catChipBtn: q('.qc-chip-category'),
      catRemoveBtn: q('.qc-category-remove'),
      noteChipBtn: q('.qc-chip-note'),
      descWrap: q('.qc-desc-wrap'),
      descInput: q('.qc-desc-textarea'),
      detailsToggleBtn: q('.qc-details-toggle'),
      detailsPanel: q('.qc-details-panel'),
      goalDesc: q('.qc-goal-desc'),
      goalPitfalls: q('.qc-goal-pitfalls'),
      goalCat: q('.qc-goal-cat'),
      goalDeadline: q('.qc-goal-deadline'),
      milestonesContainer: q('.qc-milestones-container'),
      popover: q('.qc-popover'),
      popoverDuePane: q('.qc-popover-due'),
      popoverCatPane: q('.qc-popover-category'),
      popoverDateInput: q('.qc-date-input'),
      categoryPills: q('.qc-category-pills'),
      popoverCatInput: q('.qc-category-input')
    };
  }

  function bindContextEvents(rootEl, ctx) {
    if (!rootEl || !ctx) return;
    const refs = ctx.refs;

    if (!ctx.isSheet) {
      const onInlinePopoverEscape = (e) => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.key !== 'Escape') return;
        const kind = ctx.openPopoverKind;
        if (kind !== 'due' && kind !== 'category') return;
        const opener = kind === 'due' ? refs.dueChipBtn : refs.catChipBtn;
        if (e.currentTarget !== opener && e.currentTarget !== refs.popover) return;
        e.preventDefault();
        e.stopPropagation();
        closePopover(ctx, true);
      };
      if (refs.dueChipBtn) refs.dueChipBtn.addEventListener('keydown', onInlinePopoverEscape);
      if (refs.catChipBtn) refs.catChipBtn.addEventListener('keydown', onInlinePopoverEscape);
      if (refs.popover) refs.popover.addEventListener('keydown', onInlinePopoverEscape);
    }

    if (refs.titleInput) {
      refs.titleInput.addEventListener('input', () => {
        if (ctx.isSheet) {
          if (!(refs.titleInput.value || '').trim()) sheetDrafts[ctx.kind] = null;
        } else {
          syncInlinePersist(ctx);
        }
        syncAddButton(ctx);
        scheduleLiveParse(ctx);
      });

      refs.titleInput.addEventListener('keydown', (e) => {
        if (!e || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          if (typeof e.preventDefault === 'function') e.preventDefault();
          submitCtx(ctx);
          return;
        }
        if (!ctx.isSheet && e.key === 'Escape') {
          if (ctx.openPopoverKind) {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            if (typeof e.stopPropagation === 'function') e.stopPropagation();
            closePopover(ctx, true);
            return;
          }
          if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.isOpen === 'function' && window.ThemedSelect.isOpen()) {
            return;
          }
          if (typeof e.preventDefault === 'function') e.preventDefault();
          const emptyTask = ctx.kind === 'task' && !refs.titleInput.value && !(refs.descInput && refs.descInput.value);
          collapseInline(ctx, true);
          if (emptyTask) {
            const add = document.getElementById('add-task-btn');
            if (add && add.focus) add.focus();
          }
        }
      });

      if (!ctx.isSheet) {
        refs.titleInput.addEventListener('focusin', () => {
          expandInline(ctx);
        });
      }
    }

    if (refs.prioritySelect) {
      refs.prioritySelect.addEventListener('change', () => {
        if (ctx.syncingSelect) return;
        const nextVal = refs.prioritySelect.value || 'medium';
        ctx.priority = nextVal;
        ctx.priorityMode = nextVal === 'medium' ? 'default' : 'manual';
        ctx.parsedPriorityMatch = null;
        syncPriorityChipUI(ctx);
        syncInlinePersist(ctx);
      });
    }

    if (refs.priorityFallbackBtn) {
      refs.priorityFallbackBtn.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        const order = ['medium', 'high', 'low'];
        const curIdx = order.indexOf(ctx.priority || 'medium');
        const nextVal = order[(curIdx + 1) % order.length];
        ctx.priority = nextVal;
        ctx.priorityMode = nextVal === 'medium' ? 'default' : 'manual';
        ctx.parsedPriorityMatch = null;
        syncPriorityChipUI(ctx);
        syncInlinePersist(ctx);
      });
    }

    if (refs.popoverDateInput) {
      refs.popoverDateInput.addEventListener('change', () => {
        const val = refs.popoverDateInput.value || '';
        if (!val) keepCurrentDatePhrasesAsText(ctx);
        ctx.dueDate = val;
        ctx.dateMode = val ? 'manual' : 'none';
        if (ctx.isSheet && ctx.kind === 'task') ctx.dateCleared = !val;
        ctx.parsedDateMatch = null;
        syncDueChipUI(ctx);
        syncInlinePersist(ctx);
        closePopover(ctx, true);
      });
    }

    if (refs.goalDeadline) {
      refs.goalDeadline.addEventListener('change', () => {
        const val = refs.goalDeadline.value || '';
        ctx.dueDate = val;
        ctx.dateMode = val ? 'manual' : 'none';
        ctx.parsedDateMatch = null;
        syncDueChipUI(ctx);
        syncInlinePersist(ctx);
      });
    }

    if (refs.descInput) {
      refs.descInput.addEventListener('input', () => {
        syncNoteUI(ctx);
        syncInlinePersist(ctx);
      });
    }
    if (refs.goalDesc) {
      refs.goalDesc.addEventListener('input', () => syncInlinePersist(ctx));
    }
    if (refs.goalPitfalls) {
      refs.goalPitfalls.addEventListener('input', () => syncInlinePersist(ctx));
    }
    if (ctx.isSheet && ctx.kind === 'goal') {
      [refs.goalDesc, refs.goalPitfalls, refs.goalCat].forEach(field => {
        if (field) field.addEventListener('focus', () => revealWritingFieldAfterKeyboard(ctx, rootEl, field));
      });
    }
    if (refs.goalCat) {
      refs.goalCat.addEventListener('input', () => syncInlinePersist(ctx));
    }
    if (refs.milestonesContainer) {
      refs.milestonesContainer.addEventListener('input', () => syncInlinePersist(ctx));
    }

    if (refs.popoverCatInput) {
      refs.popoverCatInput.addEventListener('input', () => {
        ctx.category = (refs.popoverCatInput.value || '').trim();
        if (!ctx.isSheet) inlinePersist[ctx.kind].category = ctx.category;
        syncCategoryChipUI(ctx);
        syncInlinePersist(ctx);
      });
      refs.popoverCatInput.addEventListener('keydown', (e) => {
        if (!e || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          ctx.category = (refs.popoverCatInput.value || '').trim();
          if (!ctx.isSheet) inlinePersist[ctx.kind].category = ctx.category;
          syncCategoryChipUI(ctx);
          syncInlinePersist(ctx);
          closePopover(ctx, true);
        } else if (e.key === 'Escape') {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          closePopover(ctx, true);
        }
      });
    }

    if (rootEl._qcClickHandler && typeof rootEl.removeEventListener === 'function') {
      rootEl.removeEventListener('click', rootEl._qcClickHandler);
      rootEl._qcClickHandler = null;
    }

    const onRootClick = (e) => {
      const target = e && e.target;
      if (!target || typeof target.closest !== 'function') return;

      if (!ctx.isSheet) {
        expandInline(ctx);
      }

      if (target.closest('.qc-sheet-close')) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        close();
        return;
      }

      if (target.closest('.qc-add-btn')) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        submitCtx(ctx);
        return;
      }

      const dueRemove = target.closest('.qc-due-remove');
      if (dueRemove) {
        const restoreFocus = e.detail === 0 && document.activeElement === dueRemove;
        if (ctx.isSheet && ctx.kind === 'task') ctx.dateCleared = true;
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (ctx.dateMode === 'parsed' && ctx.parsedDateMatch) {
          ctx.ignoredRanges.push({
            start: ctx.parsedDateMatch.start,
            end: ctx.parsedDateMatch.end,
            text: ctx.parsedDateMatch.text
          });
          ctx.dueDate = '';
          ctx.dateMode = 'none';
          ctx.parsedDateMatch = null;
          applyLiveParse(ctx);
        } else {
          ctx.dueDate = '';
          ctx.dateMode = 'none';
          ctx.parsedDateMatch = null;
          syncDueChipUI(ctx);
          syncInlinePersist(ctx);
        }
        if (restoreFocus && dueRemove.hidden && isNodeInDocument(refs.dueChipBtn) &&
            (document.activeElement === document.body || document.activeElement === dueRemove)) {
          focusSafe(refs.dueChipBtn, { preventScroll: true });
        }
        return;
      }

      const priorityRemove = target.closest('.qc-priority-remove');
      if (priorityRemove) {
        const restoreFocus = e.detail === 0 && document.activeElement === priorityRemove;
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (ctx.priorityMode === 'parsed' && ctx.parsedPriorityMatch) {
          ctx.ignoredRanges.push({
            start: ctx.parsedPriorityMatch.start,
            end: ctx.parsedPriorityMatch.end,
            text: ctx.parsedPriorityMatch.text
          });
          ctx.priority = 'medium';
          ctx.priorityMode = 'default';
          ctx.parsedPriorityMatch = null;
          applyLiveParse(ctx);
        } else {
          ctx.priority = 'medium';
          ctx.priorityMode = 'default';
          ctx.parsedPriorityMatch = null;
          syncPriorityChipUI(ctx);
          syncInlinePersist(ctx);
        }
        const priorityChip = refs.priorityChipBtn || refs.priorityFallbackBtn;
        if (restoreFocus && priorityRemove.hidden && isNodeInDocument(priorityChip) &&
            (document.activeElement === document.body || document.activeElement === priorityRemove)) {
          focusSafe(priorityChip, { preventScroll: true });
        }
        return;
      }

      const categoryRemove = target.closest('.qc-category-remove');
      if (categoryRemove) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        const restoreFocus = e.detail === 0 && document.activeElement === categoryRemove;
        ctx.category = '';
        if (!ctx.isSheet) inlinePersist[ctx.kind].category = '';
        if (refs.popoverCatInput) refs.popoverCatInput.value = '';
        syncCategoryChipUI(ctx);
        syncInlinePersist(ctx);
        if (restoreFocus && categoryRemove.hidden && isNodeInDocument(refs.catChipBtn) &&
            (document.activeElement === document.body || document.activeElement === categoryRemove)) {
          focusSafe(refs.catChipBtn, { preventScroll: true });
        }
        return;
      }

      if (target.closest('.qc-chip-due')) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        openPopover(ctx, 'due');
        return;
      }

      if (target.closest('.qc-chip-category')) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        openPopover(ctx, 'category');
        return;
      }

      if (target.closest('.qc-chip-note')) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        ctx.noteOpen = !ctx.noteOpen;
        closePopover(ctx, false);
        syncNoteUI(ctx);
        syncInlinePersist(ctx);
        if (ctx.noteOpen && refs.descInput) {
          focusSafe(refs.descInput, { preventScroll: true });
          const options = ctx.isSheet && refs.descInput.closest('.qc-sheet-options');
          if (options && options.scrollTop > 0 && options.scrollHeight > options.clientHeight) {
            options.scrollTop = 0;
          }
          if (ctx.isSheet) revealWritingFieldAfterKeyboard(ctx, rootEl, refs.descInput);
        }
        return;
      }

      if (target.closest('.qc-details-toggle')) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        ctx.detailsOpen = !ctx.detailsOpen;
        closePopover(ctx, false);
        syncGoalDetailsUI(ctx);
        if (ctx.detailsOpen) revealInSharedOptions(ctx, refs.goalDesc, refs.detailsToggleBtn);
        syncInlinePersist(ctx);
        return;
      }

      const presetBtn = target.closest('[data-due-preset]');
      if (presetBtn) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        const preset = presetBtn.getAttribute('data-due-preset');
        if (ctx.isSheet && ctx.kind === 'task') ctx.dateCleared = preset === 'clear';
        if (preset === 'today') {
          ctx.dueDate = addDaysLocal(0);
          ctx.dateMode = 'manual';
        } else if (preset === 'tomorrow') {
          ctx.dueDate = addDaysLocal(1);
          ctx.dateMode = 'manual';
        } else if (preset === 'next_week') {
          ctx.dueDate = addDaysLocal(7);
          ctx.dateMode = 'manual';
        } else if (preset === 'clear') {
          keepCurrentDatePhrasesAsText(ctx);
          ctx.dueDate = '';
          ctx.dateMode = 'none';
        }
        ctx.parsedDateMatch = null;
        syncDueChipUI(ctx);
        syncInlinePersist(ctx);
        closePopover(ctx, true);
        return;
      }

      const pillBtn = target.closest('.qc-category-pill');
      if (pillBtn) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        ctx.category = (pillBtn.getAttribute('data-category') || '').trim();
        if (!ctx.isSheet) inlinePersist[ctx.kind].category = ctx.category;
        if (refs.popoverCatInput) refs.popoverCatInput.value = ctx.category;
        syncCategoryChipUI(ctx);
        syncInlinePersist(ctx);
        closePopover(ctx, true);
        return;
      }

      if (target.closest('.qc-category-clear-btn')) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        ctx.category = '';
        if (!ctx.isSheet) inlinePersist[ctx.kind].category = '';
        if (refs.popoverCatInput) refs.popoverCatInput.value = '';
        syncCategoryChipUI(ctx);
        syncInlinePersist(ctx);
        closePopover(ctx, true);
        return;
      }

      if (target.closest('.qc-add-milestone-btn')) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        const msInp = addMilestoneRow(ctx, '', { deferKeyboardReveal: true });
        syncInlinePersist(ctx);
        if (msInp) {
          focusSafe(msInp, { preventScroll: true });
          if (ctx.isSheet) {
            revealSheetWritingField(rootEl, msInp);
            revealWritingFieldAfterKeyboard(ctx, rootEl, msInp);
            bindMilestoneKeyboardReveal(ctx, msInp);
          } else if (document.activeElement === msInp && typeof msInp.getBoundingClientRect === 'function') {
            const viewportHeight = document.documentElement.clientHeight;
            const scroller = document.scrollingElement;
            if (scroller && viewportHeight) {
              const rect = msInp.getBoundingClientRect();
              // Round away subpixel clipping and leave room for the focus ring.
              if (rect.top < 0) scroller.scrollTop += Math.floor(rect.top) - 3;
              else if (rect.bottom > viewportHeight) scroller.scrollTop += Math.ceil(rect.bottom - viewportHeight) + 3;
            }
          }
        }
        return;
      }

      const rmMsBtn = target.closest('.remove-ms-btn');
      if (rmMsBtn) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        const row = rmMsBtn.parentElement;
        const milestones = refs.milestonesContainer;
        const restoreFocus = e.detail === 0 && document.activeElement === rmMsBtn &&
          row && milestones && row.parentElement === milestones;
        const rows = restoreFocus ? Array.from(milestones.querySelectorAll('.qc-milestone-row')) : [];
        const index = rows.indexOf(row);
        if (row && typeof row.remove === 'function') row.remove();
        syncMilestoneRemoveNames(ctx);
        syncInlinePersist(ctx);
        if (index >= 0 && document.activeElement === document.body) {
          const adjacent = rows.slice(index + 1).concat(rows.slice(0, index).reverse());
          const candidates = adjacent.map(candidate => candidate.querySelector('.milestone-input'));
          candidates.push(rootEl.querySelector('.qc-add-milestone-btn'));
          const target = candidates.find(candidate => candidate && !candidate.disabled &&
            rootEl.contains(candidate) && !candidate.closest('[hidden], [inert], [aria-hidden="true"]') &&
            candidate.getClientRects().length && window.getComputedStyle(candidate).visibility === 'visible');
          if (target) {
            focusSafe(target, { preventScroll: true });
            if (document.activeElement === target) revealInSharedOptions(ctx, target);
          }
        }
        return;
      }

      if (target.closest('.qc-ai-goal-plan-btn')) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        handleAiGoalPlanClick(ctx);
        return;
      }

      if (ctx.openPopoverKind && !target.closest('.qc-popover') && !target.closest('.qc-chip-due') && !target.closest('.qc-chip-category')) {
        closePopover(ctx, false);
      }
    };
    rootEl._qcClickHandler = onRootClick;
    rootEl.addEventListener('click', onRootClick);
  }

  function expandInline(ctx) {
    if (!ctx || ctx.isSheet || !ctx.rootEl) return;
    if (ctx.rootEl.classList) ctx.rootEl.classList.add('is-expanded');
    inlinePersist[ctx.kind].expanded = true;
  }

  function collapseInline(ctx, clearInput) {
    if (!ctx || ctx.isSheet || !ctx.rootEl) return;
    clearParseTimer(ctx);
    closePopover(ctx, false);
    if (clearInput) {
      if (ctx.refs.titleInput) ctx.refs.titleInput.value = '';
      ctx.dueDate = '';
      ctx.dateMode = 'none';
      ctx.parsedDateMatch = null;
      ctx.ignoredRanges = [];
      if (ctx.kind === 'task') {
        ctx.priority = 'medium';
        ctx.priorityMode = 'default';
        ctx.parsedPriorityMatch = null;
        ctx.noteOpen = false;
        if (ctx.refs.descInput) ctx.refs.descInput.value = '';
      } else {
        ctx.detailsOpen = false;
        if (ctx.refs.goalDesc) ctx.refs.goalDesc.value = '';
        if (ctx.refs.goalPitfalls) ctx.refs.goalPitfalls.value = '';
        if (ctx.refs.goalCat) ctx.refs.goalCat.value = '';
        if (ctx.refs.goalDeadline) ctx.refs.goalDeadline.value = '';
        if (ctx.refs.milestonesContainer) ctx.refs.milestonesContainer.innerHTML = '';
      }
      syncAllChips(ctx);
      clearInlineDraftPersist(ctx.kind, false);
    }
    if (ctx.rootEl.classList) ctx.rootEl.classList.remove('is-expanded');
    if (typeof ctx.rootEl.removeAttribute === 'function') ctx.rootEl.removeAttribute('data-qc-restored');
    inlinePersist[ctx.kind].expanded = false;
    inlinePersist[ctx.kind].onCreated = null;
    if (ctx.refs.titleInput && typeof ctx.refs.titleInput.blur === 'function') {
      ctx.refs.titleInput.blur();
    }
  }

  function getInlineHtml(kind) {
    const k = kind === 'goal' ? 'goal' : 'task';
    const prefix = k === 'goal' ? 'qc-inline-goal' : 'qc-inline-task';
    const placeholder = k === 'goal'
      ? t('quick_capture.add_goal_placeholder', 'Add a goal')
      : t('quick_capture.add_task_placeholder', 'Add a task');

    return `
      <div class="quick-capture-inline card" data-qc-kind="${k}">
        <div class="qc-input-row">
          <input type="text" id="${prefix}-title" class="input qc-title-input" dir="auto" autocomplete="off" required placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}" />
          <button type="button" id="${prefix}-add" class="btn btn-primary qc-add-btn" disabled aria-label="${escapeHtml(t('quick_capture.add', 'Add'))}">${escapeHtml(t('quick_capture.add', 'Add'))}</button>
        </div>
        <div class="qc-inline-extras">
          ${k === 'task' ? buildTaskDescHtml(prefix) : ''}
          ${buildChipsHtml(k, prefix)}
          ${buildPopoverHtml(k, prefix)}
          ${k === 'goal' ? buildGoalDetailsHtml(prefix) : ''}
        </div>
      </div>
    `;
  }

  function cleanupInlineDocListeners(kind) {
    const prev = inlineInstances[kind];
    if (prev && prev.docClickHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('click', prev.docClickHandler);
      prev.docClickHandler = null;
    }
  }

  function initInline(container, kind) {
    if (typeof document === 'undefined') return null;
    const k = kind === 'goal' ? 'goal' : 'task';
    const scope = container && typeof container.querySelector === 'function' ? container : document;
    const inlineEl = scope.querySelector(`.quick-capture-inline[data-qc-kind="${k}"]`)
      || (typeof document.querySelector === 'function' ? document.querySelector(`.quick-capture-inline[data-qc-kind="${k}"]`) : null);
    if (!inlineEl) return null;

    if (inlineEl._qcBound && inlineInstances[k] && inlineInstances[k].rootEl === inlineEl) {
      return inlineInstances[k];
    }

    cleanupInlineDocListeners(k);

    const ctx = createContextState(k, false);
    const persisted = inlinePersist[k];
    if (persisted) {
      if (persisted.category) ctx.category = persisted.category;
      if (persisted.dueDate) ctx.dueDate = persisted.dueDate;
      if (persisted.dateMode) ctx.dateMode = persisted.dateMode;
      if (Array.isArray(persisted.ignoredRanges)) {
        ctx.ignoredRanges = persisted.ignoredRanges.map((r) => ({ ...r }));
      }
      if (k === 'task') {
        if (persisted.priority) ctx.priority = persisted.priority;
        if (persisted.priorityMode) ctx.priorityMode = persisted.priorityMode;
        ctx.noteOpen = Boolean(persisted.noteOpen);
      } else {
        ctx.detailsOpen = Boolean(persisted.detailsOpen);
      }
    }

    collectRefs(inlineEl, ctx);

    if (persisted) {
      if (ctx.refs.titleInput && persisted.title) {
        ctx.refs.titleInput.value = persisted.title;
      }
      if (k === 'task') {
        if (ctx.refs.descInput && persisted.desc) {
          ctx.refs.descInput.value = persisted.desc;
        }
      } else {
        if (ctx.refs.goalDesc && persisted.goalDesc) ctx.refs.goalDesc.value = persisted.goalDesc;
        if (ctx.refs.goalPitfalls && persisted.goalPitfalls) ctx.refs.goalPitfalls.value = persisted.goalPitfalls;
        if (ctx.refs.goalCat && persisted.goalCat) ctx.refs.goalCat.value = persisted.goalCat;
        if (ctx.refs.goalDeadline && persisted.goalDeadline) ctx.refs.goalDeadline.value = persisted.goalDeadline;
        if (ctx.refs.milestonesContainer && Array.isArray(persisted.milestones) && persisted.milestones.length > 0) {
          ctx.refs.milestonesContainer.innerHTML = '';
          persisted.milestones.forEach((ms) => {
            const msInp = addMilestoneRow(ctx, ms && ms.text ? ms.text : '', { animate: false });
            if (msInp && ms && ms.id && msInp.dataset) {
              msInp.dataset.id = ms.id;
            }
          });
        }
      }
    }

    enhancePrioritySelect(ctx);
    syncPrioritySelectOptions(ctx);
    bindContextEvents(inlineEl, ctx);

    inlineEl._qcBound = true;
    inlineInstances[k] = ctx;

    const hasPersistedTitle = Boolean(persisted && persisted.title && persisted.title.trim());
    if ((persisted && persisted.expanded) || hasPersistedTitle) {
      if (typeof inlineEl.setAttribute === 'function') {
        inlineEl.setAttribute('data-qc-restored', 'true');
      }
      expandInline(ctx);
    }
    if (hasPersistedTitle) {
      applyLiveParse(ctx);
    } else {
      syncAllChips(ctx);
    }
    createIconsSafe(inlineEl);
    ensureLocaleListener();

    ctx.docClickHandler = (e) => {
      if (!isNodeInDocument(inlineEl)) {
        cleanupInlineDocListeners(k);
        return;
      }
      const target = e && e.target;
      if (!target) return;
      if (inlineEl.contains && inlineEl.contains(target)) return;
      if (typeof target.closest === 'function') {
        if (target.closest('.themed-select-popover, .themed-select-scrim, .modal-overlay.active, .toast, #add-task-btn, #add-goal-btn, .empty-state-cta')) {
          return;
        }
        // The original Dashboard click still bubbles after the destination Add handler.
        const addTrigger = target.closest('.getting-started-item:not(.is-done), [data-dashboard-add]');
        if (addTrigger && addTrigger.getAttribute('data-navigate') === (k === 'task' ? 'tasks' : 'goals')) {
          return;
        }
      }
      if (ctx.openPopoverKind) {
        closePopover(ctx, false);
      }
      const hasTypedTitle = Boolean(ctx.refs.titleInput && ctx.refs.titleInput.value && ctx.refs.titleInput.value.trim());
      if (inlineEl.classList && inlineEl.classList.contains('is-expanded') && !hasTypedTitle && !ctx.noteOpen && !ctx.detailsOpen) {
        collapseInline(ctx, false);
      }
    };
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('click', ctx.docClickHandler);
    }

    if (persisted && persisted.shouldRestoreFocus && ctx.refs.titleInput) {
      persisted.shouldRestoreFocus = false;
      focusSafe(ctx.refs.titleInput, { preventScroll: true });
    }

    return ctx;
  }

  function focusInline(kind, options) {
    const k = kind === 'goal' ? 'goal' : 'task';
    let ctx = inlineInstances[k];
    if (!ctx || !ctx.rootEl || !isNodeInDocument(ctx.rootEl)) {
      ctx = initInline(document, k);
    }
    const titleId = k === 'goal' ? 'qc-inline-goal-title' : 'qc-inline-task-title';
    const titleEl = (ctx && ctx.refs && ctx.refs.titleInput)
      || (typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById(titleId) : null);
    if (ctx) {
      inlinePersist[k].onCreated = options && typeof options.onCreated === 'function' ? options.onCreated : null;
      expandInline(ctx);
    } else if (titleEl && typeof titleEl.closest === 'function') {
      const host = titleEl.closest('.quick-capture-inline');
      if (host && host.classList) host.classList.add('is-expanded');
    }
    if (titleEl) {
      focusSafe(titleEl, options || { preventScroll: true });
    }
  }

  function bindSheetSwipe(sheet) {
    if (!sheet || typeof sheet.addEventListener !== 'function' || sheet._qcSwipeBound) return;
    sheet._qcSwipeBound = true;

    let dragging = false;
    let axisLock = null;
    let startX = 0;
    let startY = 0;
    let startTime = 0;

    function resetDragStyle(animateBack) {
      if (sheet.style) {
        if (animateBack && !(typeof window !== 'undefined' && window.App && typeof window.App.prefersReducedMotion === 'function' && window.App.prefersReducedMotion())) {
          sheet.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
          sheet.style.transform = '';
          setTimeout(() => {
            if (sheet.style) sheet.style.transition = '';
          }, 200);
        } else {
          sheet.style.transition = '';
          sheet.style.transform = '';
        }
      }
      if (scrimEl && scrimEl.style) {
        scrimEl.style.transition = '';
        scrimEl.style.opacity = '';
      }
    }

    sheet.addEventListener('touchstart', (e) => {
      if (!isSheetOpen || !e || !e.touches || e.touches.length !== 1) {
        dragging = false;
        return;
      }
      const target = e.target;
      const inHandleOrHeader = target && typeof target.closest === 'function'
        && Boolean(target.closest('.qc-sheet-handle, .qc-sheet-header') && !target.closest('button'));
      if (!inHandleOrHeader) {
        const options = target && typeof target.closest === 'function'
          ? target.closest('.qc-sheet-options') : null;
        if (sheet.scrollTop > 2 || (options && options.scrollHeight > options.clientHeight)) {
          dragging = false;
          return;
        }
        if (target && typeof target.closest === 'function'
          && target.closest('input, textarea, select, button, .qc-popover, .themed-select-popover')) {
          dragging = false;
          return;
        }
      }
      const touch = e.touches[0];
      if (!touch) return;
      dragging = true;
      axisLock = null;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
    }, { passive: true });

    sheet.addEventListener('touchmove', (e) => {
      if (!dragging) return;
      if (!e || !e.touches || e.touches.length !== 1) {
        dragging = false;
        resetDragStyle(true);
        return;
      }
      const touch = e.touches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!axisLock) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.15) {
          dragging = false;
          return;
        }
        axisLock = 'y';
      }

      if (axisLock === 'y') {
        const pull = Math.max(0, dy);
        if (sheet.style) {
          sheet.style.transition = 'none';
          sheet.style.transform = `translateY(${pull}px)`;
        }
        if (scrimEl && scrimEl.style) {
          scrimEl.style.transition = 'none';
          scrimEl.style.opacity = String(Math.max(0.15, 1 - pull / 320));
        }
      }
    }, { passive: true });

    function finishDrag(e, canceled) {
      if (!dragging) return;
      const wasLocked = axisLock === 'y';
      dragging = false;
      axisLock = null;

      if (canceled) {
        resetDragStyle(wasLocked);
        return;
      }

      const touch = (e && e.changedTouches && e.changedTouches[0])
        || (e && e.touches && e.touches[0])
        || null;
      if (!touch) {
        resetDragStyle(wasLocked);
        return;
      }

      const dy = touch.clientY - startY;
      const elapsed = Math.max(1, Date.now() - startTime);
      const shouldDismiss = dy >= 72 || (dy >= 36 && elapsed < 240);
      if (shouldDismiss) {
        resetDragStyle(false);
        close();
        return;
      }
      resetDragStyle(wasLocked);
    }

    sheet.addEventListener('touchend', (e) => finishDrag(e, false), { passive: true });
    sheet.addEventListener('touchcancel', (e) => finishDrag(e, true), { passive: true });
  }

  function ensureSheetElements() {
    if (typeof document === 'undefined' || !document.body) return false;
    if (!scrimEl || !isNodeInDocument(scrimEl)) {
      scrimEl = document.getElementById('quick-capture-scrim');
      if (!scrimEl) {
        scrimEl = document.createElement('div');
        scrimEl.id = 'quick-capture-scrim';
        scrimEl.className = 'quick-capture-scrim';
        scrimEl.setAttribute('aria-hidden', 'true');
        scrimEl.addEventListener('click', (e) => {
          if (e && typeof e.preventDefault === 'function') e.preventDefault();
          if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
          close();
        });
        document.body.appendChild(scrimEl);
      }
    }

    if (!sheetEl || !isNodeInDocument(sheetEl)) {
      sheetEl = document.getElementById('quick-capture-sheet');
      if (!sheetEl) {
        sheetEl = document.createElement('div');
        sheetEl.id = 'quick-capture-sheet';
        sheetEl.className = 'quick-capture-sheet';
        sheetEl.setAttribute('role', 'dialog');
        sheetEl.setAttribute('aria-modal', 'true');
        sheetEl.setAttribute('aria-labelledby', 'qc-sheet-label');
        sheetEl.setAttribute('aria-hidden', 'true');
        sheetEl.tabIndex = -1;
        document.body.appendChild(sheetEl);
      }
    }
    bindSheetSwipe(sheetEl);
    return true;
  }

  function renderSheetBody(kind) {
    if (!sheetEl) return;
    const k = kind === 'goal' ? 'goal' : 'task';
    const labelKey = k === 'goal' ? 'quick_capture.sheet_label_goal' : 'quick_capture.sheet_label_task';
    const labelFallback = k === 'goal' ? 'New goal' : 'New task';
    const placeholderKey = k === 'goal' ? 'quick_capture.add_goal_placeholder' : 'quick_capture.add_task_placeholder';
    const placeholderFallback = k === 'goal' ? 'Add a goal' : 'Add a task';
    const placeholder = t(placeholderKey, placeholderFallback);

    if (stopPendingWritingFieldReveal) stopPendingWritingFieldReveal();
    sheetEl.setAttribute('data-qc-kind', k);
    sheetEl.innerHTML = `
      <div class="qc-sheet-handle" aria-hidden="true"></div>
      <div class="qc-sheet-header">
        <span id="qc-sheet-label" class="qc-sheet-title-label" data-i18n="${labelKey}">${escapeHtml(t(labelKey, labelFallback))}</span>
        <button type="button" id="qc-sheet-close" class="qc-sheet-close" aria-label="${escapeHtml(t('quick_capture.close', 'Close'))}" data-i18n-aria="quick_capture.close">
          <i data-lucide="x" aria-hidden="true"></i>
        </button>
      </div>
      <div class="qc-input-row">
        <input type="text" id="qc-sheet-title" class="input qc-title-input" dir="auto" autocomplete="off" required placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}" />
        <button type="button" id="qc-sheet-add" class="btn btn-primary qc-add-btn" disabled aria-label="${escapeHtml(t('quick_capture.add', 'Add'))}">
          <i data-lucide="arrow-up" aria-hidden="true"></i>
          <span class="qc-add-btn-text" data-i18n="quick_capture.add">${escapeHtml(t('quick_capture.add', 'Add'))}</span>
        </button>
      </div>
      <div class="qc-sheet-options">
        ${k === 'task' ? buildTaskDescHtml('qc-sheet') : ''}
        ${buildChipsHtml(k, 'qc-sheet')}
        ${buildPopoverHtml(k, 'qc-sheet')}
        ${k === 'goal' ? buildGoalDetailsHtml('qc-sheet') : ''}
      </div>
    `;

    sheetCtx = createContextState(k, true);
    collectRefs(sheetEl, sheetCtx);
    enhancePrioritySelect(sheetCtx);
    syncPrioritySelectOptions(sheetCtx);
    bindContextEvents(sheetEl, sheetCtx);
    createIconsSafe(sheetEl);
  }

  function setMainInert(inert) {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const main = document.getElementById('main-content');
    if (!main) return;
    main.inert = Boolean(inert);
    if (inert) {
      if (typeof main.setAttribute === 'function') main.setAttribute('inert', '');
      mainInertApplied = true;
    } else {
      if (typeof main.removeAttribute === 'function') main.removeAttribute('inert');
      mainInertApplied = false;
    }
  }

  function clearCreateMenuStateIfOpen() {
    if (typeof document === 'undefined') return false;
    const menu = typeof document.getElementById === 'function' ? document.getElementById('mobile-create-menu') : null;
    const wasActive = Boolean(menu && menu.classList && menu.classList.contains('active'));
    if (wasActive) {
      if (typeof window !== 'undefined' && window.MobileNav && typeof window.MobileNav.closeCreateMenuDOM === 'function') {
        window.MobileNav.closeCreateMenuDOM();
      } else {
        if (menu.classList) menu.classList.remove('active');
        if (menu.style) menu.style.display = '';
        if (typeof menu.setAttribute === 'function') menu.setAttribute('aria-hidden', 'true');
        if (document.body && document.body.classList) document.body.classList.remove('create-menu-open');
        setMainInert(false);
      }
    }
    return wasActive;
  }

  function attachSheetDocListeners() {
    detachSheetDocListeners();
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;

    sheetDocKeydownHandler = (e) => {
      if (!isSheetOpen || !e) return;
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.isOpen === 'function' && window.ThemedSelect.isOpen()) {
        return;
      }
      if (typeof document.querySelector === 'function' && document.querySelector('.modal-overlay.active')) {
        return;
      }
      if (typeof window !== 'undefined' && window.App && typeof window.App.getLayers === 'function') {
        const layers = window.App.getLayers();
        if (layers.length > 0 && layers[layers.length - 1].id !== 'quick-capture') {
          return;
        }
      }
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (e.repeat) return;
      if (sheetCtx && sheetCtx.openPopoverKind) {
        closePopover(sheetCtx, true);
        return;
      }
      close();
    };
    document.addEventListener('keydown', sheetDocKeydownHandler, true);

    sheetDocClickHandler = (e) => {
      if (!isSheetOpen || !sheetCtx || !sheetCtx.openPopoverKind) return;
      const target = e && e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.qc-popover, .qc-chip-due, .qc-chip-category')) return;
      closePopover(sheetCtx, false);
    };
    document.addEventListener('click', sheetDocClickHandler);
  }

  function detachSheetDocListeners() {
    if (typeof document === 'undefined' || typeof document.removeEventListener !== 'function') return;
    if (sheetDocKeydownHandler) {
      document.removeEventListener('keydown', sheetDocKeydownHandler, true);
      sheetDocKeydownHandler = null;
    }
    if (sheetDocClickHandler) {
      document.removeEventListener('click', sheetDocClickHandler);
      sheetDocClickHandler = null;
    }
  }

  function closeSheetDOM(options) {
    if (stopSheetUndoPlacement) stopSheetUndoPlacement();
    if (stopPendingWritingFieldReveal) stopPendingWritingFieldReveal();
    const opts = options || {};
    if (sheetCtx) {
      sheetCtx.onCreated = null;
      clearParseTimer(sheetCtx);
      if (sheetCtx.refs && sheetCtx.refs.titleInput) {
        captureSheetDraft(sheetCtx);
      }
      if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.isOpen === 'function' && window.ThemedSelect.isOpen(sheetCtx.refs.prioritySelect)) {
        window.ThemedSelect.close({ restoreFocus: false });
      }
      closePopover(sheetCtx, false);
    }

    detachSheetDocListeners();
    isSheetOpen = false;

    if (sheetCtx && sheetCtx.refs && sheetCtx.refs.titleInput && typeof sheetCtx.refs.titleInput.blur === 'function') {
      try { sheetCtx.refs.titleInput.blur(); } catch (e) {}
    }

    if (scrimEl) {
      if (scrimEl.classList) scrimEl.classList.remove('active');
      if (scrimEl.style) {
        scrimEl.style.transition = '';
        scrimEl.style.opacity = '';
      }
      if (typeof scrimEl.setAttribute === 'function') scrimEl.setAttribute('aria-hidden', 'true');
    }
    if (sheetEl) {
      if (sheetEl.classList) sheetEl.classList.remove('active');
      if (sheetEl.style) {
        sheetEl.style.transition = '';
        sheetEl.style.transform = '';
      }
      if (typeof sheetEl.setAttribute === 'function') sheetEl.setAttribute('aria-hidden', 'true');
    }
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
      document.body.classList.remove('quick-capture-open');
      document.body.classList.remove('qc-sheet-open');
    }

    if (mainInertApplied) {
      setMainInert(false);
    } else if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      const main = document.getElementById('main-content');
      if (main && (main.inert || (typeof main.hasAttribute === 'function' && main.hasAttribute('inert')))) {
        setMainInert(false);
      }
    }

    if (typeof window !== 'undefined' && window.MobileNav && typeof window.MobileNav.syncFormOpen === 'function') {
      window.MobileNav.syncFormOpen();
    }

    const prevFocus = restoreFocusEl;
    restoreFocusEl = null;

    if (opts.restoreFocus !== false && typeof document !== 'undefined') {
      const fab = typeof document.getElementById === 'function' ? document.getElementById('mobile-fab') : null;
      const menu = typeof document.getElementById === 'function' ? document.getElementById('mobile-create-menu') : null;
      const inMenu = Boolean(prevFocus && menu && typeof menu.contains === 'function' && menu.contains(prevFocus));
      const inDoc = prevFocus && !inMenu && isNodeInDocument(prevFocus) && (!sheetEl || !sheetEl.contains || !sheetEl.contains(prevFocus));
      const target = inDoc ? prevFocus : fab;
      if (target && isElementVisible(target)) {
        focusSafe(target, { preventScroll: true });
      }
    }
  }

  function ensureLocaleListener() {
    if (localeChangeHandler || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    localeChangeHandler = () => {
      if (sheetCtx && isSheetOpen) {
        if (sheetEl && typeof sheetEl.querySelector === 'function') {
          const lbl = sheetEl.querySelector('#qc-sheet-label');
          if (lbl) {
            lbl.textContent = t(
              sheetCtx.kind === 'goal' ? 'quick_capture.sheet_label_goal' : 'quick_capture.sheet_label_task',
              sheetCtx.kind === 'goal' ? 'New goal' : 'New task'
            );
          }
          const closeBtn = sheetEl.querySelector('#qc-sheet-close');
          if (closeBtn) closeBtn.setAttribute('aria-label', t('quick_capture.close', 'Close'));
          const addText = sheetEl.querySelector('.qc-add-btn-text');
          if (addText) addText.textContent = t('quick_capture.add', 'Add');
          const addBtn = sheetEl.querySelector('#qc-sheet-add');
          if (addBtn) addBtn.setAttribute('aria-label', t('quick_capture.add', 'Add'));
        }
        if (sheetCtx.refs.titleInput) {
          const ph = sheetCtx.kind === 'goal'
            ? t('quick_capture.add_goal_placeholder', 'Add a goal')
            : t('quick_capture.add_task_placeholder', 'Add a task');
          sheetCtx.refs.titleInput.setAttribute('placeholder', ph);
          sheetCtx.refs.titleInput.setAttribute('aria-label', ph);
        }
        syncPrioritySelectOptions(sheetCtx);
        syncAllChips(sheetCtx);
        syncPopoverLabel(sheetCtx);
        syncMilestoneRemoveNames(sheetCtx);
      }
      ['task', 'goal'].forEach((k) => {
        const ctx = inlineInstances[k];
        if (!ctx || !ctx.rootEl || !isNodeInDocument(ctx.rootEl)) return;
        syncPrioritySelectOptions(ctx);
        syncAllChips(ctx);
        syncPopoverLabel(ctx);
        syncMilestoneRemoveNames(ctx);
      });
    };
    window.addEventListener('myjourney:locale-changed', localeChangeHandler);
  }

  function open(opts) {
    const options = opts || {};
    const kind = options.kind === 'goal' ? 'goal' : 'task';
    const source = typeof options.source === 'string' ? options.source : '';

    if (!ensureSheetElements()) return false;

    const menu = typeof document.getElementById === 'function' ? document.getElementById('mobile-create-menu') : null;
    const menuWasActive = Boolean(menu && menu.classList && menu.classList.contains('active'));
    const hasCreateLayer = typeof window !== 'undefined' && window.App && typeof window.App.hasLayer === 'function' && window.App.hasLayer('create-menu');

    if (isSheetOpen && sheetCtx && sheetCtx.refs && sheetCtx.refs.titleInput) {
      captureSheetDraft(sheetCtx);
      clearParseTimer(sheetCtx);
      if (sheetCtx.openPopoverKind) stopSheetPopoverReveal(sheetCtx);
    }

    if (!isSheetOpen) {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const fab = typeof document.getElementById === 'function' ? document.getElementById('mobile-fab') : null;
      if (options.returnFocusEl && isNodeInDocument(options.returnFocusEl)) {
        restoreFocusEl = options.returnFocusEl;
      } else if (active && menu && menu.contains && menu.contains(active)) {
        restoreFocusEl = fab || null;
      } else if (active && active !== document.body && active !== document.documentElement && (!sheetEl || !sheetEl.contains || !sheetEl.contains(active))) {
        restoreFocusEl = active;
      } else {
        restoreFocusEl = fab || null;
      }
    }

    clearCreateMenuStateIfOpen();
    renderSheetBody(kind);
    sheetCtx.source = source;
    sheetCtx.onCreated = typeof options.onCreated === 'function' ? options.onCreated : null;

    const draftTitle = restoreSheetDraft(sheetCtx);
    if (kind === 'task') {
      const activeSec = source || getActiveSection();
      const shouldDefaultToday = source === 'today'
        || ((source === 'tasks' || activeSec === 'tasks') && isTasksTodayExpanded());
      if (shouldDefaultToday && sheetCtx.dateMode !== 'manual' && !sheetCtx.dateCleared) {
        sheetCtx.dueDate = getLocalDateStr();
        sheetCtx.dateMode = 'smart-today';
      }
    }

    if (sheetCtx.refs.titleInput) sheetCtx.refs.titleInput.value = draftTitle;
    if (draftTitle.trim()) {
      applyLiveParse(sheetCtx);
    } else {
      syncAllChips(sheetCtx);
    }

    if (scrimEl.classList) scrimEl.classList.add('active');
    if (typeof scrimEl.setAttribute === 'function') scrimEl.setAttribute('aria-hidden', 'false');
    if (sheetEl.classList) sheetEl.classList.add('active');
    if (typeof sheetEl.setAttribute === 'function') sheetEl.setAttribute('aria-hidden', 'false');
    if (document.body && document.body.classList) {
      document.body.classList.add('quick-capture-open');
      document.body.classList.add('qc-sheet-open');
    }
    setMainInert(true);
    isSheetOpen = true;

    if (typeof window !== 'undefined' && window.App) {
      if ((menuWasActive || hasCreateLayer) && typeof window.App.replaceLayer === 'function') {
        window.App.replaceLayer('create-menu', 'quick-capture', closeSheetDOM);
      } else if (typeof window.App.openLayer === 'function') {
        window.App.openLayer('quick-capture', closeSheetDOM);
      }
    }

    attachSheetDocListeners();
    ensureLocaleListener();
    if (!sheetDraftAuthHandler && typeof window.addEventListener === 'function') {
      sheetDraftAuthHandler = clearSheetDraftsAfterAccountChange;
      window.addEventListener('myjourney:auth-changed', sheetDraftAuthHandler);
    }

    if (typeof window !== 'undefined' && window.MobileNav && typeof window.MobileNav.syncFormOpen === 'function') {
      window.MobileNav.syncFormOpen();
    }

    if (sheetCtx.refs.titleInput) {
      focusSafe(sheetCtx.refs.titleInput, { preventScroll: true });
    }

    return true;
  }

  function close(options) {
    const opts = options || {};
    if (!isSheetOpen && !(sheetEl && sheetEl.classList && sheetEl.classList.contains('active'))) {
      return false;
    }
    if (opts.fromLayer) {
      closeSheetDOM(opts);
      return true;
    }
    if (typeof window !== 'undefined' && window.App && typeof window.App.closeLayer === 'function') {
      const hasLayerFn = typeof window.App.hasLayer === 'function';
      if (!hasLayerFn || window.App.hasLayer('quick-capture')) {
        const closed = window.App.closeLayer('quick-capture', opts);
        if (!closed) closeSheetDOM(opts);
        return true;
      }
    }
    closeSheetDOM(opts);
    return true;
  }

  function isOpen() {
    return Boolean(isSheetOpen && sheetEl && sheetEl.classList && sheetEl.classList.contains('active'));
  }

  function _resetForTesting() {
    if (sheetCtx) {
      clearParseTimer(sheetCtx);
    }
    ['task', 'goal'].forEach((k) => {
      if (inlineInstances[k]) {
        clearParseTimer(inlineInstances[k]);
        cleanupInlineDocListeners(k);
        inlineInstances[k] = null;
      }
      inlinePersist[k] = createEmptyInlinePersist();
    });

    detachSheetDocListeners();
    if (sheetDraftAuthHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('myjourney:auth-changed', sheetDraftAuthHandler);
      sheetDraftAuthHandler = null;
    }
    if (localeChangeHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('myjourney:locale-changed', localeChangeHandler);
      localeChangeHandler = null;
    }

    if (isSheetOpen || (sheetEl && sheetEl.classList && sheetEl.classList.contains('active'))) {
      closeSheetDOM({ restoreFocus: false });
    } else if (mainInertApplied) {
      setMainInert(false);
    }
    sheetDrafts.task = null;
    sheetDrafts.goal = null;
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
      document.body.classList.remove('quick-capture-open', 'qc-sheet-open');
    }

    if (sheetEl && typeof sheetEl.remove === 'function') {
      sheetEl.remove();
    }
    if (scrimEl && typeof scrimEl.remove === 'function') {
      scrimEl.remove();
    }
    sheetEl = null;
    scrimEl = null;
    sheetCtx = null;
    isSheetOpen = false;
    restoreFocusEl = null;
    mainInertApplied = false;
  }

  const QuickCaptureApi = {
    _restoreComposerAfterFailedSave: restoreComposerAfterFailedSave,
    open,
    close,
    isOpen,
    discardSheetDrafts,
    getInlineHtml,
    initInline,
    focusInline,
    _resetForTesting
  };

  return QuickCaptureApi;
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = window.QuickCapture;
}
