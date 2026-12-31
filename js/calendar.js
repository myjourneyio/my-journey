window.Calendar = (function() {
  const container = document.getElementById('section-calendar');
  function t(key, fallback, params) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key, params);
      if (val && val !== key) return val;
    }
    if (typeof fallback === 'string') {
      if (params && typeof params === 'object') {
        return fallback.replace(/\{(\w+)\}/g, (m, k) => (k in params ? params[k] : m));
      }
      return fallback;
    }
    return key;
  }

  function sampleBadgeHtml(item) {
    if (window.StarterContent && typeof window.StarterContent.getSampleBadgeHtml === 'function') {
      return window.StarterContent.getSampleBadgeHtml(item);
    }
    if (!item || (item.isStarter !== true && item.is_starter !== true)) return '';
    return '<span class="tag starter-badge" data-starter-badge="true">' + window.escapeHTML(t('starter.sample_badge', 'Sample')) + '</span>';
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

  // Visible day numbers and overflow counts use the interface's number format, so
  // they match the locale-formatted accessible label next to them.
  function calendarNumber(value) {
    if (window.I18n && typeof window.I18n.formatNumber === 'function') {
      try { return window.I18n.formatNumber(value); } catch (err) { /* fall through */ }
    }
    return String(value);
  }

  function calendarDateKey(value) {
    if (typeof value !== 'string') return null;

    const match = /^(\d{4}-\d{2}-\d{2})(T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.exec(value);
    if (!match) return null;

    const day = match[1];
    const isoMidnight = day + 'T00:00:00.000Z';
    const civil = new Date(isoMidnight);
    if (isNaN(civil.getTime()) || civil.toISOString() !== isoMidnight) {
      return null;
    }

    if (!match[2]) return day;

    const timed = new Date(value);
    return isNaN(timed.getTime()) ? null : getLocalDateStr(timed);
  }

  function getDateLabel(value) {
    const key = calendarDateKey(value);
    if (!key) return value;
    const date = parseLocalDate(key);
    if (getLocalDateStr(date) !== key) return value;
    return window.I18n && typeof window.I18n.formatDate === 'function'
      ? window.I18n.formatDate(date) : date.toLocaleDateString();
  }

  function groupCalendarItems(events, tasks, goals) {
    const grouped = {};

    function add(item, value, type) {
      const key = calendarDateKey(value);
      if (!key) return;
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(Object.assign({}, item, { _itemType: type }));
    }

    events.forEach(function (e) { add(e, e.date, 'event'); });
    tasks.forEach(function (t) { add(t, t.dueDate, 'task'); });
    goals.forEach(function (g) { add(g, g.deadline, 'goal'); });

    return grouped;
  }

  let currentDate = new Date();
  let selectedDate = new Date();

  // Timestamp-bearing items land on the device's local day, so a time zone or DST
  // change while the calendar stays open moves them to a different cell.
  function deviceDayClock() {
    let zone = '';
    try {
      if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
        zone = String(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
      }
    } catch (err) {}
    let offset = '';
    try { offset = String(new Date().getTimezoneOffset()); } catch (err) {}
    return zone + '|' + offset;
  }
  let renderedDayClock = null;
  const eventFields = ['title', 'notes', 'date', 'type', 'color'];
  let initialEventValues = null;

  function readEventValues(panel) {
    return eventFields.map(key => panel.querySelector('#ev-' + key).value);
  }

  function discardEventDraft() {
    const panel = document.getElementById('event-form-panel');
    if (!panel || panel.style.display !== 'block') return;
    initialEventValues = null;
    ['#ev-title', '#ev-notes', '#ev-date', '#ev-color'].forEach(selector => {
      const input = panel.querySelector(selector);
      input.value = input.defaultValue;
    });
    const type = panel.querySelector('#ev-type');
    type.selectedIndex = 0;
    if (window.ThemedSelect && window.ThemedSelect.sync) window.ThemedSelect.sync(type);
    panel.style.display = 'none';
    syncEventFormDisclosures(panel);
  }

  function init() {
    function withTransition(renderFn) {
      if (document.startViewTransition) {
        document.startViewTransition(renderFn);
      } else {
        renderFn();
      }
    }

    const daySelector = '.calendar-day[data-date]';

    function selectDay(day, restoreFocus) {
      const d = day.dataset.date;
      const parts = d.split('-');
      selectedDate = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));

      if (restoreFocus && document.activeElement === day) {
        render({ preserveOpenEventForm: true });
        const replacement = container.querySelector('.calendar-day.selected[data-date]');
        if (replacement) {
          try {
            replacement.focus({ preventScroll: true });
          } catch (err) {
            replacement.focus();
          }
        }
        return;
      }

      withTransition(() => {
        render({ preserveOpenEventForm: true });
      });
    }

    container.addEventListener('keydown', function(e) {
      if (e.target.id === 'ev-title' && e.key === 'Enter') {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat ||
            e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const save = container.querySelector('#save-event');
        if (save) {
          e.preventDefault();
          save.click();
        }
        return;
      }
      const day = e.target.closest(daySelector);
      if (!day || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) selectDay(day, true);
        return;
      }

      const rtl = getComputedStyle(day).direction === 'rtl';
      let offset;
      switch (e.key) {
        case 'ArrowLeft': offset = rtl ? 1 : -1; break;
        case 'ArrowRight': offset = rtl ? -1 : 1; break;
        case 'ArrowUp': offset = -7; break;
        case 'ArrowDown': offset = 7; break;
        default: return;
      }
      e.preventDefault();
      const days = Array.from(container.querySelectorAll(daySelector));
      const target = days[days.indexOf(day) + offset];
      if (!target) return;
      days.forEach(item => { item.tabIndex = item === target ? 0 : -1; });
      target.focus();
    });

    const emptyEventAdd = '.empty-state-cta[data-empty-action="add-event"]';
    let openedFromEmptyEventAdd = false;
    let stopEventFieldReveal = null;

    function watchEventFieldKeyboard(panel, field) {
      if (stopEventFieldReveal) stopEventFieldReveal();
      if (window.innerWidth > 768 || document.activeElement !== field) return;
      const root = document.documentElement;
      const vv = window.visualViewport;
      const scroller = document.scrollingElement || root;
      const initialHeight = vv && vv.height > 0 ? vv.height : window.innerHeight;
      const initialScroll = scroller.scrollTop;
      let settle;
      const observer = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null;
      const expiry = setTimeout(stop, 2000);

      function stop() {
        clearTimeout(settle);
        clearTimeout(expiry);
        if (observer) observer.disconnect();
        field.removeEventListener('blur', stop);
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('touchmove', stop, true);
        window.removeEventListener('wheel', stop, true);
        window.removeEventListener('pagehide', stop);
        if (vv && typeof vv.removeEventListener === 'function') {
          vv.removeEventListener('resize', schedule);
          vv.removeEventListener('scroll', schedule);
        }
        if (stopEventFieldReveal === stop) stopEventFieldReveal = null;
      }

      function onScroll() {
        if (scroller.scrollTop !== initialScroll) stop();
      }

      const fieldStillActive = () => window.innerWidth <= 768 && document.activeElement === field &&
        field.isConnected && container.classList.contains('active') && panel.getClientRects().length &&
        scroller.scrollTop === initialScroll;

      function schedule() {
        clearTimeout(settle);
        if (!fieldStillActive()) return stop();
        settle = setTimeout(() => {
          if (!fieldStillActive()) return stop();
          const inset = Math.max(0, parseFloat(root.style.getPropertyValue('--kb-inset')) || 0);
          const vvh = parseFloat(root.style.getPropertyValue('--vvh'));
          const height = vv && vv.height > 0 ? vv.height : window.innerHeight;
          if (!root.classList.contains('kb-open') && inset <= 120 && initialHeight - height <= 120) return;
          const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
          const header = document.getElementById('mobile-header');
          const top = Math.max(offset, header ? header.getBoundingClientRect().bottom : 0) + 8;
          const bottom = Math.min(window.innerHeight - inset, offset + height,
            vvh > 0 ? offset + vvh : window.innerHeight) - 8;
          if (bottom <= top) return;
          stop();
          const rect = field.getBoundingClientRect();
          if (bottom - top < rect.height) return;
          const delta = rect.bottom > bottom ? Math.ceil(rect.bottom - bottom) :
            rect.top < top ? Math.floor(rect.top - top) : 0;
          if (delta) scroller.scrollTop += delta;
        }, 100);
      }

      stopEventFieldReveal = stop;
      if (observer) {
        observer.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-native-kb-inset'] });
        observer.observe(container, { attributes: true, attributeFilter: ['class'], childList: true });
      }
      field.addEventListener('blur', stop);
      window.addEventListener('scroll', onScroll);
      window.addEventListener('touchmove', stop, { capture: true, passive: true });
      window.addEventListener('wheel', stop, { capture: true, passive: true });
      window.addEventListener('pagehide', stop);
      if (vv && typeof vv.addEventListener === 'function') {
        vv.addEventListener('resize', schedule);
        vv.addEventListener('scroll', schedule);
      }
      schedule();
    }

    container.addEventListener('focusin', function(e) {
      const field = e.target;
      if (!field || field.id !== 'ev-notes' || window.innerWidth > 768) return;
      const root = document.documentElement;
      const inset = parseFloat(root.style.getPropertyValue('--kb-inset')) || 0;
      if (root.classList.contains('kb-open') || inset > 120) return;
      const panel = container.querySelector('#event-form-panel');
      if (panel && panel.contains(field)) watchEventFieldKeyboard(panel, field);
    });

    function closeEventForm(update, e) {
      if (stopEventFieldReveal) stopEventFieldReveal();
      const panel = document.getElementById('event-form-panel');
      const origin = document.activeElement;
      if (window.innerWidth > 768 && e && e.detail === 0 && panel && panel.contains(origin) &&
          container.classList.contains('active')) {
        // Resolve the new opener after render, before keyboard focus can move again.
        update();
        if (!container.classList.contains('active') ||
            (document.activeElement !== document.body && document.activeElement !== origin)) return;
        const empty = openedFromEmptyEventAdd ? container.querySelector(emptyEventAdd) : null;
        const add = container.querySelector('#add-event-btn');
        const visible = node => node && !node.disabled && node.offsetWidth &&
          window.getComputedStyle(node).visibility === 'visible';
        const target = visible(empty) ? empty : visible(add) ? add : null;
        if (target) target.focus();
        return;
      }
      const close = () => {
        const add = document.getElementById('calendar-mobile-add');
        const restore = add && add.offsetWidth && panel && panel.contains(origin) &&
          document.activeElement === origin && container.classList.contains('active');
        update();
        const replacement = restore && document.getElementById('calendar-mobile-add');
        if (replacement) replacement.focus();
      };

      const add = document.getElementById('calendar-mobile-add');
      if (e && e.detail === 0 && origin === e.target.closest('#save-event, #cancel-event') &&
          add && add.offsetWidth && panel && panel.contains(origin) &&
          container.classList.contains('active')) {
        close();
      } else {
        withTransition(close);
      }
    }

    container.addEventListener('click', function(e) {
      const monthButton = e.target.closest('.prev-month, .next-month');
      if (monthButton) {
        const previous = monthButton.classList.contains('prev-month');
        currentDate.setMonth(currentDate.getMonth() + (previous ? -1 : 1), 1);
        const y = currentDate.getFullYear();
        const m = currentDate.getMonth();
        if (selectedDate.getFullYear() !== y || selectedDate.getMonth() !== m) {
          const today = new Date();
          selectedDate = (today.getFullYear() === y && today.getMonth() === m)
            ? today
            : new Date(y, m, 1);
        }
        if (e.detail === 0 && document.activeElement === monthButton) {
          // Restore focus before native Tab navigation can move to another node.
          render({ preserveOpenEventForm: true });
          const button = container.querySelector(previous ? '.prev-month' : '.next-month');
          if (button) {
            try {
              button.focus({ preventScroll: true });
            } catch (err) {
              button.focus();
            }
          }
        } else {
          withTransition(() => render({ preserveOpenEventForm: true }));
        }
        return;
      }
      const day = e.target.closest(daySelector);
      if (day) selectDay(day, false);
      const mobileAdd = e.target.closest('#calendar-mobile-add');
      const dayAdd = e.target.closest('#add-event-btn');
      const emptyAdd = e.target.closest(emptyEventAdd);
      if (mobileAdd || dayAdd || emptyAdd) {
        let panel = document.getElementById('event-form-panel');
        if (!panel) return;
        const showPanel = () => {
          openedFromEmptyEventAdd = !!emptyAdd;
          const opening = panel.style.display === 'none';
          if (opening) {
            const year = currentDate.getFullYear();
            const month = currentDate.getMonth();
            const isVisible = date => date.getFullYear() === year && date.getMonth() === month;
            if (!isVisible(selectedDate)) {
              const today = new Date();
              selectedDate = isVisible(today) ? today : new Date(year, month, 1);
              render();
              panel = document.getElementById('event-form-panel');
            }
            panel.querySelector('#ev-date').value = getLocalDateStr(selectedDate);
            initialEventValues = readEventValues(panel);
            panel.style.display = 'block';
          }
          if (mobileAdd) mobileAdd.setAttribute('aria-expanded', 'true');
          const evTitle = document.getElementById('ev-title');
          if (evTitle && typeof evTitle.focus === 'function') {
            try { evTitle.focus({ preventScroll: !mobileAdd }); }
            catch (err) { evTitle.focus(); }
            // Reveal both actions only when the focused title can stay fully visible.
            if (mobileAdd && opening && document.activeElement === evTitle && typeof window.scrollBy === 'function') {
              const header = document.getElementById('mobile-header');
              const save = panel.querySelector('#save-event');
              const cancel = panel.querySelector('#cancel-event');
              if (header && save && cancel) {
                const viewport = window.visualViewport;
                const viewportTop = viewport ? viewport.offsetTop : 0;
                const visibleTop = Math.max(viewportTop, header.getBoundingClientRect().bottom) + 8;
                const visibleBottom = viewportTop + (viewport ? viewport.height : window.innerHeight) - 8;
                const title = evTitle.getBoundingClientRect();
                const saveBounds = save.getBoundingClientRect();
                const cancelBounds = cancel.getBoundingClientRect();
                const dy = Math.ceil(Math.max(title.bottom, saveBounds.bottom, cancelBounds.bottom) - visibleBottom);
                if (dy > 0 && Math.min(title.top, saveBounds.top, cancelBounds.top) - dy >= visibleTop) {
                  window.scrollBy(0, dy);
                }
              }
            }
            if (opening) watchEventFieldKeyboard(panel, evTitle);
            if (dayAdd && window.innerWidth > 768 && document.activeElement === evTitle &&
                typeof evTitle.getBoundingClientRect === 'function' && typeof evTitle.scrollIntoView === 'function') {
              const titleBounds = evTitle.getBoundingClientRect();
              if (titleBounds.top < 0 || titleBounds.bottom > window.innerHeight) {
                evTitle.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
              }
              // Keep the writing field in view when revealing both desktop actions.
              if (opening && typeof window.scrollBy === 'function') {
                const save = panel.querySelector('#save-event');
                const cancel = panel.querySelector('#cancel-event');
                if (save && cancel) {
                  const title = evTitle.getBoundingClientRect();
                  const saveBounds = save.getBoundingClientRect();
                  const cancelBounds = cancel.getBoundingClientRect();
                  const dy = Math.ceil(Math.max(saveBounds.bottom, cancelBounds.bottom) - (window.innerHeight - 8));
                  if (dy > 0 && title.top - dy >= 8 && title.bottom <= window.innerHeight) {
                    window.scrollBy(0, dy);
                  }
                }
              }
            }
          }
        };
        if (mobileAdd) showPanel();
        else withTransition(showPanel);
      }
      if (e.target.closest('#cancel-event')) {
        closeEventForm(discardEventDraft, e);
      }
      if (e.target.closest('#save-event')) {
        // A second activation can arrive before the close transition renders.
        if (!initialEventValues && container.querySelector('#event-form-panel')) return;
        const titleField = container.querySelector('#ev-title');
        const title = titleField.value.trim();
        const dateInput = container.querySelector('#ev-date');
        const date = dateInput.value;
        const type = container.querySelector('#ev-type').value;
        const color = container.querySelector('#ev-color').value;
        const notes = container.querySelector('#ev-notes').value.trim();

        if (!title) {
          if (document.activeElement !== titleField) titleField.focus();
          return window.App.showToast(t('calendar.title_required'), 'error');
        }
        if (!date) {
          window.App.showToast(t('calendar.date_required', 'Please select a date.'), 'error');
          dateInput.focus();
          return;
        }

        const savedEvent = window.MJStorage.addItem('mj_events', { title, date, type, color, notes });
        const eventSnapshot = savedEvent ? { ...savedEvent } : null;
        initialEventValues = null;
        if (savedEvent) setEventDateState(savedEvent.date);
        window.App.showToast(t('calendar.event_saved'), 'success');
        closeEventForm(render, e);
        // The write is not durable yet and the form is already closing. If storage
        // rejects it, the event is gone: put the typed event back in the form so the
        // user can save it again instead of retyping it from memory.
        const pendingWrite = window.MJStorage && typeof window.MJStorage.pendingWrite === 'function'
          ? window.MJStorage.pendingWrite()
          : null;
        if (pendingWrite && typeof pendingWrite.then === 'function' && eventSnapshot) {
          pendingWrite.then(ok => { if (!ok) reopenEventFormWith(eventSnapshot); });
        }
      }
      const deleteButton = e.target.closest('.delete-event-btn');
      if (deleteButton) {
        const id = deleteButton.closest('.event-item').dataset.id;
        const event = window.MJStorage.getItem('mj_events', id);
        if (!event) return;
        const title = typeof event.title === 'string' ? event.title.trim() : '';
        const options = { passKeyboardEvent: true };
        if (title) options.message = t('calendar.delete_event_confirm_named', 'Delete event "{title}"? This action cannot be undone.', { title });
        const itemId = button => button.closest('.event-item').dataset.id;
        const redraw = () => render({ preserveOpenEventForm: true });
        window.App.confirmDelete(keyboardEvent => {
          const ownsFocus = keyboardEvent && container.classList.contains('active') && document.activeElement === deleteButton;
          const buttons = ownsFocus ? Array.from(container.querySelectorAll('.delete-event-btn')) : [];
          const index = buttons.indexOf(deleteButton);
          const nearbyIds = index < 0 ? [] : [buttons[index + 1], buttons[index - 1]].filter(Boolean).map(itemId);
          window.MJStorage.deleteItem('mj_events', id);
          if (index < 0) {
            withTransition(redraw);
            return;
          }
          // Move focus before the next Tab, but never take it from another live control.
          redraw();
          if (!container.classList.contains('active') ||
              (document.activeElement !== document.body && document.activeElement !== deleteButton)) return;
          const remaining = Array.from(container.querySelectorAll('.delete-event-btn'));
          const target = nearbyIds.map(nearbyId => remaining.find(button => itemId(button) === nearbyId))
            .find(Boolean) || container.querySelector('.calendar-day.selected[data-date]');
          if (target) target.focus();
        }, options);
      }
      const viewItem = e.target.closest('.cal-view-item-btn');
      if (viewItem) {
        const target = viewItem.dataset.target;
        if ((target !== 'tasks' && target !== 'goals') || !window.App || typeof window.App.navigate !== 'function') return;
        const row = viewItem.closest('.event-item[data-id]');
        const id = row && row.dataset.id;
        window.App.navigate(target);
        if (!id) return;
        if (target === 'tasks' && window.Tasks && typeof window.Tasks.revealKeywordTask === 'function') {
          window.Tasks.revealKeywordTask(id, false);
        } else if (target === 'goals' && window.Goals && typeof window.Goals.revealKeywordGoal === 'function') {
          window.Goals.revealKeywordGoal(id, false);
        }
      }
    });
  }

  function getDaysInMonth(year, month) {
    return new Date(year, month + 1, 0).getDate();
  }

  function syncEventFormDisclosures(panel) {
    const expanded = panel && panel.style.display === 'block' ? 'true' : 'false';
    container.querySelectorAll('button[aria-controls="event-form-panel"]').forEach(button => {
      button.setAttribute('aria-expanded', expanded);
    });
  }

  function refreshTodayMarker() {
    if (!container || !container.classList.contains('active')) return;
    const clock = deviceDayClock();
    if (renderedDayClock !== null && clock !== renderedDayClock) {
      render({ preserveOpenEventForm: true });
      return;
    }
    const previous = container.querySelector('.calendar-day.today');
    const today = container.querySelector(`.calendar-day[data-date="${getLocalDateStr()}"]`);
    if (previous === today) return;
    if (previous) {
      previous.classList.remove('today');
      previous.removeAttribute('aria-current');
    }
    if (today) {
      today.classList.add('today');
      today.setAttribute('aria-current', 'date');
    }
  }

  function render(options) {
    renderedDayClock = deviceDayClock();
    const openPanel = options && options.preserveOpenEventForm === true && container.classList.contains('active')
      ? container.querySelector('#event-form-panel') : null;
    const draftPanel = openPanel && openPanel.style.display === 'block' ? openPanel : null;
    // Ordinary rebuilds need fresh localized controls. Keep only changed form values.
    const values = !draftPanel && initialEventValues ? readEventValues(container) : null;
    const dirty = values && values.some((value, i) => value !== initialEventValues[i]);
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    
    const startOfWeek = window.Settings ? (window.Settings.getNotificationSetting('startOfWeek') || 'monday') : 'monday';
    const isMonday = startOfWeek === 'monday';
    const dayNames = isMonday ? [
      t('calendar.day_mon'),
      t('calendar.day_tue'),
      t('calendar.day_wed'),
      t('calendar.day_thu'),
      t('calendar.day_fri'),
      t('calendar.day_sat'),
      t('calendar.day_sun')
    ] : [
      t('calendar.day_sun'),
      t('calendar.day_mon'),
      t('calendar.day_tue'),
      t('calendar.day_wed'),
      t('calendar.day_thu'),
      t('calendar.day_fri'),
      t('calendar.day_sat')
    ];

    const rawFirstDay = new Date(year, month, 1).getDay();
    const leadingEmpty = isMonday ? (rawFirstDay + 6) % 7 : rawFirstDay;
    const daysInMonth = getDaysInMonth(year, month);
    
    const todayStr = getLocalDateStr();
    const selectedDateStr = getLocalDateStr(selectedDate);
    
    const events = window.MJStorage.getData('mj_events');
    const tasks = window.MJStorage.getData('mj_tasks').filter(t => t.dueDate);
    const goals = window.MJStorage.getData('mj_goals').filter(g => g.deadline);

    const dateItems = groupCalendarItems(events, tasks, goals);

    let calendarDaysHtml = '';
    
    // Previous month filler
    for (let i = 0; i < leadingEmpty; i++) {
      calendarDaysHtml += `<div class="calendar-day empty"></div>`;
    }

    const selectedVisible = selectedDate.getFullYear() === year && selectedDate.getMonth() === month;
    const tabDay = selectedVisible ? selectedDate.getDate() : 1;
    const dateOptions = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };

    // Days
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const date = new Date(year, month, d);
      const label = window.I18n && typeof window.I18n.formatDate === 'function'
        ? window.I18n.formatDate(date, dateOptions)
        : date.toLocaleDateString((document.documentElement && document.documentElement.lang) || undefined, dateOptions);
      const isToday = dateStr === todayStr;
      const isSelected = dateStr === selectedDateStr;
      
      const dayItems = dateItems[dateStr] || [];
      const dotsHtml = dayItems.slice(0, 3).map(item => {
        let color = 'var(--accent-primary)';
        if(item._itemType === 'event') color = item.color || 'var(--accent-secondary)';
        if(item._itemType === 'task') color = 'var(--accent-warning)';
        if(item._itemType === 'goal') color = 'var(--accent-success)';
        return `<div class="event-dot" style="background-color:${color};"></div>`;
      }).join('');
      const moreIndicator = dayItems.length > 3 ? `<div style="font-size: 0.7rem; font-weight: bold; color: var(--text-tertiary); margin-inline-start: 2px;">+${calendarNumber(dayItems.length - 3)}</div>` : '';

      calendarDaysHtml += `
        <div class="calendar-day ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''}" data-date="${dateStr}"
             role="button" tabindex="${d === tabDay ? 0 : -1}" aria-label="${window.escapeHTML(label)}"
             aria-pressed="${isSelected}"${isToday ? ' aria-current="date"' : ''}>
          <div style="display:flex; justify-content:flex-end;">
            <div class="calendar-day-num">${calendarNumber(d)}</div>
          </div>
          <div style="display:flex; gap:4px; margin-top: auto; flex-wrap: wrap; align-items: center;">${dotsHtml}${moreIndicator}</div>
        </div>
      `;
    }

    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const monthDisplay = (window.I18n && typeof window.I18n.formatDate === 'function')
      ? window.I18n.formatDate(currentDate, { month: 'long', year: 'numeric' })
      : `${monthNames[month]} ${year}`;

    const selectedItems = dateItems[selectedDateStr] || [];

    let html = `
      <div class="section-header">
        <h2 class="section-title">${t('calendar.title')}</h2>
        <button type="button" id="calendar-mobile-add" class="btn btn-primary" aria-controls="event-form-panel" aria-expanded="false">${window.escapeHTML(t('calendar.add_event', 'Add Event'))}</button>
      </div>

      <div class="calendar-container card" style="padding: 1.5rem; margin-bottom: 2rem;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 2rem;">
          <button class="btn-icon prev-month" aria-describedby="calendar-month-heading" aria-label="${t('calendar.prev_month', 'Previous month')}" style="background:var(--bg-tertiary);border:none;cursor:pointer; border-radius:50%; width:40px;height:40px;display:flex;align-items:center;justify-content:center;"><i data-lucide="chevron-left"></i></button>
          <h3 id="calendar-month-heading" style="margin: 0; font-size: 1.5rem; font-family: 'Playfair Display', serif; font-weight: 700;">${monthDisplay}</h3>
          <button class="btn-icon next-month" aria-describedby="calendar-month-heading" aria-label="${t('calendar.next_month', 'Next month')}" style="background:var(--bg-tertiary);border:none;cursor:pointer; border-radius:50%; width:40px;height:40px;display:flex;align-items:center;justify-content:center;"><i data-lucide="chevron-right"></i></button>
        </div>
        
        <div class="calendar-grid">
          ${dayNames.map(day => `<div style="text-align: center; font-weight: 600; font-size: 0.75rem; letter-spacing: 0.05em; text-transform: uppercase; color: var(--text-secondary);">${day}</div>`).join('')}
          ${calendarDaysHtml}
        </div>
      </div>

      <div class="detail-panel card" style="padding: 1.5rem;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
          <h3 style="margin: 0;">${t('calendar.events_for', 'Events for {date}', { date: window.escapeHTML((window.I18n && typeof window.I18n.formatDate === 'function') ? window.I18n.formatDate(selectedDate) : selectedDate.toLocaleDateString()) })}</h3>
          <button id="add-event-btn" class="btn btn-primary btn-sm">${t('calendar.add_event')}</button>
        </div>

        <div id="event-form-panel" style="display: none; margin-bottom: 1rem; padding: 1rem; background: var(--bg-tertiary); border-radius: var(--radius-md);">
          <div class="responsive-form-grid-pair">
            <input type="text" id="ev-title" class="input" dir="auto" placeholder="${t('calendar.event_title_placeholder')}" aria-label="${t('calendar.event_title_aria', 'Event title')}" style="grid-column: 1 / -1;">
            <input type="date" id="ev-date" class="input" required aria-label="${t('calendar.event_date_aria', 'Event date')}" value="${window.escapeHTML(selectedDateStr)}">
            <select id="ev-type" class="select" aria-label="${t('calendar.event_type_aria', 'Event type')}">
              <option value="event">${t('calendar.type_event')}</option>
              <option value="deadline">${t('calendar.type_deadline')}</option>
              <option value="reminder">${t('calendar.type_reminder')}</option>
            </select>
            <input type="color" id="ev-color" value="#5B7FFF" aria-label="${t('calendar.event_color_aria', 'Event accent color')}" style="width: 100%; height: 40px;">
            <input type="text" id="ev-notes" class="input" dir="auto" placeholder="${t('calendar.event_notes_placeholder')}" aria-label="${t('calendar.event_notes_aria', 'Event notes')}" style="grid-column: 1 / -1;">
          </div>
          <div style="display: flex; justify-content: flex-end; gap: 1rem; margin-top: 1rem;">
            <button id="cancel-event" class="btn btn-secondary">${t('calendar.cancel')}</button>
            <button id="save-event" class="btn btn-primary">${t('calendar.save_event')}</button>
          </div>
        </div>

        <div style="display: flex; flex-direction: column; gap: 0.5rem;">
          ${selectedItems.length === 0 ? `
            <div class="empty-state empty-state-block">
              <i data-lucide="calendar" class="empty-state-icon" aria-hidden="true"></i>
              <h3 class="empty-state-title">${window.escapeHTML(t('calendar.empty_title', 'Nothing scheduled for this day'))}</h3>
              <p class="empty-state-subtitle">${window.escapeHTML(t('calendar.empty_subtitle', 'Add an event, deadline, or reminder to plan your day.'))}</p>
              <button type="button" class="btn btn-primary empty-state-cta" data-empty-action="add-event">${window.escapeHTML(t('calendar.add_event', 'Add Event'))}</button>
            </div>
          ` : selectedItems.map(item => {
            let icon = 'calendar';
            let subtitle = '';
            if (item._itemType === 'task') { icon = 'check-square'; subtitle = t('calendar.task_event', 'Task'); }
            if (item._itemType === 'goal') { icon = 'target'; subtitle = t('calendar.goal_deadline_event', 'Goal Deadline'); }
            if (item._itemType === 'event' && item.type) {
              const typeKey = item.type === 'event' || item.type === 'deadline' || item.type === 'reminder'
                ? `calendar.type_${item.type}`
                : '';
              subtitle = typeKey ? t(typeKey, item.type) : item.type;
            }
            
            const safeId = window.escapeHTML(item.id || '');
            const safeColor = window.escapeHTML(item.color || (item._itemType === 'task' ? 'var(--accent-warning)' : 'var(--accent-success)'));
            const safeTitle = window.escapeHTML(item.title || '');
            const safeSubtitle = window.escapeHTML(subtitle || item.type || '');
            const safeItemType = window.escapeHTML(item._itemType || '');
            const viewText = t('common.view', 'View');
            const itemTitle = typeof item.title === 'string' ? item.title.trim() : '';
            const viewName = !itemTitle ? viewText : (item._itemType === 'goal'
              ? t('calendar.view_goal_named', 'View goal: {title}', { title: itemTitle })
              : t('calendar.view_task_named', 'View task: {title}', { title: itemTitle }));
            const deleteName = itemTitle
              ? t('calendar.delete_event_named', 'Delete event: {title}', { title: itemTitle })
              : t('common.delete', 'Delete');

            return `
            <div class="event-item" data-id="${safeId}" data-item-type="${safeItemType}" style="display: flex; justify-content: space-between; align-items: center; padding: 1rem; border: 1px solid var(--border); border-radius: var(--radius-sm); view-transition-name: cal-item-${safeId || 'no-id'};">
              <div style="display: flex; align-items: center; gap: 1rem;">
                <div style="width: 12px; height: 12px; border-radius: 50%; background-color: ${safeColor};"></div>
                <div>
                  <div class="event-item-title" style="font-weight: 500; display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;" dir="auto">${safeTitle} ${sampleBadgeHtml(item)}</div>
                  <div style="font-size: 0.8rem; color: var(--text-secondary);" dir="auto">${safeSubtitle}</div>
                </div>
              </div>
              ${item._itemType === 'event' ? `<button class="btn-icon delete-event-btn" aria-label="${window.escapeHTML(deleteName)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="trash-2"></i></button>` : `<button class="btn btn-sm btn-secondary cal-view-item-btn" data-target="${safeItemType}s" aria-label="${window.escapeHTML(viewName)}">${viewText}</button>`}
            </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    container.innerHTML = html;
    if (draftPanel) {
      const placeholder = container.querySelector('#event-form-panel');
      if (placeholder && placeholder.parentNode && typeof placeholder.parentNode.replaceChild === 'function') {
        placeholder.parentNode.replaceChild(draftPanel, placeholder);
        const mobileAdd = container.querySelector('#calendar-mobile-add');
        if (mobileAdd) mobileAdd.setAttribute('aria-expanded', 'true');
      }
    } else if (dirty) {
      const panel = container.querySelector('#event-form-panel');
      eventFields.forEach((key, i) => { panel.querySelector('#ev-' + key).value = values[i]; });
      panel.style.display = 'block';
      syncEventFormDisclosures(panel);
    } else {
      initialEventValues = null;
    }
    if (window.lucide) window.lucide.createIcons();
  }

  /**
   * Puts an event the storage layer rejected back into the event form. The form is
   * only reopened when the calendar is the open section, so it cannot appear over
   * whatever the user moved on to.
   */
  function reopenEventFormWith(event) {
    if (!event || !container || typeof document === 'undefined') return false;
    if (!container.classList || !container.classList.contains('active')) return false;
    const panel = document.getElementById('event-form-panel');
    if (!panel) return false;
    const setValue = (selector, value) => {
      const el = panel.querySelector(selector);
      if (el) el.value = value;
    };
    setValue('#ev-title', event.title || '');
    setValue('#ev-date', event.date || '');
    setValue('#ev-type', event.type || 'event');
    setValue('#ev-color', event.color || '');
    setValue('#ev-notes', event.notes || '');
    if (panel.style) panel.style.display = 'block';
    initialEventValues = readEventValues(panel);
    if (event.date) setEventDateState(event.date);
    const titleField = panel.querySelector('#ev-title');
    if (titleField && typeof titleField.focus === 'function') {
      try { titleField.focus({ preventScroll: true }); } catch (err) { titleField.focus(); }
    }
    return true;
  }

  function setEventDateState(value) {
    const key = calendarDateKey(value);
    if (!key) return false;
    const date = parseLocalDate(key);
    if (getLocalDateStr(date) !== key) return false;
    if (getLocalDateStr(selectedDate) === key && currentDate.getFullYear() === date.getFullYear() &&
        currentDate.getMonth() === date.getMonth()) return false;
    selectedDate = date;
    currentDate = new Date(date.getTime());
    currentDate.setDate(1);
    return true;
  }

  function showEventDate(value) {
    if (!container || !container.classList.contains('active')) return;
    if (setEventDateState(value)) render({ preserveOpenEventForm: true });
  }

  function revealKeywordEvent(id, restoreAfterHistory) {
    if (!id || !container || !container.classList.contains('active')) return;
    const draftOpen = () => {
      const panel = container.querySelector('#event-form-panel');
      return panel && panel.style.display === 'block';
    };
    if (draftOpen()) return;
    const row = Array.from(container.querySelectorAll('.event-item[data-item-type="event"][data-id]'))
      .find(item => item.dataset.id === String(id));
    const title = row && row.querySelector('.event-item-title');
    if (!title || !title.getClientRects().length) return;
    title.setAttribute('tabindex', '-1');
    try { title.focus({ preventScroll: true }); } catch (err) { title.focus(); }
    function reveal() {
      const rect = title.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const inset = Math.min(2, rect.height / 2);
      if ([rect.top + inset, rect.top + rect.height / 2, rect.bottom - inset]
          .some(y => !title.contains(document.elementFromPoint(x, y)))) {
        title.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      }
    }
    reveal();
    if (!restoreAfterHistory || document.activeElement !== title) return;

    // Same-section Search may restore the old Calendar scroll after focus.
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
            document.activeElement === title && !draftOpen()) reveal();
        cancel();
      });
    }
    window.addEventListener('popstate', afterHistory);
    title.addEventListener('blur', cancel);
    inputEvents.forEach(type => document.addEventListener(type, cancel, true));
    timeout = window.setTimeout(cancel, 1500);
  }

  return { init, render, discardEventDraft, refreshTodayMarker, showEventDate, getDateLabel, getCalendarDateKey: calendarDateKey, revealKeywordEvent, reopenEventFormWith, calendarNumber };
})();
