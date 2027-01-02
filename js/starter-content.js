/* ============================================
 * Starter Content Module - My Journey
 * Seeds tutorial starter items on first run.
 * Offline-first, zero external network calls.
 * ============================================ */

window.StarterContent = (function() {
  'use strict';

  const SEEDED_KEY = 'starterSeeded';
  const BANNER_DISMISSED_KEY = 'mj_starter_banner_dismissed';

  const STARTER_COLLECTIONS = [
    'mj_braindump',
    'mj_goals',
    'mj_tasks',
    'mj_habits',
    'mj_journal',
    'mj_events'
  ];

  function t(key, params) {
    if (window.I18n && typeof window.I18n.t === 'function') {
      return window.I18n.t(key, params);
    }
    return key;
  }

  function isStarterItem(item) {
    return !!(item && (item.isStarter === true || item.is_starter === true));
  }

  function escapeSampleBadgeText(str) {
    if (typeof window !== 'undefined' && typeof window.escapeHTML === 'function') {
      return window.escapeHTML(str);
    }
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getSampleBadgeHtml(item) {
    if (arguments.length > 0 && !isStarterItem(item)) return '';
    let label = t('starter.sample_badge');
    if (!label || label === 'starter.sample_badge') {
      label = 'Sample';
    }
    return '<span class="tag starter-badge" data-starter-badge="true">' + escapeSampleBadgeText(label) + '</span>';
  }

  function isSeeded() {
    try {
      return localStorage.getItem(SEEDED_KEY) !== null;
    } catch (e) {
      return false;
    }
  }

  function markSeeded() {
    try {
      localStorage.setItem(SEEDED_KEY, 'true');
    } catch (e) {}
  }

  function hasAuthSession() {
    try {
      if (window.Auth && typeof window.Auth.getUser === 'function' && window.Auth.getUser()) {
        return true;
      }
      if (window.Auth && window.Auth.currentUser) {
        return true;
      }
      if (typeof localStorage !== 'undefined' && localStorage) {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && ((k.startsWith('sb-') && k.endsWith('-auth-token')) || k === 'supabase.auth.token')) {
            const val = localStorage.getItem(k);
            if (val && (val.includes('"access_token"') || val.includes('"user"'))) {
              return true;
            }
          }
        }
      }
    } catch (e) {}
    return false;
  }

  function areCoreCollectionsEmpty() {
    if (!window.MJStorage || typeof window.MJStorage.getData !== 'function') return false;
    const notes = window.MJStorage.getData('mj_braindump');
    const goals = window.MJStorage.getData('mj_goals');
    const tasks = window.MJStorage.getData('mj_tasks');
    const habits = window.MJStorage.getData('mj_habits');
    const journal = window.MJStorage.getData('mj_journal');
    const events = window.MJStorage.getData('mj_events');

    return (
      (!Array.isArray(notes) || notes.length === 0) &&
      (!Array.isArray(goals) || goals.length === 0) &&
      (!Array.isArray(tasks) || tasks.length === 0) &&
      (!Array.isArray(habits) || habits.length === 0) &&
      (!Array.isArray(journal) || journal.length === 0) &&
      (!Array.isArray(events) || events.length === 0)
    );
  }

  function countStarterItems() {
    if (!window.MJStorage || typeof window.MJStorage.getData !== 'function') return 0;
    let total = 0;
    for (const key of STARTER_COLLECTIONS) {
      const items = window.MJStorage.getData(key);
      if (Array.isArray(items)) {
        for (let i = 0; i < items.length; i++) {
          if (isStarterItem(items[i])) total += 1;
        }
      }
    }
    return total;
  }

  function hasStarterItems() {
    if (!window.MJStorage || typeof window.MJStorage.getData !== 'function') return false;
    for (const key of STARTER_COLLECTIONS) {
      const items = window.MJStorage.getData(key);
      if (Array.isArray(items) && items.some(item => isStarterItem(item))) {
        return true;
      }
    }
    return false;
  }

  function shouldShowBanner() {
    try {
      if (localStorage.getItem(BANNER_DISMISSED_KEY) === '1') return false;
      return hasStarterItems();
    } catch (e) {
      return false;
    }
  }

  function dismissBanner() {
    try {
      localStorage.setItem(BANNER_DISMISSED_KEY, '1');
    } catch (e) {}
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

  function getTomorrowDateString() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return getLocalDateStr(d);
  }

  function getGoalDeadline() {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return getLocalDateStr(d);
  }

  function generateMilestoneId(prefix) {
    if (window.MJStorage && typeof window.MJStorage.generateId === 'function') {
      return window.MJStorage.generateId();
    }
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).substr(2, 5);
  }

  function seed() {
    if (!window.MJStorage || typeof window.MJStorage.addItem !== 'function') return false;

    const todayStr = getLocalDateStr();
    const tomorrowStr = getTomorrowDateString();

    // 1. Notes (Brain Dump) - 3 notes
    const starterNotes = [
      {
        title: t('starter.note_welcome_title'),
        text: '<p>' + t('starter.note_welcome_body') + '</p>',
        color: '#FFF9C4',
        pinned: true,
        archived: false,
        folder: null,
        tags: ['welcome'],
        isStarter: true
      },
      {
        title: t('starter.note_braindump_title'),
        text: '<p>' + t('starter.note_braindump_body') + '</p>',
        color: '#E1F5FE',
        pinned: false,
        archived: false,
        folder: null,
        tags: ['tutorial'],
        isStarter: true
      },
      {
        title: t('starter.note_tips_title'),
        text: '<p>' + t('starter.note_tips_body') + '</p>',
        color: '#F3E5F5',
        pinned: false,
        archived: false,
        folder: null,
        tags: ['tips'],
        isStarter: true
      }
    ];

    starterNotes.forEach(note => {
      window.MJStorage.addItem('mj_braindump', note);
    });

    // 2. Goal - 1 goal with 3 milestones (one done, two not done)
    const starterGoal = {
      title: t('starter.goal_title'),
      description: t('starter.goal_desc'),
      pitfalls: t('starter.goal_pitfalls'),
      category: t('starter.goal_category'),
      deadline: getGoalDeadline(),
      status: 'active',
      tags: [],
      milestones: [
        { id: generateMilestoneId('ms1'), text: t('starter.goal_milestone_1'), completed: true },
        { id: generateMilestoneId('ms2'), text: t('starter.goal_milestone_2'), completed: false },
        { id: generateMilestoneId('ms3'), text: t('starter.goal_milestone_3'), completed: false }
      ],
      isStarter: true
    };
    window.MJStorage.addItem('mj_goals', starterGoal);

    // 3. Tasks - 4 tasks (one already completed)
    const starterTasks = [
      {
        title: t('starter.task_1_title'),
        description: t('starter.task_1_desc'),
        category: t('starter.task_category_personal'),
        dueDate: todayStr,
        priority: 'medium',
        status: 'todo',
        tags: [],
        isStarter: true
      },
      {
        title: t('starter.task_2_title'),
        description: t('starter.task_2_desc'),
        category: t('starter.task_category_personal'),
        dueDate: todayStr,
        priority: 'low',
        status: 'done',
        tags: [],
        isStarter: true
      },
      {
        title: t('starter.task_3_title'),
        description: t('starter.task_3_desc'),
        category: t('starter.task_category_personal'),
        dueDate: tomorrowStr,
        priority: 'high',
        status: 'todo',
        tags: [],
        isStarter: true
      },
      {
        title: t('starter.task_4_title'),
        description: t('starter.task_4_desc'),
        category: t('starter.task_category_work'),
        dueDate: tomorrowStr,
        priority: 'medium',
        status: 'todo',
        tags: [],
        isStarter: true
      }
    ];

    starterTasks.forEach(task => {
      window.MJStorage.addItem('mj_tasks', task);
    });

    // 4. Habits - 2 habits
    const starterHabits = [
      {
        name: t('starter.habit_water_name'),
        color: '#4FC3F7',
        entries: {},
        isStarter: true
      },
      {
        name: t('starter.habit_read_name'),
        color: '#81C784',
        entries: {},
        isStarter: true
      }
    ];

    starterHabits.forEach(habit => {
      window.MJStorage.addItem('mj_habits', habit);
    });

    // 5. Journal - 1 entry
    const starterJournal = {
      title: t('starter.journal_title'),
      date: todayStr,
      content: t('starter.journal_content'),
      mood: 'calm',
      tags: ['reflection'],
      isStarter: true
    };
    window.MJStorage.addItem('mj_journal', starterJournal);

    // 6. Calendar - 1 event tomorrow
    const starterEvent = {
      title: t('starter.event_title'),
      date: tomorrowStr,
      type: 'event',
      color: '#6366F1',
      notes: t('starter.event_notes'),
      isStarter: true
    };
    window.MJStorage.addItem('mj_events', starterEvent);

    markSeeded();
    return true;
  }

  function removeStarterContent() {
    if (!window.MJStorage || typeof window.MJStorage.getData !== 'function') return 0;
    let removedCount = 0;

    STARTER_COLLECTIONS.forEach(key => {
      const items = window.MJStorage.getData(key) || [];
      const nonStarters = items.filter(item => !isStarterItem(item));
      const diff = items.length - nonStarters.length;
      if (diff > 0) {
        removedCount += diff;
        if (typeof window.MJStorage.setLocalData === 'function') {
          window.MJStorage.setLocalData(key, nonStarters);
        } else if (typeof window.MJStorage.replaceLocal === 'function') {
          window.MJStorage.replaceLocal(key, nonStarters);
        } else if (typeof window.MJStorage.setData === 'function') {
          window.MJStorage.setData(key, nonStarters);
        }
      }
    });

    dismissBanner();
    if (typeof window !== 'undefined' && window.Reminders && typeof window.Reminders.updateRemindersBadge === 'function') {
      window.Reminders.updateRemindersBadge();
    }
    return removedCount;
  }

  async function init() {
    if (isSeeded()) {
      return false;
    }

    if (hasAuthSession()) {
      markSeeded();
      return false;
    }

    if (!window.MJStorage) {
      return false;
    }

    if (typeof window.MJStorage.ready === 'function') {
      try {
        await window.MJStorage.ready();
      } catch (e) {
        return false;
      }
    } else if (typeof window.MJStorage.isReady === 'function' && !window.MJStorage.isReady()) {
      if (typeof window.addEventListener === 'function') {
        await new Promise(resolve => {
          const onReady = () => {
            if (typeof window.removeEventListener === 'function') {
              window.removeEventListener('storage:ready', onReady);
            }
            resolve();
          };
          window.addEventListener('storage:ready', onReady);
          setTimeout(resolve, 500);
        });
      }
    }

    if (typeof window.MJStorage.isReady === 'function' && !window.MJStorage.isReady()) {
      return false;
    }

    if (!areCoreCollectionsEmpty()) {
      markSeeded();
      return false;
    }

    return seed();
  }

  const api = {
    init,
    seed,
    isSeeded,
    markSeeded,
    isStarterItem,
    countStarterItems,
    getSampleBadgeHtml,
    hasStarterItems,
    shouldShowBanner,
    dismissBanner,
    removeStarterContent
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  return api;
})();
