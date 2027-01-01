window.Progress = (function() {
  const container = document.getElementById('section-progress');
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

  // Pre-defined vibrant colors for the habit picker
  const vividColors = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899'];
  const habitColorKeys = [
    'braindump.color_blue', 'braindump.color_green',
    'progress.color_amber', 'progress.color_red',
    'braindump.color_purple', 'braindump.color_pink'
  ];
  let selectedColor = vividColors[0];
  let openingHabitColor = null;

  // Map legacy pastel colors (from old dummy data) to vibrant colors
  const legacyMap = {
    '#FFF9C4': '#F59E0B',
    '#B3E5FC': '#3B82F6',
    '#C8E6C9': '#10B981',
    '#F8BBD0': '#EC4899',
    '#E1BEE7': '#8B5CF6',
    '#FFE0B2': '#F97316'
  };

  // Safe local date parsing
  function getLocalDateString(dateObj) {
    if (typeof window !== 'undefined' && typeof window.getLocalDateStr === 'function') {
      return window.getLocalDateStr(dateObj);
    }
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.getLocalDateStr === 'function') {
      return window.MJStorage.getLocalDateStr(dateObj);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.getLocalDateStr === 'function') {
      return globalThis.getLocalDateStr(dateObj);
    }
    const d = (dateObj instanceof Date) ? dateObj : (dateObj ? new Date(dateObj) : new Date());
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + 
           String(d.getMonth() + 1).padStart(2, '0') + '-' + 
           String(d.getDate()).padStart(2, '0');
  }

  function getLocalToday() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function isStarterItem(item) {
    if (window.StarterContent && typeof window.StarterContent.isStarterItem === 'function') {
      return window.StarterContent.isStarterItem(item);
    }
    return !!(item && (item.isStarter === true || item.is_starter === true));
  }

  function sampleBadgeHtml(item) {
    if (!isStarterItem(item)) return '';
    if (window.StarterContent && typeof window.StarterContent.getSampleBadgeHtml === 'function') {
      return window.StarterContent.getSampleBadgeHtml();
    }
    const label = t('starter.sample_badge', 'Sample');
    return '<span class="tag starter-badge" data-starter-badge="true">' + window.escapeHTML(label) + '</span>';
  }

  // A day counts as logged whether it sits in entries or in history, matching the
  // shared streak calculation. Falls back when the storage module is a stub.
  function habitDayLogged(habit, dateKey) {
    if (!habit || !dateKey) return false;
    if (window.MJStorage && typeof window.MJStorage.isHabitDayLogged === 'function') {
      return window.MJStorage.isHabitDayLogged(habit, dateKey);
    }
    const entries = habit.entries || {};
    const history = habit.history || {};
    return Boolean(entries[dateKey] || history[dateKey]);
  }

  function toggleHabitDate(habitId, dateStr) {
    if (!habitId || !dateStr || !window.MJStorage) return null;
    const habit = window.MJStorage.getItem('mj_habits', habitId);
    if (!habit) return null;
    const entries = { ...(habit.entries || {}) };
    const history = { ...(habit.history || {}) };
    const isNowCompleted = !habitDayLogged(habit, dateStr);
    if (isNowCompleted) {
      entries[dateStr] = true;
    } else {
      // Clear the day wherever it was recorded, so unchecking a day that came in
      // through history actually undoes the completion the streak counts.
      delete entries[dateStr];
      delete history[dateStr];
    }
    window.MJStorage.updateItem('mj_habits', habitId, { entries, history });
    if (typeof window !== 'undefined' && window.Reminders && typeof window.Reminders.updateRemindersBadge === 'function') {
      window.Reminders.updateRemindersBadge();
    }
    return { habit, entries, isNowCompleted };
  }

  function isMobileLayout() {
    return window.MobileNav && typeof window.MobileNav.isMobile === 'function'
      ? window.MobileNav.isMobile()
      : (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768);
  }

  function getNarrowWeekday(dayIdx, fallbackLetter) {
    try {
      const locale = (typeof window !== 'undefined' && window.I18n && typeof window.I18n.getLocale === 'function')
        ? window.I18n.getLocale()
        : undefined;
      if (locale && typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
        // 2024-01-07 is a Sunday (dayIdx 0)
        const refDate = new Date(2024, 0, 7 + dayIdx);
        return new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(refDate);
      }
    } catch (err) {}
    return fallbackLetter;
  }

  function setHabitDisclosure(expanded) {
    container.querySelectorAll('#add-habit-btn, [data-empty-action="add-habit"]').forEach(button => {
      button.setAttribute('aria-expanded', String(expanded));
    });
  }

  function selectHabitColor(color) {
    selectedColor = color;
    container.querySelectorAll('.habit-color-circle').forEach(swatch => {
      const selected = swatch.dataset.color === selectedColor;
      swatch.setAttribute('aria-pressed', String(selected));
      swatch.style.border = selected ? '2px solid var(--text-primary)' : '1px solid var(--border)';
      if (selected) swatch.classList.add('selected');
      else swatch.classList.remove('selected');
    });
  }

  // Cancel restores the opening swatch. Workspace changes start with the default.
  function discardHabitDraft(color = vividColors[0]) {
    openingHabitColor = null;
    if (!container) return;
    selectHabitColor(color);
    const panel = document.getElementById('habit-form-panel');
    if (!panel) return;
    panel.querySelector('#habit-name').value = '';
    panel.style.display = 'none';
    setHabitDisclosure(false);
  }

  // A habit is only announced and the form only closes once the write landed, so a
  // refused save leaves the typed name in place instead of claiming a habit that is not
  // there.
  function addHabitWhenSaved(name, color, onSaved) {
    const created = window.MJStorage.addItem('mj_habits', { name, color, entries: {} });
    const run = typeof onSaved === 'function' ? onSaved : () => {};
    const pending = window.MJStorage && typeof window.MJStorage.pendingWrite === 'function'
      ? window.MJStorage.pendingWrite()
      : null;
    if (pending && typeof pending.then === 'function') {
      pending.then(ok => { if (ok) run(); }, () => {});
      return created;
    }
    run();
    return created;
  }

  function init() {
    if (!container) return;

    function withTransition(renderFn) {
      if (document.startViewTransition) {
        document.startViewTransition(renderFn);
      } else {
        renderFn();
      }
    }

    const emptyHabitAdd = '.empty-state-cta[data-empty-action="add-habit"]';
    let openedFromEmptyHabitAdd = false;
    let stopHabitReveal = null;

    function armHabitKeyboardReveal(panel, name) {
      if (stopHabitReveal) stopHabitReveal();
      if (!isMobileLayout()) return;
      const root = document.documentElement;
      const vv = window.visualViewport;
      let timer;
      const observer = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null;
      const expiry = setTimeout(stop, 2000);

      function stop() {
        clearTimeout(timer);
        clearTimeout(expiry);
        if (observer) observer.disconnect();
        if (vv && typeof vv.removeEventListener === 'function') vv.removeEventListener('resize', schedule);
        name.removeEventListener('blur', stop);
        window.removeEventListener('touchmove', stop, true);
        window.removeEventListener('wheel', stop, true);
        if (stopHabitReveal === stop) stopHabitReveal = null;
      }

      function schedule() {
        clearTimeout(timer);
        timer = setTimeout(reveal, 100);
      }

      function reveal() {
        if (!container.classList.contains('active') || document.activeElement !== name ||
            !name.isConnected || !isMobileLayout() || !panel.getClientRects().length) return stop();
        const inset = parseFloat(root.style.getPropertyValue('--kb-inset')) || 0;
        if (!root.classList.contains('kb-open') && inset <= 120) return;
        const vvh = parseFloat(root.style.getPropertyValue('--vvh'));
        const offset = vv && vv.offsetTop > 0 ? vv.offsetTop : 0;
        const header = document.getElementById('mobile-header');
        const top = Math.max(offset, header ? header.getBoundingClientRect().bottom : 0) + 8;
        const bottom = Math.min(window.innerHeight - inset,
          vv && vv.height > 0 ? offset + vv.height : window.innerHeight,
          vvh > 0 ? offset + vvh : window.innerHeight) - 8;
        if (bottom <= top) return;

        const field = name.getBoundingClientRect();
        const save = panel.querySelector('#save-habit').getBoundingClientRect();
        const cancel = panel.querySelector('#cancel-habit').getBoundingClientRect();
        const end = Math.max(field.bottom, save.bottom, cancel.bottom);
        const target = end - field.top <= bottom - top ? end : field.bottom;
        const down = Math.max(0, Math.ceil(target - bottom));
        const allowedDown = Math.max(0, Math.floor(field.top - top));
        const delta = field.top < top ? Math.floor(field.top - top) : Math.min(down, allowedDown);
        stop();
        if (delta) (document.scrollingElement || root).scrollTop += delta;
      }

      stopHabitReveal = stop;
      if (observer) observer.observe(root, { attributes: true,
        attributeFilter: ['class', 'style', 'data-native-kb-inset'] });
      if (vv && typeof vv.addEventListener === 'function') vv.addEventListener('resize', schedule);
      name.addEventListener('blur', stop);
      window.addEventListener('touchmove', stop, { capture: true, passive: true });
      window.addEventListener('wheel', stop, { capture: true, passive: true });
      schedule();
    }

    function closeHabitForm(update, e) {
      if (stopHabitReveal) stopHabitReveal();
      const panel = document.getElementById('habit-form-panel');
      const active = document.activeElement;
      if (!e || e.detail !== 0 || !panel || !panel.contains(active) ||
          !container.classList.contains('active')) {
        withTransition(update);
        return;
      }

      // Complete keyboard closure before the next Tab can land on the page body.
      update();
      if (!container.classList.contains('active') ||
          (document.activeElement !== document.body && document.activeElement !== active)) return;
      if (isMobileLayout() && window.MobileNav && typeof window.MobileNav.syncFormOpen === 'function') {
        window.MobileNav.syncFormOpen('progress');
      }
      const origin = openedFromEmptyHabitAdd ? container.querySelector(emptyHabitAdd) : null;
      const primary = document.getElementById(isMobileLayout() ? 'mobile-fab' : 'add-habit-btn');
      const visible = node => node && !node.disabled && node.offsetWidth &&
        window.getComputedStyle(node).visibility === 'visible';
      const target = visible(origin) ? origin : visible(primary) ? primary : null;
      if (target) target.focus();
    }

    function openAddHabitFlow() {
      const panel = document.getElementById('habit-form-panel');
      if (!panel) return;
      if (panel.style.display !== 'block') openingHabitColor = selectedColor;
      // Reveal before focusing so mobile keyboards can open in the original tap.
      panel.style.display = 'block';
      const habitName = document.getElementById('habit-name');
      if (habitName && typeof habitName.focus === 'function') {
        armHabitKeyboardReveal(panel, habitName);
        try {
          habitName.focus({ preventScroll: true });
        } catch (err) {
          habitName.focus();
        }
        if (isMobileLayout()) {
          const header = document.getElementById('mobile-header');
          const viewport = window.visualViewport;
          const viewportTop = viewport ? viewport.offsetTop : 0;
          const visibleTop = Math.max(viewportTop, header ? header.getBoundingClientRect().bottom : 0) + 12;
          const visibleBottom = viewportTop + (viewport ? viewport.height : window.innerHeight) - 12;
          const nameBounds = habitName.getBoundingClientRect();
          if (nameBounds.top < visibleTop || nameBounds.bottom > visibleBottom) {
            window.scrollBy(0, nameBounds.top - visibleTop);
          }
        }
      }
    }

    container.addEventListener('keydown', function(e) {
      // Renders replace these buttons; cancel native repeat on the focused replacement too.
      if (e.key === 'Enter' && e.repeat && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 &&
          e.target && e.target.classList &&
          (e.target.classList.contains('habit-toggle-today-btn') || e.target.classList.contains('habit-cell'))) {
        e.preventDefault();
        return;
      }
      if (e.target.id !== 'habit-name' || e.key !== 'Enter' || e.defaultPrevented ||
          !e.cancelable || e.isComposing || e.keyCode === 229 || e.repeat ||
          e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const save = container.querySelector('#save-habit');
      if (save) {
        e.preventDefault();
        save.click();
      }
    });

    container.addEventListener('click', function(e) {
      const emptyAdd = e.target.closest(emptyHabitAdd);
      if (e.target.closest('#add-habit-btn') || emptyAdd) {
        openedFromEmptyHabitAdd = !!emptyAdd;
        openAddHabitFlow();
        return;
      }
      if (e.target.closest('.empty-state-cta[data-empty-action="add-goal"]')) {
        if (isMobileLayout() && window.QuickCapture && typeof window.QuickCapture.open === 'function') {
          window.QuickCapture.open({ kind: 'goal', source: 'progress' });
          return;
        }
        if (window.App && typeof window.App.navigate === 'function') {
          window.App.navigate('goals');
        }
        if (window.QuickCapture && typeof window.QuickCapture.focusInline === 'function') {
          window.QuickCapture.focusInline('goal');
        } else {
          const addGoalBtn = document.getElementById('add-goal-btn');
          if (addGoalBtn) addGoalBtn.click();
        }
        return;
      }
      if (e.target.closest('#cancel-habit')) {
        closeHabitForm(() => discardHabitDraft(openingHabitColor || selectedColor), e);
      }
      const swatch = e.target.closest('.habit-color-circle');
      if (swatch) selectHabitColor(swatch.dataset.color);
      if (e.target.closest('#save-habit')) {
        // Ignore another activation while the saved form is closing.
        if (!openingHabitColor && container.querySelector('#habit-form-panel')) return;
        const nameInput = container.querySelector('#habit-name');
        const name = nameInput.value.trim();
        if (!name) {
          if (document.activeElement !== nameInput) openAddHabitFlow();
          return window.App.showToast(t('progress.name_required'), 'error');
        }

        openingHabitColor = null;
        addHabitWhenSaved(name, selectedColor, () => {
          window.App.showToast(t('progress.habit_added'), 'success');
          closeHabitForm(render, e);
        });
      }
      const toggleTodayBtn = e.target.closest('.habit-toggle-today-btn');
      if (toggleTodayBtn) {
        const habitId = toggleTodayBtn.dataset ? toggleTodayBtn.dataset.habitId : toggleTodayBtn.getAttribute('data-habit-id');
        const localTodayStr = getLocalDateString(new Date());
        if (toggleTodayBtn.dataset.today !== localTodayStr) {
          refreshHabitDay();
          return;
        }
        const result = habitId && localTodayStr ? toggleHabitDate(habitId, localTodayStr) : null;
        if (result) renderAfterHabitToggle(toggleTodayBtn, habitId, result.isNowCompleted);
        return;
      }
      if (e.target.classList.contains('habit-cell')) {
        const dateStr = e.target.dataset.date;
        const localTodayStr = getLocalDateString(new Date());
        
        if (dateStr > localTodayStr) return;
        
        const habitId = e.target.closest('.habit-grid-container').dataset.id;
        const result = toggleHabitDate(habitId, dateStr);
        if (!result) return;

        // Optimistic visual update for instant feel
        const rawColor = result.habit.color || vividColors[0];
        const displayColor = legacyMap[rawColor.toUpperCase()] || rawColor;
        const cell = e.target;
        
        if (result.isNowCompleted) {
          cell.classList.add('completed');
          cell.style.backgroundColor = displayColor;
        } else {
          cell.classList.remove('completed');
          cell.style.backgroundColor = 'var(--progress-habit-empty-bg)';
        }
        
        // Render without heavy ViewTransition to keep it snappy
        renderAfterHabitToggle(cell, habitId, result.isNowCompleted);
      }
      if (e.target.closest('.share-challenge-btn')) {
        const id = e.target.closest('.habit-item').dataset.id;
        const habit = window.MJStorage.getItem('mj_habits', id);
        if (habit && window.Share) {
          window.Share.shareChallenge({
            type: 'habit',
            title: habit.name,
            color: habit.color,
            days: 30
          });
        }
        return;
      }
      if (e.target.closest('.delete-habit-btn')) {
        const id = e.target.closest('.habit-item').dataset.id;
        window.App.confirmDelete(() => {
          window.MJStorage.deleteItem('mj_habits', id);
          withTransition(renderKeepingOpenHabitForm);
        });
      }
      if (e.target.closest('#btn-generate-trend-insights')) {
        const habits = window.MJStorage.getData('mj_habits');
        const goals = window.MJStorage.getData('mj_goals');
        const todayObj = getLocalToday();

        let bestStreak = 0;
        habits.forEach(h => {
          if (!h.entries) h.entries = {};
          const streak = (window.MJStorage && typeof window.MJStorage.calculateHabitStreak === 'function')
            ? window.MJStorage.calculateHabitStreak(h, todayObj)
            : 0;
          if (streak > bestStreak) bestStreak = streak;
        });

        let completedThisWeek = 0;
        let possibleThisWeek = habits.length * 7;
        habits.forEach(h => {
          for (let i = 0; i < 7; i++) {
            const d = new Date(todayObj);
            d.setDate(d.getDate() - i);
            if (habitDayLogged(h, getLocalDateString(d))) completedThisWeek++;
          }
        });
        const completionRate = possibleThisWeek === 0 ? 0 : Math.round((completedThisWeek / possibleThisWeek) * 100);

        const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
        habits.forEach(h => {
          for (let i = 0; i < 28; i++) {
            const d = new Date(todayObj);
            d.setDate(d.getDate() - i);
            if (habitDayLogged(h, getLocalDateString(d))) {
              weekdayCounts[d.getDay()]++;
            }
          }
        });
        let maxDayIdx = 0;
        for (let i = 1; i < 7; i++) {
          if (weekdayCounts[i] > weekdayCounts[maxDayIdx]) maxDayIdx = i;
        }
        const bestDayOfWeek = weekdayCounts[maxDayIdx] > 0 ? weekdayNames[maxDayIdx] : 'Midweek';

        const totalGoals = goals.length;
        const completedGoals = goals.filter(g => g.status === 'completed').length;
        const activeGoals = goals.filter(g => g.status === 'active').length;

        const metrics = {
          totalHabits: habits.length,
          bestStreak,
          completionRate7d: completionRate,
          bestDayOfWeek,
          totalGoals,
          completedGoals,
          activeGoals
        };

        const summaryText = `Computed facts: ${habits.length} habits tracked, peak streak ${bestStreak} days, 7-day completion rate ${completionRate}%, peak activity day ${bestDayOfWeek}, ${completedGoals}/${totalGoals} goals completed.`;

        const contentEl = document.getElementById('progress-insights-content');
        const btn = document.getElementById('btn-generate-trend-insights');
        if (btn) btn.disabled = true;
        if (contentEl) contentEl.textContent = t('progress.analyzing_trends', 'Analyzing your completion trends and milestones...');
        window.App.showToast(t('progress.generating_insights', 'Generating AI trend insights...'), 'info');

        window.AIProvider.generateInsights(summaryText, { metrics })
          .then(res => {
            const text = typeof res === 'string' ? res.trim() : '';
            if (!text) {
              // An empty answer is not an insight: use the offline heuristics and say so.
              const fallback = window.AIProvider.generateInsightsLocal(metrics);
              if (contentEl) contentEl.textContent = fallback;
              localStorage.setItem('mj_progress_insights', fallback);
              window.App.showToast(t('progress.insights_fallback', 'Falling back to offline heuristics.'), 'warning');
              return;
            }
            if (contentEl) contentEl.textContent = text;
            localStorage.setItem('mj_progress_insights', text);
            window.App.showToast(t('progress.insights_generated', 'Trend insights generated.'), 'success');
          })
          .catch(err => {
            if (err && err.idempotentReplay) {
              return;
            }
            console.error('Insights generation error:', err);
            if (!err || !err.requiresAuth) {
              window.App.showToast(err.message || t('progress.insights_fallback', 'Falling back to offline heuristics.'), 'warning');
            }
            const fallback = window.AIProvider.generateInsightsLocal(metrics);
            if (contentEl) contentEl.textContent = fallback;
            localStorage.setItem('mj_progress_insights', fallback);
          })
          .finally(() => {
            if (btn) btn.disabled = false;
          });
      }
    });
  }

  function renderKeepingOpenHabitForm() {
    const panel = container.classList.contains('active')
      ? container.querySelector('#habit-form-panel') : null;
    const draft = panel && panel.style.display === 'block' ? panel : null;
    render();
    if (draft) {
      const placeholder = container.querySelector('#habit-form-panel');
      if (placeholder && placeholder.parentNode && typeof placeholder.parentNode.replaceChild === 'function') {
        placeholder.parentNode.replaceChild(draft, placeholder);
      }
    }
  }

  function renderAfterHabitToggle(button, habitId, isNowCompleted) {
    const restoreFocus = document.activeElement === button;
    const date = button.dataset.date;
    const offsets = new Map();
    container.querySelectorAll('.habit-grid-container').forEach(grid => {
      offsets.set(grid.dataset.id, grid.scrollLeft);
    });

    renderKeepingOpenHabitForm();

    container.querySelectorAll('.habit-grid-container').forEach(grid => {
      const id = grid.dataset.id;
      if ((restoreFocus || isNowCompleted) && id === habitId) {
        const target = date
          ? Array.from(grid.querySelectorAll('.habit-cell')).find(cell => cell.dataset.date === date)
          : grid.closest('.habit-item').querySelector('.habit-toggle-today-btn');
        if (target) {
          if (restoreFocus) target.focus({ preventScroll: true });
          if (isNowCompleted && target.getAttribute('aria-pressed') === 'true' &&
              !(window.App && typeof window.App.prefersReducedMotion === 'function' && window.App.prefersReducedMotion())) {
            target.classList.add('motion-habit-confirmed');
            const finish = event => {
              if (event.animationName !== 'mjHabitConfirm') return;
              target.classList.remove('motion-habit-confirmed');
              target.removeEventListener('animationend', finish);
              target.removeEventListener('animationcancel', finish);
            };
            target.addEventListener('animationend', finish);
            target.addEventListener('animationcancel', finish);
          }
        }
      }
      if (offsets.has(id)) grid.scrollLeft = offsets.get(id);
    });
  }

  function goalsProgressHtml(goals) {
    return goals.length === 0 ? `
          <div class="empty-state empty-state-block">
            <i data-lucide="target" class="empty-state-icon" aria-hidden="true"></i>
            <h3 class="empty-state-title">${window.escapeHTML(t('progress.empty_goals_title', 'No goals set yet'))}</h3>
            <p class="empty-state-subtitle">${window.escapeHTML(t('progress.empty_goals_subtitle', 'Create a goal with milestones to track your progress here.'))}</p>
            <button type="button" class="btn btn-primary empty-state-cta" data-empty-action="add-goal">${window.escapeHTML(t('goals.add_goal', 'Add Goal'))}</button>
          </div>
        ` : goals.map(g => {
          const total = g.milestones ? g.milestones.length : 0;
          const completed = g.milestones ? g.milestones.filter(m => m.completed).length : 0;
          const pct = total === 0 ? (g.status === 'completed' ? 100 : 0) : Math.round((completed / total) * 100);
          return `
            <div style="margin-bottom: 1.5rem; last-child { margin-bottom: 0; }">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem;">
                <span style="font-weight: 500; display: inline-flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; min-width: 0;" dir="auto"><span class="goals-progress-name" style="min-width: 0; max-width: 100%; overflow-wrap: break-word; overflow-wrap: anywhere;">${window.escapeHTML(g.title)}</span> ${sampleBadgeHtml(g)}</span>
                <span style="color: var(--text-secondary); font-size: 0.9rem; flex-shrink: 0;">${pct}%</span>
              </div>
              <div class="progress-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${window.escapeHTML(g.title)} ${window.escapeHTML(t('goals.progress', 'Progress'))}">
                <div class="progress-fill" style="width: ${pct}%; background-color: ${pct === 100 ? 'var(--accent-success)' : 'var(--accent-primary)'};"></div>
              </div>
            </div>
          `;
        }).join('');
  }

  function refreshGoalsProgressList() {
    const section = document.getElementById('section-progress');
    if (!section || !section.classList.contains('active')) return;
    const list = section.querySelector('.goals-progress-list');
    if (!list) return;
    list.innerHTML = goalsProgressHtml(window.MJStorage.getData('mj_goals'));
    if (window.lucide) window.lucide.createIcons({ root: list });
  }

  function render() {
    const panel = openingHabitColor && container.querySelector('#habit-form-panel');
    const open = panel && panel.style.display === 'block';
    const name = open ? panel.querySelector('#habit-name').value : '';
    const dirty = open && (name !== '' || selectedColor !== openingHabitColor);
    const habits = window.MJStorage.getData('mj_habits');
    const goals = window.MJStorage.getData('mj_goals');
    const realHabits = habits.filter(h => !isStarterItem(h));
    
    // Stats calculation (exclude sample habits)
    const totalHabits = realHabits.length;
    let bestStreak = 0;
    
    const todayObj = getLocalToday();
    const todayStr = getLocalDateString(todayObj);

    realHabits.forEach(h => {
      // Ensure entries exists to prevent crashes from imported data
      if (!h.entries) h.entries = {};
      
      const streak = (window.MJStorage && typeof window.MJStorage.calculateHabitStreak === 'function')
        ? window.MJStorage.calculateHabitStreak(h, todayObj)
        : 0;
      if (streak > bestStreak) bestStreak = streak;
    });

    const totalDaysToCalculate = 84; // 12 weeks for stats
    let completedThisWeek = 0;
    let possibleThisWeek = totalHabits * 7;
    
    realHabits.forEach(h => {
      for(let i = 0; i < 7; i++) {
        const d = new Date(todayObj);
        d.setDate(d.getDate() - i);
        if (habitDayLogged(h, getLocalDateString(d))) completedThisWeek++;
      }
    });

    const completionRate = possibleThisWeek === 0 ? 0 : Math.round((completedThisWeek / possibleThisWeek) * 100);

    let html = `
      <div class="section-header">
        <h2 class="section-title">${t('progress.title')}</h2>
        <button id="add-habit-btn" class="btn btn-primary">${t('progress.add_habit')}</button>
      </div>

      <div id="habit-form-panel" class="card" style="display: none; padding: 1.5rem; margin-bottom: 2rem;">
        <div style="display: flex; gap: 1rem; align-items: center; flex-wrap: wrap;">
          <input type="text" id="habit-name" class="input" dir="auto" placeholder="${t('progress.habit_name_placeholder')}" style="flex: 1; min-width: 200px;">
          <div role="group" aria-label="${window.escapeHTML(t('progress.habit_color', 'Habit color'))}" style="display: flex; gap: 0.5rem;">
            ${vividColors.map((c, i) => `
              <button type="button" class="habit-color-circle ${c === selectedColor ? 'selected' : ''}" data-color="${c}"
                aria-label="${window.escapeHTML(t(habitColorKeys[i]))}" aria-pressed="${c === selectedColor}"
                style="-webkit-appearance: none; padding: 0; margin: 0; width: 28px; height: 28px; border-radius: 50%; background-color: ${c}; cursor: pointer; border: ${c === selectedColor ? '2px solid var(--text-primary)' : '1px solid var(--border)'};"></button>
            `).join('')}
          </div>
          <button id="cancel-habit" class="btn btn-secondary">${t('common.cancel')}</button>
          <button id="save-habit" class="btn btn-primary">${t('common.save')}</button>
        </div>
      </div>

      <div class="card-grid" id="habit-summary" style="margin-bottom: 1.5rem;">
        <div class="card stat-card" style="padding: 1.5rem; text-align: center;">
          <h3 style="margin:0; font-size: 2rem;">${totalHabits}</h3>
          <p style="margin:0; color: var(--text-secondary);">${t('progress.total_habits')}</p>
        </div>
        <div class="card stat-card" style="padding: 1.5rem; text-align: center;">
          <h3 style="margin:0; font-size: 2rem;">${bestStreak}</h3>
          <p style="margin:0; color: var(--text-secondary);">${t('progress.best_streak')}</p>
        </div>
        <div class="card stat-card" style="padding: 1.5rem; text-align: center;">
          <h3 style="margin:0; font-size: 2rem;">${completionRate}%</h3>
          <p style="margin:0; color: var(--text-secondary);">${t('progress.completion_7_days')}</p>
        </div>
      </div>

      <!-- Grounded AI Trend Insights Card -->
      <div class="card" id="progress-ai-insights-card" style="padding: 1.25rem 1.5rem; margin-bottom: 2rem; background: var(--bg-secondary); border: 1px solid var(--border);">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem; flex-wrap: wrap; gap: 0.5rem;">
          <div style="display: flex; align-items: center; gap: 0.5rem;">
            <div style="width: 30px; height: 30px; border-radius: 6px; background: var(--accent-subtle); display: flex; align-items: center; justify-content: center; color: var(--accent-primary);">
              <i data-lucide="sparkles" style="width: 16px; height: 16px;"></i>
            </div>
            <div>
              <h4 style="margin: 0; font-size: 1rem;">${t('progress.trend_insights_title')}</h4>
              <span style="font-size: 0.75rem; color: var(--text-secondary);">${t('progress.trend_insights_desc')}</span>
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-generate-trend-insights" style="display: inline-flex; align-items: center; gap: 4px; font-size: 0.8rem; padding: 4px 10px;">
            <i data-lucide="sparkles" style="width: 13px; height: 13px; color: var(--accent-primary);"></i> <span>${t('progress.generate_insights')}</span>
          </button>
        </div>
        <div id="progress-insights-content" dir="auto" style="font-size: 0.875rem; line-height: 1.5; color: var(--text-primary); white-space: pre-line; background: var(--bg-primary); padding: 1rem; border-radius: var(--radius-sm); border: 1px solid var(--border);">
          ${window.escapeHTML(localStorage.getItem('mj_progress_insights') || t('progress.insights_placeholder', 'Click "Generate Insights" to examine completion patterns, peak momentum days, and actionable recommendations based on your actual data.'))}
        </div>
      </div>

      <h3>${t('progress.habit_tracker')}</h3>
      <div class="habit-list" style="display: flex; flex-direction: column; gap: 1.5rem; margin-bottom: 2rem;">
        ${habitListHtml(habits, todayObj, todayStr)}
      </div>

      <!-- Goals Progress Overview -->
      <h3>${t('progress.goals_progress', 'Goals Progress')}</h3>
      <div class="goals-progress-list card" style="padding: 1.5rem;">
        ${goalsProgressHtml(goals)}
      </div>
    `;

    container.innerHTML = html;
    if (dirty) {
      const replacement = container.querySelector('#habit-form-panel');
      replacement.querySelector('#habit-name').value = name;
      replacement.style.display = 'block';
      setHabitDisclosure(true);
    }
    if (window.lucide) window.lucide.createIcons({ root: container });
  }

  function habitListHtml(habits, todayObj, todayStr) {
    return `
        ${habits.length === 0 ? `
          <div class="empty-state empty-state-block">
            <i data-lucide="flame" class="empty-state-icon" aria-hidden="true"></i>
            <h3 class="empty-state-title">${window.escapeHTML(t('progress.empty_habits_title', 'No habits tracked yet'))}</h3>
            <p class="empty-state-subtitle">${window.escapeHTML(t('progress.empty_habits_subtitle', 'Start a daily habit to build momentum and track your streaks.'))}</p>
            <button type="button" class="btn btn-primary empty-state-cta" data-empty-action="add-habit">${window.escapeHTML(t('progress.add_habit', 'Add Habit'))}</button>
          </div>
        ` : habits.map(h => {
          if (!h.entries) h.entries = {};
          const streak = (window.MJStorage && typeof window.MJStorage.calculateHabitStreak === 'function')
            ? window.MJStorage.calculateHabitStreak(h, todayObj)
            : 0;
          
          // Map to vibrant color if legacy pastel
          const rawColor = h.color || vividColors[0];
          const displayColor = legacyMap[rawColor.toUpperCase()] || rawColor;
          const safeHabitId = window.escapeHTML(h.id);
          const safeHabitName = window.escapeHTML(h.name);
          const isDoneToday = habitDayLogged(h, todayStr);
          const todayToggleLabel = isDoneToday
            ? t('progress.logged_today', 'Logged Today')
            : t('progress.log_today', 'Log Today');
          const streakLabel = tCount('progress.streak_count', streak, { count: streak }, '{count}-day streak');
          const challengeLabel = window.escapeHTML(t('progress.challenge_badge', 'Challenge'));
          const shareLabel = window.escapeHTML(t('goals.share_challenge', 'Invite a friend to this goal'));
          const deleteLabel = window.escapeHTML(t('common.delete', 'Delete'));

          let gridCells = '';
          const currentDayOfWeek = todayObj.getDay(); // 0 = Sunday
          const weeksToShow = 24; // Show ~6 months
          const totalGridDays = (weeksToShow * 7) + (currentDayOfWeek + 1);
          
          const startDate = new Date(todayObj);
          startDate.setDate(startDate.getDate() - (totalGridDays - 1));

          for (let i = 0; i < totalGridDays; i++) {
            const cellDate = new Date(startDate);
            cellDate.setDate(cellDate.getDate() + i);
            const dateStr = getLocalDateString(cellDate);
            const isCompleted = habitDayLogged(h, dateStr);
            
            // Strictly check if cell is in the future
            const isFuture = dateStr > todayStr;
            
            const tooltipDate = (window.I18n && typeof window.I18n.formatDate === 'function')
              ? window.I18n.formatDate(cellDate, { weekday: 'short', month: 'short', day: 'numeric' })
              : cellDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
            
            // Styling logic for clear contrast
            const bgColor = isCompleted ? displayColor : (isFuture ? 'transparent' : 'var(--progress-habit-empty-bg)');
            const opacity = isFuture ? 0 : 1;
            const cursor = isFuture ? 'not-allowed' : 'pointer';

            const safeDateStr = window.escapeHTML(dateStr);
            const completedSuffix = isCompleted ? ` (${t('progress.completed_label', 'Completed')})` : '';
            const tooltipText = isFuture ? '' : (tooltipDate + completedSuffix);
            const safeTooltip = window.escapeHTML(tooltipText);
            gridCells += `<button type="button" class="habit-cell ${isCompleted ? 'completed' : ''} ${isFuture ? 'future' : ''}" data-date="${safeDateStr}" role="button" aria-pressed="${isCompleted}"${dateStr === todayStr ? ' aria-current="date"' : ''} aria-label="${safeHabitName} ${safeTooltip}" style="width: 24px; height: 24px; border-radius: 4px; background-color: ${bgColor}; cursor: ${cursor}; opacity: ${opacity}; border: none; padding: 0;" title="${safeTooltip}${completedSuffix}"></button>`;
          }

          return `
          <div class="habit-item card" data-id="${safeHabitId}" style="padding: 1.5rem; view-transition-name: habit-${safeHabitId};">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem; flex-wrap: wrap; gap: 0.75rem;">
              <div class="habit-identity" style="display: flex; align-items: center; gap: 0.75rem;">
                <div class="habit-identity-dot" style="width: 16px; height: 16px; border-radius: 50%; background-color: ${displayColor};"></div>
                <h4 style="margin: 0; font-size: 1.1rem; display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;" dir="auto">
                  <span class="habit-identity-name">${safeHabitName}</span>
                  ${sampleBadgeHtml(h)}
                  ${h.isChallenge ? `<span class="tag" style="background: rgba(139, 92, 246, 0.1); color: #8B5CF6; font-size: 0.7rem; border: 1px solid rgba(139, 92, 246, 0.2);"><i data-lucide="users" style="width: 12px; height: 12px;"></i> ${challengeLabel}</span>` : ''}
                </h4>
              </div>
              <div style="display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
                <button type="button" class="btn btn-secondary btn-sm habit-toggle-today-btn" data-habit-id="${safeHabitId}" data-today="${todayStr}" aria-pressed="${isDoneToday}" aria-label="${safeHabitName}: ${window.escapeHTML(todayToggleLabel)}">${window.escapeHTML(todayToggleLabel)}</button>
                <span class="tag" style="background-color: ${displayColor}15; color: ${displayColor}; font-weight: 600; font-size: 0.8rem; border: 1px solid ${displayColor}30; display: inline-flex; align-items: center; gap: 4px;"><i data-lucide="flame" style="width: 14px; height: 14px;"></i> ${window.escapeHTML(streakLabel)}</span>
                <button class="btn-icon share-challenge-btn" title="${shareLabel}" aria-label="${shareLabel}: ${safeHabitName}" style="background:none;border:none;cursor:pointer;color:var(--text-secondary);"><i data-lucide="users"></i></button>
                <button class="btn-icon delete-habit-btn" title="${deleteLabel}" aria-label="${deleteLabel}: ${safeHabitName}" style="background:none;border:none;cursor:pointer;"><i data-lucide="trash-2"></i></button>
              </div>
            </div>
            
            <div class="habit-grid-container" data-id="${safeHabitId}" style="display: flex; gap: 1rem; overflow-x: auto; padding-bottom: 0.5rem; width: 100%;">
              <!-- Weekday Labels -->
              <div style="display: grid; grid-template-rows: repeat(7, 24px); gap: 6px; font-size: 0.75rem; color: var(--text-tertiary); font-weight: 500; text-align: end; user-select: none; align-items: center;">
                <div style="visibility: hidden;">${window.escapeHTML(getNarrowWeekday(0, 'S'))}</div>
                <div>${window.escapeHTML(getNarrowWeekday(1, 'M'))}</div>
                <div style="visibility: hidden;">${window.escapeHTML(getNarrowWeekday(2, 'T'))}</div>
                <div>${window.escapeHTML(getNarrowWeekday(3, 'W'))}</div>
                <div style="visibility: hidden;">${window.escapeHTML(getNarrowWeekday(4, 'T'))}</div>
                <div>${window.escapeHTML(getNarrowWeekday(5, 'F'))}</div>
                <div style="visibility: hidden;">${window.escapeHTML(getNarrowWeekday(6, 'S'))}</div>
              </div>
              
              <!-- Grid -->
              <div style="display: grid; grid-template-rows: repeat(7, 24px); grid-auto-columns: 24px; grid-auto-flow: column; gap: 6px;">
                ${gridCells}
              </div>
            </div>
          </div>
          `;
        }).join('')}`;
  }

  const dayMs = 86400000;

  function habitDayIndex(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
    const day = new Date(key + 'T00:00:00Z');
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === key
      ? day.getTime() / dayMs : NaN;
  }

  function summarizeHabits(habits, todayKey) {
    const today = habitDayIndex(todayKey);
    let bestStreak = 0;
    let completedThisWeek = 0;
    habits.forEach(habit => {
      const entries = habit.entries || {};
      const days = Object.keys(entries)
        .filter(key => entries[key])
        .map(habitDayIndex)
        .filter(day => day <= today)
        .sort((a, b) => a - b);
      let run = 0;
      let precedingDay = -Infinity;
      days.forEach(day => {
        run = day === precedingDay + 1 ? run + 1 : 1;
        precedingDay = day;
        bestStreak = Math.max(bestStreak, run);
        if (today - day < 7) completedThisWeek++;
      });
    });
    const totalHabits = habits.length;
    return {
      totalHabits,
      bestStreak,
      completionRate: totalHabits ? Math.round(completedThisWeek * 100 / (totalHabits * 7)) : 0
    };
  }

  function refreshHabitDay() {
    if (!container || !container.classList.contains('active')) return;
    const list = container.querySelector('.habit-list');
    const button = list && list.querySelector('.habit-toggle-today-btn');
    const today = getLocalToday();
    const day = getLocalDateString(today);
    if (!button || button.dataset.today === day) return;

    const habits = window.MJStorage.getData('mj_habits');
    const summary = summarizeHabits(habits.filter(h => !isStarterItem(h)), day);
    const stats = container.querySelectorAll('#habit-summary h3');
    stats[0].textContent = summary.totalHabits;
    stats[1].textContent = summary.bestStreak;
    stats[2].textContent = summary.completionRate + '%';

    const active = document.activeElement;
    const card = list.contains(active) && active.closest('.habit-item');
    const offsets = new Map();
    list.querySelectorAll('.habit-grid-container').forEach(grid => offsets.set(grid.dataset.id, grid.scrollLeft));
    list.innerHTML = habitListHtml(habits, today, day);
    if (window.lucide) window.lucide.createIcons({ root: list });
    list.querySelectorAll('.habit-grid-container').forEach(grid => {
      if (offsets.has(grid.dataset.id)) grid.scrollLeft = offsets.get(grid.dataset.id);
      if (!card || card.dataset.id !== grid.dataset.id) return;
      const item = grid.closest('.habit-item');
      const control = ['share-challenge-btn', 'delete-habit-btn'].find(name => active.classList.contains(name));
      const cell = active.dataset.date && Array.from(grid.querySelectorAll('.habit-cell'))
        .find(el => el.dataset.date === active.dataset.date);
      const target = cell || item.querySelector(control ? '.' + control : '.habit-toggle-today-btn');
      if (target) target.focus({ preventScroll: true });
    });
  }

  function revealKeywordHabit(id, restoreAfterHistory) {
    if (!id || !container || !container.classList.contains('active')) return;
    const panel = container.querySelector('#habit-form-panel');
    if (panel && panel.style.display === 'block') return;
    const card = Array.from(container.querySelectorAll('.habit-item[data-id]'))
      .find(item => item.dataset.id === String(id));
    const heading = card && card.querySelector('h4');
    if (!heading || !heading.getClientRects().length) return;
    heading.setAttribute('tabindex', '-1');
    try { heading.focus({ preventScroll: true }); } catch (err) { heading.focus(); }
    function reveal() {
      const rect = heading.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const inset = Math.min(2, rect.height / 2);
      if ([rect.top + inset, rect.top + rect.height / 2, rect.bottom - inset]
          .some(y => !heading.contains(document.elementFromPoint(x, y)))) {
        heading.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      }
    }
    reveal();
    if (!restoreAfterHistory || document.activeElement !== heading) return;

    // Same-section Search may restore the old page scroll on Back.
    const inputEvents = ['pointerdown', 'touchmove', 'wheel', 'keydown'];
    let cancelled = false;
    let timeout;
    function cancel() {
      cancelled = true;
      window.clearTimeout(timeout);
      window.removeEventListener('popstate', afterHistory);
      heading.removeEventListener('blur', cancel);
      inputEvents.forEach(type => document.removeEventListener(type, cancel, true));
    }
    function afterHistory() {
      window.removeEventListener('popstate', afterHistory);
      window.requestAnimationFrame(() => {
        if (!cancelled && container.classList.contains('active') && container.contains(heading) &&
            document.activeElement === heading) reveal();
        cancel();
      });
    }
    window.addEventListener('popstate', afterHistory);
    heading.addEventListener('blur', cancel);
    inputEvents.forEach(type => document.addEventListener(type, cancel, true));
    timeout = window.setTimeout(cancel, 1500);
  }

  return { init, render, discardHabitDraft, refreshHabitDay, refreshGoalsProgressList, revealKeywordHabit, _addHabitWhenSaved: addHabitWhenSaved };
})();

