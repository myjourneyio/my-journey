/* ============================================
 * Reminders & Notifications Module — My Journey
 * Habit reminders, goal deadlines, and scheduled tasks.
 * Browser notifications first, with Web Push & Mobile PWA readiness.
 * Zero lock-in, zero emojis, desktop-first reliability.
 * ============================================ */

window.Reminders = (function() {
  const SETTINGS_KEY = 'mj_notification_settings';
  const NOTIFIED_KEY = 'mj_notified_reminders';
  const notifiedThisSession = new Set();
  let checkIntervalId = null;
  let isInitialized = false;
  let dataChangedHandler = null;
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

  function formatLocalDate(d) {
    return getLocalDateStr(d);
  }

  function getTodayStr(d = new Date()) {
    return getLocalDateStr(d);
  }

  function getNowTimeStr() {
    const d = new Date();
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }

  function isTomorrow(dateStr) {
    if (!dateStr) return false;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return dateStr === getLocalDateStr(tomorrow);
  }

  function getReminderDueDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return value;
    return window.Calendar && typeof window.Calendar.getCalendarDateKey === 'function'
      ? window.Calendar.getCalendarDateKey(value) || value : value;
  }

  function getSettings() {
    if (window.Settings && window.Settings.getNotificationSettings) {
      return window.Settings.getNotificationSettings();
    }
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? JSON.parse(raw) : {
        enabled: false,
        dailyReminder: true,
        dailyReminderTime: '20:00',
        dueReminders: true,
        streakReminders: true,
        sound: 'chime'
      };
    } catch (e) {
      return {
        enabled: false,
        dailyReminder: true,
        dailyReminderTime: '20:00',
        dueReminders: true,
        streakReminders: true,
        sound: 'chime'
      };
    }
  }

  function isHabitCompletedToday(h, todayStr) {
    if (!h) return false;
    if (h.entries && h.entries[todayStr]) return true;
    if (h.history && h.history[todayStr]) return true;
    return false;
  }

  function isStarterItem(item) {
    if (typeof window !== 'undefined' && window.StarterContent && typeof window.StarterContent.isStarterItem === 'function') {
      return window.StarterContent.isStarterItem(item);
    }
    return !!(item && (item.isStarter === true || item.is_starter === true));
  }

  // Reminders used to exist only while a JavaScript context was alive: close the app and
  // nothing fired. These ids are reserved for reminders registered with Android itself.
  const NATIVE_SCHEDULE_BASE = 9000;
  const NATIVE_SCHEDULE_SLOTS = 8;

  function nativeScheduleIds() {
    const ids = [];
    for (let i = 1; i <= NATIVE_SCHEDULE_SLOTS; i++) ids.push(NATIVE_SCHEDULE_BASE + i);
    return ids;
  }

  function nextDailyOccurrence(timeStr, now) {
    const parts = String(timeStr || '20:00').split(':');
    const hours = Number(parts[0]);
    const minutes = Number(parts[1]);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
      return null;
    }
    const at = new Date(now.getTime());
    at.setHours(hours, minutes, 0, 0);
    if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
    return at;
  }

  // Pure: what the app should ask Android to hold for it, given the settings right now.
  function buildNativeSchedule(settings, now) {
    const current = now instanceof Date ? now : new Date();
    const entries = [];
    if (!settings || settings.dailyReminder === false) return entries;
    const at = nextDailyOccurrence(settings.dailyReminderTime || '20:00', current);
    if (!at) return entries;
    entries.push({
      id: NATIVE_SCHEDULE_BASE + 1,
      title: t('reminders.notif_daily_habit_title', 'Daily Habit Reminder'),
      // Generic on purpose: the habits still open today cannot be known when this is
      // scheduled. Easy to reword; it is one key in both locales.
      body: t('reminders.native_daily_body', "Time to check in on today's habits"),
      schedule: { at, repeats: true, every: 'day' },
      extra: { section: 'progress', tag: 'habit-daily-native' }
    });
    return entries;
  }

  function nativeReminderPlugin() {
    const plugins = typeof window !== 'undefined' && window.Capacitor ? window.Capacitor.Plugins : null;
    return plugins && plugins.LocalNotifications ? plugins.LocalNotifications : null;
  }

  function isNativeReminderPlatform() {
    return Boolean(typeof window !== 'undefined' && window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  }

  // Re-register what Android should hold. Never throws: a device that refuses simply keeps
  // the in-app checks as its only reminder path.
  async function syncNativeSchedule() {
    const plugin = nativeReminderPlugin();
    if (!isNativeReminderPlatform() || !plugin) return { scheduled: 0, ok: false };
    try {
      if (typeof plugin.checkPermissions === 'function') {
        const res = await plugin.checkPermissions();
        const state = res && (res.display || res.receive);
        if (state !== 'granted') return { scheduled: 0, ok: false };
      }
      if (typeof plugin.cancel === 'function') {
        await plugin.cancel({ notifications: nativeScheduleIds().map(id => ({ id })) });
      }
      const entries = buildNativeSchedule(getSettings(), new Date());
      if (!entries.length) return { scheduled: 0, ok: true };
      if (typeof plugin.schedule !== 'function') return { scheduled: 0, ok: false };
      await plugin.schedule({ notifications: entries });
      return { scheduled: entries.length, ok: true };
    } catch (err) {
      console.warn('Capacitor LocalNotifications future scheduling failed', err);
      return { scheduled: 0, ok: false };
    }
  }

  // Completing something from the reminders panel is only reported once the write has
  // landed; a refused write used to leave a success message behind a change that did
  // not happen.
  function announceWhenSaved(fn) {
    const run = typeof fn === 'function' ? fn : () => {};
    const pending = typeof window !== 'undefined' && window.MJStorage &&
      typeof window.MJStorage.pendingWrite === 'function' ? window.MJStorage.pendingWrite() : null;
    if (pending && typeof pending.then === 'function') {
      pending.then(ok => { if (ok) run(); }, () => {});
      return;
    }
    run();
  }

  function getNotifiedRecord() {
    try {
      const raw = localStorage.getItem(NOTIFIED_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function hasBeenNotifiedToday(tag) {
    if (!tag) return false;
    if (notifiedThisSession.has(tag)) return true;
    const records = getNotifiedRecord();
    return records[tag] === getTodayStr();
  }

  function markNotifiedToday(tag) {
    if (!tag) return;
    notifiedThisSession.add(tag);
    const records = getNotifiedRecord();
    records[tag] = getTodayStr();

    // Clean up older records from previous dates to avoid unbounded storage growth
    const today = getTodayStr();
    Object.keys(records).forEach(key => {
      if (records[key] !== today) {
        delete records[key];
      }
    });

    try {
      localStorage.setItem(NOTIFIED_KEY, JSON.stringify(records));
    } catch (e) {
      console.warn('Could not persist notification record', e);
    }
  }

  function playSound() {
    if (window.Settings && window.Settings.playNotificationSound) {
      window.Settings.playNotificationSound();
      return;
    }

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch (e) {}
  }

  // ----------------------------------------------------
  // Core Dispatcher
  // ----------------------------------------------------
  function tagToNumericId(tag) {
    if (!tag) {
      return (Date.now() % 2147483647) || 1;
    }
    let hash = 0;
    const str = String(tag);
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    const id = Math.abs(hash) % 2147483647;
    return id === 0 ? 1 : id;
  }

  // Two tabs run the same reminder checks on the same schedule. A reminder is
  // delivered by one of them only: the Web Locks API gives a cross-tab claim on
  // the tag, and a tab that cannot take the claim leaves the reminder to the tab
  // that holds it. Without the API this falls back to the previous behaviour.
  async function withReminderLock(tag, fn) {
    const locks = typeof navigator !== 'undefined' && navigator ? navigator.locks : null;
    if (!tag || !locks || typeof locks.request !== 'function') return fn();
    try {
      return await locks.request(`mj-reminder:${tag}`, { ifAvailable: true }, async (lock) => {
        if (!lock) return false;
        return fn();
      });
    } catch (err) {
      console.warn('Reminder lock unavailable, delivering without it', err);
      return fn();
    }
  }

  async function sendNotification(options) {
    const opts = options || {};
    return withReminderLock(opts.tag, () => deliverNotification(opts));
  }

  async function deliverNotification({ title, body, tag, section, sound = true, force = false }) {
    if (!force && hasBeenNotifiedToday(tag)) {
      return false;
    }

    const settings = getSettings();
    let delivered = false;
    let nativeDelivered = false;

    // 1. Try Native Capacitor LocalNotifications
    const isNative = typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform();
    const localNotifs = typeof window !== 'undefined' && ((window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) || window.LocalNotifications);

    if (isNative && localNotifs && typeof localNotifs.schedule === 'function') {
      try {
        const notifId = tagToNumericId(tag);
        await localNotifs.schedule({
          notifications: [
            {
              id: notifId,
              title: title,
              body: body,
              extra: {
                tag: tag || 'my-journey-alert',
                section: section || 'dashboard'
              }
            }
          ]
        });
        delivered = true;
        nativeDelivered = true;
      } catch (err) {
        console.warn('Capacitor LocalNotifications schedule failed', err);
      }
    }

    // 2. Try Browser / Service Worker Notification (web browsers)
    if (!delivered && !isNative && typeof window !== 'undefined' && 'Notification' in window && window.Notification && window.Notification.permission === 'granted') {
      try {
        if ('serviceWorker' in navigator && navigator.serviceWorker && navigator.serviceWorker.ready) {
          // A registration that never becomes ready would hang this whole function and
          // the in-app fallback below would never run, so the wait is bounded.
          const reg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((resolve) => setTimeout(() => resolve(null), 2000))
          ]);
          if (reg && typeof reg.showNotification === 'function') {
            await reg.showNotification(title, {
              body,
              icon: './assets/icon-192.png',
              badge: './assets/icon-192.png',
              tag: tag || 'my-journey-alert',
              data: { section: section || 'dashboard' },
              renotify: false
            });
            delivered = true;
          }
        }
      } catch (e) {
        console.warn('Service worker notification failed, trying fallback', e);
      }

      if (!delivered && window.Notification) {
        try {
          const notif = new window.Notification(title, {
            body,
            icon: './assets/icon-192.png',
            tag: tag || 'my-journey-alert'
          });
          notif.onclick = function() {
            window.focus();
            if (window.App && section) window.App.navigate(section);
          };
          delivered = true;
        } catch (e) {
          console.warn('Desktop notification constructor failed', e);
        }
      }
    }

    // A toast is not shown when the app is dropping info messages (storage failed)
    // or when there is no toast host at all, so neither counts as the user seeing it.
    const toastHost = !!(window.App && typeof window.App.showToast === 'function');
    const toastSuppressed = toastHost && typeof window.App.isToastSuppressed === 'function'
      ? window.App.isToastSuppressed('info')
      : false;
    const toastWillShow = toastHost && !toastSuppressed;

    // 3. In-App Fallback Toast if not delivered or tab is currently focused
    if ((!delivered || !document.hidden) && toastWillShow) {
      window.App.showToast(`${title}: ${body}`, 'info');
    }

    // A reminder is only spent for the day once the user could actually perceive it:
    // a system notification, or a toast that really appeared on a visible page. A
    // hidden tab, a dropped toast, or a missing toast host shows nothing, so the
    // reminder stays pending and the next check tries again.
    const perceived = delivered || (!document.hidden && toastWillShow);
    if (tag && !force && perceived) {
      markNotifiedToday(tag);
    }

    // 3. Audio Prompt
    if (sound && settings.sound !== 'mute') {
      playSound();
    }

    if (!checkingReminders) updateRemindersBadge();
    // Callers that make a claim about system notifications need to know whether one
    // was actually scheduled, not just whether something was shown.
    return { shown: perceived, native: nativeDelivered };
  }

  // ----------------------------------------------------
  // Evaluation Engines
  // ----------------------------------------------------
  function checkHabitReminders(todayStr, nowTimeStr) {
    const settings = getSettings();
    const rawHabits = (window.MJStorage && window.MJStorage.getData('mj_habits')) || [];
    const habits = rawHabits.filter(h => !isStarterItem(h));
    if (habits.length === 0) return;

    // Daily reflection & habits reminder
    if (settings.dailyReminder !== false) {
      const scheduledTime = settings.dailyReminderTime || '20:00';
      if (nowTimeStr >= scheduledTime) {
        const uncompleted = habits.filter(h => !isHabitCompletedToday(h, todayStr));
        if (uncompleted.length > 0) {
          const tag = `habit-daily-${todayStr}`;
          const habitNames = uncompleted.map(h => h.name).slice(0, 3).join(', ');
          const extra = uncompleted.length > 3 ? ` and ${uncompleted.length - 3} more` : '';
          sendNotification({
            title: t('reminders.notif_daily_habit_title', 'Daily Habit Reminder'),
            body: t('reminders.notif_daily_habit_body', 'You have {count} habit(s) remaining for today: {habits}.', { count: uncompleted.length, habits: habitNames + extra }),
            tag,
            section: 'progress'
          });
        }
      }
    }

    // Streak preservation alert (evening check between 18:00 and 23:59)
    if (settings.streakReminders !== false && nowTimeStr >= '18:00') {
      habits.forEach(h => {
        // Progress stores daily entries. Count the live run ending yesterday.
        let currentStreak = h.streak || 0;
        if (h.entries || h.history) {
          if (window.MJStorage && typeof window.MJStorage.calculateHabitStreak === 'function') {
            currentStreak = window.MJStorage.calculateHabitStreak(h, new Date());
          } else {
            currentStreak = 0;
            const day = new Date();
            day.setDate(day.getDate() - 1);
            while (isHabitCompletedToday(h, formatLocalDate(day))) {
              currentStreak++;
              day.setDate(day.getDate() - 1);
            }
          }
        }
        if (currentStreak >= 2) {
          const completedToday = isHabitCompletedToday(h, todayStr);
          if (!completedToday) {
            const habitId = h.id || h.name || 'habit';
            const tag = `streak-protect-${habitId}-${todayStr}`;
            sendNotification({
              title: t('reminders.notif_protect_streak_title', 'Protect Your Streak'),
              body: t('reminders.notif_protect_streak_body', '{name} has a {count}-day streak. Log it before midnight to keep it going.', { name: h.name, count: currentStreak }),
              tag,
              section: 'progress'
            });
          }
        }
      });
    }
  }

  // The weekly digest: what the last seven days actually contained, counted from storage.
  // Pure so the numbers can be tested without a clock or a device.
  function buildWeeklyDigest(data, now) {
    const today = now instanceof Date ? now : new Date();
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(today.getTime());
      d.setDate(d.getDate() - i);
      days.push(formatLocalDate(d));
    }
    const habits = ((data && data.habits) || []).filter(h => !isStarterItem(h));
    let habitDays = 0;
    habits.forEach(h => {
      days.forEach(day => {
        if ((h.entries && h.entries[day]) || (h.history && h.history[day])) habitDays++;
      });
    });
    // Compare in local dates, never by cutting a UTC string: that is how a completion
    // lands on the wrong day for anyone east or west of UTC.
    const completedOn = (item) => {
      const stamp = item && (item.completedAt || item.updatedAt);
      if (!stamp) return '';
      const parsed = new Date(stamp);
      return Number.isNaN(parsed.getTime()) ? '' : formatLocalDate(parsed);
    };
    const tasks = (data && data.tasks) || [];
    const tasksDone = tasks.filter(task => {
      if (!task || task.status !== 'completed') return false;
      return days.indexOf(completedOn(task)) !== -1;
    }).length;
    const goals = ((data && data.goals) || []).filter(g => !isStarterItem(g));
    const goalsCompleted = goals.filter(goal => {
      if (!goal || goal.status !== 'completed') return false;
      return days.indexOf(completedOn(goal)) !== -1;
    }).length;
    return { habitDays, tasksDone, goalsCompleted, activeGoals: goals.filter(g => g.status !== 'completed').length };
  }

  // Sunday evening, once per week.
  const WEEKLY_DIGEST_DAY = 0;
  const WEEKLY_DIGEST_TIME = '18:00';

  function weekKey(now) {
    const d = new Date(now.getTime());
    // ISO-ish week key: the date of this week's Sunday.
    const shift = (d.getDay() - WEEKLY_DIGEST_DAY + 7) % 7;
    d.setDate(d.getDate() - shift);
    return formatLocalDate(d);
  }

  function checkWeeklyDigest(nowTimeStr, now) {
    const settings = getSettings();
    if (settings.weeklyDigest === false) return;
    const current = now instanceof Date ? now : new Date();
    if (current.getDay() !== WEEKLY_DIGEST_DAY) return;
    if (nowTimeStr < WEEKLY_DIGEST_TIME) return;
    const tag = `weekly-digest-${weekKey(current)}`;
    if (hasBeenNotifiedToday(tag)) return;

    const digest = buildWeeklyDigest({
      habits: (window.MJStorage && window.MJStorage.getData('mj_habits')) || [],
      tasks: (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [],
      goals: (window.MJStorage && window.MJStorage.getData('mj_goals')) || []
    }, current);

    sendNotification({
      title: t('reminders.weekly_digest_title', 'Your week in My Journey'),
      body: t('reminders.weekly_digest_body', 'This week: {habitDays} habit check-ins, {tasksDone} tasks finished, {goalsCompleted} goals completed.',
        { habitDays: digest.habitDays, tasksDone: digest.tasksDone, goalsCompleted: digest.goalsCompleted }),
      tag,
      section: 'progress'
    });
  }

  function checkGoalDeadlines(todayStr) {
    const settings = getSettings();
    if (settings.dueReminders === false) return;

    const rawGoals = (window.MJStorage && window.MJStorage.getData('mj_goals')) || [];
    const goals = rawGoals.filter(g => !isStarterItem(g));
    goals.forEach(g => {
      if (g.status === 'completed' || !g.deadline) return;

      const goalId = g.id || g.title || 'goal';
      const dueDay = getReminderDueDay(g.deadline);
      if (dueDay === todayStr) {
        sendNotification({
          title: t('reminders.notif_goal_today_title', 'Goal Deadline Today'),
          body: t('reminders.notif_goal_today_body', '"{title}" reaches its scheduled deadline today. Review your milestones.', { title: g.title }),
          tag: `goal-due-${goalId}-${todayStr}`,
          section: 'goals'
        });
      } else if (isTomorrow(dueDay)) {
        sendNotification({
          title: t('reminders.notif_goal_tomorrow_title', 'Goal Deadline Tomorrow'),
          body: t('reminders.notif_goal_tomorrow_body', '"{title}" is due tomorrow ({date}).', { title: g.title, date: dueDay }),
          tag: `goal-tomorrow-${goalId}-${todayStr}`,
          section: 'goals'
        });
      } else if (dueDay < todayStr) {
        sendNotification({
          title: t('reminders.notif_goal_overdue_title', 'Goal Overdue'),
          body: t('reminders.notif_goal_overdue_body', '"{title}" was due on {date}. Check your progress to get back on track.', { title: g.title, date: dueDay }),
          tag: `goal-overdue-${goalId}-${todayStr}`,
          section: 'goals'
        });
      }
    });
  }

  function checkTaskReminders(todayStr) {
    const settings = getSettings();
    if (settings.dueReminders === false) return;

    const rawTasks = (window.MJStorage && window.MJStorage.getData('mj_tasks')) || [];
    const tasks = rawTasks.filter(tItem => !isStarterItem(tItem));
    tasks.forEach(tItem => {
      if (tItem.status === 'done' || !tItem.dueDate) return;

      const taskId = tItem.id || tItem.title || 'task';
      const dueDay = getReminderDueDay(tItem.dueDate);
      if (dueDay === todayStr) {
        const priorityTag = tItem.priority === 'high' ? ' [High Priority]' : '';
        sendNotification({
          title: t('reminders.notif_task_today_title', 'Task Due Today'),
          body: t('reminders.notif_task_today_body', '"{title}"{priority} is scheduled for today.', { title: tItem.title, priority: priorityTag }),
          tag: `task-due-${taskId}-${todayStr}`,
          section: 'tasks'
        });
      } else if (dueDay < todayStr) {
        sendNotification({
          title: t('reminders.notif_task_overdue_title', 'Overdue Task'),
          body: t('reminders.notif_task_overdue_body', '"{title}" was due on {date}.', { title: tItem.title, date: dueDay }),
          tag: `task-overdue-${taskId}-${todayStr}`,
          section: 'tasks'
        });
      }
    });
  }

  let checkingReminders = false;
  function checkAllReminders() {
    const todayStr = getTodayStr();
    const nowTimeStr = getNowTimeStr();

    // One badge calculation covers all synchronous deliveries in this pass.
    checkingReminders = true;
    try {
      checkHabitReminders(todayStr, nowTimeStr);
      checkGoalDeadlines(todayStr);
      checkTaskReminders(todayStr);
      checkWeeklyDigest(nowTimeStr, new Date());
    } finally {
      checkingReminders = false;
    }
    updateRemindersBadge();
    if (window.Dashboard && window.Dashboard.refreshGreeting) window.Dashboard.refreshGreeting();
    if (window.Calendar && window.Calendar.refreshTodayMarker) window.Calendar.refreshTodayMarker();
    if (window.Tasks && window.Tasks.refreshDesktopOverdue) window.Tasks.refreshDesktopOverdue();
    if (window.Progress && window.Progress.refreshHabitDay) window.Progress.refreshHabitDay();
  }

  // ----------------------------------------------------
  // Alerts Aggregator & In-App Alerts Drawer
  // ----------------------------------------------------
  function getTodayAlertsSummary() {
    const todayStr = getTodayStr();
    const habits = ((window.MJStorage && window.MJStorage.getData('mj_habits')) || []).filter(h => !isStarterItem(h));
    const tasks = ((window.MJStorage && window.MJStorage.getData('mj_tasks')) || []).filter(tItem => !isStarterItem(tItem));
    const goals = ((window.MJStorage && window.MJStorage.getData('mj_goals')) || []).filter(g => !isStarterItem(g));

    const pendingHabits = habits.filter(h => !isHabitCompletedToday(h, todayStr));
    const dueTasks = tasks.filter(task => {
      if (task.status === 'done' || !task.dueDate) return false;
      return getReminderDueDay(task.dueDate) <= todayStr;
    });
    const dueGoals = goals.filter(goal => {
      if (goal.status === 'completed' || !goal.deadline) return false;
      const dueDay = getReminderDueDay(goal.deadline);
      return dueDay <= todayStr || isTomorrow(dueDay);
    });

    const totalCount = pendingHabits.length + dueTasks.length + dueGoals.length;
    return {
      totalCount,
      pendingHabits,
      dueTasks,
      dueGoals
    };
  }

  function updateRemindersBadge() {
    const summary = getTodayAlertsSummary();
    const badgeEl = document.getElementById('reminders-badge-count');
    const mobileBadgeEl = document.getElementById('mobile-reminders-badge');

    [badgeEl, mobileBadgeEl].forEach(el => {
      if (!el) return;
      if (summary.totalCount > 0) {
        el.textContent = String(summary.totalCount);
        el.style.display = 'inline-block';
      } else {
        el.style.display = 'none';
      }
    });
  }

  function renderRemindersModal() {
    const modal = document.getElementById('modal-today-reminders');
    if (!modal) return;

    const summary = getTodayAlertsSummary();
    const bodyEl = modal.querySelector('#today-reminders-body');
    if (!bodyEl) return;

    const todayStr = getTodayStr();

    if (summary.totalCount === 0) {
      bodyEl.innerHTML = `
        <div style="text-align: center; padding: 2.5rem 1rem;">
          <div style="width: 48px; height: 48px; border-radius: 50%; background: rgba(16, 185, 129, 0.12); color: var(--accent-success); display: inline-flex; align-items: center; justify-content: center; margin-bottom: 0.85rem;">
            <i data-lucide="check-circle-2" style="width: 24px; height: 24px;"></i>
          </div>
          <h4 style="margin: 0 0 0.4rem 0; font-size: 1.1rem; color: var(--text-primary);">${t('reminders.all_caught_up')}</h4>
          <p style="margin: 0; font-size: 0.85rem; color: var(--text-secondary);">${t('reminders.no_reminders')}</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    let html = '';

    // 1. Pending Habits
    if (summary.pendingHabits.length > 0) {
      html += `
        <div style="margin-bottom: 1.5rem;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.6rem;">
            <span style="font-size: 0.8rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary);">${t('reminders.habits_pending')} (${summary.pendingHabits.length})</span>
            <a href="#" class="btn-goto-section" data-section="progress" style="font-size: 0.775rem; color: var(--accent-primary); text-decoration: none;">${t('reminders.view_in_progress', 'View in Progress →')}</a>
          </div>
          <div style="display: flex; flex-direction: column; gap: 0.5rem;">
            ${summary.pendingHabits.map((h, i) => {
              const labelId = `reminder-habit-${i}`;
              const streak = h.streak || 0;
              const streakText = streak > 0 ? `<span style="font-size: 0.75rem; padding: 2px 6px; border-radius: 4px; background: var(--accent-subtle); color: var(--accent-primary); font-weight: 600;">${t('reminders.streak_badge', '{count}-day streak', { count: streak })}</span>` : '';
              return `
                <div style="background: var(--bg-secondary); padding: 0.75rem 1rem; border-radius: var(--radius-sm); border: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
                  <div style="display: flex; align-items: center; gap: 0.6rem;">
                    <span style="width: 10px; height: 10px; border-radius: 50%; background: ${window.escapeHTML(h.color || 'var(--accent-primary)')};"></span>
                    <span id="${labelId}-name" style="font-size: 0.9rem; font-weight: 500; color: var(--text-primary);">${window.escapeHTML(h.name)}</span>
                    ${streakText}
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm btn-quick-check-habit" aria-labelledby="${labelId}-action ${labelId}-name" data-habit-id="${window.escapeHTML(h.id)}" style="font-size: 0.75rem;">
                    <span id="${labelId}-action">${t('reminders.log_done')}</span>
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    // 2. Due Tasks
    if (summary.dueTasks.length > 0) {
      html += `
        <div style="margin-bottom: 1.5rem;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.6rem;">
            <span style="font-size: 0.8rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary);">${t('reminders.tasks_due')} (${summary.dueTasks.length})</span>
            <a href="#" class="btn-goto-section" data-section="tasks" style="font-size: 0.775rem; color: var(--accent-primary); text-decoration: none;">${t('reminders.view_in_tasks', 'View in Tasks →')}</a>
          </div>
          <div style="display: flex; flex-direction: column; gap: 0.5rem;">
            ${summary.dueTasks.map((taskItem, i) => {
              const labelId = `reminder-task-${i}`;
              const dueDay = getReminderDueDay(taskItem.dueDate);
              const isOverdue = dueDay < todayStr;
              const dueBadge = isOverdue
                ? `<span style="font-size: 0.725rem; font-weight: 600; color: var(--priority-high);">${t('reminders.overdue_badge', 'Overdue: {date}', { date: window.escapeHTML(dueDay) })}</span>`
                : `<span style="font-size: 0.725rem; color: var(--text-secondary);">${t('reminders.due_today', 'Due Today')}</span>`;
              const priorityColor = taskItem.priority === 'high' ? 'var(--priority-high)' : taskItem.priority === 'medium' ? 'var(--priority-medium)' : 'var(--priority-low)';

              return `
                <div style="background: var(--bg-secondary); padding: 0.75rem 1rem; border-radius: var(--radius-sm); border-left: 3px solid ${priorityColor}; border-top: 1px solid var(--border); border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div id="${labelId}-title" style="font-size: 0.9rem; font-weight: 500; color: var(--text-primary); margin-bottom: 2px;">${window.escapeHTML(taskItem.title)}</div>
                    <div>${dueBadge}</div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm btn-quick-check-task" aria-labelledby="${labelId}-action ${labelId}-title" data-task-id="${window.escapeHTML(taskItem.id)}" style="font-size: 0.75rem;">
                    <span id="${labelId}-action">${t('reminders.complete')}</span>
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    // 3. Goal Deadlines
    if (summary.dueGoals.length > 0) {
      html += `
        <div style="margin-bottom: 1rem;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.6rem;">
            <span style="font-size: 0.8rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary);">${t('reminders.goals_due')} (${summary.dueGoals.length})</span>
            <a href="#" class="btn-goto-section" data-section="goals" style="font-size: 0.775rem; color: var(--accent-primary); text-decoration: none;">${t('reminders.view_in_goals', 'View in Goals →')}</a>
          </div>
          <div style="display: flex; flex-direction: column; gap: 0.5rem;">
            ${summary.dueGoals.map(g => {
              const dueDay = getReminderDueDay(g.deadline);
              const isOverdue = dueDay < todayStr;
              const dueText = isOverdue
                ? t('reminders.overdue_badge', 'Overdue: {date}', { date: dueDay })
                : dueDay === todayStr
                  ? t('reminders.due_today', 'Due Today')
                  : t('reminders.due_tomorrow', 'Due Tomorrow ({date})', { date: dueDay });
              const dueColor = isOverdue ? 'var(--priority-high)' : 'var(--accent-primary)';

              return `
                <div style="background: var(--bg-secondary); padding: 0.75rem 1rem; border-radius: var(--radius-sm); border: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
                  <div>
                    <div style="font-size: 0.9rem; font-weight: 500; color: var(--text-primary); margin-bottom: 2px;">${window.escapeHTML(g.title)}</div>
                    <div style="font-size: 0.725rem; font-weight: 600; color: ${dueColor};">${window.escapeHTML(dueText)}</div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm btn-goto-section" data-section="goals" style="font-size: 0.75rem;">
                    <span>${t('reminders.open_goal')}</span>
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    const focused = document.activeElement;
    const actionSelector = 'button.btn-quick-check-habit, button.btn-quick-check-task';
    const action = modal.classList.contains('active') && focused && bodyEl.contains(focused) &&
      focused.matches(actionSelector) ? focused : null;
    const idAttr = action && (action.classList.contains('btn-quick-check-habit') ? 'data-habit-id' : 'data-task-id');
    const actionId = idAttr && action.getAttribute(idAttr);

    bodyEl.innerHTML = html;
    if (window.lucide) window.lucide.createIcons();

    if (!actionId || document.activeElement !== document.body || !modal.classList.contains('active')) return;
    const layers = window.App && typeof window.App.getLayers === 'function' ? window.App.getLayers() : [];
    if (layers.length && layers[layers.length - 1].id !== modal.id) return;
    const replacement = Array.from(bodyEl.querySelectorAll(actionSelector)).find(button =>
      !button.disabled && button.getAttribute(idAttr) === actionId);
    // A refresh may rebuild rows in a different order. Never jump to another record.
    if (replacement) replacement.focus();
  }

  function keyboardCompletionOrigin(event, button) {
    return event.isTrusted && event.detail === 0 && document.activeElement === button ? button : null;
  }

  function restoreCompletionFocus(modal, origin) {
    if (!origin || modal.contains(origin) || !modal.classList.contains('active') ||
        document.activeElement !== document.body) return;
    const layers = window.App && typeof window.App.getLayers === 'function' ? window.App.getLayers() : [];
    if (layers.length && layers[layers.length - 1].id !== modal.id) return;
    // Focus a non-action so a held key cannot run another completion or close the dialog.
    const heading = modal.querySelector('#reminders-modal-title');
    if (heading) heading.focus();
  }

  function syncTriggerExpanded(expanded) {
    if (typeof document === 'undefined') return;
    const val = expanded ? 'true' : 'false';
    const reminderBtn = document.getElementById('reminders-nav-btn');
    const mobileReminderBtn = document.getElementById('mobile-reminders-btn');
    if (reminderBtn && typeof reminderBtn.setAttribute === 'function') {
      reminderBtn.setAttribute('aria-expanded', val);
    }
    if (mobileReminderBtn && typeof mobileReminderBtn.setAttribute === 'function') {
      mobileReminderBtn.setAttribute('aria-expanded', val);
    }
  }

  function openRemindersModal() {
    renderRemindersModal();
    if (window.App && typeof window.App.openModal === 'function') {
      window.App.openModal('modal-today-reminders');
    } else {
      const modal = document.getElementById('modal-today-reminders');
      if (modal) {
        modal.classList.add('active');
        if (typeof modal.setAttribute === 'function') modal.setAttribute('aria-hidden', 'false');
      }
    }
    syncTriggerExpanded(true);
  }

  // ----------------------------------------------------
  // Test & Mobile Push Readiness
  // ----------------------------------------------------
  async function requestNotificationPermission() {
    if (window.SettingsNotifications && typeof window.SettingsNotifications.requestNotificationPermission === 'function') {
      return window.SettingsNotifications.requestNotificationPermission();
    }
    if (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      if (window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications && typeof window.Capacitor.Plugins.LocalNotifications.requestPermissions === 'function') {
        try {
          const res = await window.Capacitor.Plugins.LocalNotifications.requestPermissions();
          if (res && (res.display === 'granted' || res.receive === 'granted')) return 'granted';
          return 'denied';
        } catch (err) {
          console.warn('Capacitor LocalNotifications permission request failed', err);
        }
      }
      if (window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications && typeof window.Capacitor.Plugins.PushNotifications.requestPermissions === 'function') {
        try {
          const res = await window.Capacitor.Plugins.PushNotifications.requestPermissions();
          if (res && (res.receive === 'granted' || res.display === 'granted')) return 'granted';
          return 'denied';
        } catch (err) {
          console.warn('Capacitor PushNotifications permission request failed', err);
        }
      }
    }
    // A native app can expose the key with no API behind it, so read it before asking it
    // for anything: the old order threw on a property of undefined.
    if (typeof window !== 'undefined' && window.Notification && typeof window.Notification.requestPermission === 'function') {
      try {
        const promise = window.Notification.requestPermission();
        if (promise && typeof promise.then === 'function') return await promise;
        return await new Promise((resolve) => window.Notification.requestPermission(resolve));
      } catch (err) {
        console.warn('Notification.requestPermission error', err);
        return 'denied';
      }
    }
    return 'denied';
  }

  async function sendTestNotification() {
    let perm = 'default';
    if (typeof window !== 'undefined' && window.Notification) {
      perm = window.Notification.permission || 'default';
    }
    if (perm !== 'granted') {
      const res = await requestNotificationPermission();
      if (res !== 'granted') {
        if (window.App && window.App.showToast) {
          window.App.showToast(t('settings.notif_denied_fallback') || 'Notification permission denied. In-app reminders will continue as toasts.', 'info');
        }
        return;
      }
    }

    const settings = getSettings();
    const muted = settings.sound === 'mute';
    const plugins = typeof window !== 'undefined' && window.Capacitor ? window.Capacitor.Plugins : null;
    const localNotifs = plugins && plugins.LocalNotifications;
    const nativeReady = Boolean(
      typeof window !== 'undefined' && window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform() &&
      localNotifs && typeof localNotifs.schedule === 'function'
    );

    // The body is chosen from what this device can actually do, and a native attempt
    // that fails afterwards is corrected out loud instead of leaving the claim standing.
    let body = nativeReady
      ? t('reminders.notif_test_alert_body', 'Notifications are on, and this test alert was delivered.')
      : t('reminders.notif_test_in_app_only', 'This test appeared in the app only. Android did not schedule a notification, so reminders may not arrive while the app is closed.');
    if (muted) {
      body = `${body} ${t('reminders.notif_test_tone_muted', 'Reminder tones are off because the sound is muted.')}`;
    }

    const result = await sendNotification({
      title: t('reminders.notif_test_alert_title', 'My Journey Alert'),
      body,
      tag: `test-reminder-${Date.now()}`,
      section: 'dashboard',
      sound: true,
      force: true
    });

    if (nativeReady && result && result.native === false && window.App && window.App.showToast) {
      window.App.showToast(t('reminders.notif_test_in_app_only', 'This test appeared in the app only. Android did not schedule a notification, so reminders may not arrive while the app is closed.'), 'info');
    }
  }

  async function testMobilePushReadiness() {
    const isPWA = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const hasPush = 'PushManager' in window;
    const hasSW = 'serviceWorker' in navigator;

    const report = [];
    report.push(`Browser Push API: ${hasPush ? 'Supported' : 'Not supported in current browser'}`);
    report.push(`Service Worker Engine: ${hasSW ? 'Active' : 'Missing'}`);
    report.push(`PWA Standalone Mode: ${isPWA ? 'Installed / Standalone' : 'Running in Web Browser'}`);

    if (hasSW && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.pushManager) {
          const sub = await reg.pushManager.getSubscription();
          report.push(`Active Push Subscription: ${sub ? 'Connected' : 'Ready to subscribe'}`);
        }
      } catch (e) {
        report.push(`Push Subscription Check: ${e.message}`);
      }
    }

    if (window.App && window.App.showToast) {
      window.App.showToast(report.join(' | '), 'info');
    }

    return { hasPush, hasSW, isPWA, report };
  }

  // ----------------------------------------------------
  // Initialization & Listeners
  // ----------------------------------------------------
  function preventHeldBellEnter(e) {
    const bell = e.currentTarget;
    if (e.key !== 'Enter' || !e.repeat || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        e.target !== bell || document.activeElement !== bell) return;
    // Closing the dialog can restore focus to its bell before Enter is released.
    e.preventDefault();
  }

  function init() {
    if (isInitialized) return;
    isInitialized = true;

    // Initial evaluation
    checkAllReminders();

    // Ask Android to hold the reminders it can fire while this app is closed.
    syncNativeSchedule();

    // Recurring check every 60 seconds
    if (checkIntervalId) clearInterval(checkIntervalId);
    checkIntervalId = setInterval(checkAllReminders, 60000);

    // Update badges when returning to tab without spamming notifications
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        // Android can drop a schedule across an update or a permission change.
        syncNativeSchedule();
        updateRemindersBadge();
        if (window.Dashboard && window.Dashboard.refreshGreeting) window.Dashboard.refreshGreeting();
        if (window.Calendar && window.Calendar.refreshTodayMarker) window.Calendar.refreshTodayMarker();
        if (window.Tasks && window.Tasks.refreshDesktopOverdue) window.Tasks.refreshDesktopOverdue();
        if (window.Progress && window.Progress.refreshHabitDay) window.Progress.refreshHabitDay();
        const modal = document.getElementById('modal-today-reminders');
        if (modal && modal.classList.contains('active')) {
          renderRemindersModal();
        }
      }
    });

    // Listen for Service Worker navigation messages
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', event => {
        if (event.data && event.data.type === 'NAVIGATE' && event.data.section) {
          if (window.App && window.App.navigate) {
            window.App.navigate(event.data.section);
          }
        }
      });
    }

    // Refresh badge and open modal whenever storage data changes
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      if (dataChangedHandler && typeof window.removeEventListener === 'function') {
        window.removeEventListener('mj:data-changed', dataChangedHandler);
      }
      dataChangedHandler = () => {
        updateRemindersBadge();
        const modal = typeof document !== 'undefined' ? document.getElementById('modal-today-reminders') : null;
        if (modal && modal.classList && modal.classList.contains('active')) {
          renderRemindersModal();
        }
      };
      window.addEventListener('mj:data-changed', dataChangedHandler);
    }

    // Connect reminder bell trigger
    const reminderBtn = document.getElementById('reminders-nav-btn');
    if (reminderBtn) {
      if (typeof reminderBtn.setAttribute === 'function') {
        reminderBtn.setAttribute('aria-expanded', 'false');
      }
      reminderBtn.addEventListener('keydown', preventHeldBellEnter);
      reminderBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openRemindersModal();
      });
    }

    const mobileReminderBtn = document.getElementById('mobile-reminders-btn');
    if (mobileReminderBtn) {
      if (typeof mobileReminderBtn.setAttribute === 'function') {
        mobileReminderBtn.setAttribute('aria-expanded', 'false');
      }
      mobileReminderBtn.addEventListener('keydown', preventHeldBellEnter);
      mobileReminderBtn.addEventListener('click', (e) => {
        e.preventDefault();
        const modal = document.getElementById('modal-today-reminders');
        if (modal && modal.classList && modal.classList.contains('active')) {
          if (window.App && typeof window.App.closeModal === 'function') {
            window.App.closeModal('modal-today-reminders');
          } else {
            modal.classList.remove('active');
            if (typeof modal.setAttribute === 'function') modal.setAttribute('aria-hidden', 'true');
          }
          syncTriggerExpanded(false);
        } else {
          openRemindersModal();
        }
      });
    }

    const testReminderBtn = document.getElementById('btn-modal-test-reminder');
    if (testReminderBtn) {
      testReminderBtn.addEventListener('click', (e) => {
        e.preventDefault();
        sendTestNotification();
      });
    }

    // Connect test notification buttons
    const testNotifBtn = document.getElementById('btn-test-notification');
    if (testNotifBtn) {
      testNotifBtn.addEventListener('click', sendTestNotification);
    }

    const testPushBtn = document.getElementById('btn-test-mobile-push');
    if (testPushBtn) {
      testPushBtn.addEventListener('click', testMobilePushReadiness);
    }

    // Modal quick action click handlers via event delegation
    const modalReminders = document.getElementById('modal-today-reminders');
    if (modalReminders) {
      modalReminders.addEventListener('click', (e) => {
        // Quick complete habit
        const habitBtn = e.target.closest('.btn-quick-check-habit');
        if (habitBtn && habitBtn.dataset.habitId) {
          const origin = keyboardCompletionOrigin(e, habitBtn);
          const habitId = habitBtn.dataset.habitId;
          const todayStr = getTodayStr();
          const habit = window.MJStorage.getItem('mj_habits', habitId);
          if (habit) {
            const entries = habit.entries || {};
            entries[todayStr] = true;
            const history = habit.history || {};
            history[todayStr] = true;
            const streak = (window.MJStorage && typeof window.MJStorage.calculateHabitStreak === 'function')
              ? window.MJStorage.calculateHabitStreak({ entries, history }, new Date())
              : 1;
            window.MJStorage.updateItem('mj_habits', habitId, { entries, history, streak });
            if (window.App && window.App.showToast) {
              announceWhenSaved(() => window.App.showToast(t('reminders.habit_logged', 'Logged habit: {name}', { name: habit.name }), 'success'));
            }
            renderRemindersModal();
            updateRemindersBadge();
            if (window.Progress && window.Progress.render) {
              window.Progress.render();
            }
            restoreCompletionFocus(modalReminders, origin);
          }
          return;
        }

        // Quick complete task
        const taskBtn = e.target.closest('.btn-quick-check-task');
        if (taskBtn && taskBtn.dataset.taskId) {
          const origin = keyboardCompletionOrigin(e, taskBtn);
          const taskId = taskBtn.dataset.taskId;
          window.MJStorage.updateItem('mj_tasks', taskId, { status: 'done' });
          if (window.App && window.App.showToast) {
            announceWhenSaved(() => window.App.showToast(t('reminders.task_completed_toast', 'Task marked as completed'), 'success'));
          }
          renderRemindersModal();
          updateRemindersBadge();
          if (window.Tasks && window.Tasks.render) {
            window.Tasks.render();
          }
          restoreCompletionFocus(modalReminders, origin);
          return;
        }

        // Navigate to section
        const navLink = e.target.closest('.btn-goto-section');
        if (navLink && navLink.dataset.section) {
          e.preventDefault();
          const targetSection = navLink.dataset.section;
          const currentSection = (window.App && typeof window.App.getActiveSection === 'function')
            ? window.App.getActiveSection()
            : null;
          if (currentSection && currentSection === targetSection) {
            if (window.App && typeof window.App.closeModal === 'function') {
              window.App.closeModal('modal-today-reminders');
            } else {
              modalReminders.classList.remove('active');
              modalReminders.setAttribute('aria-hidden', 'true');
            }
            syncTriggerExpanded(false);
            return;
          }
          if (window.App && typeof window.App.closeLayer === 'function') {
            const closed = window.App.closeLayer('modal-today-reminders', { consumeOnly: true });
            if (!closed) {
              modalReminders.classList.remove('active');
              modalReminders.setAttribute('aria-hidden', 'true');
            }
          } else if (window.App && typeof window.App.closeModal === 'function') {
            window.App.closeModal('modal-today-reminders');
          } else {
            modalReminders.classList.remove('active');
            modalReminders.setAttribute('aria-hidden', 'true');
          }
          syncTriggerExpanded(false);
          if (window.App && typeof window.App.navigate === 'function') {
            window.App.navigate(targetSection, { replaceHistory: true });
          }
          return;
        }
      });
    }
  }

  function _resetForTest() {
    isInitialized = false;
    notifiedThisSession.clear();
    if (checkIntervalId) {
      clearInterval(checkIntervalId);
      checkIntervalId = null;
    }
    if (dataChangedHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('mj:data-changed', dataChangedHandler);
      dataChangedHandler = null;
    }
  }

  return {
    init,
    sendNotification,
    checkAllReminders,
    getTodayAlertsSummary,
    updateRemindersBadge,
    openRemindersModal,
    renderRemindersModal,
    sendTestNotification,
    buildNativeSchedule,
    buildWeeklyDigest,
    _announceWhenSaved: announceWhenSaved,
    checkWeeklyDigest,
    syncNativeSchedule,
    testMobilePushReadiness,
    requestNotificationPermission,
    getTodayStr,
    isTomorrow,
    tagToNumericId,
    _resetForTest
  };
})();
