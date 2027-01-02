window.Goals = (function() {
  const container = document.getElementById('section-goals');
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
  let currentFilter = 'all'; // all, active, completed, paused
  let filterRevision = 0;

  function selectFilter(filter) {
    if (currentFilter !== filter) filterRevision++;
    currentFilter = filter;
  }

  function leaveSection() {
    filterRevision++;
  }
  let edit = null;

  function beginEdit(id, origin) {
    const goal = id && window.MJStorage.getItem('mj_goals', id);
    if (!goal) return null;
    const live = window.MJStorage.getData('mj_goals').includes(goal);
    edit = { id, origin, record: live ? goal : null, base: JSON.stringify(goal) };
    return edit;
  }

  function currentGoal() {
    const goal = window.MJStorage.getItem('mj_goals', edit.id);
    if (!goal || (edit.record && goal !== edit.record) || JSON.stringify(goal) !== edit.base) return null;
    return goal;
  }

  function discardGoalEdit() {
    if (!edit) return;
    edit = null;
    container.textContent = '';
    Promise.resolve().then(() => {
      if (!container.firstChild && container.classList.contains('active')) render();
    });
  }

  function milestonesChanged(list, inputs) {
    const baseline = list && list._initialMilestones;
    return !baseline || baseline.length !== inputs.length ||
      inputs.some((input, i) => baseline[i].input !== input || baseline[i].value !== input.value);
  }

  let activePlan = null;
  let activePlannerContext = null;
  let latestPlannerRequest = null;
  let plannerInFlight = false;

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

  function translateGoalStatus(status) {
    if (status === 'active') return t('goals.status_active', 'Active');
    if (status === 'completed') return t('goals.status_completed', 'Completed');
    if (status === 'paused') return t('goals.status_paused', 'Paused');
    return status || '';
  }

  function sampleBadgeHtml(item) {
    if (window.StarterContent && typeof window.StarterContent.getSampleBadgeHtml === 'function') {
      return window.StarterContent.getSampleBadgeHtml(item);
    }
    if (!item || (item.isStarter !== true && item.is_starter !== true)) return '';
    return '<span class="tag starter-badge" data-starter-badge="true">' + window.escapeHTML(t('starter.sample_badge', 'Sample')) + '</span>';
  }

  const DEFAULT_GROUP_EXPANDED = {
    'group-goals-active': true,
    'group-goals-completed': false
  };
  let groupExpandedState = new Map(Object.entries(DEFAULT_GROUP_EXPANDED));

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

  function isMobileLayout() {
    return window.MobileNav && typeof window.MobileNav.isMobile === 'function'
      ? window.MobileNav.isMobile()
      : (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768);
  }

  function enhanceSelects() {
    if (typeof window !== 'undefined' && window.ThemedSelect && typeof window.ThemedSelect.enhance === 'function') {
      window.ThemedSelect.enhance(container);
    }
  }

  let lastAddedGoalId = null;

  function markRecentlyAdded(id) {
    lastAddedGoalId = id || null;
  }

  function withTransition(renderFn, options) {
    if (typeof window !== 'undefined' && window.App && typeof window.App.animateListTransition === 'function') {
      window.App.animateListTransition('#goals-grid', renderFn, options);
      return;
    }
    if (typeof document !== 'undefined' && document.startViewTransition) {
      document.startViewTransition(renderFn);
    } else {
      renderFn();
    }
  }

  function createMilestoneRow(id, value) {
    const div = document.createElement('div');
    div.style.display = 'flex';
    div.style.gap = '0.5rem';
    div.style.marginBottom = '0.5rem';
    const valAttr = value ? ` value="${window.escapeHTML(value)}"` : ` placeholder="${window.escapeHTML(t('goals.milestone_placeholder', 'Milestone'))}"`;
    div.innerHTML = `<input type="text" class="input milestone-input" dir="auto" data-id="${window.escapeHTML(id)}"${valAttr} aria-label="${window.escapeHTML(t('goals.milestone_placeholder', 'Milestone'))}" style="flex:1;"><button class="btn btn-icon remove-ms-btn" type="button" aria-label="${window.escapeHTML(t('goals.remove_milestone', 'Remove milestone'))}"><i data-lucide="x"></i></button>`;
    return div;
  }

  function buildFormContext(rootEl, selectors) {
    return {
      getValues() {
        const titleEl = rootEl.querySelector(selectors.title);
        const descEl = rootEl.querySelector(selectors.desc);
        const catEl = rootEl.querySelector(selectors.cat);
        const deadlineEl = rootEl.querySelector(selectors.deadline);
        const pitfallsEl = rootEl.querySelector(selectors.pitfalls);
        const msInputs = Array.from(rootEl.querySelectorAll(`${selectors.milestones} .milestone-input`));
        return {
          title: titleEl ? titleEl.value.trim() : '',
          description: descEl ? descEl.value.trim() : '',
          category: catEl ? catEl.value.trim() : '',
          deadline: deadlineEl ? deadlineEl.value : '',
          pitfalls: pitfallsEl ? pitfallsEl.value.trim() : '',
          milestones: msInputs.map(el => el.value.trim()).filter(Boolean)
        };
      },
      applyPlan({ title, pitfalls, milestones }) {
        const titleEl = rootEl.querySelector(selectors.title);
        const pitfallsEl = rootEl.querySelector(selectors.pitfalls);
        if (titleEl && title) titleEl.value = title;
        if (pitfallsEl) pitfallsEl.value = pitfalls;
        const msContainer = rootEl.querySelector(selectors.milestones);
        if (msContainer) {
          msContainer.innerHTML = '';
          (milestones || []).forEach(msTitle => {
            msContainer.appendChild(createMilestoneRow(window.MJStorage.generateId(), msTitle));
          });
        }
      }
    };
  }

  function getDefaultFormContext() {
    const origin = container && container.querySelector('#goal-title');
    if (origin) {
      const context = buildFormContext(container, {
        title: '#goal-title',
        desc: '#goal-desc',
        cat: '#goal-cat',
        deadline: '#goal-deadline',
        pitfalls: '#goal-pitfalls',
        milestones: '#milestones-container'
      });
      // The goals section is reused for different forms. Bind this request to the original control.
      context.isCurrentGoalForm = () => origin.isConnected !== false && container.querySelector('#goal-title') === origin;
      context.focusTitle = () => {
        if (!context.isCurrentGoalForm()) return;
        if (document.activeElement !== origin) {
          try { origin.focus({ preventScroll: true }); }
          catch (err) { origin.focus(); }
        }
        revealGoalControl(origin, true);
      };
      return context;
    }

    const qcRoot = (typeof document !== 'undefined' && typeof document.querySelector === 'function' && document.querySelector('#quick-capture-sheet.active')) ||
      (container && typeof container.querySelector === 'function' && (container.querySelector('.quick-capture-inline.is-expanded') || container.querySelector('.quick-capture-inline-host')));
    if (qcRoot) {
      return buildFormContext(qcRoot, {
        title: '#qc-sheet-title, #qc-inline-goal-title, .qc-title-input',
        desc: '#qc-sheet-goal-desc, #qc-inline-goal-desc, .qc-goal-desc',
        cat: '#qc-sheet-goal-cat, #qc-inline-goal-cat, .qc-goal-cat',
        deadline: '#qc-sheet-goal-deadline, #qc-inline-goal-deadline, .qc-goal-deadline',
        pitfalls: '#qc-sheet-goal-pitfalls, #qc-inline-goal-pitfalls, .qc-goal-pitfalls',
        milestones: '#qc-sheet-goal-milestones, #qc-inline-goal-milestones, .qc-milestones-container'
      });
    }

    return {
      getValues: () => ({ title: '', description: '', category: '', deadline: '', pitfalls: '', milestones: [] }),
      applyPlan: () => {}
    };
  }

  function isCurrentGoalForm(context) {
    return typeof context.isCurrentGoalForm !== 'function' || context.isCurrentGoalForm();
  }

  function launchGoalPlanner(context) {
    const ctx = (context && typeof context.getValues === 'function') ? context : getDefaultFormContext();
    const vals = ctx.getValues() || {};
    const title = (vals.title || '').trim();
    if (!title) {
      if (typeof ctx.focusTitle === 'function') ctx.focusTitle();
      return window.App.showToast(t('goals.enter_title_first', 'Please enter a goal title first.'), 'warning');
    }

    const desc = (vals.description || '').trim();
    const cat = (vals.category || '').trim();
    const deadline = vals.deadline || '';

    if (plannerInFlight) {
      // A plan request is already running. A second one would be charged again and
      // its answer thrown away, so the tap is ignored until the first settles.
      return;
    }

    const request = {};
    latestPlannerRequest = request;
    plannerInFlight = true;
    window.App.showToast(t('goals.generating_plan', 'Generating action plan for your goal...'), 'info');

    return window.AIProvider.planGoal(title, { description: desc, category: cat, deadline })
      .then(res => {
        plannerInFlight = false;
        if (latestPlannerRequest !== request || !isCurrentGoalForm(ctx)) return;
        let plan = window.AIProvider.safeParseJSON(res, null);
        if (!plan || !plan.milestones || plan.milestones.length === 0) {
          plan = window.AIProvider.planGoalLocal(title, { description: desc, category: cat, deadline });
        }
        openGoalPlannerModal(plan, ctx);
      })
      .catch(err => {
        plannerInFlight = false;
        if (latestPlannerRequest !== request || !isCurrentGoalForm(ctx)) return;
        if (err && (err.cancelled || err.idempotentReplay)) {
          return;
        }
        console.error('Goal planning error:', err);
        if (!err || !err.requiresAuth) {
          window.App.showToast(err.message || t('goals.plan_fallback', 'Failed to generate plan. Using offline planner.'), 'warning');
        }
        const fallbackPlan = window.AIProvider.planGoalLocal(title, { description: desc, category: cat, deadline });
        openGoalPlannerModal(fallbackPlan, ctx);
      });
  }

  function recordInitialGoalValues(controls) {
    controls.forEach(function (control) {
      if (control && typeof control.setAttribute === 'function') {
        control.setAttribute('data-initial-goal-value', control.value);
      }
    });
  }

  function goalValueChanged(control) {
    const initial = control && typeof control.getAttribute === 'function'
      ? control.getAttribute('data-initial-goal-value')
      : null;
    return typeof initial !== 'string' || control.value !== initial;
  }

  function findGoalOpener(returnTo) {
    const cards = container.querySelectorAll('.goal-card');
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].dataset.id === returnTo.id) return cards[i].querySelector(returnTo.selector);
    }
    return null;
  }

  function goalControlObscured(opener, requireFullViewport) {
    const rect = opener.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const inset = Math.min(2, rect.height / 2);
    const clipped = requireFullViewport && (rect.top < 0 || rect.bottom > window.innerHeight);
    return clipped || [rect.top + inset, rect.top + rect.height / 2, rect.bottom - inset]
      .some(y => !opener.contains(document.elementFromPoint(x, y)));
  }

  function revealGoalControl(opener, requireFullViewport) {
    if (goalControlObscured(opener, requireFullViewport)) {
      opener.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
  }

  function revealKeywordGoal(id, restoreAfterHistory) {
    if (!id || !container || !container.classList.contains('active') || container.querySelector('#goal-title')) return;
    const identity = { id, selector: '.goal-title-btn' };
    let title = findGoalOpener(identity);
    let changedFilter = false;
    const statuses = ['active', 'completed', 'paused'];
    const captureOpen = () => container.querySelector('.quick-capture-inline.is-expanded') ||
      (window.QuickCapture && typeof window.QuickCapture.isOpen === 'function' && window.QuickCapture.isOpen());
    if (!title && statuses.includes(currentFilter) && !captureOpen()) {
      const goal = window.MJStorage.getItem('mj_goals', id);
      if (!goal || !statuses.includes(goal.status) || goal.status === currentFilter) return;
      selectFilter(goal.status);
      render();
      changedFilter = true;
      title = findGoalOpener(identity);
    }
    if (!title) return;
    if (!changedFilter) {
      const group = isMobileLayout() && title.closest('.mobile-group-items.collapsed');
      if (group) {
        if (!group.id || !container.contains(group)) return;
        const toggle = Array.from(container.querySelectorAll('.mobile-group-header.collapsed[data-target]'))
          .find(button => button.dataset.target === group.id);
        if (!toggle) return;
        toggle.click();
        if (group.classList.contains('collapsed')) return;
      } else if (captureOpen() || !title.getClientRects().length || !goalControlObscured(title, true)) {
        return;
      }
    }
    if (!title.getClientRects().length) return;
    try { title.focus({ preventScroll: true }); } catch (err) { title.focus(); }
    revealGoalControl(title, true);
    if (!restoreAfterHistory || document.activeElement !== title) return;

    // Same-section Search uses Back, which may restore the old scroll after focusing.
    const inputEvents = ['pointerdown', 'touchmove', 'wheel', 'keydown'];
    let cancelled = false;
    let timeout;
    function cancel() {
      cancelled = true;
      window.clearTimeout(timeout);
      window.removeEventListener('popstate', afterHistory);
      title.removeEventListener('blur', cancel);
      inputEvents.forEach(type => document.removeEventListener(type, cancel, true));
    }
    function afterHistory() {
      window.removeEventListener('popstate', afterHistory);
      window.requestAnimationFrame(() => {
        if (!cancelled && container.classList.contains('active') && container.contains(title) &&
            document.activeElement === title) revealGoalControl(title, true);
        cancel();
      });
    }
    window.addEventListener('popstate', afterHistory);
    title.addEventListener('blur', cancel);
    inputEvents.forEach(type => document.addEventListener(type, cancel, true));
    timeout = window.setTimeout(cancel, 1500);
  }

  function revealReturnedGoalContext(opener, keyboardCancel) {
    if (!isMobileLayout() || document.activeElement !== opener) return;
    const card = opener.closest('.goal-card');
    const title = card && card.querySelector('.goal-title-btn');
    const filter = container.querySelector('.filter-bar');
    const scroller = document.scrollingElement || document.documentElement;
    if (!title || !filter || !scroller) return;
    const titleRect = title.getBoundingClientRect();
    const openerRect = opener.getBoundingClientRect();
    const filterRect = filter.getBoundingClientRect();
    if (titleRect.height <= 0 || openerRect.height <= 0 || filterRect.height <= 0) return;
    const header = document.getElementById('mobile-header');
    const headerRect = header ? header.getBoundingClientRect() : null;
    const overlaps = (rect, blocker) => blocker && blocker.width > 0 && blocker.height > 0 &&
      rect.top < blocker.bottom && rect.bottom > blocker.top &&
      rect.left < blocker.right && rect.right > blocker.left;
    const titleBehindFilter = opener !== title && overlaps(titleRect, filterRect);
    const root = document.documentElement;
    const vv = window.visualViewport;
    const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
    const openerCovered = keyboardCancel && (openerRect.top < offset ||
      overlaps(openerRect, filterRect) || overlaps(openerRect, headerRect));
    if (!titleBehindFilter && !openerCovered) return;
    const top = Math.max(filterRect.bottom, headerRect ? headerRect.bottom : 0,
      keyboardCancel ? offset : 0) + 8;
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
    const shift = Math.ceil(top - Math.min(titleRect.top, openerRect.top));
    if (titleBehindFilter && shift > 0 && shift <= scroller.scrollTop &&
        Math.max(titleRect.bottom, openerRect.bottom) + shift <= bottom - 8) {
      scroller.scrollTop -= shift;
      return;
    }
    const openerShift = Math.ceil(top - openerRect.top);
    if (openerCovered && openerShift > 0 && openerShift <= scroller.scrollTop &&
        openerRect.bottom + openerShift <= bottom - 8) {
      scroller.scrollTop -= openerShift;
    }
  }

  function saveGoalFromForm(keyboardSave) {
    if (!container) return;
    const titleEl = container.querySelector('#goal-title');
    if (titleEl && titleEl.hasAttribute('data-initial-goal-value') && !edit) return;
    if (edit && !currentGoal()) return discardGoalEdit();
    const editingId = edit && edit.id;
    const title = titleEl ? titleEl.value.trim() : '';
    const descEl = container.querySelector('#goal-desc');
    const description = descEl ? descEl.value.trim() : '';
    const pitfallsEl = container.querySelector('#goal-pitfalls');
    const pitfalls = pitfallsEl ? pitfallsEl.value.trim() : '';
    const catEl = container.querySelector('#goal-cat');
    const category = catEl ? catEl.value.trim() : '';
    const deadlineEl = container.querySelector('#goal-deadline');
    const deadline = deadlineEl ? deadlineEl.value : '';
    const statusEl = container.querySelector('#goal-status');
    const status = statusEl ? statusEl.value : 'active';
    const msInputs = Array.from(container.querySelectorAll('.milestone-input'));

    if (!title) {
      window.App.showToast(t('goals.title_required'), 'error');
      if (titleEl && document.activeElement !== titleEl) {
        try { titleEl.focus({ preventScroll: true }); }
        catch (err) { titleEl.focus(); }
        revealGoalControl(titleEl, true);
      }
      return;
    }

    const cancel = editingId && keyboardSave ? container.querySelector('#cancel-goal') : null;
    const origin = cancel && cancel._returnToGoal;
    const returnTo = origin && origin.id === editingId ? origin : null;

    let milestones = [];
    let savedMessage = '';
    if (editingId) {
      const updates = {};
      const msContainer = container.querySelector('#milestones-container');
      if (milestonesChanged(msContainer, msInputs)) {
        const existing = window.MJStorage.getItem('mj_goals', editingId);
        const existingMilestones = existing && Array.isArray(existing.milestones) ? existing.milestones : [];
        milestones = msInputs.map(input => {
          const inputId = (input.dataset && input.dataset.id) ||
            (typeof input.getAttribute === 'function' ? input.getAttribute('data-id') : '');
          const ex = existingMilestones.find(m => m.id === inputId);
          return { ...ex, id: inputId || window.MJStorage.generateId(), text: input.value.trim(), completed: ex ? ex.completed : false };
        }).filter(m => m.text);
        updates.milestones = milestones;
      }
      if (goalValueChanged(titleEl)) updates.title = title;
      if (goalValueChanged(descEl)) updates.description = description;
      if (goalValueChanged(pitfallsEl)) updates.pitfalls = pitfalls;
      if (goalValueChanged(catEl)) updates.category = category;
      if (goalValueChanged(deadlineEl)) updates.deadline = deadline;
      if (goalValueChanged(statusEl)) updates.status = status;
      window.MJStorage.updateItem('mj_goals', editingId, updates);
      savedMessage = t('goals.goal_updated');
    } else {
      milestones = msInputs.map(input => ({ id: window.MJStorage.generateId(), text: input.value.trim(), completed: false })).filter(m => m.text);
      const created = window.MJStorage.addItem('mj_goals', { title, description, pitfalls, category, deadline, status, milestones, tags: [] });
      if (created && created.id) markRecentlyAdded(created.id);
      savedMessage = t('goals.goal_created');
    }
    // The write is not durable yet. Discarding the editor now would take the typed
    // goal and its milestones away before storage has confirmed anything, so the
    // editor closes only once the write lands. A rejected write leaves it open.
    const closeEditor = () => {
      // Only now is the goal really saved, so only now is it announced.
      window.App.showToast(savedMessage, 'success');
      edit = null;
      if (!returnTo) {
        withTransition(render);
        return;
      }
      withTransition(() => {
        const restoreFocus = document.activeElement === keyboardSave &&
          container.classList.contains('active') && container.contains(keyboardSave);
        render();
        if (!restoreFocus) return;
        const opener = findGoalOpener(returnTo);
        if (opener && opener.getClientRects().length &&
            window.getComputedStyle(opener).visibility === 'visible') {
          opener.focus();
          revealGoalControl(opener);
          if (returnTo.selector === '.edit-btn') revealReturnedGoalContext(opener);
        }
      });
    };
    finishAfterWrite(closeEditor);
  }

  /**
   * Runs the follow-up only once the queued write has landed. A rejected write
   * leaves the caller's editor in place instead of closing it over lost content.
   */
  function finishAfterWrite(fn) {
    const pending = window.MJStorage && typeof window.MJStorage.pendingWrite === 'function'
      ? window.MJStorage.pendingWrite()
      : null;
    if (pending && typeof pending.then === 'function') {
      pending.then(ok => { if (ok) fn(); });
      return;
    }
    fn();
  }

  function openAddGoalFlow(fromEmptyState) {
    if (window.QuickCapture) {
      const filter = currentFilter;
      const revision = filterRevision;
      const onCreated = fromEmptyState === true && (filter === 'completed' || filter === 'paused')
        ? () => {
          if (container.classList.contains('active') && currentFilter === filter && filterRevision === revision) {
            selectFilter('active');
          }
        }
        : null;
      if (isMobileLayout() && typeof window.QuickCapture.open === 'function') {
        window.QuickCapture.open(onCreated ? { kind: 'goal', source: 'goals', onCreated } : { kind: 'goal', source: 'goals' });
        return;
      }
      if (!isMobileLayout() && typeof window.QuickCapture.focusInline === 'function') {
        window.QuickCapture.focusInline('goal', onCreated ? { preventScroll: true, onCreated } : undefined);
        return;
      }
    }
    edit = null;
    withTransition(renderForm);
  }

  function init() {
    setupGoalPlannerListeners();
    if (!container) return;

    container.addEventListener('focusin', function(e) {
      const field = e.target;
      const goalId = edit && edit.id;
      if (!goalId || !isMobileLayout() || !field || typeof field.matches !== 'function' ||
          !field.matches('input.milestone-input') || field.closest('section') !== container) return;
      const heading = container.querySelector('#edit-goal-heading');
      const list = container.querySelector('#milestones-container');
      if (!heading || !list || field.closest('#milestones-container') !== list) return;

      // A newly added row already gets an immediate reveal inside its click handler.
      Promise.resolve().then(() => {
        if (!edit || edit.id !== goalId || document.activeElement !== field ||
            !container.classList.contains('active') || !container.contains(field) ||
            container.querySelector('#edit-goal-heading') !== heading ||
            container.querySelector('#milestones-container') !== list ||
            field.closest('#milestones-container') !== list) return;
        if (window.App && typeof window.App.revealTextareaOnKeyboard === 'function') {
          window.App.revealTextareaOnKeyboard(field, container, isMobileLayout);
        }
      });
    });

    container.addEventListener('click', function(e) {
      if (e.target.closest('#btn-ai-goal-plan') && !e.target.closest('.quick-capture-inline-host')) {
        launchGoalPlanner();
        return;
      }
      const emptyAdd = e.target.closest('.empty-state-cta[data-empty-action="add-goal"]');
      if (e.target.closest('#add-goal-btn') || emptyAdd) {
        openAddGoalFlow(Boolean(emptyAdd));
        return;
      }
      const cancelGoal = e.target.closest('#cancel-goal');
      if (cancelGoal) {
        edit = null;
        const keyboardCancel = e.detail === 0 && document.activeElement === cancelGoal;
        withTransition(() => {
          const returnTo = keyboardCancel && document.activeElement === cancelGoal &&
            container.classList.contains('active') ? cancelGoal._returnToGoal : null;
          render();
          if (!returnTo) return;
          const opener = findGoalOpener(returnTo);
          if (opener) {
            opener.focus();
            revealReturnedGoalContext(opener, true);
          }
        });
        return;
      }
      const filter = e.target.closest('.filter-btn');
      if (filter) {
        const restoreFocus = e.detail === 0 && document.activeElement === filter && container.classList.contains('active');
        selectFilter(filter.dataset.filter);
        withTransition(() => {
          const stillFocused = restoreFocus && document.activeElement === filter;
          render();
          if (stillFocused) {
            const selected = container.querySelector('.filter-btn[aria-selected="true"]');
            if (selected) {
              try { selected.focus({ preventScroll: true }); } catch (err) { selected.focus(); }
            }
          }
        });
        return;
      }
      if (e.target.closest('#add-milestone-btn') && !e.target.closest('.quick-capture-inline-host')) {
        const msContainer = container.querySelector('#milestones-container');
        if (!msContainer) return;
        const msRow = createMilestoneRow(window.MJStorage.generateId(), '');
        if (msRow && msRow.classList) msRow.classList.add('item-new-appear');
        msContainer.appendChild(msRow);
        const inp = msRow && msRow.querySelector ? msRow.querySelector('.milestone-input') : null;
        if (inp && typeof inp.focus === 'function') {
          try { inp.focus({ preventScroll: true }); } catch (err) {}
          if (edit && document.activeElement === inp &&
              typeof document.elementFromPoint === 'function' && typeof inp.scrollIntoView === 'function') {
            revealGoalControl(inp, true);
          }
        }
        if (window.lucide) window.lucide.createIcons();
        syncEditorMilestoneNames(msContainer);
        return;
      }
      const removeMilestone = e.target.closest('.remove-ms-btn');
      if (removeMilestone && !e.target.closest('.quick-capture-inline-host')) {
        const msContainer = container.querySelector('#milestones-container');
        const row = removeMilestone.parentElement;
        if (!msContainer || !row || row.parentElement !== msContainer) return;
        let focusTarget = null;
        if (e.detail === 0 && document.activeElement === removeMilestone) {
          const next = row.nextElementSibling;
          const prev = row.previousElementSibling;
          focusTarget = (next && next.querySelector('.remove-ms-btn')) ||
            (prev && prev.querySelector('.remove-ms-btn')) ||
            container.querySelector('#add-milestone-btn');
        }
        row.remove();
        if (focusTarget) focusTarget.focus();
        return;
      }
      const saveGoal = e.target.closest('#save-goal');
      if (saveGoal) {
        const keyboardSave = e.isTrusted && e.detail === 0 && document.activeElement === saveGoal;
        saveGoalFromForm(keyboardSave ? saveGoal : null);
        return;
      }
      if (e.target.closest('.share-goal-btn')) {
        const id = e.target.closest('.goal-card').dataset.id;
        const goal = window.MJStorage.getItem('mj_goals', id);
        if (goal && window.Share) {
          window.Share.shareChallenge({
            type: 'goal',
            title: goal.title,
            days: 30
          });
        }
        return;
      }
      const editOpener = e.target.closest('.edit-btn, .goal-title-btn');
      if (editOpener) {
        const keyboardEntry = e.detail === 0 && document.activeElement === editOpener;
        const pointer = e.detail > 0;
        const returnTo = {
          id: editOpener.closest('.goal-card').dataset.id,
          selector: editOpener.classList.contains('goal-title-btn') ? '.goal-title-btn' : '.edit-btn'
        };
        const target = beginEdit(returnTo.id, returnTo);
        if (!target) return;
        withTransition(() => {
          if (edit !== target) return;
          const focusHeading = keyboardEntry && document.activeElement === editOpener &&
            container.classList.contains('active');
          renderForm();
          if (edit !== target) return;
          if (pointer && isMobileLayout() && container.classList.contains('active')) {
            const title = container.querySelector('#goal-title');
            const header = document.getElementById('mobile-header');
            const scroller = document.scrollingElement || document.documentElement;
            if (title && scroller) {
              const rect = title.getBoundingClientRect();
              const vv = window.visualViewport;
              const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
              const top = Math.max(offset, header ? header.getBoundingClientRect().bottom : 0) + 8;
              const inset = Math.max(0, parseFloat(document.documentElement.style.getPropertyValue('--kb-inset')) || 0);
              const bottom = Math.min(window.innerHeight - inset,
                vv && vv.height > 0 ? offset + vv.height : window.innerHeight) - 8;
              if (bottom > top) {
                const delta = rect.top < top ? Math.floor(rect.top - top) :
                  rect.bottom > bottom && rect.height <= bottom - top ? Math.ceil(rect.bottom - bottom) : 0;
                if (delta) scroller.scrollTop += delta;
              }
            }
          }
          if (focusHeading) {
            const heading = container.querySelector('#edit-goal-heading');
            if (heading) {
              heading.setAttribute('tabindex', '-1');
              heading.focus();
            }
          }
        });
        return;
      }
      if (e.target.closest('.delete-btn')) {
        const id = e.target.closest('.goal-card').dataset.id;
        window.App.confirmDelete(() => {
          window.MJStorage.deleteItem('mj_goals', id);
          withTransition(render, { removedId: id });
        });
        return;
      }
      const goalCard = e.target.closest('.goal-card');
      if (goalCard && !e.target.closest('button, input, label, select, textarea, a')) {
        const target = beginEdit(goalCard.dataset.id);
        if (target) withTransition(() => { if (edit === target) renderForm(); });
      }
    });

    container.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' && e.repeat && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
          container.classList.contains('active') && e.target && e.target === document.activeElement &&
          e.target.tagName === 'BUTTON') {
        const target = e.target;
        const cardOpener = target.closest('.goal-card') &&
          (target.classList.contains('edit-btn') || target.classList.contains('goal-title-btn'));
        const milestoneRemove = edit && target.classList.contains('remove-ms-btn') &&
          target.closest('#milestones-container');
        const emptyMilestoneAdd = edit && target.id === 'add-milestone-btn' &&
          !container.querySelector('#milestones-container .milestone-input');
        if (cardOpener || milestoneRemove || emptyMilestoneAdd) {
          // Saving or removing a row can hand focus to a button while Enter is still held.
          e.preventDefault();
          return;
        }
      }
      if (!e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
          !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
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

    });

    container.addEventListener('change', function(e) {
      if (e.target.classList.contains('ms-checkbox')) {
        const goalCard = e.target.closest('.goal-card');
        if (!goalCard) return;
        const goalId = goalCard.dataset.id;
        const msId = e.target.dataset.id;
        const goal = window.MJStorage.getItem('mj_goals', goalId);
        if (!goal || !goal.milestones) return;
        const ms = goal.milestones.find(m => m.id === msId);
        if (ms) {
          ms.completed = e.target.checked;
          window.MJStorage.updateItem('mj_goals', goalId, { milestones: goal.milestones });

          // Smooth milestone text strike-through
          const label = e.target.closest('label');
          const textSpan = label ? label.querySelector('.ms-text') : null;
          if (textSpan) {
            if (ms.completed) {
              textSpan.style.textDecoration = 'line-through';
              textSpan.style.opacity = '0.55';
            } else {
              textSpan.style.textDecoration = 'none';
              textSpan.style.opacity = '1';
            }
          }

          // Calculate new completion percentage
          const milestoneState = milestoneCompletion(goal);
          const newPercent = milestoneState.percent;

          const progressFill = goalCard.querySelector('.progress-fill');
          const progressBar = goalCard.querySelector('.progress-bar');
          const percentSpan = goalCard.querySelector('.goal-percent-text');

          if (progressBar) {
            progressBar.setAttribute('aria-valuenow', newPercent);
          }

          // Read current percentage for smooth count up
          let oldPercent = 0;
          if (percentSpan) {
            oldPercent = parseInt(percentSpan.textContent, 10) || 0;
          }

          // Animate progress bar fill smoothly
          if (progressFill) {
            progressFill.style.width = `${newPercent}%`;
            if (newPercent === 100) {
              progressFill.style.backgroundColor = 'var(--accent-success)';
              progressFill.classList.add('celebration');
            } else {
              progressFill.style.backgroundColor = 'var(--accent-primary)';
              progressFill.classList.remove('celebration');
            }
          }

          // Animate percentage text counter smoothly
          if (percentSpan) {
            animatePercentCounter(percentSpan, oldPercent, newPercent, 650);
          }

          // Goal status update & celebratory toast on 100%
          const statusBadge = goalCard.querySelector('.status-badge');
          if (milestoneState.allDone && goal.status === 'active') {
            // The milestone tick is saved; the goal is not completed until that write
            // lands, so the badge and the celebration wait for it.
            finishAfterWrite(() => {
              goal.status = 'completed';
              window.MJStorage.updateItem('mj_goals', goalId, { status: 'completed' });
              if (statusBadge) {
                statusBadge.className = 'status-badge completed';
                statusBadge.textContent = translateGoalStatus('completed');
              }
              if (window.App && window.App.showToast) {
                window.App.showToast(t('goals.completed_toast', 'Goal completed! Outstanding achievement.'), 'success');
              }
            });
          } else if (!milestoneState.allDone && goal.status === 'completed') {
            goal.status = 'active';
            window.MJStorage.updateItem('mj_goals', goalId, { status: 'active' });
            if (statusBadge) {
              statusBadge.className = 'status-badge active';
              statusBadge.textContent = translateGoalStatus('active');
            }
          }
        }
      }
    });
  }

  const percentCounterOwners = new WeakMap();

  function goalMotionIsReduced() {
    return Boolean(window.App && typeof window.App.prefersReducedMotion === 'function' && window.App.prefersReducedMotion());
  }

  /**
   * A goal is only complete when every milestone is done. Rounding the displayed
   * percentage made 199 of 200 milestones read as 100% and complete the goal while
   * one milestone was still unchecked, so the decision uses the counts and the
   * display never shows 100% unless it is really finished.
   */
  function milestoneCompletion(goal) {
    const milestones = goal && Array.isArray(goal.milestones) ? goal.milestones : [];
    const total = milestones.length;
    const completed = milestones.filter(m => m && m.completed).length;
    const allDone = total > 0 && completed === total;
    const percent = total === 0 ? 0 : (allDone ? 100 : Math.min(99, Math.round((completed / total) * 100)));
    return { total, completed, allDone, percent };
  }

  function animatePercentCounter(element, start, end, duration) {
    // A reversal before the first frame can start at the already-correct value.
    // It still needs to stop the previous counter from writing its stale target.
    if (start === end || goalMotionIsReduced()) {
      percentCounterOwners.delete(element);
      element.textContent = `${end}%`;
      return;
    }
    const owner = {};
    percentCounterOwners.set(element, owner);
    const startTime = performance.now();
    function tick(currentTime) {
      if (percentCounterOwners.get(element) !== owner) return;
      if (goalMotionIsReduced()) {
        element.textContent = `${end}%`;
        percentCounterOwners.delete(element);
        return;
      }
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // Quintic ease out for silky smooth feel
      const ease = 1 - Math.pow(1 - progress, 5);
      const value = Math.round(start + (end - start) * ease);
      element.textContent = `${value}%`;
      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        element.textContent = `${end}%`;
        percentCounterOwners.delete(element);
      }
    }
    requestAnimationFrame(tick);
  }

  function getLegacyDeadlineDay(deadline) {
    if (typeof deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(deadline)) return null;
    return window.Calendar && typeof window.Calendar.getCalendarDateKey === 'function'
      ? window.Calendar.getCalendarDateKey(deadline) : null;
  }

  function getDaysLeft(deadline) {
    if (!deadline) return '';
    const target = new Date(deadline);
    if (isNaN(target.getTime())) return '';

    const now = new Date();
    const msPerDay = 1000 * 60 * 60 * 24;
    const dateOnly = typeof deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(deadline);
    const timestampDay = dateOnly ? null : getLegacyDeadlineDay(deadline);
    let days;
    if (dateOnly || timestampDay) {
      if (dateOnly && target.toISOString().slice(0, 10) !== deadline) return '';
      const targetUTC = dateOnly ? target.getTime() : Date.parse(timestampDay + 'T00:00:00Z');
      const todayUTC = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      days = (targetUTC - todayUTC) / msPerDay;
    } else {
      days = Math.ceil((target.getTime() - now.getTime()) / msPerDay);
    }
    if (days < 0) return t('goals.overdue');
    if (days === 0) return t('goals.due_today');
    if (days === 1) return t('goals.day_left', '1 day left');
    return tCount('goals.days_left', days, { days }, '{days} days left');
  }

  function openGoalPlannerModal(plan, context) {
    activePlan = plan;
    if (context !== undefined) {
      activePlannerContext = context;
    }
    const modal = document.getElementById('modal-ai-goal-planner');
    if (!modal) return;

    const titleInput = document.getElementById('ai-goal-plan-title-input');
    const timeframeEl = document.getElementById('ai-goal-plan-timeframe');
    const pitfallsInput = document.getElementById('ai-goal-plan-pitfalls');
    const milestonesList = document.getElementById('ai-goal-plan-milestones-list');

    if (titleInput) titleInput.value = plan.goalTitle || '';
    if (timeframeEl) timeframeEl.textContent = plan.timeframe || t('ai.goal_timeframe_val', '30 Days');
    if (pitfallsInput) {
      pitfallsInput.value = Array.isArray(plan.pitfalls) ? plan.pitfalls.join('\n\n') : (plan.pitfalls || '');
    }

    if (milestonesList) {
      milestonesList.innerHTML = (plan.milestones || []).map((ms, msIdx) => `
        <div class="card" style="padding: 1rem; background: var(--bg-secondary); border: 1px solid var(--border);">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem;">
            <label style="display: flex; align-items: center; gap: 0.5rem; font-weight: 600; font-size: 0.95rem; cursor: pointer;">
              <input type="checkbox" class="ai-goal-ms-check" data-ms-idx="${msIdx}" checked style="accent-color: var(--accent-primary); width: 16px; height: 16px;">
              <span dir="auto">${window.escapeHTML(ms.title || `${t('goals.milestone_placeholder', 'Milestone')} ${msIdx + 1}`)}</span>
            </label>
            ${ms.targetDay ? `<span class="tag" style="font-size: 0.75rem; background: var(--accent-subtle); color: var(--accent-primary); font-weight: 600;">${window.escapeHTML(t('goals.plan_day', 'Day {day}', { day: ms.targetDay }))}</span>` : ''}
          </div>
          <div style="padding-inline-start: 1.5rem; display: flex; flex-direction: column; gap: 0.4rem;">
            ${(ms.tasks || []).map((tItem, tIdx) => `
              <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; color: var(--text-secondary); cursor: pointer;">
                <input type="checkbox" class="ai-goal-task-check" data-ms-idx="${msIdx}" data-t-idx="${tIdx}" checked style="accent-color: var(--accent-primary); width: 14px; height: 14px;">
                <span dir="auto">${window.escapeHTML(tItem)}</span>
              </label>
            `).join('')}
          </div>
        </div>
      `).join('');
    }

    window.App.openModal('modal-ai-goal-planner');
    if (window.lucide) window.lucide.createIcons();
  }

  // The plan's tasks are only really added once their writes land, so the count and the
  // confirmation wait for that instead of reporting what was attempted.
  function announcePlanApplied(milestoneCount, tasksCreated) {
    finishAfterWrite(() => {
      if (window.Tasks && document.getElementById('section-tasks') &&
          document.getElementById('section-tasks').classList.contains('active')) {
        window.Tasks.render();
      }
      window.App.showToast(t('goals.plan_applied', 'Plan applied with {milestones} milestones and {tasks} new tasks.', { milestones: milestoneCount, tasks: tasksCreated }), 'success');
      if (window.lucide) window.lucide.createIcons();
    });
  }

  function setupGoalPlannerListeners() {
    const applyBtn = document.getElementById('btn-apply-goal-plan');
    if (applyBtn) {
      applyBtn.addEventListener('click', () => {
        const plan = activePlan;
        if (!plan) return;

        const titleInput = document.getElementById('ai-goal-plan-title-input');
        const pitfallsInput = document.getElementById('ai-goal-plan-pitfalls');
        const updatedTitle = titleInput ? titleInput.value.trim() : (plan.goalTitle || '');
        const updatedPitfalls = pitfallsInput ? pitfallsInput.value.trim() : '';

        const selectedMsIndices = Array.from(document.querySelectorAll('.ai-goal-ms-check:checked'))
          .map(el => parseInt(el.dataset.msIdx, 10));
        const selectedTaskInputs = Array.from(document.querySelectorAll('.ai-goal-task-check:checked'));

        const ctx = (activePlannerContext && typeof activePlannerContext.getValues === 'function')
          ? activePlannerContext
          : getDefaultFormContext();
        if (!isCurrentGoalForm(ctx)) return;
        const currentVals = ctx.getValues() || {};
        const currentTitle = (currentVals.title || '').trim();
        const currentPitfalls = (currentVals.pitfalls || '').trim();
        const currentMilestones = Array.isArray(currentVals.milestones)
          ? currentVals.milestones.map(m => String(m || '').trim()).filter(Boolean)
          : [];
        const nextMilestones = selectedMsIndices
          .map(idx => (plan.milestones[idx] && plan.milestones[idx].title) || '')
          .map(title => title.trim())
          .filter(Boolean);

        const beforeText = [
          `Title: ${currentTitle}`,
          `Pitfalls: ${currentPitfalls}`,
          'Milestones:',
          ...(currentMilestones.length ? currentMilestones.map(item => `- ${item}`) : ['- (none)'])
        ].join('\n');
        const afterText = [
          `Title: ${updatedTitle}`,
          `Pitfalls: ${updatedPitfalls}`,
          'Milestones:',
          ...(nextMilestones.length ? nextMilestones.map(item => `- ${item}`) : ['- (none)'])
        ].join('\n');

        const commitGoalPlan = () => {
          if (!isCurrentGoalForm(ctx)) return false;
          if (typeof ctx.applyPlan === 'function') {
            ctx.applyPlan({
              title: updatedTitle,
              pitfalls: updatedPitfalls,
              milestones: nextMilestones,
              selectedMsIndices,
              plan
            });
            const msList = container && container.querySelector ? container.querySelector('#milestones-container') : null;
            if (msList) syncEditorMilestoneNames(msList);
          }

          const existingTasks = window.MJStorage.getData('mj_tasks');
          const existingTaskTitles = new Set(existingTasks.map(t => (t.title || '').trim().toLowerCase()));

          let tasksCreated = 0;
          selectedTaskInputs.forEach(el => {
            const msIdx = parseInt(el.dataset.msIdx, 10);
            const tIdx = parseInt(el.dataset.tIdx, 10);
            const ms = plan.milestones && plan.milestones[msIdx];
            const taskText = ms && ms.tasks ? ms.tasks[tIdx] : undefined;
            if (!taskText || !taskText.trim()) return;

            const cleanTaskText = taskText.trim();
            if (!existingTaskTitles.has(cleanTaskText.toLowerCase())) {
              window.MJStorage.addItem('mj_tasks', {
                title: cleanTaskText,
                description: `Generated for goal: ${updatedTitle}`,
                category: 'Personal',
                dueDate: null,
                priority: 'medium',
                status: 'todo',
                tags: ['goal-task']
              });
              existingTaskTitles.add(cleanTaskText.toLowerCase());
              tasksCreated++;
            }
          });

          announcePlanApplied(selectedMsIndices.length, tasksCreated);
        };

        const closePlanner = () => {
          if (window.App && window.App.closeModal) window.App.closeModal('modal-ai-goal-planner');
        };

        if (beforeText === afterText) {
          commitGoalPlan();
          closePlanner();
          return;
        }

        if (!window.AIAssistant || typeof window.AIAssistant.reviewTextChange !== 'function') {
          window.App.showToast(t('goals.review_open_failed', 'Could not open review. The goal was not changed.'), 'error');
          return;
        }

        if (typeof applyBtn.focus === 'function') applyBtn.focus();
        const opened = window.AIAssistant.reviewTextChange({
          goalPlanConfirmation: true,
          before: beforeText,
          after: afterText,
          subtitle: t('goals.review_subtitle', 'The goal form stays as it is until you choose Apply.'),
          onApply() {
            if (commitGoalPlan() === false) return false;
            setTimeout(closePlanner, 0);
          }
        });
        if (!opened) {
          commitGoalPlan();
          closePlanner();
        }
      });
    }
  }

    function syncEditorMilestoneNames(list) {
      if (!list || list.id !== 'milestones-container') return;
      const i18n = window.I18n;
      const buttons = list.querySelectorAll('.remove-ms-btn');
      const inputs = list.querySelectorAll('.milestone-input');
      for (let i = 0; i < buttons.length; i++) {
        const index = i + 1;
        const number = i18n && typeof i18n.formatNumber === 'function'
          ? i18n.formatNumber(index) : String(index);
        const label = t('quick_capture.remove_milestone_numbered', 'Remove milestone {number}', { number });
        if (buttons[i].getAttribute('aria-label') !== label) buttons[i].setAttribute('aria-label', label);
        const input = inputs[i];
        if (input) {
          const inputLabel = t('goals.milestone_numbered', 'Milestone {number}', { number });
          if (input.getAttribute('aria-label') !== inputLabel) input.setAttribute('aria-label', inputLabel);
        }
      }
    }

  // Any path that rebuilds the milestone list (planner, restore, undo) keeps the
  // numbered remove labels in step with the rows.
  function watchMilestoneNames() {
    if (typeof MutationObserver !== 'function' || !container) return;
    const list = container.querySelector('#milestones-container');
    if (!list || list._nameObserver) return;
    const observer = new MutationObserver(() => syncEditorMilestoneNames(list));
    observer.observe(list, { childList: true });
    list._nameObserver = observer;
  }

  function renderForm() {
    if (!container) return;
    syncGroupStateFromDom();
    const editingId = edit && edit.id;
    const goal = edit ? currentGoal() : { title: '', description: '', pitfalls: '', category: '', deadline: '', status: 'active', milestones: [] };
    
    if (!goal) return discardGoalEdit();
    const safeTitle = window.escapeHTML(goal.title || '');
    const safeDesc = window.escapeHTML(goal.description || '');
    const safePitfalls = window.escapeHTML(goal.pitfalls || '');
    const safeCat = window.escapeHTML(goal.category || '');
    const editorDeadline = getLegacyDeadlineDay(goal.deadline) || goal.deadline || '';
    const safeDeadline = window.escapeHTML(editorDeadline);

    let html = `
      <div class="section-header">
        <h2 class="section-title"${editingId ? ' id="edit-goal-heading"' : ''}>${editingId ? t('goals.edit_goal') : t('goals.new_goal')}</h2>
      </div>
      <div class="card" style="padding: 1.5rem; margin-bottom: 2rem;">
        <div style="display: grid; gap: 1rem;">
          <div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem;">
              <label for="goal-title" style="font-weight: 500; font-size: 0.9rem;">${t('common.title')}</label>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-ai-goal-plan" style="display: inline-flex; align-items: center; gap: 0.35rem; font-size: 0.775rem; padding: 3px 8px;">
                <i data-lucide="sparkles" style="width: 13px; height: 13px; color: var(--accent-primary);"></i> ${t('goals.ai_action_planner')}
              </button>
            </div>
            <input type="text" id="goal-title" class="input" dir="auto" placeholder="${t('goals.goal_title_placeholder')}" aria-label="${window.escapeHTML(t('goals.goal_title_placeholder', 'What do you want to accomplish?'))}" value="${safeTitle}">
          </div>
          <textarea id="goal-desc" class="textarea" dir="auto" placeholder="${t('goals.description_placeholder')}" aria-label="${window.escapeHTML(t('goals.description_placeholder', 'Description'))}">${safeDesc}</textarea>
          
          <div>
            <label for="goal-pitfalls" style="display: block; margin-bottom: 0.5rem; font-weight: 500; font-size: 0.9rem;">${t('quick_capture.pitfalls_optional', t('goals.pitfalls_label'))}</label>
            <textarea id="goal-pitfalls" class="textarea" dir="auto" placeholder="${t('goals.pitfalls_placeholder')}" style="border-inline-start: 3px solid var(--accent-primary);">${safePitfalls}</textarea>
          </div>

          <div class="responsive-form-grid">
            <input type="text" id="goal-cat" class="input" dir="auto" placeholder="${t('goals.category_placeholder')}" aria-label="${window.escapeHTML(t('goals.category_placeholder', 'Category'))}" value="${safeCat}">
            <input type="date" id="goal-deadline" class="input" aria-label="${window.escapeHTML(t('goals.deadline', 'Target Deadline'))}" value="${safeDeadline}">
            <select id="goal-status" class="select" aria-label="${window.escapeHTML(t('goals.status_aria', 'Goal status'))}">
              <option value="active" ${goal.status === 'active' ? 'selected' : ''}>${t('goals.status_active')}</option>
              <option value="completed" ${goal.status === 'completed' ? 'selected' : ''}>${t('goals.status_completed')}</option>
              <option value="paused" ${goal.status === 'paused' ? 'selected' : ''}>${t('goals.status_paused')}</option>
            </select>
          </div>
          <div>
            <h4>${t('goals.milestones')}</h4>
            <div id="milestones-container">
              ${(goal.milestones || []).map(m => `
                <div style="display:flex; gap: 0.5rem; margin-bottom: 0.5rem;">
                  <input type="text" class="input milestone-input" dir="auto" data-id="${window.escapeHTML(m.id)}" value="${window.escapeHTML(m.text || '')}" aria-label="${window.escapeHTML(t('goals.milestone_placeholder', 'Milestone'))}" style="flex:1;">
                  <button class="btn btn-icon remove-ms-btn" type="button" aria-label="${window.escapeHTML(t('goals.remove_milestone', 'Remove milestone'))}"><i data-lucide="x"></i></button>
                </div>
              `).join('')}
            </div>
            <button id="add-milestone-btn" class="btn btn-secondary btn-sm" type="button">${t('goals.add_milestone')}</button>
          </div>
          <div style="display: flex; gap: 1rem; justify-content: flex-end; margin-top: 1rem;">
            <button id="cancel-goal" class="btn btn-secondary">${t('common.cancel')}</button>
            <button id="save-goal" class="btn btn-primary">${t('goals.save_goal')}</button>
          </div>
        </div>
      </div>
    `;
    container.innerHTML = html;

    // Defense-in-depth: assign DOM properties directly to ensure values are exact
    const titleInput = container.querySelector('#goal-title');
    if (titleInput) {
      titleInput.value = goal.title || '';
      if (typeof titleInput.addEventListener === 'function') {
        titleInput.addEventListener('keydown', function(e) {
          if (container.querySelector('#goal-title') !== titleInput) return;
          if (e.key === 'Enter' && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
              !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
            if (typeof e.preventDefault === 'function') e.preventDefault();
            if (e.isTrusted && editingId && document.activeElement === titleInput &&
                container.classList.contains('active') && container.contains(titleInput)) {
              saveGoalFromForm(titleInput);
              return;
            }
            const saveBtn = container.querySelector('#save-goal');
            if (saveBtn && typeof saveBtn.click === 'function') {
              saveBtn.click();
            } else {
              saveGoalFromForm();
            }
          }
        });
      }
    }
    const descInput = container.querySelector('#goal-desc');
    if (descInput) descInput.value = goal.description || '';
    const pitfallsInput = container.querySelector('#goal-pitfalls');
    if (pitfallsInput) pitfallsInput.value = goal.pitfalls || '';
    const catInput = container.querySelector('#goal-cat');
    if (catInput) catInput.value = goal.category || '';
    [titleInput, descInput, pitfallsInput, catInput].forEach(field => {
      if (!field || typeof field.addEventListener !== 'function') return;
      field.addEventListener('focus', () => {
        Promise.resolve().then(() => {
          if (window.App && typeof window.App.revealTextareaOnKeyboard === 'function') {
            window.App.revealTextareaOnKeyboard(field, container, isMobileLayout);
          }
        });
      });
    });
    const deadlineInput = container.querySelector('#goal-deadline');
    if (deadlineInput) deadlineInput.value = editorDeadline;

    // Assign milestone values directly
    const msInputs = container.querySelectorAll('.milestone-input');
    (goal.milestones || []).forEach((m, idx) => {
      if (msInputs[idx]) msInputs[idx].value = m.text || '';
    });

    enhanceSelects();
    const msContainer = container.querySelector('#milestones-container');
    if (edit) {
      const status = container.querySelector('#goal-status');
      const controls = [titleInput, descInput, pitfallsInput, catInput, deadlineInput, status];
      recordInitialGoalValues(controls);
      if (edit.controls) {
        controls.forEach((field, i) => { field.value = edit.controls[i].value; });
        if (window.ThemedSelect && window.ThemedSelect.sync) window.ThemedSelect.sync(status);
        // Keep the original input identities used by the milestone change check.
        if (msContainer && edit.list) {
          msContainer.textContent = '';
          Array.from(edit.list.children).forEach(row => msContainer.appendChild(row));
          msContainer._initialMilestones = edit.list._initialMilestones;
        }
      } else if (msContainer) {
        msContainer._initialMilestones = Array.from(msInputs).map(input => ({ input, value: input.value }));
      }
      edit.controls = controls;
      edit.list = msContainer;
      if (edit.origin) container.querySelector('#cancel-goal')._returnToGoal = edit.origin;
    }
    if (msContainer) syncEditorMilestoneNames(msContainer);
    watchMilestoneNames();
    if (window.lucide) window.lucide.createIcons();
  }

  function render() {
    if (!container) return;
    if (edit && edit.controls && (edit.controls.some(goalValueChanged) ||
        milestonesChanged(edit.list, Array.from(edit.list.querySelectorAll('.milestone-input'))))) {
      return renderForm();
    }
    edit = null;
    syncGroupStateFromDom();

    const goals = window.MJStorage.getData('mj_goals');
    let filtered = goals;
    if (currentFilter !== 'all') {
      filtered = goals.filter(g => g.status === currentFilter);
    }

    let html = `
      <div class="section-header">
        <h2 class="section-title">${t('goals.title')}</h2>
        <button id="add-goal-btn" class="btn btn-primary">${t('goals.add_goal')}</button>
      </div>

      <div class="filter-bar" style="margin-bottom: 1rem; display: flex; gap: 1rem;" role="tablist" aria-label="${window.escapeHTML(t('goals.title', 'Goals'))}">
        <button type="button" class="btn filter-btn ${currentFilter === 'all' ? 'btn-primary' : 'btn-secondary'}" data-filter="all" role="tab" aria-selected="${currentFilter === 'all'}" tabindex="${currentFilter === 'all' ? 0 : -1}">${t('common.all', 'All')}</button>
        <button type="button" class="btn filter-btn ${currentFilter === 'active' ? 'btn-primary' : 'btn-secondary'}" data-filter="active" role="tab" aria-selected="${currentFilter === 'active'}" tabindex="${currentFilter === 'active' ? 0 : -1}">${t('goals.status_active')}</button>
        <button type="button" class="btn filter-btn ${currentFilter === 'completed' ? 'btn-primary' : 'btn-secondary'}" data-filter="completed" role="tab" aria-selected="${currentFilter === 'completed'}" tabindex="${currentFilter === 'completed' ? 0 : -1}">${t('goals.status_completed')}</button>
        <button type="button" class="btn filter-btn ${currentFilter === 'paused' ? 'btn-primary' : 'btn-secondary'}" data-filter="paused" role="tab" aria-selected="${currentFilter === 'paused'}" tabindex="${currentFilter === 'paused' ? 0 : -1}">${t('goals.status_paused')}</button>
      </div>

      <div class="quick-capture-inline-host" data-qc-kind="goal">${window.QuickCapture && typeof window.QuickCapture.getInlineHtml === 'function' ? window.QuickCapture.getInlineHtml('goal') : ''}</div>

      <div class="card-grid">
        ${(() => {
          function renderGoal(g) {
            const total = g.milestones ? g.milestones.length : 0;
            const completed = g.milestones ? g.milestones.filter(m => m.completed).length : 0;
            const percent = total === 0 ? (g.status === 'completed' ? 100 : 0) : Math.round((completed / total) * 100);
            const goalAriaLabel = window.escapeHTML(t('cards.open_goal', 'Open goal: {title}', { title: g.title || '' }));
            const categoryLabel = translateCategory(g.category);
            const daysLeftText = getDaysLeft(g.deadline);
            const isOverdue = Boolean(g.deadline && daysLeftText === t('goals.overdue'));
            const statusLabel = translateGoalStatus(g.status);
            const shareLabel = window.escapeHTML(t('goals.share_challenge', 'Invite a friend to this goal'));
            const editLabel = window.escapeHTML(t('goals.edit_goal', 'Edit Goal'));
            const deleteLabel = window.escapeHTML(t('common.delete', 'Delete'));
            return `
            <div class="goal-card card${g.id === lastAddedGoalId ? ' item-new-appear' : ''}" data-id="${window.escapeHTML(g.id)}" style="padding: 1.5rem; display: flex; flex-direction: column; gap: 1rem; cursor: pointer; view-transition-name: goal-${window.escapeHTML(g.id)};">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 0.75rem; flex-wrap: wrap;">
                <div style="min-width: 0;">
                  <h3 style="margin: 0 0 0.5rem 0;" dir="auto"><button type="button" class="goal-title-btn" aria-label="${goalAriaLabel}">${window.escapeHTML(g.title)}</button></h3>
                  <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
                    ${sampleBadgeHtml(g)}
                    ${categoryLabel ? `<span class="tag goal-category-tag" style="background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem;" dir="auto">${window.escapeHTML(categoryLabel)}</span>` : ''}
                    ${daysLeftText ? `<span class="tag ${isOverdue ? 'text-danger' : ''}" style="background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem;">${window.escapeHTML(daysLeftText)}</span>` : ''}
                    <span class="status-badge ${window.escapeHTML(g.status)}" style="background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem; text-transform: capitalize;">${window.escapeHTML(statusLabel)}</span>
                  </div>
                </div>
                <div style="display: flex; gap: 0.5rem;">
                  <button class="btn-icon share-goal-btn" title="${shareLabel}" aria-label="${shareLabel}: ${window.escapeHTML(g.title)}" style="background:none;border:none;cursor:pointer;color:var(--text-secondary);"><i data-lucide="users"></i></button>
                  <button class="btn-icon edit-btn" title="${editLabel}" aria-label="${editLabel}: ${window.escapeHTML(g.title)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="edit-2"></i></button>
                  <button class="btn-icon delete-btn" title="${deleteLabel}" aria-label="${deleteLabel}: ${window.escapeHTML(g.title)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="trash-2"></i></button>
                </div>
              </div>
              ${g.description ? `<p class="goal-card-prose" style="margin: 0; color: var(--text-secondary); line-height: 1.5;" dir="auto">${window.escapeHTML(g.description)}</p>` : ''}
              ${g.pitfalls ? `
                <div style="background: rgba(255, 82, 82, 0.05); border-inline-start: 3px solid var(--accent-secondary); padding: 0.75rem 1rem; border-start-start-radius: 0; border-start-end-radius: var(--radius-sm); border-end-end-radius: var(--radius-sm); border-end-start-radius: 0;">
                  <div style="font-weight: 600; font-size: 0.75rem; color: var(--accent-secondary); margin-bottom: 0.35rem; text-transform: uppercase; letter-spacing: 0.05em;">${t('goals.guardrails')}</div>
                  <p class="goal-card-prose" style="margin: 0; font-size: 0.9rem; color: var(--text-primary); line-height: 1.4;" dir="auto">${window.escapeHTML(g.pitfalls)}</p>
                </div>
              ` : ''}
              <div>
                <div style="display:flex; justify-content:space-between; font-size:0.9rem; margin-bottom: 0.25rem;">
                  <span style="font-weight: 500;">${t('goals.progress')}</span>
                  <span class="goal-percent-text" style="font-weight: 600; color: ${percent === 100 ? 'var(--accent-success)' : 'var(--text-primary)'}; transition: color 0.3s ease;">${percent}%</span>
                </div>
                <div class="progress-bar" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100" aria-label="${window.escapeHTML(g.title)} ${window.escapeHTML(t('goals.progress', 'Progress'))}" style="background: var(--bg-tertiary); border-radius: var(--radius-full); height: 8px; overflow: hidden; position: relative;">
                  <div class="progress-fill ${percent === 100 ? 'celebration' : ''}" style="background: ${percent === 100 ? 'var(--accent-success)' : 'var(--accent-primary)'}; height: 100%; width: ${percent}%;"></div>
                </div>
              </div>
              ${g.milestones && g.milestones.length > 0 ? `
                <div style="margin-top: 0.5rem; display: flex; flex-direction: column; gap: 0.5rem;">
                  ${g.milestones.map(m => `
                    <label class="goal-milestone-label" style="display: flex; align-items: center; gap: 0.6rem; cursor: pointer; user-select: none;">
                      <input type="checkbox" class="ms-checkbox" data-id="${window.escapeHTML(m.id)}" ${m.completed ? 'checked' : ''} aria-label="${window.escapeHTML(t('goals.milestone_placeholder', 'Milestone'))}: ${window.escapeHTML(m.text)}" style="accent-color: var(--accent-primary); width: 16px; height: 16px; cursor: pointer;">
                      <span class="ms-text" style="transition: opacity 0.25s ease, text-decoration 0.25s ease, color 0.25s ease; ${m.completed ? 'text-decoration: line-through; opacity: 0.55;' : ''}" dir="auto">${window.escapeHTML(m.text)}</span>
                    </label>
                  `).join('')}
                </div>
              ` : ''}
            </div>
            `;
          }

          if (filtered.length === 0) {
            const isEmptyWorkspace = goals.length === 0;
            const emptyTitle = isEmptyWorkspace
              ? t('goals.empty_title', 'No goals yet')
              : t('goals.no_goals_found', 'No goals found.');
            const emptySubtitle = isEmptyWorkspace
              ? t('goals.empty_subtitle', 'Set a meaningful goal with milestones and guardrails to stay on track.')
              : t('goals.empty_filtered_subtitle', 'No goals match this filter right now.');
            return `
              <div class="empty-state empty-state-block" style="grid-column: 1 / -1;">
                <i data-lucide="target" class="empty-state-icon" aria-hidden="true"></i>
                <h3 class="empty-state-title">${window.escapeHTML(emptyTitle)}</h3>
                <p class="empty-state-subtitle">${window.escapeHTML(emptySubtitle)}</p>
                <button type="button" class="btn btn-primary empty-state-cta" data-empty-action="add-goal">${window.escapeHTML(t('goals.add_goal', 'Add Goal'))}</button>
              </div>
            `;
          }

          if (isMobileLayout() && currentFilter === 'all') {
            const active = filtered.filter(g => g.status === 'active');
            const completed = filtered.filter(g => g.status === 'completed');
            const others = filtered.filter(g => g.status !== 'active' && g.status !== 'completed');

            let groupsHtml = '';
            if (active.length > 0) {
              const activeExpanded = isGroupExpanded('group-goals-active');
              const activeCollapsedClass = activeExpanded ? '' : ' collapsed';
              groupsHtml += `
                <button type="button" class="mobile-group-header${activeCollapsedClass}" data-target="group-goals-active" aria-expanded="${activeExpanded ? 'true' : 'false'}" style="grid-column: 1 / -1;">
                  <span>${t('mobile.active') || 'Active'} (${active.length})</span>
                  <i data-lucide="chevron-down"></i>
                </button>
                <div class="mobile-group-items${activeCollapsedClass}" id="group-goals-active" style="grid-column: 1 / -1; display: contents;">
                  ${active.map(renderGoal).join('')}
                </div>
              `;
            }
            if (completed.length > 0) {
              const completedExpanded = isGroupExpanded('group-goals-completed');
              const completedCollapsedClass = completedExpanded ? '' : ' collapsed';
              groupsHtml += `
                <button type="button" class="mobile-group-header${completedCollapsedClass}" data-target="group-goals-completed" aria-expanded="${completedExpanded ? 'true' : 'false'}" style="grid-column: 1 / -1;">
                  <span>${t('mobile.completed') || 'Completed'} (${completed.length})</span>
                  <i data-lucide="chevron-down"></i>
                </button>
                <div class="mobile-group-items${completedCollapsedClass}" id="group-goals-completed" style="grid-column: 1 / -1; display: contents;">
                  ${completed.map(renderGoal).join('')}
                </div>
              `;
            }
            if (others.length > 0) {
              groupsHtml += others.map(renderGoal).join('');
            }
            return groupsHtml || filtered.map(renderGoal).join('');
          }
          return filtered.map(renderGoal).join('');
        })()}
      </div>
    `;

    container.innerHTML = html;
    lastAddedGoalId = null;
    if (window.QuickCapture && typeof window.QuickCapture.initInline === 'function') {
      window.QuickCapture.initInline(container, 'goal');
    }
    enhanceSelects();
    if (window.App && window.App.renderListIcons) window.App.renderListIcons(container);
    else if (window.lucide) window.lucide.createIcons({ root: container });
  }

  return { init, render, discardGoalEdit, withTransition, markRecentlyAdded, leaveSection, launchGoalPlanner, revealKeywordGoal, getCategoryLabel: translateCategory, milestoneCompletion, finishAfterWrite, _saveGoalFromForm: saveGoalFromForm, _announcePlanApplied: announcePlanApplied };
})();
