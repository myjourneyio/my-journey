/**
 * Universal Search — My Journey
 * Searches notes, habits, goals, projects, tasks, journal entries, and calendar events from one place.
 * Features:
 * - Full-text and substring searching across all collections
 * - Category filter pills (All, Notes, Habits, Goals, Projects, Tasks, Journal)
 * - Result count badges per collection
 * - Keyboard navigation (ArrowUp, ArrowDown, Enter, Escape)
 * - Safe HTML highlighting and snippet extraction
 * - Direct deep linking into item modals or views
 * - Optional semantic search integration
 */
window.Search = (function() {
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

  let debounceTimeout;
  let currentSearch = null;
  let renderedSearch = null;
  let pendingNoteOpen = null;
  let pendingInitialFocus = null;
  let activeFilter = 'all';
  let activeResultsFlat = [];
  let selectedResultIndex = -1;
  let resizeListener = null;
  let previousFocusedEl = null;
  let drawerMoreContext = null;
  let cancelDrawerReturn = null;
  let suppressFocusRestore = false;

  function isNodeInDocument(node) {
    if (!node || typeof document === 'undefined') return false;
    if (typeof node.isConnected === 'boolean') return node.isConnected;
    if (typeof document.contains === 'function') {
      try {
        return document.contains(node);
      } catch (e) {}
    }
    return true;
  }

  function isRtlDirection(el) {
    if (typeof document !== 'undefined') {
      var docRoot = document.documentElement;
      if (docRoot) {
        var rootDir = docRoot.dir || (typeof docRoot.getAttribute === 'function' ? docRoot.getAttribute('dir') : '');
        if (rootDir === 'rtl') return true;
        if (rootDir === 'ltr') return false;
      }
      var docBody = document.body;
      if (docBody) {
        var bodyDir = docBody.dir || (typeof docBody.getAttribute === 'function' ? docBody.getAttribute('dir') : '');
        if (bodyDir === 'rtl') return true;
      }
    }
    if (el && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      try {
        return window.getComputedStyle(el).direction === 'rtl';
      } catch (err) {}
    }
    return false;
  }

  function sampleBadgeHtml(item) {
    if (window.StarterContent && typeof window.StarterContent.getSampleBadgeHtml === 'function') {
      return window.StarterContent.getSampleBadgeHtml(item);
    }
    if (!item || (item.isStarter !== true && item.is_starter !== true)) return '';
    return '<span class="tag starter-badge" data-starter-badge="true">' + escapeHTML(t('starter.sample_badge', 'Sample')) + '</span>';
  }

  function syncPlaceholder() {
    const searchInput = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('search-input')
      : null;
    if (!searchInput) return;

    const isMobile = Boolean(
      (window.MobileNav && typeof window.MobileNav.isMobile === 'function' && window.MobileNav.isMobile()) ||
      (typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth <= 768)
    );
    const key = isMobile ? 'search.placeholder_mobile' : 'search.placeholder';
    const fallback = isMobile ? 'Search' : 'Search notes, habits, goals, projects, tasks...';
    const text = t(key, fallback);
    if (typeof searchInput.setAttribute === 'function') {
      searchInput.setAttribute('data-i18n-placeholder', key);
      searchInput.setAttribute('placeholder', text);
    }
    searchInput.placeholder = text;
  }

  function isSearchCovered() {
    const app = window.App;
    if (!app || typeof app.getLayers !== 'function') return false;
    const layers = app.getLayers();
    return layers.length > 0 && layers[layers.length - 1].id !== 'search';
  }

  function init() {
    const searchBtn = document.getElementById('search-btn');
    const mobileSearchBtn = document.getElementById('mobile-search-btn');
    const searchClose = document.getElementById('search-close');
    const searchOverlay = document.getElementById('search-overlay');
    const searchInput = document.getElementById('search-input');
    const filterPillsContainer = document.getElementById('search-filter-pills');

    syncPlaceholder();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !resizeListener) {
      resizeListener = () => syncPlaceholder();
      window.addEventListener('resize', resizeListener);
    }

    [searchBtn, mobileSearchBtn].forEach(opener => {
      if (!opener) return;
      opener.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !e.repeat || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
            e.target !== opener || document.activeElement !== opener) return;
        // Closing Search can restore focus here before Enter is released.
        e.preventDefault();
      });
      opener.addEventListener('click', () => open({ focusImmediately: true }));
    });
    if (searchClose) {
      searchClose.addEventListener('click', () => close());
      searchClose.addEventListener('focusin', clearSelection);
    }

    if (searchOverlay) {
      // Keep the overlay focused until closeDOM can restore its opener.
      searchOverlay.addEventListener('mousedown', (e) => {
        if (e.target === searchOverlay) e.preventDefault();
      });
      searchOverlay.addEventListener('click', (e) => {
        if (e.target === searchOverlay) close();
      });
    }

    // Keyboard shortcuts & navigation
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        if (!searchOverlay || !searchOverlay.classList.contains('active')) return;
        if (window.App && typeof window.App.getLayers === 'function') {
          const currentLayers = window.App.getLayers();
          if (currentLayers.length > 0 && currentLayers[currentLayers.length - 1].id !== 'search') return;
        }
        e.preventDefault();
        close();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const currentLayers = window.App && typeof window.App.getLayers === 'function'
          ? window.App.getLayers()
          : [];
        // The drawer can be replaced by Search; other layers keep their keyboard context.
        if (currentLayers.some(layer => layer.id !== 'drawer')) return;
        open({ focusImmediately: true });
      }

      // Handle keyboard navigation when search overlay is open
      if (searchOverlay && searchOverlay.classList.contains('active')) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (isCurrentSearch(renderedSearch)) moveSelection(1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (isCurrentSearch(renderedSearch)) moveSelection(-1);
        } else if (e.key === 'Enter' && isCurrentSearch(renderedSearch)) {
          var activeEl = typeof document !== 'undefined' ? document.activeElement : null;
          var isInteractiveControl = Boolean(
            activeEl && (
              activeEl.id === 'search-close' ||
              activeEl.id === 'ai-search-toggle' ||
              (activeEl.classList && (
                activeEl.classList.contains('search-filter-pill') ||
                activeEl.classList.contains('search-result-item')
              ))
            )
          );
          if (!isInteractiveControl && selectedResultIndex >= 0 && activeResultsFlat[selectedResultIndex]) {
            e.preventDefault();
            activateResult(activeResultsFlat[selectedResultIndex]);
          }
        }
      }
    });

    if (searchInput) {
      searchInput.addEventListener('blur', clearSelectionStatus);
      searchInput.addEventListener('input', (e) => {
        if (isCurrentSearch(currentSearch)) return;
        const request = beginSearch(e.target.value);
        debounceTimeout = setTimeout(() => {
          performSearch(request);
        }, 200);
      });
    }

    if (filterPillsContainer) {
      filterPillsContainer.addEventListener('focusin', clearSelection);
      filterPillsContainer.addEventListener('click', (e) => {
        const pill = e.target && typeof e.target.closest === 'function'
          ? e.target.closest('.search-filter-pill')
          : null;
        if (!pill) return;
        const filter = (pill.dataset && pill.dataset.filter) ? pill.dataset.filter : 'all';
        setFilter(filter);
      });

      filterPillsContainer.addEventListener('keydown', (e) => {
        const pill = e.target && typeof e.target.closest === 'function'
          ? e.target.closest('.search-filter-pill')
          : null;
        if (!pill) return;
        const pills = Array.prototype.slice.call(filterPillsContainer.querySelectorAll('.search-filter-pill'));
        if (pills.length === 0) return;
        const currentIndex = pills.indexOf(pill);
        if (currentIndex === -1) return;

        const rtl = isRtlDirection(filterPillsContainer);
        let nextIndex = -1;
        if (e.key === 'ArrowRight') {
          nextIndex = rtl
            ? (currentIndex - 1 + pills.length) % pills.length
            : (currentIndex + 1) % pills.length;
        } else if (e.key === 'ArrowLeft') {
          nextIndex = rtl
            ? (currentIndex + 1) % pills.length
            : (currentIndex - 1 + pills.length) % pills.length;
        } else if (e.key === 'Home') {
          nextIndex = 0;
        } else if (e.key === 'End') {
          nextIndex = pills.length - 1;
        }

        if (nextIndex >= 0) {
          e.preventDefault();
          const targetPill = pills[nextIndex];
          if (targetPill) {
            if (typeof targetPill.focus === 'function') {
              targetPill.focus();
            }
            if (typeof targetPill.scrollIntoView === 'function') {
              try {
                targetPill.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: getScrollBehavior() });
              } catch (err) {
                try { targetPill.scrollIntoView(); } catch (err2) {}
              }
            }
            setFilter((targetPill.dataset && targetPill.dataset.filter) ? targetPill.dataset.filter : 'all');
          }
        }
      });
    }

    const aiToggle = document.getElementById('ai-search-toggle');
    const aiStatus = document.getElementById('ai-search-status');
    if (aiToggle) {
      aiToggle.addEventListener('focusin', clearSelection);
      aiToggle.addEventListener('change', (e) => {
        if (e.target.checked && window.AISearch && !window.AISearch.isReady) {
          if (aiStatus) aiStatus.style.display = 'inline';
          Promise.resolve(window.AISearch.initModel(
            (progress) => {
              if (progress.status === 'progress' && aiStatus) {
                aiStatus.textContent = t('search.loading_model', 'Loading semantic model: {percent}%...', { percent: Math.round(progress.progress) });
              }
            },
            (statusMsg) => {
              if (aiStatus) {
                aiStatus.textContent = statusMsg;
                const readyMsg = t('search.ai_model_ready', 'AI Search Ready (Local & Private)');
                const failedMsg = t('search.ai_model_failed', 'Failed to load AI model.');
                if (statusMsg === readyMsg || statusMsg === failedMsg || statusMsg.includes('Ready') || statusMsg.includes('Failed')) {
                  setTimeout(() => { aiStatus.style.display = 'none'; }, 3000);
                }
              }
            }
          )).then((ready) => {
            if (ready === false || (window.AISearch && window.AISearch.isUnavailable)) {
              aiToggle.checked = false;
              aiToggle.disabled = true;
              aiToggle.setAttribute('aria-disabled', 'true');
              if (aiStatus) {
                aiStatus.style.display = 'inline';
                if (!aiStatus.textContent) {
                  aiStatus.textContent = t('search.ai_model_unavailable', 'Local AI search unavailable (using keyword search)');
                }
              }
            }
          });
        }
        if (searchInput) {
          performSearch(beginSearch(searchInput.value));
        }
      });
    }
  }

  function renderInitialHint() {
    clearSelectionStatus();
    const searchResults = document.getElementById('search-results');
    if (searchResults) {
      searchResults.innerHTML = `
        <div class="search-initial-hint" style="text-align: center; padding: 3rem 1.5rem; color: var(--text-secondary);">
          <div style="width: 44px; height: 44px; border-radius: 50%; background: var(--bg-tertiary); display: inline-flex; align-items: center; justify-content: center; margin-bottom: 0.75rem; color: var(--accent-primary);">
            <i data-lucide="search" style="width: 22px; height: 22px;"></i>
          </div>
          <p style="margin: 0; font-size: 0.95rem; font-weight: 500; color: var(--text-primary);">${t('search.universal_title', 'Universal Search')}</p>
          <p style="margin: 4px 0 0 0; font-size: 0.8rem; opacity: 0.8;">${t('search.universal_desc', 'Instantly find notes, habits, goals, projects, tasks, and journals across your workspace.')}</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons({ root: searchResults });
    }
  }

  function resetFilterCounts() {
    const pills = document.querySelectorAll('.search-filter-pill');
    pills.forEach(p => {
      const f = p.dataset ? p.dataset.filter : null;
      if (f) p.textContent = getFilterLabel(f);
    });
  }

  function cancelPendingNoteOpen() {
    if (pendingNoteOpen === null) return;
    clearTimeout(pendingNoteOpen);
    pendingNoteOpen = null;
  }

  function focusSearchReturnTarget(target) {
    try {
      target.focus({ preventScroll: true });
    } catch (e) {
      try { target.focus(); } catch (err2) {}
    }
  }

  function keyboardHidesMore(bar) {
    return bar.classList.contains('keyboard-open') || document.documentElement.classList.contains('kb-open');
  }

  function waitForDrawerMore(target, overlay, bar, context) {
    if (typeof MutationObserver !== 'function') return;
    const app = window.App;
    const cancelEvents = ['keydown', 'pointerdown', 'focusin'];
    const observer = new MutationObserver(restoreWhenVisible);
    const expiry = setTimeout(stop, 1200);

    function stop() {
      observer.disconnect();
      clearTimeout(expiry);
      cancelEvents.forEach(type => document.removeEventListener(type, stop, true));
      document.removeEventListener('focusout', afterSearchFocusOut, true);
      window.removeEventListener('blur', stop);
      window.removeEventListener('resize', restoreWhenVisible);
      bar.removeEventListener('transitionend', restoreWhenVisible);
      if (cancelDrawerReturn === stop) cancelDrawerReturn = null;
    }

    function afterSearchFocusOut(event) {
      if (overlay.contains(event.target)) Promise.resolve().then(restoreWhenVisible);
    }

    function restoreWhenVisible() {
      const active = document.activeElement;
      if (cancelDrawerReturn !== stop || !document.hasFocus() || window.innerWidth > 768 ||
          overlay.classList.contains('active') || app.getNavigationOrOpenIntent() !== context.intent ||
          app.getActiveSection() !== context.section || !isNodeInDocument(target) || target.disabled ||
          target !== document.getElementById('mobile-tab-more') || !bar.contains(target) ||
          (active !== document.body && !overlay.contains(active))) {
        stop();
        return;
      }
      if (active !== document.body || keyboardHidesMore(bar) || !target.getClientRects().length ||
          window.getComputedStyle(target).visibility !== 'visible' ||
          bar.getBoundingClientRect().top >= window.innerHeight - 1) return;
      stop();
      focusSearchReturnTarget(target);
    }

    cancelDrawerReturn = stop;
    observer.observe(bar, { attributes: true, attributeFilter: ['class'] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    cancelEvents.forEach(type => document.addEventListener(type, stop, true));
    document.addEventListener('focusout', afterSearchFocusOut, true);
    window.addEventListener('blur', stop);
    window.addEventListener('resize', restoreWhenVisible);
    bar.addEventListener('transitionend', restoreWhenVisible);
    restoreWhenVisible();
  }

  function cancelInitialFocus() {
    if (!pendingInitialFocus) return;
    clearTimeout(pendingInitialFocus.timer);
    pendingInitialFocus = null;
  }

  function scheduleInitialFocus(overlay, input, app) {
    cancelInitialFocus();
    const opening = { target: document.activeElement, timer: null };
    pendingInitialFocus = opening;
    opening.timer = setTimeout(() => {
      if (pendingInitialFocus !== opening) return;
      pendingInitialFocus = null;
      if (!overlay.classList.contains('active') || !isNodeInDocument(input)) return;
      if (app && typeof app.getLayers === 'function') {
        const layers = app.getLayers();
        if (!layers.length || layers[layers.length - 1].id !== 'search') return;
      }
      const active = document.activeElement;
      if (active === input || (active && typeof overlay.contains === 'function' && overlay.contains(active))) return;
      if (active !== opening.target && active !== document.body && active !== document.documentElement) return;
      input.focus();
    }, 50);
  }

  function open({ focusImmediately = false } = {}) {
    cancelPendingNoteOpen();
    if (cancelDrawerReturn) cancelDrawerReturn();
    const searchOverlay = document.getElementById('search-overlay');
    if (searchOverlay && searchOverlay.classList.contains('active')) return;

    previousFocusedEl = (typeof document !== 'undefined' && document.activeElement &&
      (!searchOverlay || typeof searchOverlay.contains !== 'function' || !searchOverlay.contains(document.activeElement)))
      ? document.activeElement
      : null;
    const app = window.App;
    const drawerTarget = previousFocusedEl && app && typeof app.getDrawerReturnTarget === 'function'
      ? app.getDrawerReturnTarget(previousFocusedEl) : null;
    if (drawerTarget) previousFocusedEl = drawerTarget;
    drawerMoreContext = null;

    const searchInput = document.getElementById('search-input');
    syncPlaceholder();

    if (searchOverlay) searchOverlay.classList.add('active');
    if (window.App && typeof window.App.openLayer === 'function') {
      window.App.openLayer('search', closeDOM);
    }
    if (drawerTarget && drawerTarget.id === 'mobile-tab-more' && typeof app.getNavigationOrOpenIntent === 'function' &&
        typeof app.getActiveSection === 'function') {
      drawerMoreContext = { intent: app.getNavigationOrOpenIntent(), section: app.getActiveSection() };
    }
    if (searchInput) {
      searchInput.value = '';
      if (searchOverlay && focusImmediately && !isSearchCovered()) searchInput.focus();
      if (searchOverlay && document.activeElement !== searchInput) {
        scheduleInitialFocus(searchOverlay, searchInput, app);
      }
    }
    renderInitialHint();
    activeFilter = 'all';
    resetFilterCounts();
    updatePillVisuals();
    invalidateSearch();
  }

  function closeDOM() {
    clearSelectionStatus();
    const searchOverlay = document.getElementById('search-overlay');
    const shouldRestoreFocus = !suppressFocusRestore && Boolean(
      searchOverlay &&
      typeof document !== 'undefined' &&
      document.activeElement &&
      typeof searchOverlay.contains === 'function' &&
      searchOverlay.contains(document.activeElement)
    );
    if (searchOverlay) searchOverlay.classList.remove('active');
    invalidateSearch();
    suppressFocusRestore = false;

    const restoreTarget = previousFocusedEl;
    const moreContext = drawerMoreContext;
    previousFocusedEl = null;
    drawerMoreContext = null;
    if (shouldRestoreFocus && restoreTarget && isNodeInDocument(restoreTarget) && typeof restoreTarget.focus === 'function') {
      const bar = moreContext && document.getElementById('mobile-tab-bar');
      if (bar && bar.contains(restoreTarget) && keyboardHidesMore(bar)) {
        waitForDrawerMore(restoreTarget, searchOverlay, bar, moreContext);
      } else {
        focusSearchReturnTarget(restoreTarget);
      }
    }
  }

  function close(options) {
    if (options && options.restoreFocus === false) {
      suppressFocusRestore = true;
    }
    if (window.App && typeof window.App.closeLayer === 'function') {
      const closed = window.App.closeLayer('search', options);
      if (!closed) closeDOM();
    } else {
      closeDOM();
    }
  }

  function clearSelectionStatus() {
    const status = document.getElementById('search-selection-status');
    if (status && status.textContent) status.textContent = '';
  }

  function clearSelection() {
    clearSelectionStatus();
    selectedResultIndex = -1;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      const items = document.querySelectorAll('.search-result-item.keyboard-selected');
      items.forEach(item => {
        if (item.classList) item.classList.remove('keyboard-selected');
      });
    }
  }

  function invalidateSearch() {
    clearTimeout(debounceTimeout);
    currentSearch = null;
    renderedSearch = null;
    clearSelection();
    activeResultsFlat = [];
  }

  function beginSearch(query) {
    invalidateSearch();
    // Identity distinguishes repeated queries, including after close and reopen.
    currentSearch = { query, filter: activeFilter };
    return currentSearch;
  }

  function isCurrentSearch(request) {
    if (!request || request !== currentSearch || request.filter !== activeFilter) return false;
    const input = document.getElementById('search-input');
    const overlay = document.getElementById('search-overlay');
    return input && input.value === request.query && overlay && overlay.classList.contains('active');
  }

  function setFilter(filter) {
    if (filter === activeFilter && isCurrentSearch(currentSearch)) return;
    activeFilter = filter;
    updatePillVisuals();
    const searchInput = document.getElementById('search-input');
    if (searchInput) {
      performSearch(beginSearch(searchInput.value));
    }
  }

  function updatePillVisuals() {
    const pills = document.querySelectorAll('.search-filter-pill');
    pills.forEach(p => {
      const isSelected = Boolean(p.dataset && p.dataset.filter === activeFilter);
      p.tabIndex = isSelected ? 0 : -1;
      if (isSelected) {
        p.classList.add('active');
      } else {
        p.classList.remove('active');
      }
      if (typeof p.setAttribute === 'function') {
        p.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      }
    });
  }

  function calendarTypeLabel(type) {
    return ['event', 'deadline', 'reminder'].includes(type) ? t(`calendar.type_${type}`, '') : '';
  }

  function noteFolderLabel(folder) {
    if (!folder) return '';
    return window.BrainDump && typeof window.BrainDump.getFolderLabel === 'function'
      ? window.BrainDump.getFolderLabel(folder) || folder : folder;
  }

  function goalCategoryLabel(category) {
    if (!category) return '';
    return window.Goals && typeof window.Goals.getCategoryLabel === 'function'
      ? window.Goals.getCategoryLabel(category) || category : category;
  }

  function taskPriorityLabel(priority) {
    if (priority === 'high') return t('tasks.priority_high', 'High Priority');
    if (priority === 'low') return t('tasks.priority_low', 'Low Priority');
    if (priority === 'medium') return t('tasks.priority_medium', 'Medium Priority');
    return '';
  }

  function journalMoodLabel(mood) {
    return ['great', 'good', 'okay', 'bad', 'awful'].includes(mood) ? t(`journal.mood_${mood}`, mood) : (mood || '');
  }

  const tashkeel = /[\u064b-\u065f\u0670]/g;

  function keywordText(text) {
    return text.replace(tashkeel, '').toLowerCase();
  }

  // Map keyword offsets back to the original spelling, keeping trailing marks
  // with their letter. Semantic snippets still use their literal string query.
  function displayMatch(text, query) {
    const literal = typeof query === 'string';
    const term = literal ? query : query.term;
    const plain = literal ? text : text.replace(tashkeel, '');
    if (plain === text) return { term, plain, offset: i => i };
    const offsets = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === plain[offsets.length]) offsets.push(i);
    }
    return { term, plain, offset: i => i < offsets.length ? offsets[i] : text.length };
  }

  function findDisplayedJournalTag(tags, lowerQuery) {
    if (!Array.isArray(tags) || lowerQuery.length < 2 || lowerQuery[0] !== '#') return '';
    return tags.find(tag => typeof tag === 'string' && '#' + keywordText(tag) === lowerQuery) || '';
  }

  function isRichSearchNote(item) {
    return !item.type || item.type === 'note';
  }

  function normalizeSnippetWhitespace(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  function stripHtml(html, richNote = false) {
    if (!html) return '';
    // Inline formatting can split a visible word without adding a space.
    const source = richNote
      ? html.replace(/<\/?(?:b|strong|i|em|u|s|strike|del|code|span|a|sub|sup)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi, '')
      : html;
    let text = source.replace(/<[^>]*>?/gm, ' ');
    if (richNote) {
      // Decode editor serialization once, after tag removal. User-entered entities stay literal.
      const entities = { amp: '&', lt: '<', gt: '>', nbsp: ' ' };
      text = text.replace(/&(amp|lt|gt|nbsp);/g, (_, name) => entities[name]);
    }
    return normalizeSnippetWhitespace(text);
  }

  function escapeHTML(str) {
    if (!str) return '';
    return str.replace(/[&<>'"]/g,
      tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag])
    );
  }

  function highlightQuery(text, query) {
    if (!text) return '';
    if (!query) return escapeHTML(text);

    const { term, plain, offset } = displayMatch(text, query);
    const regex = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    const parts = plain.split(regex);
    let pos = 0;

    return parts.map((piece, i) => {
      const start = i === 0 ? 0 : offset(pos);
      pos += piece.length;
      const part = text.slice(start, offset(pos));
      if (i % 2 === 1) {
        return `<mark style="background: var(--accent-subtle); color: var(--accent-primary); font-weight: 700; padding: 1px 3px; border-radius: 2px;">${escapeHTML(part)}</mark>`;
      } else {
        return escapeHTML(part);
      }
    }).join('');
  }

  function splitsSurrogatePair(text, index) {
    const high = text.charCodeAt(index - 1);
    const low = text.charCodeAt(index);
    return high >= 0xD800 && high <= 0xDBFF && low >= 0xDC00 && low <= 0xDFFF;
  }

  function openingSnippet(text) {
    const end = splitsSurrogatePair(text, 130) ? 131 : 130;
    return text.length > end ? text.substring(0, end) + '...' : text;
  }

  function goalDetailText(value) {
    return typeof value === 'string' ? value : '';
  }

  function goalMilestoneLabels(item) {
    if (!Array.isArray(item.milestones)) return [];
    return item.milestones.map(milestone => milestone &&
      (goalDetailText(milestone.text) || goalDetailText(milestone.title)) || '').filter(Boolean);
  }

  function matchesGoalOptionalDetail(item, lowerQuery) {
    const pitfalls = keywordText(goalDetailText(item.pitfalls));
    const milestones = keywordText(goalMilestoneLabels(item).join(' '));
    return pitfalls.includes(lowerQuery) || milestones.includes(lowerQuery);
  }

  function goalDetailSnippet(item, lowerQuery) {
    const description = goalDetailText(item.description);
    const pitfalls = goalDetailText(item.pitfalls);
    const fallback = description || pitfalls;
    if (keywordText(item.title || '').includes(lowerQuery)) return fallback;
    const matchingDetail = [description, pitfalls].find(text => keywordText(text).includes(lowerQuery));
    return matchingDetail || goalMilestoneLabels(item).find(text => keywordText(text).includes(lowerQuery)) || fallback;
  }

  function checklistSnippet(item, lowerQuery, fallback) {
    if (item.type !== 'checklist' || !Array.isArray(item.items) || item.items.length === 0) return fallback;
    const matchingItem = item.items.find(it => keywordText(it.text || '').includes(lowerQuery));
    return matchingItem ? matchingItem.text : item.items.map(it => it.text).join(' ');
  }

  function createSnippet(rawText, query, format = 'html') {
    if (!rawText) return '';
    const clean = format === 'plain'
      ? normalizeSnippetWhitespace(rawText)
      : stripHtml(rawText, format === 'rich-note');
    if (!clean) return '';
    if (!query) return escapeHTML(openingSnippet(clean));

    const { term, plain, offset } = displayMatch(clean, query);
    const idx = plain.toLowerCase().indexOf(term.toLowerCase());

    let snippet = clean;
    if (idx > -1) {
      let start = Math.max(0, offset(idx) - 45);
      let end = Math.min(clean.length, offset(idx + term.length) + 95);
      if (splitsSurrogatePair(clean, start)) start--;
      if (splitsSurrogatePair(clean, end)) end++;
      snippet = (start > 0 ? '... ' : '') + clean.substring(start, end) + (end < clean.length ? ' ...' : '');
    } else {
      snippet = openingSnippet(clean);
    }

    return highlightQuery(snippet, query);
  }

  /**
   * Universal search engine executing across all data collections.
   */
  function search(query) {
    const lowerQuery = keywordText(query || '').trim();
    if (!lowerQuery) return { groups: [], counts: {} };

    const allData = window.MJStorage.getAllItems ? window.MJStorage.getAllItems() : {};

    const braindump = allData.braindump || [];
    const habits = allData.habits || [];
    const goals = allData.goals || [];
    const tasks = allData.tasks || [];
    const journal = allData.journal || [];
    const events = allData.events || [];

    // Course records, so a note can be found by the course it belongs to.
    const courseById = {};
    if (window.Courses && typeof window.Courses.getCourses === 'function') {
      window.Courses.getCourses({ includeArchived: true }).forEach(course => { courseById[course.id] = course; });
    }

    // 1. BrainDump Notes
    const noteMatches = braindump.filter(item => {
      const t = keywordText(item.title || '');
      const txt = keywordText(stripHtml(item.text || '', isRichSearchNote(item)));
      const folder = keywordText(item.folder || '');
      const tags = keywordText((item.tags || []).join(' '));
      const itemTexts = (Array.isArray(item.items) ? item.items.map(it => keywordText(it.text || '')).join(' ') : '');
      const course = item.courseId ? courseById[item.courseId] : null;
      const courseText = keywordText(course ? [course.name, course.code].filter(Boolean).join(' ') : '');
      return t.includes(lowerQuery) || txt.includes(lowerQuery) || folder.includes(lowerQuery) ||
        keywordText(noteFolderLabel(item.folder)).includes(lowerQuery) || tags.includes(lowerQuery) ||
        itemTexts.includes(lowerQuery) || (courseText && courseText.includes(lowerQuery));
    });

    // 2. Habits
    const habitMatches = habits.filter(item => {
      const name = keywordText(item.name || '');
      const streak = item.streak ? item.streak.toString() : '';
      return name.includes(lowerQuery) || streak.includes(lowerQuery);
    });

    // 3. Goals
    const goalMatches = goals.filter(item => {
      const t = keywordText(item.title || '');
      const desc = keywordText(goalDetailText(item.description));
      const cat = keywordText(item.category || '');
      return t.includes(lowerQuery) || desc.includes(lowerQuery) || cat.includes(lowerQuery) ||
        keywordText(goalCategoryLabel(item.category)).includes(lowerQuery) || matchesGoalOptionalDetail(item, lowerQuery);
    });

    // 4. Projects (Cross-entity aggregation of project goals, notes, and tasks)
    const projectMatches = [];
    goals.forEach(item => {
      const cat = (item.category || '').toLowerCase();
      const titleLower = (item.title || '').toLowerCase();
      const desc = keywordText(goalDetailText(item.description));
      const isProject = cat.includes('project') || titleLower.includes('project') || goalDetailText(item.pitfalls);
      const localizedCategory = goalCategoryLabel(item.category);
      if (isProject && (keywordText(titleLower).includes(lowerQuery) || desc.includes(lowerQuery) || keywordText(cat).includes(lowerQuery) ||
                        keywordText(localizedCategory).includes(lowerQuery) || matchesGoalOptionalDetail(item, lowerQuery))) {
        projectMatches.push({
          ...item,
          projectSource: 'goal',
          displayCategory: localizedCategory || t('search.project', 'Project')
        });
      }
    });

    braindump.forEach(item => {
      const folder = (item.folder || '').toLowerCase();
      const titleLower = keywordText(item.title || '');
      const txt = keywordText(stripHtml(item.text || '', isRichSearchNote(item)));
      const isProjectNote = folder.includes('project') || (item.tags || []).some(tg => tg.toLowerCase().includes('project'));
      if (isProjectNote && (titleLower.includes(lowerQuery) || txt.includes(lowerQuery))) {
        projectMatches.push({
          ...item,
          projectSource: 'note',
          displayCategory: noteFolderLabel(item.folder) || t('search.filter_projects', 'Projects')
        });
      }
    });

    // 5. Tasks
    const taskMatches = tasks.filter(item => {
      const t = keywordText(item.title || '');
      const desc = keywordText(item.description || '');
      const cat = keywordText(item.category || '');
      const prio = keywordText(item.priority || '');
      const categoryLabel = item.category && window.Tasks && typeof window.Tasks.getCategoryLabel === 'function'
        ? keywordText(window.Tasks.getCategoryLabel(item.category)) : '';
      return t.includes(lowerQuery) || desc.includes(lowerQuery) || cat.includes(lowerQuery) ||
        categoryLabel.includes(lowerQuery) || prio.includes(lowerQuery) ||
        keywordText(taskPriorityLabel(item.priority)).includes(lowerQuery);
    });

    // 6. Journal Entries
    const journalMatches = journal.filter(item => {
      const t = keywordText(item.title || '');
      const content = keywordText(item.content || '');
      const tags = keywordText((item.tags || []).join(' '));
      const mood = keywordText(item.mood || '');
      return t.includes(lowerQuery) || content.includes(lowerQuery) || tags.includes(lowerQuery) ||
        Boolean(findDisplayedJournalTag(item.tags, lowerQuery)) || mood.includes(lowerQuery) ||
        keywordText(journalMoodLabel(item.mood)).includes(lowerQuery);
    });

    // 7. Calendar Events
    const eventMatches = events.filter(item => {
      const t = keywordText(item.title || '');
      const notes = keywordText(item.notes || '');
      const type = keywordText(item.type || '');
      const typeLabel = keywordText(calendarTypeLabel(item.type));
      return t.includes(lowerQuery) || notes.includes(lowerQuery) || type.includes(lowerQuery) || typeLabel.includes(lowerQuery);
    });

    const counts = {
      all: noteMatches.length + habitMatches.length + goalMatches.length + projectMatches.length + taskMatches.length + journalMatches.length + eventMatches.length,
      braindump: noteMatches.length,
      habits: habitMatches.length,
      goals: goalMatches.length,
      projects: projectMatches.length,
      tasks: taskMatches.length,
      journal: journalMatches.length,
      events: eventMatches.length
    };

    const allGroups = [
      { key: 'braindump', label: t('search.filter_notes', 'Notes'), icon: 'file-text', badgeClass: 'badge-notes', items: noteMatches },
      { key: 'habits', label: t('search.filter_habits', 'Habits'), icon: 'activity', badgeClass: 'badge-habits', items: habitMatches },
      { key: 'goals', label: t('search.filter_goals', 'Goals'), icon: 'target', badgeClass: 'badge-goals', items: goalMatches },
      { key: 'projects', label: t('search.filter_projects', 'Projects'), icon: 'briefcase', badgeClass: 'badge-projects', items: projectMatches },
      { key: 'tasks', label: t('search.filter_tasks', 'Tasks'), icon: 'check-square', badgeClass: 'badge-tasks', items: taskMatches },
      { key: 'journal', label: t('search.filter_journal', 'Journal'), icon: 'book-open', badgeClass: 'badge-journal', items: journalMatches },
      { key: 'events', label: t('search.filter_calendar', 'Calendar'), icon: 'calendar', badgeClass: 'badge-events', items: eventMatches }
    ];

    let filteredGroups = allGroups.filter(g => g.items.length > 0);
    if (activeFilter !== 'all') {
      filteredGroups = filteredGroups.filter(g => g.key === activeFilter);
    }

    return { groups: filteredGroups, counts };
  }

  function moveSelection(direction) {
    if (activeResultsFlat.length === 0) return;
    selectedResultIndex += direction;
    if (selectedResultIndex < 0) selectedResultIndex = activeResultsFlat.length - 1;
    if (selectedResultIndex >= activeResultsFlat.length) selectedResultIndex = 0;

    const searchInput = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('search-input')
      : null;
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const keepInputFocus = Boolean(searchInput && activeEl === searchInput);

    const items = document.querySelectorAll('.search-result-item');
    items.forEach((item, idx) => {
      if (idx === selectedResultIndex) {
        item.classList.add('keyboard-selected');
        if (keepInputFocus) {
          const status = document.getElementById('search-selection-status');
          const title = item.querySelector('.search-result-title');
          if (status && title) {
            status.textContent = t('search.selected_result', '{title}, result {position} of {total}', {
              title: title.textContent,
              position: idx + 1,
              total: activeResultsFlat.length
            });
          }
        } else if (typeof item.focus === 'function') {
          try {
            item.focus({ preventScroll: true });
          } catch (err) {
            try { item.focus(); } catch (err2) {}
          }
        }
        if (typeof item.scrollIntoView === 'function') {
          try {
            item.scrollIntoView({ block: 'nearest', behavior: getScrollBehavior() });
          } catch (err3) {
            try { item.scrollIntoView(); } catch (err4) {}
          }
        }
      } else {
        item.classList.remove('keyboard-selected');
      }
    });
  }

  function activateResult(result) {
    if (!result) return;
    cancelPendingNoteOpen();
    const type = result.type;
    const item = result.item;

    let targetSection = null;
    let openThoughtId = null;

    if (type === 'braindump') {
      targetSection = 'braindump';
      openThoughtId = item.id;
    } else if (type === 'habits') {
      targetSection = 'progress';
    } else if (type === 'goals') {
      targetSection = 'goals';
    } else if (type === 'projects') {
      if (item.projectSource === 'note') {
        targetSection = 'braindump';
        openThoughtId = item.id;
      } else {
        targetSection = 'goals';
      }
    } else if (type === 'tasks') {
      targetSection = 'tasks';
    } else if (type === 'journal') {
      targetSection = 'journal';
    } else if (type === 'events') {
      targetSection = 'calendar';
    }

    const searchOverlay = document.getElementById('search-overlay');
    const isActive = Boolean(searchOverlay && searchOverlay.classList.contains('active'));
    const currentSection = (window.App && typeof window.App.getActiveSection === 'function')
      ? window.App.getActiveSection()
      : null;

    const historyState = window.history && window.history.state;
    const sameSearchLayer = isActive && currentSection === targetSection &&
      historyState && historyState.mj === 'layer' && historyState.id === 'search';

    if (isActive && targetSection && currentSection && targetSection !== currentSection) {
      close({ consumeOnly: true, restoreFocus: false });
      if (window.App && typeof window.App.navigate === 'function') {
        window.App.navigate(targetSection, { replaceHistory: true });
      }
    } else {
      close({ restoreFocus: false });
      if (targetSection && window.App && typeof window.App.navigate === 'function') {
        window.App.navigate(targetSection);
      }
    }

    if (result.isKeywordResult && targetSection === 'goals' && window.Goals &&
        typeof window.Goals.revealKeywordGoal === 'function') {
      window.Goals.revealKeywordGoal(item.id, Boolean(sameSearchLayer));
    }

    if (result.isKeywordResult && type === 'tasks' && window.Tasks &&
        typeof window.Tasks.revealKeywordTask === 'function') {
      window.Tasks.revealKeywordTask(item.id, Boolean(sameSearchLayer));
    }

    if (result.isKeywordResult && type === 'habits' && window.Progress &&
        typeof window.Progress.revealKeywordHabit === 'function') {
      window.Progress.revealKeywordHabit(item.id, Boolean(sameSearchLayer));
    }

    if (type === 'journal' && window.Journal && typeof window.Journal.revealEntry === 'function') {
      window.Journal.revealEntry(item.id, Boolean(sameSearchLayer));
    }

    if (type === 'events' && window.Calendar && typeof window.Calendar.showEventDate === 'function') {
      window.Calendar.showEventDate(item.date);
      if (result.isKeywordResult && typeof window.Calendar.revealKeywordEvent === 'function') {
        window.Calendar.revealKeywordEvent(item.id, Boolean(sameSearchLayer));
      }
    }

    if (openThoughtId && window.BrainDump && typeof window.BrainDump.openThoughtModal === 'function') {
      pendingNoteOpen = setTimeout(() => {
        pendingNoteOpen = null;
        if (!window.App || typeof window.App.getActiveSection !== 'function' ||
            window.App.getActiveSection() !== targetSection) return;
        window.BrainDump.openThoughtModal(openThoughtId);
      }, 120);
    }
  }

  async function performSearch(request) {
    if (!isCurrentSearch(request)) return;
    const query = request.query;
    clearSelectionStatus();
    const searchResults = document.getElementById('search-results');
    const aiToggle = document.getElementById('ai-search-toggle');
    if (!searchResults) return;

    if (!query.trim()) {
      renderInitialHint();
      resetFilterCounts();
      selectedResultIndex = -1;
      activeResultsFlat = [];
      return;
    }

    let isAiSearch = aiToggle && aiToggle.checked && window.AISearch && window.AISearch.isReady;

    if (isAiSearch) {
      selectedResultIndex = -1;
      activeResultsFlat = [];
      searchResults.innerHTML = `
        <div style="text-align:center; color: var(--text-secondary); padding: 2.5rem 1rem;">
          <div style="margin-bottom: 0.5rem; color: var(--accent-primary);">
            <i data-lucide="loader-2" class="spin" style="width: 24px; height: 24px;"></i>
          </div>
          <p style="margin: 0; font-size: 0.9rem;">${t('search.ai_progress', 'Neural semantic search in progress...')}</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons({ root: searchResults });
      let aiItems = [];
      try {
        aiItems = await window.AISearch.search(query);
      } catch (err) {
        // Fall through to keyword results if local inference fails.
      }
      if (!isCurrentSearch(request)) return;
      clearSelectionStatus();
      if (aiItems && aiItems.length > 0) {
        renderAiSearchResults(aiItems, query, request);
        return;
      }
    }

    const { groups, counts } = search(query);

    // Update filter pills with counts
    updateFilterCounts(counts);

    if (groups.length === 0) {
      const filterLabel = activeFilter === 'all' ? t('search.filter_everything', 'everything') : getFilterLabel(activeFilter);
      searchResults.innerHTML = `
        <div class="empty-state" style="text-align: center; padding: 3rem 1.5rem; color: var(--text-secondary);">
          <div style="width: 44px; height: 44px; border-radius: 50%; background: var(--bg-tertiary); display: inline-flex; align-items: center; justify-content: center; margin-bottom: 0.75rem; color: var(--text-tertiary);">
            <i data-lucide="inbox" style="width: 22px; height: 22px;"></i>
          </div>
          <p style="margin: 0; font-size: 0.95rem; font-weight: 500; color: var(--text-primary);">${t('search.no_results', 'No matches found')}</p>
          <p style="margin: 4px 0 0 0; font-size: 0.8rem;">${t('search.no_results_desc', 'No results found for "{query}" in {filter}.', { query: escapeHTML(query), filter: filterLabel })}</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons({ root: searchResults });
      activeResultsFlat = [];
      selectedResultIndex = -1;
      return;
    }

    activeResultsFlat = [];
    let html = '';

    const keywordQuery = { term: query.replace(tashkeel, '').trim() };
    const lowerQuery = keywordQuery.term.toLowerCase();
    groups.forEach(group => {
      const matchCountLabel = group.items.length === 1 ? t('search.match_singular', 'match') : t('search.match_plural', 'matches');
      html += `
        <div class="search-result-group" style="margin-bottom: 1.5rem;">
          <div class="search-group-header" style="padding: 0.4rem 0.75rem; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-secondary); display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.25rem 0.5rem; border-bottom: 1px solid var(--border); margin-bottom: 0.4rem;">
            <span style="display: flex; align-items: center; gap: 6px;">
              <i data-lucide="${group.icon}" style="width: 14px; height: 14px; color: var(--accent-primary);"></i>
              ${group.label}
            </span>
            <span style="font-size: 0.7rem; opacity: 0.8;">${group.items.length} ${matchCountLabel}</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: 4px;">
      `;

      group.items.forEach(item => {
        let titleRaw = '';
        let snippetRaw = '';
        let metaBadge = '';

        if (group.key === 'braindump') {
          titleRaw = item.title || t('search.untitled_note', 'Untitled Note');
          snippetRaw = checklistSnippet(item, lowerQuery, item.text || '');
          const noteCourse = item.courseId && window.Courses && typeof window.Courses.getCourse === 'function'
            ? window.Courses.getCourse(item.courseId)
            : null;
          if (noteCourse) metaBadge = `<span class="search-meta-pill search-wrap-pill" dir="auto"><i data-lucide="graduation-cap" style="width:11px;height:11px;"></i> <span class="search-wrap-label">${escapeHTML(noteCourse.name)}</span></span>`;
          else if (item.folder) metaBadge = `<span class="search-meta-pill search-wrap-pill" dir="auto"><i data-lucide="folder" style="width:11px;height:11px;"></i> <span class="search-wrap-label">${escapeHTML(noteFolderLabel(item.folder))}</span></span>`;
        } else if (group.key === 'habits') {
          titleRaw = item.name || t('search.habit', 'Habit');
          snippetRaw = item.streak ? t('search.streak_snippet', 'Current streak: {count} days', { count: item.streak }) : t('search.habit_snippet', 'Daily habit tracking');
          metaBadge = `<span class="search-meta-pill" style="color: #10B981;"><i data-lucide="check" style="width:11px;height:11px;"></i> ${t('search.habit', 'Habit')}</span>`;
        } else if (group.key === 'goals') {
          titleRaw = item.title || t('search.goal', 'Goal');
          snippetRaw = goalDetailSnippet(item, lowerQuery);
          if (item.category) metaBadge = `<span class="search-meta-pill search-wrap-pill" dir="auto"><span class="search-wrap-label">${escapeHTML(goalCategoryLabel(item.category))}</span></span>`;
        } else if (group.key === 'projects') {
          titleRaw = item.title || t('search.project', 'Project');
          snippetRaw = item.description || item.text || item.pitfalls || '';
          if (item.projectSource === 'note') snippetRaw = checklistSnippet(item, lowerQuery, snippetRaw);
          if (item.projectSource === 'goal') snippetRaw = goalDetailSnippet(item, lowerQuery);
          metaBadge = `<span class="search-meta-pill search-wrap-pill" dir="auto" style="color: var(--accent-primary);"><i data-lucide="briefcase" style="width:11px;height:11px;"></i> <span class="search-wrap-label">${escapeHTML(item.displayCategory || t('search.project', 'Project'))}</span></span>`;
        } else if (group.key === 'tasks') {
          titleRaw = item.title || t('search.task', 'Task');
          snippetRaw = item.description || '';
          const prioColor = item.priority === 'high' ? 'var(--priority-high)' : (item.priority === 'low' ? 'var(--text-tertiary)' : 'var(--accent-primary)');
          const priorityLabel = taskPriorityLabel(item.priority) || t('search.task', 'Task');
          metaBadge = `<span class="search-meta-pill" style="color: ${prioColor};">${escapeHTML(priorityLabel)}</span>`;
        } else if (group.key === 'journal') {
          titleRaw = item.title || t('search.journal_entry', 'Journal Entry');
          snippetRaw = item.content || '';
          if (!keywordText(item.title || '').includes(lowerQuery) && !keywordText(snippetRaw).includes(lowerQuery)) {
            const matchingTag = findDisplayedJournalTag(item.tags, lowerQuery) ||
              (item.tags || []).find(tag => typeof tag === 'string' && keywordText(tag).includes(lowerQuery));
            if (matchingTag) snippetRaw = '#' + matchingTag;
          }
          if (item.mood) {
            const moodLabel = journalMoodLabel(item.mood);
            metaBadge = `<span class="search-meta-pill" dir="auto">${escapeHTML(moodLabel)}</span>`;
          }
        } else if (group.key === 'events') {
          titleRaw = item.title || t('search.event', 'Event');
          snippetRaw = item.notes || '';
          if (item.date) {
            const label = window.Calendar && typeof window.Calendar.getDateLabel === 'function'
              ? window.Calendar.getDateLabel(item.date) || item.date : item.date;
            metaBadge = `<span class="search-meta-pill" dir="auto">${escapeHTML(label)}</span>`;
          }
        }

        const noteResult = group.key === 'braindump' || (group.key === 'projects' && item.projectSource === 'note');
        const snippetFormat = !noteResult || item.type === 'checklist' ? 'plain'
          : isRichSearchNote(item) ? 'rich-note' : 'html';
        const flatIdx = activeResultsFlat.length;
        activeResultsFlat.push({ type: group.key, item, isKeywordResult: true });

        html += `
          <div class="search-result-item" data-flat-index="${flatIdx}" tabindex="0" role="button" style="padding: 0.65rem 0.85rem; cursor: pointer; border-radius: var(--radius-md); border: 1px solid transparent; transition: all var(--transition-fast);">
            <div style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 0.35rem 0.5rem; margin-bottom: 2px;">
              <span class="search-result-title" style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary); line-height: 1.3; min-width: 0; overflow-wrap: anywhere;" dir="auto">${highlightQuery(titleRaw, keywordQuery)}</span>
              <span${((group.key === 'braindump' && item.folder) || (group.key === 'goals' && item.category) || group.key === 'projects') ? ' class="search-wrap-meta"' : ''} style="display: inline-flex; align-items: center; gap: 0.35rem; flex-wrap: wrap; flex-shrink: 0;">
                ${sampleBadgeHtml(item)}
                ${metaBadge}
              </span>
            </div>
            ${snippetRaw ? `<div class="search-result-snippet" style="font-size: 0.825rem; color: var(--text-secondary); line-height: 1.45;" dir="auto">${createSnippet(snippetRaw, keywordQuery, snippetFormat)}</div>` : ''}
          </div>
        `;
      });

      html += `
          </div>
        </div>
      `;
    });

    searchResults.innerHTML = html;
    if (window.App && window.App.renderListIcons) window.App.renderListIcons(searchResults);
    else if (window.lucide) window.lucide.createIcons({ root: searchResults });
    selectedResultIndex = -1;
    bindResultCardInteractions(searchResults, request);
  }

  function bindResultCardInteractions(searchResults, request) {
    renderedSearch = request;
    if (!searchResults) return;
    const cardEls = searchResults.querySelectorAll('.search-result-item');
    cardEls.forEach(card => {
      function handleActivate() {
        if (!isCurrentSearch(request)) return;
        const idx = parseInt(card.dataset.flatIndex, 10);
        if (!isNaN(idx) && activeResultsFlat[idx]) {
          activateResult(activeResultsFlat[idx]);
        }
      }
      // Tab and pointer focus must establish the same anchor as arrow navigation.
      card.addEventListener('focusin', () => {
        if (!isCurrentSearch(request)) return;
        const idx = parseInt(card.dataset.flatIndex, 10);
        if (idx === selectedResultIndex || !activeResultsFlat[idx]) return;
        clearSelection();
        selectedResultIndex = idx;
        card.classList.add('keyboard-selected');
      });
      card.addEventListener('click', handleActivate);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          handleActivate();
        }
      });
    });
  }

  function updateFilterCounts(counts) {
    const pills = document.querySelectorAll('.search-filter-pill');
    pills.forEach(p => {
      const f = p.dataset.filter;
      const count = counts[f] !== undefined ? counts[f] : 0;
      const baseLabel = getFilterLabel(f);
      p.innerHTML = `${baseLabel} <span class="pill-count" style="font-size: 0.7rem; opacity: 0.75; font-weight: 600; padding: 1px 5px; border-radius: 8px; background: rgba(0,0,0,0.08);">${count}</span>`;
    });
  }

  function getFilterLabel(f) {
    switch (f) {
      case 'all': return t('search.filter_all', 'All');
      case 'braindump': return t('search.filter_notes', 'Notes');
      case 'habits': return t('search.filter_habits', 'Habits');
      case 'goals': return t('search.filter_goals', 'Goals');
      case 'projects': return t('search.filter_projects', 'Projects');
      case 'tasks': return t('search.filter_tasks', 'Tasks');
      case 'journal': return t('search.filter_journal', 'Journal');
      case 'events': return t('search.filter_calendar', 'Calendar');
      default: return f;
    }
  }

  function renderAiSearchResults(items, query, request) {
    const searchResults = document.getElementById('search-results');
    if (!searchResults) return;

    activeResultsFlat = [];
    let html = `
      <div class="search-result-group" style="margin-bottom: 1.5rem;">
        <div class="search-group-header" style="padding: 0.4rem 0.75rem; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent-primary); display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.25rem 0.5rem; border-bottom: 1px solid var(--border); margin-bottom: 0.4rem;">
          <span style="display: flex; align-items: center; gap: 6px;">
            <i data-lucide="sparkles" style="width: 14px; height: 14px;"></i>
            ${t('search.ai_matches', 'Semantic AI Matches')}
          </span>
          <span style="font-size: 0.7rem; opacity: 0.8;">${items.length} ${t('search.relevant_suffix', 'relevant')}</span>
        </div>
        <div style="display: flex; flex-direction: column; gap: 4px;">
    `;

    items.forEach(({ rawItem: item, type: semanticType }) => {
      const inferredType = item.content !== undefined ? 'journal' : (item.text !== undefined ? 'braindump' : 'tasks');
      const type = semanticType === 'goal' ? 'goals'
        : semanticType === 'task' ? 'tasks'
        : (semanticType === 'braindump' || semanticType === 'journal') ? semanticType
        : inferredType;
      const titleRaw = item.title || t('search.matched_note', 'Matched Note');
      const bodyRaw = item.content || item.text || item.description || '';
      const flatIdx = activeResultsFlat.length;
      activeResultsFlat.push({ type, item });

      html += `
        <div class="search-result-item" data-flat-index="${flatIdx}" tabindex="0" role="button" style="padding: 0.65rem 0.85rem; cursor: pointer; border-radius: var(--radius-md); border: 1px solid transparent; transition: all var(--transition-fast);">
          <div class="search-result-title" style="font-weight: 600; font-size: 0.95rem; color: var(--text-primary); margin-bottom: 2px; overflow-wrap: anywhere;" dir="auto">${escapeHTML(titleRaw)}</div>
          <div class="search-result-snippet" style="font-size: 0.825rem; color: var(--text-secondary); line-height: 1.45;" dir="auto">${createSnippet(bodyRaw, query)}</div>
        </div>
      `;
    });

    html += `
        </div>
      </div>
    `;

    searchResults.innerHTML = html;
    if (window.App && window.App.renderListIcons) window.App.renderListIcons(searchResults);
    else if (window.lucide) window.lucide.createIcons({ root: searchResults });
    selectedResultIndex = -1;
    bindResultCardInteractions(searchResults, request);
  }

  return {
    init,
    open,
    cancelPendingNoteOpen,
    close,
    search,
    setFilter,
    syncPlaceholder
  };
})();
