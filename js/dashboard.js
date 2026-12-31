window.Dashboard = (function() {
  const container = document.getElementById('section-dashboard');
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

  function getJournalDayKey(value) {
    if (typeof value !== 'string' || !value) return null;
    const calendar = window.Calendar;
    if (calendar && typeof calendar.getCalendarDateKey === 'function') {
      return calendar.getCalendarDateKey(value);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const midnight = value + 'T00:00:00.000Z';
    const d = new Date(midnight);
    return !isNaN(d.getTime()) && d.toISOString() === midnight ? value : null;
  }

  function parseLocalDate(str) {
    if (typeof window !== 'undefined' && typeof window.parseLocalDate === 'function') {
      return window.parseLocalDate(str);
    }
    if (typeof window !== 'undefined' && window.MJStorage && typeof window.MJStorage.parseLocalDate === 'function') {
      return window.MJStorage.parseLocalDate(str);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.parseLocalDate === 'function') {
      return globalThis.parseLocalDate(str);
    }
    if (!str || typeof str !== 'string') return new Date();
    const parts = str.split('T')[0].split('-');
    if (parts.length < 3) return new Date(str);
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  function getScrollBehavior() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.getScrollBehavior === 'function') {
      return window.App.getScrollBehavior();
    }
    if (typeof document !== 'undefined') {
      if (document.body && document.body.dataset && document.body.dataset.reducedMotion === 'true') {
        return 'auto';
      }
      if (document.documentElement && document.documentElement.dataset && document.documentElement.dataset.reducedMotion === 'true') {
        return 'auto';
      }
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mql && mql.matches) return 'auto';
      } catch (e) {}
    }
    return 'smooth';
  }

  function formatDateSafe(dateInput, options) {
    const date = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
    if (isNaN(date.getTime())) return '';
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.formatDate === 'function') {
      try {
        const formatted = window.I18n.formatDate(date, options);
        if (formatted) return formatted;
      } catch (e) {}
    }
    try {
      return date.toLocaleDateString(undefined, options);
    } catch (e) {
      return date.toLocaleDateString();
    }
  }

  function renderTaskDueDate(value) {
    const label = window.Tasks && typeof window.Tasks.getDueDateLabel === 'function'
      ? window.Tasks.getDueDateLabel(value) : value;
    return `<bdi dir="auto">${window.escapeHTML(label)}</bdi>`;
  }

  function getPriorityLabel(priority) {
    if (priority === 'high') return t('tasks.priority_high', 'High Priority');
    if (priority === 'medium') return t('tasks.priority_medium', 'Medium Priority');
    if (priority === 'low') return t('tasks.priority_low', 'Low Priority');
    return priority || '';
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

  function init() {
    if (!container) return;
    container.addEventListener('click', function(e) {
      const resurfacedCard = e.target.closest('.resurfaced-card');
      if (resurfacedCard) {
        e.stopPropagation();
        const id = resurfacedCard.dataset.id;
        const type = resurfacedCard.dataset.type;
        if (type === 'braindump' && window.BrainDump && window.BrainDump.openThoughtModal) {
          window.BrainDump.openThoughtModal(id);
        } else if (type === 'journal' && window.App) {
          window.App.navigate('journal');
          setTimeout(() => {
            const entry = document.querySelector(`.journal-entry[data-id="${id}"]`);
            if (entry) {
              entry.scrollIntoView({ behavior: getScrollBehavior(), block: 'center' });
              const header = entry.querySelector('.journal-entry-header');
              if (header) header.click();
            }
          }, 200);
        }
        return;
      }

      if (e.target.closest('.braindump-card')) {
        e.stopPropagation();
        const card = e.target.closest('.braindump-card');
        if (window.BrainDump && window.BrainDump.openThoughtModal) {
          window.BrainDump.openThoughtModal(card.dataset.id);
        }
        return;
      }
      
      if (e.target.closest('#dismiss-starter-banner')) {
        e.preventDefault();
        if (window.StarterContent && window.StarterContent.dismissBanner) {
          window.StarterContent.dismissBanner();
        } else {
          try { localStorage.setItem('mj_starter_banner_dismissed', '1'); } catch (err) {}
        }
        render();
        return;
      }

      if (e.target.closest('#btn-remove-starter-content')) {
        e.preventDefault();
        if (window.StarterContent && window.StarterContent.removeStarterContent) {
          window.StarterContent.removeStarterContent();
        }
        if (window.Reminders && typeof window.Reminders.updateRemindersBadge === 'function') {
          window.Reminders.updateRemindersBadge();
        }
        if (window.App && window.App.showToast) {
          window.App.showToast(t('starter.samples_removed'), 'success');
        }
        render();
        return;
      }

      if (e.target.closest('#dismiss-getting-started')) {
        e.preventDefault();
        try { localStorage.setItem('mj_getting_started_dismissed', '1'); } catch (err) {}
        render();
        return;
      }

      if (e.target.closest('#dismiss-backup-sync')) {
        e.preventDefault();
        try { localStorage.setItem('mj_backup_card_dismissed', '1'); } catch (err) {}
        render();
        return;
      }

      if (e.target.closest('#backup-sync-sign-in')) {
        e.preventDefault();
        if (window.Auth && window.Auth.openSignIn) window.Auth.openSignIn();
        return;
      }

      const navTarget = e.target.closest('[data-navigate]');
      if (!navTarget) return;
      const section = navTarget.dataset.navigate;
      const unfinishedStarter = navTarget.classList.contains('getting-started-item') &&
        !navTarget.classList.contains('is-done');
      const addButtonId = navTarget.hasAttribute('data-dashboard-add')
        ? (section === 'tasks' ? 'add-task-btn' : section === 'goals' ? 'add-goal-btn' : '') : '';
      window.App.navigate(section);
      if (addButtonId) {
        const mobile = window.MobileNav && typeof window.MobileNav.isMobile === 'function'
          ? window.MobileNav.isMobile() : window.innerWidth <= 768;
        const addButton = mobile ? null : document.getElementById(addButtonId);
        if (addButton) {
          addButton.click();
          const title = document.getElementById(section === 'tasks' ? 'qc-inline-task-title' : 'qc-inline-goal-title');
          if (title && document.activeElement === title && typeof title.scrollIntoView === 'function') {
            title.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        }
        return;
      }
      if (!unfinishedStarter) return;
      if (section === 'braindump') {
        const notes = window.BrainDump;
        if (window.innerWidth <= 768) {
          if (notes && typeof notes.openNewThoughtModal === 'function' &&
              !document.querySelector('#modal-view-braindump.active')) {
            notes.openNewThoughtModal('note');
          }
        } else if (notes && typeof notes.openForm === 'function') {
          // This activation opens the composer, so it is not an outside click.
          e._mjKeepInternal = true;
          const openChecklist = document.querySelector('#section-braindump .braindump-keep-composer[data-composer-type="checklist"]');
          notes.openForm(openChecklist ? 'checklist' : 'note');
        }
        return;
      }
      if (section === 'journal') {
        // A restored draft has no New Entry button; leave it as it is.
        const newEntry = document.querySelector('#section-journal.active #new-entry-btn');
        if (newEntry) newEntry.click();
        return;
      }
      if (section === 'progress') {
        const habitButton = document.getElementById('add-habit-btn');
        if (habitButton) habitButton.click();
        return;
      }
      if ((section !== 'tasks' && section !== 'goals') || !window.QuickCapture) return;
      const kind = section === 'tasks' ? 'task' : 'goal';
      const mobile = window.MobileNav && typeof window.MobileNav.isMobile === 'function'
        ? window.MobileNav.isMobile() : window.innerWidth <= 768;
      if (mobile) {
        const createButton = document.getElementById('mobile-fab');
        if (createButton && typeof window.QuickCapture.open === 'function') {
          window.QuickCapture.open({ kind, source: section, returnFocusEl: createButton });
        }
      } else if (typeof window.QuickCapture.focusInline === 'function') {
        window.QuickCapture.focusInline(kind);
      }
    });

    container.addEventListener('keydown', function(e) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if ((e.key === 'Enter' || e.key === ' ') &&
          e.target &&
          e.target.classList &&
          e.target.classList.contains('braindump-card') &&
          (typeof e.target.closest !== 'function' || !e.target.closest('button, a, input, select, textarea'))) {
        if (e.preventDefault) e.preventDefault();
        if (e.repeat) return;
        if (window.BrainDump && typeof window.BrainDump.openThoughtModal === 'function') {
          window.BrainDump.openThoughtModal(e.target.dataset.id);
        }
      }
    });
  }

  function starterBannerHtml() {
    if (!window.StarterContent || !window.StarterContent.shouldShowBanner || !window.StarterContent.shouldShowBanner()) return '';
    return `
      <section class="card starter-banner-card" id="starter-banner" aria-labelledby="starter-banner-title">
        <div class="getting-started-header">
          <h3 id="starter-banner-title">${window.escapeHTML(t('starter.banner_title'))}</h3>
          <button type="button" class="btn btn-secondary btn-sm card-dismiss" id="dismiss-starter-banner">${window.escapeHTML(t('common.dismiss'))}</button>
        </div>
        <p style="margin: 0.5rem 0 0.35rem 0; color: var(--text-secondary);">${window.escapeHTML(t('starter.banner_desc'))}</p>
        <p style="margin: 0 0 1rem 0; font-size: 0.85rem; color: var(--text-tertiary);">${window.escapeHTML(t('starter.settings_hint', 'You can remove sample items later in Settings > Data & Backup.'))}</p>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-remove-starter-content">${window.escapeHTML(t('starter.remove_samples_btn'))}</button>
      </section>`;
  }

  function gettingStartedHtml() {
    if (!window.Auth || !window.Auth.shouldShowGettingStarted || !window.Auth.shouldShowGettingStarted()) return '';
    const order = window.Auth.resolveFocusOrder ? window.Auth.resolveFocusOrder() : ['tasks', 'habits', 'goals', 'journal', 'braindump'];
    const meta = {
      tasks: { label: t('nav.tasks'), section: 'tasks', action: t('dashboard.action_add_task'), key: 'mj_tasks' },
      habits: { label: t('onboarding.focus_habits'), section: 'progress', action: t('dashboard.action_add_habit'), key: 'mj_habits' },
      goals: { label: t('nav.goals'), section: 'goals', action: t('dashboard.action_add_goal'), key: 'mj_goals' },
      journal: { label: t('nav.journal'), section: 'journal', action: t('dashboard.action_write_entry'), key: 'mj_journal' },
      braindump: { label: t('nav.braindump'), section: 'braindump', action: t('dashboard.action_capture_thought'), key: 'mj_braindump' }
    };
    const items = order.map(id => {
      const item = meta[id];
      if (!item) return '';
      const list = window.MJStorage.getData(item.key) || [];
      const done = Array.isArray(list) && list.some(entry => entry && entry.isStarter !== true && !isStarterItem(entry));
      return `
        <li>
          <button type="button" class="getting-started-item${done ? ' is-done' : ''}" data-navigate="${item.section}">
            <span class="getting-started-mark" aria-hidden="true"></span>
            <span class="getting-started-label">${window.escapeHTML(item.label)}</span>
            <span class="getting-started-action">${window.escapeHTML(done ? t('common.done', 'Done') : item.action)}</span>
          </button>
        </li>`;
    }).join('');
    return `
      <section class="card getting-started-card" aria-labelledby="getting-started-title">
        <div class="getting-started-header">
          <h3 id="getting-started-title">${t('dashboard.getting_started')}</h3><!-- >Getting started</h3> -->
          <button type="button" class="btn btn-secondary btn-sm card-dismiss" id="dismiss-getting-started">${t('common.dismiss')}</button>
        </div>
        <ol class="getting-started-list">${items}</ol>
      </section>`;
  }

  function backupCardHtml() {
    if (!window.Auth || !window.Auth.shouldShowBackupCard || !window.Auth.shouldShowBackupCard()) return '';
    return `
      <section class="card backup-sync-card" aria-labelledby="backup-sync-title">
        <div class="getting-started-header">
          <h3 id="backup-sync-title">${t('dashboard.backup_sync_card_title')}</h3><!-- Back up and sync across devices -->
          <button type="button" class="btn btn-secondary btn-sm card-dismiss" id="dismiss-backup-sync">${t('common.dismiss')}</button>
        </div>
        <p>${t('dashboard.backup_sync_card_desc')}</p>
        <button type="button" class="btn btn-primary" id="backup-sync-sign-in">${t('onboarding.signin_btn')}</button>
      </section>`;
  }

  function getGreeting(now) {
    const hour = now.getHours();
    let hello = t('dashboard.greeting_evening');
    if (hour < 12) hello = t('dashboard.greeting_morning');
    else if (hour < 18) hello = t('dashboard.greeting_afternoon');
    const name = window.Auth && window.Auth.getDisplayName ? window.Auth.getDisplayName() : '';
    return name ? (hello + ', ' + name) : hello;
  }

  function dashboardDate(now) {
    return formatDateSafe(now, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }

  function refreshGreeting() {
    if (!container || !container.classList.contains('active')) return;
    const title = container.querySelector('.section-header .section-title');
    const date = container.querySelector('.section-header p');
    if (!title || !date) return;
    const now = new Date();
    const greeting = getGreeting(now);
    const day = dashboardDate(now);
    if (title.textContent !== greeting) title.textContent = greeting;
    if (date.textContent !== day) date.textContent = day;
  }

  // A habit day counts as logged whether it sits in entries or in history.
  function habitDayLogged(habit, dateKey) {
    if (!habit || !dateKey) return false;
    if (window.MJStorage && typeof window.MJStorage.isHabitDayLogged === 'function') {
      return window.MJStorage.isHabitDayLogged(habit, dateKey);
    }
    const entries = habit.entries || {};
    const history = habit.history || {};
    return Boolean(entries[dateKey] || history[dateKey]);
  }

  function render() {
    const goals = window.MJStorage.getData('mj_goals');
    const tasks = window.MJStorage.getData('mj_tasks');
    const braindump = window.MJStorage.getData('mj_braindump');
    const journal = window.MJStorage.getData('mj_journal');
    const habits = window.MJStorage.getData('mj_habits');

    const realGoals = goals.filter(g => !isStarterItem(g));
    const realTasks = tasks.filter(tItem => !isStarterItem(tItem));
    const realHabits = habits.filter(h => !isStarterItem(h));
    const realJournal = journal.filter(j => !isStarterItem(j));

    const totalGoals = realGoals.length;
    const pendingTasks = realTasks.filter(tItem => tItem.status !== 'done').length;
    
    // Calculate streak from habits (exclude sample habits)
    let streak = 0;
    const today = getLocalDateStr();
    if (realHabits.length > 0) {
       streak = realHabits.reduce((max, h) => {
         const current = (window.MJStorage && typeof window.MJStorage.calculateHabitStreak === 'function')
           ? window.MJStorage.calculateHabitStreak(h, new Date())
           : (() => {
               let c = 0;
               const d = new Date();
               const logged = (date) => habitDayLogged(h, getLocalDateStr(date));
               if (!logged(d)) d.setDate(d.getDate() - 1);
               while (logged(d)) { c++; d.setDate(d.getDate() - 1); }
               return c;
             })();
         return Math.max(max, current);
       }, 0);
    }

    const currentMonth = today.slice(0, 7);
    const journalThisMonth = realJournal.filter(j => {
      const day = getJournalDayKey(j.date);
      return !!day && day.slice(0, 7) === currentMonth;
    }).length;

    const compareTaskDueDates = window.Tasks && typeof window.Tasks.compareTaskDueDates === 'function'
      ? window.Tasks.compareTaskDueDates : (a, b) => new Date(a.dueDate) - new Date(b.dueDate);
    const upcomingTasks = tasks
      .filter(t => t.status !== 'done' && t.dueDate)
      .sort(compareTaskDueDates)
      .slice(0, 5);

    const activeGoals = goals.filter(g => g.status === 'active');

    const recentThoughts = braindump
      .filter(b => !b.archived)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 3);

    const isMobileLayout = window.MobileNav && typeof window.MobileNav.isMobile === 'function'
      ? window.MobileNav.isMobile()
      : (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768);

    // Resurfacing Logic (From Your Past)
    const now = new Date();
    const resurfacedNotes = [];
    
    // Check all past notes (Braindump + Journal, exclude sample items)
    const allPast = [
      ...braindump.filter(b => !isStarterItem(b)).map(b => ({
        ...b,
        type: 'braindump',
        typeName: isMobileLayout ? t('nav.notes', 'Notes') : t('nav.braindump', 'Brain Dump'),
        date: new Date(b.createdAt),
        content: (b.text || '').replace(/<[^>]*>?/gm, '').trim()
      })),
      ...realJournal.map(j => {
        const day = getJournalDayKey(j.date);
        return {
          ...j,
          type: 'journal',
          typeName: t('search.journal_entry', 'Journal Entry'),
          date: day ? parseLocalDate(day) : null,
          content: (j.content || '').replace(/<[^>]*>?/gm, '').trim(),
          color: null
        };
      })
    ].filter(item => item.date !== null && !isNaN(item.date) && item.content);

    // Compute day difference for each note
    allPast.forEach(item => {
      // Future-dated entries are not eligible for past tiers.
      const diffTime = now.getTime() - item.date.getTime();
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
      item.diffDays = diffDays;
      
      // Tier 1: Milestone anniversaries
      if (diffDays >= 360 && diffDays <= 370) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_1_year', '1 Year Ago'), priority: 1 });
      } else if (diffDays >= 720 && diffDays <= 740) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_2_years', '2 Years Ago'), priority: 1 });
      } else if (diffDays >= 175 && diffDays <= 190) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_6_months', '6 Months Ago'), priority: 2 });
      } else if (diffDays >= 85 && diffDays <= 95) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_3_months', '3 Months Ago'), priority: 2 });
      } else if (diffDays >= 55 && diffDays <= 65) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_2_months', '2 Months Ago'), priority: 2 });
      } else if (diffDays >= 27 && diffDays <= 33) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_1_month', '1 Month Ago'), priority: 2 });
      } else if (diffDays >= 13 && diffDays <= 15) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_2_weeks', '2 Weeks Ago'), priority: 3 });
      } else if (diffDays >= 6 && diffDays <= 8) {
        resurfacedNotes.push({ ...item, label: t('dashboard.milestone_1_week', '1 Week Ago'), priority: 3 });
      }
    });

    // Tier 2: If we don't have 3 milestone notes, surface older memorable notes (> 5 days old)
    if (resurfacedNotes.length < 3) {
      const existingIds = new Set(resurfacedNotes.map(n => n.id));
      const olderCandidates = allPast
        .filter(n => n.diffDays >= 5 && !existingIds.has(n.id))
        .sort((a, b) => {
          const scoreA = (a.title ? 20 : 0) + Math.min(a.content.length, 100);
          const scoreB = (b.title ? 20 : 0) + Math.min(b.content.length, 100);
          return scoreB - scoreA;
        });

      for (const item of olderCandidates) {
        if (resurfacedNotes.length >= 3) break;
        let label = '';
        if (item.diffDays >= 365) {
          const yrs = Math.floor(item.diffDays / 365);
          label = yrs === 1
            ? t('dashboard.milestone_year_ago', '~1 Year Ago')
            : t('dashboard.milestone_years_ago', '~{count} Years Ago', { count: yrs });
        } else if (item.diffDays >= 30) {
          const mos = Math.floor(item.diffDays / 30);
          label = mos === 1
            ? t('dashboard.milestone_month_ago', '~1 Month Ago')
            : t('dashboard.milestone_months_ago', '~{count} Months Ago', { count: mos });
        } else if (item.diffDays >= 7) {
          const wks = Math.floor(item.diffDays / 7);
          label = wks === 1
            ? t('dashboard.milestone_week_ago', '~1 Week Ago')
            : t('dashboard.milestone_weeks_ago', '~{count} Weeks Ago', { count: wks });
        } else {
          label = item.diffDays === 1
            ? t('dashboard.milestone_day_ago', '1 Day Ago')
            : t('dashboard.milestone_days_ago', '{count} Days Ago', { count: item.diffDays });
        }
        resurfacedNotes.push({ ...item, label, priority: 4 });
      }
    }

    // Sort by priority (milestones first), then diffDays descending, take up to 3
    resurfacedNotes.sort((a, b) => (a.priority || 9) - (b.priority || 9) || b.diffDays - a.diffDays);
    const finalResurfaced = resurfacedNotes.slice(0, 3);

    let html = `
      <div class="section-header">
        <h2 class="section-title" dir="auto">${window.escapeHTML(getGreeting(now))}</h2>
        <p>${dashboardDate(now)}</p>
      </div>

      ${starterBannerHtml()}
      ${gettingStartedHtml()}
      ${backupCardHtml()}

      <div class="card-grid" style="margin-bottom: 2rem;">
        <button type="button" class="card stat-card dashboard-summary-shortcut" data-navigate="goals" style="cursor:pointer; display:flex; align-items:center; gap: 1rem; padding: 1.5rem;">
          <span class="dashboard-summary-icon" aria-hidden="true" style="background: var(--bg-tertiary); padding: 1rem; border-radius: var(--radius-md);"><i data-lucide="target"></i></span>
          <span><span class="dashboard-summary-count">${totalGoals}</span><span class="dashboard-summary-caption">${t('dashboard.total_goals')}</span></span>
        </button>
        <button type="button" class="card stat-card dashboard-summary-shortcut" data-navigate="tasks" style="cursor:pointer; display:flex; align-items:center; gap: 1rem; padding: 1.5rem;">
          <span class="dashboard-summary-icon" aria-hidden="true" style="background: var(--bg-tertiary); padding: 1rem; border-radius: var(--radius-md);"><i data-lucide="check-square"></i></span>
          <span><span class="dashboard-summary-count">${pendingTasks}</span><span class="dashboard-summary-caption">${t('dashboard.pending_tasks')}</span></span>
        </button>
        <button type="button" class="card stat-card dashboard-summary-shortcut" data-navigate="progress" style="cursor:pointer; display:flex; align-items:center; gap: 1rem; padding: 1.5rem;">
          <span class="dashboard-summary-icon" aria-hidden="true" style="background: var(--bg-tertiary); padding: 1rem; border-radius: var(--radius-md);"><i data-lucide="flame"></i></span>
          <span><span class="dashboard-summary-count">${streak}</span><span class="dashboard-summary-caption">${t('dashboard.current_streak')}</span></span>
        </button>
        <button type="button" class="card stat-card dashboard-summary-shortcut" data-navigate="journal" style="cursor:pointer; display:flex; align-items:center; gap: 1rem; padding: 1.5rem;">
          <span class="dashboard-summary-icon" aria-hidden="true" style="background: var(--bg-tertiary); padding: 1rem; border-radius: var(--radius-md);"><i data-lucide="book-open"></i></span>
          <span><span class="dashboard-summary-count">${journalThisMonth}</span><span class="dashboard-summary-caption">${t('dashboard.journal_this_month')}</span></span>
        </button>
      </div>

      ${(() => {
        if (isMobileLayout) {
          return `
            <div class="dashboard-split-grid">
              <div class="dashboard-block dashboard-tasks-block">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                  <h3>${t('dashboard.upcoming_tasks')}</h3>
                  <button class="btn btn-sm btn-primary" data-navigate="tasks">${t('dashboard.add_task')}</button>
                </div>
                <div class="dashboard-swipe-row tasks-swipe-row">
                  ${upcomingTasks.length === 0 ? `<div class="card" style="padding: 1rem;"><p class="empty-state">${t('dashboard.no_upcoming_tasks')}</p></div>` : upcomingTasks.map(taskItem => `
                    <button type="button" class="card stat-card-compact dashboard-task-preview" style="padding: 1rem; margin-bottom: 0.5rem; cursor: pointer;" data-navigate="tasks">
                      <span style="display: flex; justify-content: space-between; align-items: flex-start; gap: 0.5rem; margin-bottom: 0.5rem;">
                        <span style="font-weight: 600; font-size: 1rem; min-width: 0; overflow-wrap: break-word;" dir="auto">${window.escapeHTML(taskItem.title)}</span>
                        <span style="display: inline-flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
                          ${sampleBadgeHtml(taskItem)}
                          ${taskItem.priority ? `<span class="status-badge ${window.escapeHTML(taskItem.priority)}" style="background: var(--bg-tertiary); font-size: 0.75rem; text-transform: capitalize;">${window.escapeHTML(getPriorityLabel(taskItem.priority))}</span>` : ''}
                        </span>
                      </span>
                      ${taskItem.dueDate ? `<span style="display: block; font-size: 0.8rem; color: var(--text-secondary);"><i data-lucide="calendar" aria-hidden="true" style="width: 12px; height: 12px; vertical-align: middle;"></i> ${renderTaskDueDate(taskItem.dueDate)}</span>` : ''}
                    </button>
                  `).join('')}
                </div>
              </div>

              <div class="dashboard-block dashboard-goals-block">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                  <h3>${t('dashboard.active_goals')}</h3>
                  <button class="btn btn-sm btn-primary" data-navigate="goals">${t('dashboard.add_goal')}</button>
                </div>
                <div class="dashboard-swipe-row goals-swipe-row">
                  ${activeGoals.length === 0 ? `<div class="card" style="padding: 1rem;"><p class="empty-state">${t('dashboard.no_active_goals')}</p></div>` : activeGoals.map(g => {
                    const total = g.milestones ? g.milestones.length : 0;
                    const completed = g.milestones ? g.milestones.filter(m => m.completed).length : 0;
                    const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
                    return `
                    <button type="button" class="card stat-card-compact dashboard-goal-preview" style="padding: 1rem; margin-bottom: 0.5rem; cursor: pointer;" data-navigate="goals">
                      <span style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem;">
                        <span style="font-weight: 600; min-width: 0; overflow-wrap: break-word;" dir="auto">${window.escapeHTML(g.title)}</span>
                        <span style="display: inline-flex; align-items: center; justify-content: flex-end; gap: 0.35rem; flex-wrap: wrap; max-width: 50%;">
                          ${sampleBadgeHtml(g)}
                          <span style="font-weight: 600; color: var(--accent-primary);">${percent}%</span>
                        </span>
                      </span>
                      <span class="progress-bar" aria-hidden="true" style="display: block; background: var(--bg-tertiary); border-radius: var(--radius-full); height: 8px; overflow: hidden;">
                        <span class="progress-fill" style="display: block; background: var(--accent-primary); height: 100%; width: ${percent}%;"></span>
                      </span>
                      <span style="margin-top: 0.5rem; font-size: 0.75rem; color: var(--text-secondary);">
                        <bdi dir="ltr">${completed} / ${total}</bdi> ${t('goals.milestones', 'Milestones')}
                      </span>
                    </button>
                  `;}).join('')}
                </div>
              </div>
            </div>

            ${habits.length > 0 ? `
            <div class="dashboard-block dashboard-habits-block" style="margin-top: 1rem;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                <h3>${t('onboarding.focus_habits')}</h3>
                <button class="btn btn-sm btn-primary" data-navigate="progress">${t('dashboard.action_add_habit')}</button>
              </div>
              <div class="dashboard-swipe-row habits-swipe-row">
                ${habits.slice(0, 6).map(h => {
                  const doneToday = habitDayLogged(h, today);
                  return `
                  <button type="button" class="card stat-card-compact dashboard-habit-preview" style="padding: 1rem; margin-bottom: 0.5rem; display: flex; align-items: center; justify-content: space-between; cursor: pointer;" data-navigate="progress">
                    <span style="min-width: 0;">
                      <span class="dashboard-habit-title" style="font-size: 1rem; display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;" dir="auto"><span class="dashboard-habit-name" style="min-width: 0; max-width: 100%; overflow-wrap: break-word;">${window.escapeHTML(h.name)}</span> ${sampleBadgeHtml(h)}</span>
                      <span class="dashboard-habit-status" style="font-size: 0.8rem; color: var(--text-secondary);">${doneToday ? t('common.done', 'Done') : t('dashboard.habit_not_logged_today', 'Not logged today')}</span>
                    </span>
                    <span aria-hidden="true" style="flex-shrink: 0; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: ${doneToday ? 'var(--accent-primary)' : 'var(--bg-tertiary)'}; color: ${doneToday ? 'var(--accent-contrast, #fff)' : 'var(--text-secondary)'};">
                      <i data-lucide="${doneToday ? 'check' : 'circle'}" style="width: 16px; height: 16px;"></i>
                    </span>
                  </button>`;
                }).join('')}
              </div>
            </div>
            ` : ''}

            <h3 class="dashboard-recent-thoughts-heading" style="margin-top: 2rem; margin-bottom: 1rem;">${t('dashboard.recent_thoughts')}</h3>
          `;
        }

        // Desktop (769px and up): exact original desktop layout
        return `
          <div class="dashboard-split-grid">
            <div style="min-width: 0;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <h3>${t('dashboard.upcoming_tasks')}</h3>
                <button type="button" class="btn btn-sm btn-primary" data-navigate="tasks" data-dashboard-add>${t('dashboard.add_task')}</button>
              </div>
              <div class="card" style="padding: 1rem; margin-top: 0.5rem;">
                ${upcomingTasks.length === 0 ? `<p class="empty-state">${t('dashboard.no_upcoming_tasks')}</p>` : upcomingTasks.map(taskItem => `
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; padding: 0.5rem 0; border-bottom: 1px solid var(--border);">
                    <span dir="auto" style="min-width: 0; overflow-wrap: break-word;">${window.escapeHTML(taskItem.title)}</span>
                    <div style="display: inline-flex; align-items: center; justify-content: flex-end; gap: 0.35rem; flex-wrap: wrap; flex-shrink: 0; max-width: 50%;">
                      ${sampleBadgeHtml(taskItem)}
                      <span class="tag">${renderTaskDueDate(taskItem.dueDate)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>

            <div style="min-width: 0;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <h3>${t('dashboard.active_goals')}</h3>
                <button type="button" class="btn btn-sm btn-primary" data-navigate="goals" data-dashboard-add>${t('dashboard.add_goal')}</button>
              </div>
              <div class="card" style="padding: 1rem; margin-top: 0.5rem;">
                ${activeGoals.length === 0 ? `<p class="empty-state">${t('dashboard.no_active_goals')}</p>` : activeGoals.map(g => {
                  const total = g.milestones ? g.milestones.length : 0;
                  const completed = g.milestones ? g.milestones.filter(m => m.completed).length : 0;
                  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
                  return `
                  <div style="margin-bottom: 1rem;">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom: 0.25rem;">
                      <span dir="auto" style="min-width: 0; overflow-wrap: break-word;">${window.escapeHTML(g.title)}</span>
                      <div style="display: inline-flex; align-items: center; gap: 0.35rem;">
                        ${sampleBadgeHtml(g)}
                        <span>${percent}%</span>
                      </div>
                    </div>
                    <div class="progress-bar" style="background: var(--bg-tertiary); border-radius: var(--radius-full); height: 8px; overflow: hidden;">
                      <div class="progress-fill" style="background: var(--accent-primary); height: 100%; width: ${percent}%;"></div>
                    </div>
                  </div>
                `;}).join('')}
              </div>
            </div>
          </div>

          <h3 style="margin-top: 2rem; margin-bottom: 1rem;">${t('dashboard.recent_thoughts')}</h3>
        `;
      })()}
      <div class="braindump-grid">
        ${recentThoughts.length === 0 ? `<p class="empty-state">${t('dashboard.no_recent_thoughts')}</p>` : recentThoughts.map(b => {
          const isChecklist = b.type === 'checklist' && Array.isArray(b.items);
          const doneCount = isChecklist ? b.items.filter(i => i.completed).length : 0;
          const totalCount = isChecklist ? b.items.length : 0;
          const progressStr = isChecklist ? t('braindump.checklist_progress', '{done}/{total}', { done: doneCount, total: totalCount }) : '';
          
          let previewHtml = '';
          if (isChecklist) {
            const previewItems = b.items.slice(0, 3);
            previewHtml = `
              <div class="braindump-checklist-preview bd-check-preview">
                <div style="font-size: 0.75rem; font-weight: 600; opacity: 0.8; margin-bottom: 2px;">
                  <span class="checklist-progress-badge">${progressStr}</span>
                </div>
                ${previewItems.map(it => `
                  <div class="bd-check-preview-row${it.completed ? ' is-completed' : ''}">
                    <span class="bd-check-box${it.completed ? ' is-checked' : ''}" aria-hidden="true"></span>
                    <span class="bd-check-text" dir="auto">${window.escapeHTML(it.text || '')}</span>
                  </div>
                `).join('')}
                ${b.items.length > 3 ? `<div class="bd-check-more">+${b.items.length - 3}</div>` : ''}
              </div>
            `;
          } else {
            previewHtml = `<div class="braindump-content dashboard-note-preview" style="white-space: pre-wrap; margin-bottom: 1rem;" dir="auto">${window.sanitizeHTML(b.text)}</div>`;
          }

          const plainSnippet = isChecklist
            ? b.items.map(i => i.text || '').filter(Boolean).join(' ').trim().slice(0, 45)
            : (b.text || '').replace(/<[^>]*>?/gm, ' ').replace(/\s+/g, ' ').trim().slice(0, 45);
          const noteAriaTitle = (b.title || plainSnippet || t('braindump.untitled_note', 'Untitled Note')).trim();
          const openNoteAria = window.escapeHTML(t('cards.open_note', 'Open note: {title}', { title: noteAriaTitle }));
          const noteColor = typeof b.color === 'string' && b.color.trim() ? b.color : '#FFF9C4';

          return `
          <div class="braindump-card card" data-id="${window.escapeHTML(b.id)}" role="button" tabindex="0" aria-label="${openNoteAria}" style="background-color: ${window.escapeHTML(noteColor)}; cursor: pointer;">
            ${b.title ? `<h3 class="dashboard-note-title" style="margin-top: 0; margin-bottom: 0.5rem; font-size: 1.2rem;" dir="auto">${window.escapeHTML(b.title)}</h3>` : ''}
            ${previewHtml}
            <div style="display: flex; justify-content: space-between; align-items: center; opacity: 0.8; font-size: 0.8rem; flex-wrap: wrap; gap: 0.5rem;">
              <span style="opacity: 0.7;">${formatDateSafe(b.createdAt)}</span>
              <div class="dashboard-thought-badges" style="display: inline-flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
                ${sampleBadgeHtml(b)}
                ${b.folder ? `<span class="thought-folder-tag dashboard-thought-folder" dir="auto"><i data-lucide="folder" style="width: 11px; height: 11px;"></i> <span class="dashboard-thought-folder-label">${window.escapeHTML(b.folder)}</span></span>` : ''}
              </div>
            </div>
          </div>
        `}).join('')}
      </div>

      <div class="resurfaced-section-header" style="display: flex; justify-content: space-between; align-items: center; margin-top: 2.5rem; margin-bottom: 1rem;">
        <h3 style="margin: 0; display: flex; align-items: center; gap: 8px;">
          <i data-lucide="history" style="width: 20px; height: 20px; color: var(--accent-primary);"></i> ${t('dashboard.from_your_past')}
        </h3>
        <span style="font-size: 0.8rem; color: var(--text-tertiary);">${t('dashboard.rediscover_reflections')}</span>
      </div>
      <div class="resurfaced-grid">
        ${finalResurfaced.length === 0 ? `
          <div class="card" style="grid-column: 1 / -1; padding: 2rem; text-align: center; color: var(--text-secondary); background: var(--bg-secondary);">
            <i data-lucide="clock" style="width: 28px; height: 28px; margin: 0 auto 0.5rem; opacity: 0.5; display: block;"></i>
            <p style="margin: 0; font-size: 0.95rem;">${t('dashboard.no_past_notes')}</p>
            <p style="margin: 0.25rem 0 0 0; font-size: 0.8rem; color: var(--text-tertiary);">${t('dashboard.past_notes_hint')}</p>
          </div>
        ` : finalResurfaced.map(n => {
          const hasColor = !!n.color && n.color !== 'var(--bg-secondary)';
          const formattedDate = formatDateSafe(n.date, { month: 'short', day: 'numeric', year: 'numeric' });
          return `
          <div class="resurfaced-card ${hasColor ? 'has-color' : ''}" data-id="${window.escapeHTML(n.id)}" data-type="${window.escapeHTML(n.type)}" style="${hasColor ? `background-color: ${window.escapeHTML(n.color)};` : ''}">
            <div>
              <div class="resurfaced-card-header">
                <span class="resurfaced-badge">
                  <i data-lucide="sparkles" style="width: 12px; height: 12px;"></i> ${window.escapeHTML(n.label)}
                </span>
                <span class="resurfaced-type">${window.escapeHTML(n.typeName)}</span>
              </div>
              ${n.title ? `<h4 class="resurfaced-title" dir="auto">${window.escapeHTML(n.title)}</h4>` : ''}
              <div class="resurfaced-body" dir="auto">${window.escapeHTML(n.content)}</div>
            </div>
            <div class="resurfaced-footer">
              <span>${formattedDate}</span>
              <button type="button" class="resurfaced-view-link">
                <span>${t(n.type === 'journal' ? 'dashboard.open_entry' : 'dashboard.open_note')}</span>
                <i data-lucide="arrow-right" class="mirror-rtl" aria-hidden="true" style="width: 14px; height: 14px;"></i>
                <span class="sr-only">${window.escapeHTML(n.typeName)}: <bdi>${window.escapeHTML((n.title || '').trim() || n.content.slice(0, 80))}</bdi></span>
              </button>
            </div>
          </div>
        `}).join('')}
      </div>
    `;
    const targetContainer = container || (typeof document !== 'undefined' ? document.getElementById('section-dashboard') : null);
    if (targetContainer) targetContainer.innerHTML = html;
    if (targetContainer && window.lucide) window.lucide.createIcons({ root: targetContainer });
  }

  const api = { init, render, refreshGreeting };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  return api;
})();

