window.Journal = (function() {
  const container = document.getElementById('section-journal');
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

  const DRAFT_KEY = 'mj_journal_draft';
  let draftTimer = null;
  let editingId = null;
  let activeForm = null;
  let pendingDraft = null;
  let generation = 0;

  function clearPersistedDraft() {
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.removeItem(DRAFT_KEY);
      }
    } catch (e) {}
  }

  function persistDraftNow() {
    if (draftTimer !== null) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    const form = activeForm;
    if (!form || form.invalid || form.saved || form.entryId !== editingId || !matchesBase(form) ||
        !container || !form.button || !form.button.isConnected || container.querySelector('#save-entry') !== form.button) {
      return;
    }
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      const values = readDraft();
      const dirty = Object.keys(values).some(key => values[key] !== form.initial[key]);
      if (!dirty) {
        localStorage.removeItem(DRAFT_KEY);
        return;
      }
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        entryId: form.entryId,
        owner: form.owner,
        base: form.base,
        initial: form.initial,
        values,
        updatedAt: Date.now()
      }));
    } catch (e) {}
  }

  function scheduleDraftPersist() {
    if (draftTimer !== null) clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      draftTimer = null;
      persistDraftNow();
    }, 200);
  }

  function loadPersistedDraft() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return null;
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.values || !parsed.initial) {
        localStorage.removeItem(DRAFT_KEY);
        return null;
      }
      const entryId = parsed.entryId === undefined ? null : parsed.entryId;
      const draft = {
        entryId,
        owner: parsed.owner === undefined ? null : parsed.owner,
        base: parsed.base === undefined ? null : parsed.base,
        initial: parsed.initial,
        values: parsed.values,
        updatedAt: parsed.updatedAt || 0
      };
      if (!matchesBase(draft)) {
        localStorage.removeItem(DRAFT_KEY);
        return null;
      }
      return draft;
    } catch (e) {
      try { localStorage.removeItem(DRAFT_KEY); } catch (e2) {}
      return null;
    }
  }

  function matchesBase(form) {
    if (form.owner !== accountId()) return false;
    if (form.entryId === null) return true;
    const entry = window.MJStorage.getItem('mj_journal', form.entryId);
    return !!entry && JSON.stringify(entry) === form.base;
  }

  function captureWritingReview(textarea) {
    const form = activeForm;
    if (!form || !textarea) return null;
    const content = textarea.value;
    const isCurrent = () => activeForm === form && !form.invalid && !form.saved &&
      form.entryId === editingId && container && container.classList.contains('active') &&
      form.button.isConnected && !form.button.disabled && container.querySelector('#save-entry') === form.button &&
      textarea.isConnected && container.querySelector('#journal-content') === textarea &&
      textarea.value === content && matchesBase(form);
    return isCurrent() ? isCurrent : null;
  }

  function discardDraft() {
    generation++;
    pendingDraft = null;
    activeForm = null;
    editingId = null;
    clearPersistedDraft();
    if (container && container.querySelector('#save-entry')) {
      if (container.classList.contains('active')) render();
      else container.textContent = '';
    }
  }

  function leaveSection() {
    const form = activeForm;
    generation++;
    activeForm = null;
    pendingDraft = null;
    if (!form || form.invalid || form.saved || form.entryId !== editingId || !matchesBase(form) ||
        !form.button.isConnected || container.querySelector('#save-entry') !== form.button) return;
    const values = readDraft();
    if (Object.keys(values).some(key => values[key] !== form.initial[key])) {
      const { entryId, owner, base, initial } = form;
      pendingDraft = { entryId, owner, base, initial, values };
      try {
        if (typeof localStorage !== 'undefined' && localStorage) {
          localStorage.setItem(DRAFT_KEY, JSON.stringify({
            entryId, owner, base, initial, values, updatedAt: Date.now()
          }));
        }
      } catch (e) {}
      container.textContent = '';
    } else {
      clearPersistedDraft();
    }
  }

  function enterSection() {
    const draft = pendingDraft || loadPersistedDraft();
    pendingDraft = null;
    if (!draft || !matchesBase(draft)) return render();
    editingId = draft.entryId;
    renderForm(draft);
  }

  function accountId() {
    const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    return user ? user.id : null;
  }

  function readDraft() {
    const selected = container.querySelector('.mood-select-btn.selected');
    return {
      title: container.querySelector('#journal-title').value,
      date: container.querySelector('#journal-date').value,
      content: container.querySelector('#journal-content').value,
      tags: container.querySelector('#journal-tags').value,
      mood: selected ? selected.dataset.mood : 'okay'
    };
  }

  function sampleBadgeHtml(item) {
    if (window.StarterContent && typeof window.StarterContent.getSampleBadgeHtml === 'function') {
      return window.StarterContent.getSampleBadgeHtml(item);
    }
    if (!item || (item.isStarter !== true && item.is_starter !== true)) return '';
    return '<span class="tag starter-badge" data-starter-badge="true">' + window.escapeHTML(t('starter.sample_badge', 'Sample')) + '</span>';
  }

  const moodIcons = {
    'great': 'smile-plus',
    'good': 'smile',
    'okay': 'meh',
    'bad': 'frown',
    'awful': 'cloud-rain'
  };

  const moodColors = {
    'great': 'var(--mood-great)',
    'good': 'var(--mood-good)',
    'okay': 'var(--mood-okay)',
    'bad': 'var(--mood-bad)',
    'awful': 'var(--mood-awful)'
  };

  function revealFocusedJournalTarget(target) {
    if (document.activeElement !== target) return;
    const bounds = target.getBoundingClientRect();
    const obscured = [0.1, 0.5, 0.9].some(horizontal => [0.1, 0.5, 0.9].some(vertical => {
      const x = bounds.left + bounds.width * horizontal;
      const y = bounds.top + bounds.height * vertical;
      return !target.contains(document.elementFromPoint(x, y));
    }));
    if (obscured) target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }

  function init() {
    if (!container) return;

    container.addEventListener('input', () => { if (activeForm) scheduleDraftPersist(); });
    container.addEventListener('change', () => { if (activeForm) scheduleDraftPersist(); });
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', persistDraftNow);
      window.addEventListener('beforeunload', persistDraftNow);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') persistDraftNow();
      });
    }

    window.addEventListener('mj:data-changed', event => {
      if (!event.detail || event.detail.key !== 'mj_journal') return;
      if (pendingDraft && !matchesBase(pendingDraft)) { pendingDraft = null; clearPersistedDraft(); }
      if (activeForm && !matchesBase(activeForm)) activeForm.invalid = true;
    });

    // Disabling Save can leave focus on body. A later interaction cancels that claim.
    let interaction = 0;
    ['focusin', 'pointerdown', 'keydown'].forEach(type => {
      document.addEventListener(type, () => { interaction++; }, true);
    });

    function keyboardFocus(event, button) {
      const started = interaction;
      const keyboard = event.detail === 0 && document.activeElement === button;
      return allowBody => keyboard && started === interaction && document.hasFocus() &&
        container.classList.contains('active') && container.contains(button) &&
        (document.activeElement === button || (allowBody && document.activeElement === document.body));
    }

    function withTransition(renderFn) {
      if (document.startViewTransition) {
        const token = generation;
        document.startViewTransition(() => {
          if (token === generation) renderFn();
        });
      } else {
        renderFn();
      }
    }

    function focusedEditToastOverlap(edit) {
      const stack = document.getElementById('toast-container');
      if (!stack) return 0;
      const pencil = edit.getBoundingClientRect();
      const gutter = stack.getBoundingClientRect();
      if (gutter.right <= pencil.left || gutter.left >= pencil.right) return 0;
      // Toasts transition horizontally. Use the stack's settled inline span.
      let overlap = 0;
      Array.from(stack.querySelectorAll('.toast.show')).forEach(toast => {
        const bounds = toast.getBoundingClientRect();
        if (bounds.height && bounds.top < pencil.bottom && bounds.bottom > pencil.top) {
          overlap = Math.max(overlap, pencil.bottom - bounds.top);
        }
      });
      return overlap;
    }

    function revealFocusedEdit(edit, allowExtraSpace) {
      if (document.activeElement !== edit) return;
      const rect = edit.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const obscured = [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2]
        .some(y => !edit.contains(document.elementFromPoint(x, y)));
      if (!obscured && !(allowExtraSpace && focusedEditToastOverlap(edit))) return;
      const options = { block: 'center', inline: 'nearest', behavior: 'instant' };
      edit.scrollIntoView(options);
      if (!allowExtraSpace || document.activeElement !== edit) return;
      const list = edit.closest('.journal-list');
      const overlap = focusedEditToastOverlap(edit);
      if (!list || !overlap) return;
      // The last entry can hit the scroll limit before clearing a stacked toast.
      // Keep this space on the current list until render so focus does not jump.
      const padding = parseFloat(getComputedStyle(list).paddingBottom) || 0;
      list.style.paddingBottom = (padding + Math.ceil(overlap) + 4) + 'px';
      edit.scrollIntoView(options);
    }

    function selectMood(button) {
      button.parentElement.querySelectorAll('.mood-select-btn').forEach(option => {
        const selected = option === button;
        option.classList.toggle('selected', selected);
        option.style.transform = selected ? 'scale(1.2)' : 'scale(1)';
        option.setAttribute('aria-checked', String(selected));
        option.tabIndex = selected ? 0 : -1;
      });
      button.focus();
    }

    function toggleJournalEntry(entryCard) {
      if (!entryCard) return;
      const contentPreview = entryCard.querySelector('.content-preview');
      const contentFull = entryCard.querySelector('.content-full');
      const disclosure = entryCard.querySelector('.journal-disclosure');
      if (!contentPreview || !contentFull || !disclosure) return;
      const expand = disclosure.getAttribute('aria-expanded') !== 'true';
      disclosure.setAttribute('aria-expanded', String(expand));
      contentPreview.style.display = expand ? 'none' : 'block';
      contentFull.style.display = expand ? 'block' : 'none';
      contentFull.classList.toggle('motion-detail-reveal', expand);
      if (expand) {

        // Load related notes
        const relatedContainer = entryCard.querySelector('.journal-related-container');
        if (relatedContainer && relatedContainer.dataset.pending !== 'true' &&
            relatedContainer.dataset.loaded !== 'true' && window.AINotes) {
          const id = entryCard.dataset.id;
          const entry = window.MJStorage.getItem('mj_journal', id);
          if (!entry || typeof entry.content !== 'string') return;
          const owner = accountId();
          const token = generation;
          const isCurrent = () => token === generation && owner === accountId() &&
            container.classList.contains('active') && container.contains(entryCard) &&
            entryCard.contains(relatedContainer);
          relatedContainer.dataset.pending = 'true';
          relatedContainer.style.display = '';
          relatedContainer.innerHTML = `<span style="font-size: 0.85rem; opacity: 0.7;">${window.escapeHTML(t('journal.searching_vault', 'Searching vault...'))}</span>`;
          window.AINotes.findRelated(entry.content, id, 3).then(related => {
            if (!isCurrent()) return;
            delete relatedContainer.dataset.pending;
            relatedContainer.dataset.loaded = 'true';
            if (related.length > 0) {
              const formatMatchPercent = score => {
                const rounded = Math.round(score * 100);
                const formatted = window.I18n && window.I18n.formatNumber(rounded / 100, {
                  style: 'percent', maximumFractionDigits: 0
                });
                return formatted && formatted !== String(rounded / 100) ? formatted : rounded + '%';
              };
              relatedContainer.innerHTML = `
                <h4 style="margin: 0 0 0.5rem 0; font-size: 0.9rem; opacity: 0.8; display: flex; align-items: center; gap: 0.5rem;"><i data-lucide="link" style="width: 14px; height: 14px;"></i> ${window.escapeHTML(t('braindump.related_notes', 'Related Notes'))}</h4>
                <div style="display: flex; flex-direction: column; gap: 0.5rem;">
                  ${related.map(r => `
                    <div dir="auto" style="background: rgba(255,255,255,0.5); padding: 0.5rem; border-radius: var(--radius-sm); font-size: 0.85rem; border: 1px solid rgba(0,0,0,0.05);">
                      <strong style="display:block; margin-bottom: 2px; overflow-wrap: break-word;">${window.escapeHTML((r.rawItem && r.rawItem.title) || t('braindump.untitled_note', 'Untitled Note'))} <bdi dir="auto" style="opacity: 0.5; font-size: 0.7rem; font-weight: normal;">(${window.escapeHTML(t('journal.match_pct', 'Match: {pct}', { pct: formatMatchPercent(r.score) }))})</bdi></strong>
                      <span style="opacity: 0.8; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${window.escapeHTML((r.rawItem && (r.rawItem.content || r.rawItem.text)) || r.text)}</span>
                    </div>
                  `).join('')}
                </div>`;
              if (window.lucide) window.lucide.createIcons();
            } else {
              relatedContainer.style.display = 'none';
            }
          }, () => {
            if (!isCurrent()) return;
            delete relatedContainer.dataset.pending;
            relatedContainer.textContent = '';
            relatedContainer.style.display = 'none';
          });
        }
      }
    }

    container.addEventListener('click', function(e) {
      if (e.target.closest('#export-journal-csv-btn')) {
        if (window.Backup) window.Backup.exportJournalCSV();
      }
      if (e.target.closest('.export-journal-md-btn')) {
        e.stopPropagation();
        const entryCard = e.target.closest('.journal-entry');
        if (entryCard && entryCard.dataset.id && window.Backup) {
          window.Backup.exportSingleJournalMarkdown(entryCard.dataset.id);
        }
      }
      const newEntrySelector = e.target.closest('#new-entry-btn') ? '#new-entry-btn' :
        e.target.closest('.empty-state-cta[data-empty-action="new-entry"]') ?
          '.empty-state-cta[data-empty-action="new-entry"]' : null;
      if (newEntrySelector) {
        // The mobile FAB forwards a synthetic click to the desktop button.
        openNewEntry(e.isTrusted ? newEntrySelector : null);
        return;
      }
      const cancelEntry = e.target.closest('#cancel-entry');
      if (cancelEntry) {
        const form = activeForm;
        const ownsFocus = keyboardFocus(e, cancelEntry);
        const newEntryOrigin = form && form.entryId === null && form.newEntryOrigin;
        activeForm = null;
        clearPersistedDraft();
        withTransition(() => {
          if (newEntryOrigin && activeForm) return;
          const restore = form && !form.invalid && form.entryId === editingId &&
            form.owner === accountId() && ownsFocus(false);
          const renderInteraction = interaction;
          const renderGeneration = generation;
          render();
          if (!restore || document.activeElement !== document.body) return;
          if (form.entryId === null) {
            if (!newEntryOrigin || activeForm || generation !== renderGeneration || interaction !== renderInteraction ||
                form.owner !== accountId() || !container.classList.contains('active') || !document.hasFocus()) return;
            if (typeof newEntryOrigin !== 'string') {
              const fab = newEntryOrigin.fab;
              if (!isCurrentMobileFab(fab)) return;
              window.MobileNav.syncFormOpen('journal');
              if (activeForm || generation !== renderGeneration || interaction !== renderInteraction ||
                  document.activeElement !== document.body || form.owner !== accountId() ||
                  !isCurrentMobileFab(fab) || fab.classList.contains('hidden') ||
                  fab.closest('[inert], [aria-hidden="true"]') || !fab.getClientRects().length ||
                  getComputedStyle(fab).visibility !== 'visible') return;
              try {
                fab.focus({ preventScroll: true });
              } catch (err) {
                fab.focus();
              }
              return;
            }
            const opener = container.querySelector(newEntryOrigin);
            if (!opener || opener.disabled || !opener.getClientRects().length ||
                getComputedStyle(opener).visibility !== 'visible') return;
            opener.focus();
            revealFocusedJournalTarget(opener);
            return;
          }
          const rows = Array.from(container.querySelectorAll('.journal-entry'))
            .filter(row => row.dataset.id === String(form.entryId));
          const edit = rows.length === 1 && rows[0].querySelector('.edit-btn');
          if (!edit || !edit.getClientRects().length) return;
          edit.focus();
          revealFocusedEdit(edit);
        });
      }
      // Native buttons also dispatch click for Space and Enter.
      const moodButton = e.target.closest('.mood-select-btn');
      if (moodButton) {
        selectMood(moodButton);
        scheduleDraftPersist();
      }
      const saveBtn = e.target.closest('#save-entry');
      if (saveBtn) {
        const form = activeForm;
        if (!form || form.invalid || !matchesBase(form) || form.button !== saveBtn || saveBtn.disabled || form.saved) return;
        const entryId = form.entryId;
        const owner = accountId();
        const draft = readDraft();
        const title = draft.title.trim();
        const { date, mood } = draft;
        let content = draft.content.trim();
        const tagsInput = draft.tags.trim();

        if (!title || !content) {
          const missing = container.querySelector(!title ? '#journal-title' : '#journal-content');
          if (missing && document.activeElement !== missing) {
            try { missing.focus({ preventScroll: true }); }
            catch (err) { missing.focus(); }
          }
          window.App.showToast(t('journal.title_and_content_required'), 'error');
          if (missing) revealFocusedJournalTarget(missing);
          return;
        }
        // Do not turn a dated entry into an undated one; keep legacy blank dates editable.
        if (!date && (entryId === null || form.initial.date)) {
          window.App.showToast(t('journal.date_required', 'Please select a date.'), 'error');
          container.querySelector('#journal-date').focus();
          return;
        }

        // Keep legacy punctuation-only tags from changing auto-tag eligibility on unrelated edits.
        const separator = entryId && draft.tags === form.initial.tags ? ',' : /[,\u060C]/;
        const tags = tagsInput ? tagsInput.split(separator).map(t => t.trim()).filter(t => t) : [];

        function isCurrent() {
          return activeForm === form && editingId === entryId && accountId() === owner &&
            container.classList.contains('active') && saveBtn.isConnected &&
            container.querySelector('#save-entry') === saveBtn;
        }

        if (!isCurrent()) return;
        const ownsFocus = keyboardFocus(e, saveBtn);
        (async () => {
          let lostFocusOnDisable = false;
          if (!entryId && window.Plugins) {
            const originalText = saveBtn.textContent;
            saveBtn.textContent = t('braindump.saving', 'Saving...');
            saveBtn.disabled = true;
            lostFocusOnDisable = document.activeElement === document.body;
            try {
              content = await window.Plugins.appendContextToNote(content);
            } catch (err) {
              // Keep the plain content if optional context is unavailable.
            } finally {
              if (saveBtn.isConnected) {
                saveBtn.textContent = originalText;
                saveBtn.disabled = false;
              }
            }
          }

          if (!isCurrent()) return;
          const current = readDraft();
          if (Object.keys(draft).some(key => draft[key] !== current[key])) return;

          const storageBefore = typeof window.MJStorage.writeState === 'function'
            ? window.MJStorage.writeState() : null;
          let savedId = entryId;
          if (entryId) {
              const patch = {};
              if (draft.title !== form.initial.title) patch.title = title;
              if (draft.content !== form.initial.content) patch.content = content;
              if (draft.mood !== form.initial.mood) patch.mood = mood;
              if (draft.tags !== form.initial.tags) patch.tags = tags;
              if (draft.date !== form.initial.date) patch.date = date;
              if (!window.MJStorage.updateItem('mj_journal', entryId, patch)) return;
          } else {
              const newItem = window.MJStorage.addItem('mj_journal', { title, date, content, mood, tags });
              if (!newItem || !newItem.id) return;
              savedId = newItem.id;
          }

          // A refused write is undone in storage. Keep the editor and everything typed
          // in it, so the entry is not thrown away with the failed save.
          const storageAfter = typeof window.MJStorage.writeState === 'function'
            ? window.MJStorage.writeState() : null;
          let writeOk = true;
          if (storageBefore && storageAfter && storageAfter.count > storageBefore.count) {
            writeOk = false;
          } else {
            const pendingWrite = typeof window.MJStorage.pendingWrite === 'function'
              ? window.MJStorage.pendingWrite() : null;
            if (pendingWrite && typeof pendingWrite.then === 'function') writeOk = await pendingWrite;
          }
          if (!writeOk) {
            if (saveBtn.isConnected && !saveBtn.disabled) saveBtn.disabled = false;
            return;
          }
          // The write is confirmed at this point, so the success message is safe.
          window.App.showToast(entryId ? t('journal.entry_updated') : t('journal.entry_saved'), 'success');
          form.saved = true;
          clearPersistedDraft();
          withTransition(() => {
            if (!isCurrent()) return;
            const restore = ownsFocus(lostFocusOnDisable);
            editingId = null;
            render();
            if (restore && document.activeElement === document.body) {
              const rows = Array.from(container.querySelectorAll('.journal-entry'))
                .filter(row => row.dataset.id === String(savedId));
              const edit = rows.length === 1 && rows[0].querySelector('.edit-btn');
              if (edit) {
                edit.focus();
                if (entryId != null) revealFocusedEdit(edit, true);
              }
            }
          });

          // Auto-tagging in background if no tags provided and autoMetadata enabled
          const aiSettings = window.AIProvider ? window.AIProvider.getSettings() : null;
          if (tags.length === 0 && window.AINotes && savedId && aiSettings && aiSettings.autoMetadata === true) {
             window.AINotes.autoTag(content).then(newTags => {
               if (newTags && newTags.length > 0) {
                 if (window.AINotes && typeof window.AINotes.previewMetadata === 'function') {
                   window.AINotes.previewMetadata({
                     collection: 'mj_journal',
                     id: savedId,
                     tags: newTags,
                     onApply: () => {
                       if (document.getElementById('section-journal') && document.getElementById('section-journal').classList.contains('active')) {
                         render();
                       }
                     }
                   });
                 }
               }
             }).catch(err => console.warn('Auto-tagging failed for journal', err));
          }
        })();
      }
      if (e.target.closest('.journal-summarize-btn')) {
        const btn = e.target.closest('.journal-summarize-btn');
        const entryCard = btn.closest('.journal-entry');
        const id = entryCard.dataset.id;
        const entry = window.MJStorage.getItem('mj_journal', id);
        if (entry && window.AINotes) {
          const summaryContainer = entryCard.querySelector('.journal-summary-container');
          const disclosure = entryCard.querySelector('.journal-disclosure');
          const ownsFocus = keyboardFocus(e, btn);
          const owner = accountId();
          const token = generation;
          const isCurrentSummary = () => owner === accountId() && token === generation &&
            container.classList.contains('active') && entryCard.isConnected && container.contains(entryCard) &&
            entryCard.contains(summaryContainer) && entryCard.contains(btn);
          const returnFocus = target => {
            if (!ownsFocus(true) || !isCurrentSummary() || !entryCard.contains(target) ||
                !disclosure || disclosure.getAttribute('aria-expanded') !== 'true' ||
                !target.getClientRects().length) return;
            if (target === summaryContainer) target.tabIndex = -1;
            target.focus();
            if (document.activeElement !== target) return;
            if (target === btn) {
              // The error toast can move Add while the retry button is being restored.
              target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            } else if (target.getBoundingClientRect().height > window.innerHeight) {
              const heading = target.querySelector('strong');
              if (heading) heading.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            } else {
              revealFocusedJournalTarget(target);
            }
          };
          btn.disabled = true;
          btn.innerHTML = `<i data-lucide="loader" class="spin"></i> ${window.escapeHTML(t('journal.summarizing', 'Summarizing...'))}`;
          window.AINotes.summarize(entry.content).then(summary => {
            if (!isCurrentSummary()) return;
            summaryContainer.innerHTML = `<div dir="auto" style="background: rgba(255,255,255,0.5); padding: 1rem; border-radius: var(--radius-md); border-inline-start: 4px solid var(--accent-primary); margin-bottom: 1rem;"><strong>${window.escapeHTML(t('journal.ai_summary', 'AI Summary:'))}</strong><br>${window.escapeHTML(summary)}</div>`;
            summaryContainer.style.display = 'block';
            returnFocus(summaryContainer);
            btn.style.display = 'none';
          }).catch(err => {
            if (!isCurrentSummary()) return;
            window.App.showToast(t('journal.summary_failed', 'Summary failed: {error}', { error: err.message }), 'error');
            btn.disabled = false;
            btn.innerHTML = `<i data-lucide="sparkles"></i> ${window.escapeHTML(t('braindump.summarize', 'Summarize'))}`;
            if (window.lucide) window.lucide.createIcons();
            returnFocus(btn);
          });
        }
      }
      
      if (e.target.closest('.journal-disclosure') ||
          (e.target.closest('.journal-entry-header') && !e.target.closest('button, a, input'))) {
        toggleJournalEntry(e.target.closest('.journal-entry'));
      }
      if (e.target.closest('.share-journal-btn')) {
        e.stopPropagation();
        const id = e.target.closest('.journal-entry').dataset.id;
        const entry = window.MJStorage.getItem('mj_journal', id);
        if (entry && window.Share) {
          window.Share.openCardModal({
            title: entry.title,
            text: entry.content,
            dateValue: entry.date,
            dateOnly: true,
            mood: entry.mood
          });
        }
        return;
      }
      const editBtn = e.target.closest('.edit-btn');
      if (editBtn) {
        e.stopPropagation();
        const id = editBtn.closest('.journal-entry').dataset.id;
        const ownsFocus = keyboardFocus(e, editBtn);
        const pointer = e.detail > 0;
        editingId = id;
        withTransition(() => {
          if (editingId !== id || !editBtn.isConnected) return;
          const focusForm = ownsFocus(false);
          renderForm();
          if (focusForm && activeForm && document.activeElement === document.body) {
            const heading = container.querySelector('h2.section-title');
            if (heading) {
              heading.tabIndex = -1;
              heading.focus();
            }
          } else if (pointer && window.innerWidth <= 768 && editingId === id &&
              activeForm && activeForm.entryId === id && container.classList.contains('active')) {
            const title = container.querySelector('#journal-title');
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
        });
      }
      const deleteBtn = e.target.closest('.delete-btn');
      if (deleteBtn) {
        e.stopPropagation();
        const card = deleteBtn.closest('.journal-entry');
        const id = card.dataset.id;
        const owner = accountId();
        const token = generation;
        window.App.confirmDelete(event => {
          const ownsFocus = event && keyboardFocus(event, deleteBtn);
          window.MJStorage.deleteItem('mj_journal', id);
          withTransition(() => {
            const restore = ownsFocus && token === generation && owner === accountId() && ownsFocus(false);
            const cards = restore ? Array.from(container.querySelectorAll('.journal-entry')) : [];
            const index = cards.indexOf(card);
            const neighbors = index < 0 ? [] : [cards[index + 1], cards[index - 1]]
              .filter(Boolean).map(row => row.dataset.id);
            const started = interaction;
            render();
            if (!restore || index < 0 || token !== generation || owner !== accountId() ||
                started !== interaction || !container.classList.contains('active') ||
                document.activeElement !== document.body) return;
            const remaining = Array.from(container.querySelectorAll('.journal-entry'));
            let target = null;
            for (let i = 0; i < neighbors.length && !target; i++) {
              const row = remaining.find(item => item.dataset.id === neighbors[i]);
              if (row) target = row.querySelector('.journal-disclosure');
            }
            if (!remaining.length) target = container.querySelector('.empty-state-cta[data-empty-action="new-entry"]');
            if (target && target.getClientRects().length &&
                getComputedStyle(target).visibility === 'visible') {
              target.focus();
              revealFocusedJournalTarget(target);
              const historyState = window.history.state;
              if (historyState && historyState.mj === 'layer' && historyState.id === 'modal-confirm') {
                // The browser can restore the previous history entry's scroll after a synchronous render.
                const focusedAt = interaction;
                const afterHistory = () => window.requestAnimationFrame(() => {
                  if (token === generation && owner === accountId() && focusedAt === interaction &&
                      container.classList.contains('active')) revealFocusedJournalTarget(target);
                });
                window.addEventListener('popstate', afterHistory, { once: true });
                window.setTimeout(() => window.removeEventListener('popstate', afterHistory), 1500);
              }
            }
          });
        }, { passKeyboardEvent: true });
      }
    });

    container.addEventListener('keydown', function(e) {
      if (e.target && e.target.classList && e.target.classList.contains('mood-select-btn')) {
        const group = e.target.parentElement;
        let step;
        switch (e.key) {
          case 'ArrowUp': step = -1; break;
          case 'ArrowDown': step = 1; break;
          case 'ArrowLeft':
          case 'ArrowRight':
            step = e.key === 'ArrowRight' ? 1 : -1;
            if (getComputedStyle(group).direction === 'rtl') step = -step;
            break;
          default: return;
        }
        e.preventDefault();
        const options = Array.from(group.querySelectorAll('.mood-select-btn'));
        const index = options.indexOf(e.target);
        selectMood(options[(index + step + options.length) % options.length]);
        return;
      }
    });
  }

  function isCurrentMobileFab(fab) {
    const nav = window.MobileNav;
    return !!(fab && fab.isConnected && fab === document.getElementById('mobile-fab') && !fab.disabled &&
      container && container.classList.contains('active') && nav && nav.isMobile() && nav.getActiveSection() === 'journal');
  }

  function openNewEntryFromFab(event) {
    const fab = event && event.currentTarget;
    if (!fab || !event.isTrusted || event.detail !== 0 || document.activeElement !== fab ||
        !isCurrentMobileFab(fab) || fab.classList.contains('hidden')) return false;
    openNewEntry({ fab });
    return true;
  }

  function newEntryOpener() {
    if (!activeForm || activeForm.entryId !== null) return null;
    const origin = activeForm.newEntryOrigin;
    if (typeof origin === 'string') return origin;
    return origin || window.innerWidth <= 768 ? '#mobile-fab' : '#new-entry-btn';
  }

  function openNewEntry(newEntryOrigin) {
    editingId = null;
    // Render in the original activation so the title can take keyboard focus.
    renderForm(null, newEntryOrigin);
    const title = container.querySelector('#journal-title');
    if (!title || typeof title.focus !== 'function') return;
    const mobile = window.MobileNav && typeof window.MobileNav.isMobile === 'function'
      ? window.MobileNav.isMobile() : window.innerWidth <= 768;
    if (!mobile) {
      title.focus();
      return;
    }
    try {
      title.focus({ preventScroll: true });
    } catch (err) {
      title.focus();
    }
    if (typeof title.getBoundingClientRect !== 'function' || typeof window.scrollBy !== 'function') return;
    const header = document.getElementById('mobile-header');
    const headerBottom = header && typeof header.getBoundingClientRect === 'function'
      ? header.getBoundingClientRect().bottom : 0;
    const viewport = window.visualViewport;
    const viewportTop = viewport ? viewport.offsetTop : 0;
    const visibleTop = Math.max(viewportTop, headerBottom) + 12;
    const visibleBottom = viewportTop + (viewport ? viewport.height : window.innerHeight) - 12;
    const titleBounds = title.getBoundingClientRect();
    if (titleBounds.top < visibleTop || titleBounds.bottom > visibleBottom) {
      window.scrollBy(0, titleBounds.top - visibleTop);
    }
  }

  function revealJournalWritingAreaOnKeyboard(field) {
    if (window.innerWidth > 768) return;
    const singleLine = field.id === 'journal-title' || field.id === 'journal-tags';
    const root = document.documentElement;
    const vv = window.visualViewport;
    const scroller = document.scrollingElement || root;
    const initialScroll = scroller.scrollTop;
    let timer;
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(schedule) : null;
    const expiry = setTimeout(stop, 2000);

    function stop() {
      clearTimeout(timer);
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
    }

    function onScroll() {
      if (scroller.scrollTop !== initialScroll) stop();
    }

    const stillWriting = () => window.innerWidth <= 768 && container.classList.contains('active') &&
      document.activeElement === field && container.contains(field) && field.getClientRects().length &&
      scroller.scrollTop === initialScroll;

    function schedule() {
      clearTimeout(timer);
      if (!stillWriting()) return stop();
      timer = setTimeout(() => {
        if (!stillWriting()) return stop();
        const inset = Math.max(0, parseFloat(root.style.getPropertyValue('--kb-inset')) || 0);
        if (!root.classList.contains('kb-open') && inset <= 120) return;
        const vvh = parseFloat(root.style.getPropertyValue('--vvh'));
        const offset = vv ? Math.max(0, vv.offsetTop || 0) : 0;
        const header = document.getElementById('mobile-header');
        const top = Math.max(offset, header ? header.getBoundingClientRect().bottom : 0) + 8;
        const bottom = Math.min(window.innerHeight - inset,
          vv && vv.height > 0 ? offset + vv.height : window.innerHeight,
          vvh > 0 ? offset + vvh : window.innerHeight) - 8;
        if (bottom <= top) return;
        stop();
        const rect = field.getBoundingClientRect();
        if (singleLine && (rect.height <= 0 || rect.height > bottom - top)) return;
        const minimum = singleLine ? rect.height : Math.min(72, rect.height, bottom - top);
        const available = Math.max(0, Math.min(rect.bottom, bottom) - Math.max(rect.top, top));
        if (available >= minimum) return;
        const delta = rect.top > bottom - minimum ? Math.ceil(rect.top - (bottom - minimum))
          : Math.floor(rect.bottom - (top + minimum));
        if (delta) scroller.scrollTop += delta;
      }, 100);
    }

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

  function renderForm(draft, newEntryOrigin) {
    let entry = editingId ? window.MJStorage.getItem('mj_journal', editingId) : { title: '', content: '', mood: 'okay', date: getLocalDateStr(), tags: [] };
    
    if (!entry) return render();
    const base = editingId === null ? null : JSON.stringify(entry);
    const values = draft ? draft.values : entry;
    const mood = Object.keys(moodIcons).includes(values.mood) ? values.mood : 'okay';
    const safeTitle = window.escapeHTML(entry.title || '');
    let editorDate = values.date || '';
    const calendar = window.Calendar;
    if (editingId !== null && !draft && typeof editorDate === 'string' && editorDate.includes('T') &&
        calendar && typeof calendar.getCalendarDateKey === 'function') {
      editorDate = calendar.getCalendarDateKey(editorDate) || editorDate;
    }
    const safeDate = window.escapeHTML(editorDate);
    const safeContent = window.escapeHTML(entry.content || '');
    const safeTags = window.escapeHTML((entry.tags || []).join(', '));

    const aiSettings = window.AIProvider && typeof window.AIProvider.getSettings === 'function' ? window.AIProvider.getSettings() : null;
    const aiSignedIn = Boolean(window.Auth && typeof window.Auth.getUser === 'function' && window.Auth.getUser());
    const aiHasKey = Boolean(aiSettings && aiSettings.mode === 'byok' && aiSettings.apiKey);
    const aiIsLocal = !aiHasKey && (!aiSignedIn || (aiSettings && (aiSettings.allowRemote === false || aiSettings.mode === 'local')));
    const aiBadgeKey = aiIsLocal ? 'ai.local_fixes_badge' : 'braindump.ai_assistant';
    const aiBadgeFallback = aiIsLocal ? 'Local fixes, no AI connected' : 'AI Assistant:';

    let html = `
      <div class="section-header">
        <h2 class="section-title" data-i18n="${editingId ? 'journal.edit_entry' : 'journal.new_entry'}">${editingId ? t('journal.edit_entry') : t('journal.new_entry')}</h2>
      </div>
      <div class="card" style="padding: 1.5rem; margin-bottom: 2rem;">
        <div style="display: grid; gap: 1rem;">
          <div class="journal-form-row">
            <input type="text" id="journal-title" class="input" dir="auto" data-i18n-placeholder="journal.entry_title_placeholder" data-i18n-aria-label="journal.entry_title_placeholder" placeholder="${t('journal.entry_title_placeholder')}" aria-label="${window.escapeHTML(t('journal.entry_title_placeholder', 'Title'))}" value="${safeTitle}">
            <input type="date" id="journal-date" class="input" data-i18n-aria-label="journal.entry_date_aria" aria-label="${window.escapeHTML(t('journal.entry_date_aria', 'Journal entry date'))}" value="${safeDate}">
          </div>
          
          <textarea id="journal-content" class="textarea" dir="auto" data-i18n-placeholder="journal.content_placeholder" data-i18n-aria-label="journal.content_placeholder" placeholder="${t('journal.content_placeholder')}" aria-label="${window.escapeHTML(t('journal.content_placeholder', 'Write your thoughts...'))}" style="min-height: 200px;">${safeContent}</textarea>

          <div>
            <label data-i18n="journal.feeling_label" style="display: block; margin-bottom: 0.5rem; color: var(--text-secondary);">${t('journal.feeling_label')}</label>
            <div style="display: flex; gap: 0.75rem; flex-wrap: wrap;" role="radiogroup" data-i18n-aria-label="journal.feeling_label" aria-label="${window.escapeHTML(t('journal.feeling_label', 'How are you feeling?'))}">
              ${Object.keys(moodIcons).map(m => `
                <button type="button" class="mood-select-btn ${mood === m ? 'selected' : ''}" data-mood="${window.escapeHTML(m)}" role="radio" tabindex="${mood === m ? 0 : -1}" aria-checked="${mood === m}" data-i18n-aria-label="journal.mood_${window.escapeHTML(m)}" aria-label="${window.escapeHTML(t('journal.mood_' + m, m))}" style="background: none; border: none; cursor: pointer; transition: transform 0.2s; color: ${moodColors[m] || 'inherit'}; ${mood === m ? 'transform: scale(1.2);' : ''}">
                  <i data-lucide="${moodIcons[m]}" style="width: 32px; height: 32px;"></i>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="ai-assistant-toolbar" id="journal-ai-toolbar" style="margin-top: 0.5rem;">
            <span class="ai-toolbar-label"><i data-lucide="sparkles"></i> <span data-i18n="${aiBadgeKey}">${window.escapeHTML(t(aiBadgeKey, aiBadgeFallback))}</span></span>
            <button type="button" class="ai-toolbar-btn" data-ai-action="grammar" data-target="journal" data-i18n-title="braindump.fix_grammar" title="${window.escapeHTML(t('braindump.fix_grammar', 'Fix Grammar'))}">
              <i data-lucide="check-check"></i> <span data-i18n="braindump.fix_grammar">${t('braindump.fix_grammar', 'Fix Grammar')}</span>
            </button>
            <button type="button" class="ai-toolbar-btn" data-ai-action="refine" data-target="journal" data-i18n-title="braindump.refine_voice" title="${window.escapeHTML(t('braindump.refine_voice', 'Refine Voice'))}">
              <i data-lucide="sparkles"></i> <span data-i18n="braindump.refine_voice">${t('braindump.refine_voice', 'Refine Voice')}</span>
            </button>
            <button type="button" class="ai-toolbar-btn" data-ai-action="summarize" data-target="journal" data-i18n-title="braindump.summarize" title="${window.escapeHTML(t('braindump.summarize', 'Summarize'))}">
              <i data-lucide="file-text"></i> <span data-i18n="braindump.summarize">${t('braindump.summarize', 'Summarize')}</span>
            </button>
            <button type="button" class="ai-toolbar-btn" data-ai-action="tasks" data-target="journal" data-i18n-title="braindump.extract_tasks" title="${window.escapeHTML(t('braindump.extract_tasks', 'Extract Tasks'))}">
              <i data-lucide="list-todo"></i> <span data-i18n="braindump.extract_tasks">${t('braindump.extract_tasks', 'Extract Tasks')}</span>
            </button>
          </div>

          <input type="text" id="journal-tags" class="input" dir="auto" data-i18n-placeholder="journal.tags_placeholder" data-i18n-aria-label="journal.tags_placeholder" placeholder="${t('journal.tags_placeholder')}" aria-label="${window.escapeHTML(t('journal.tags_placeholder', 'Tags (comma separated)'))}" value="${safeTags}">

          <div style="display: flex; gap: 1rem; justify-content: flex-end; margin-top: 1rem;">
            <button id="cancel-entry" class="btn btn-secondary" data-i18n="common.cancel">${t('common.cancel')}</button>
            <button id="save-entry" class="btn btn-primary" data-i18n="journal.save_entry">${t('journal.save_entry')}</button>
          </div>
        </div>
      </div>
    `;
    container.innerHTML = html;

    // Defense-in-depth: assign DOM properties directly to ensure values are exact
    const titleInput = container.querySelector('#journal-title');
    if (titleInput) {
      titleInput.value = values.title || '';
      titleInput.addEventListener('focus', () => {
        // Capture the scroll origin after New Entry's synchronous first reveal.
        Promise.resolve().then(() => {
          if (document.activeElement === titleInput && container.contains(titleInput) &&
              container.classList.contains('active')) revealJournalWritingAreaOnKeyboard(titleInput);
        });
      });
    }
    const dateInput = container.querySelector('#journal-date');
    if (dateInput) {
      dateInput.value = editorDate;
      dateInput.required = editingId === null || !!(draft ? draft.initial.date : dateInput.value);
    }
    const contentInput = container.querySelector('#journal-content');
    if (contentInput) {
      contentInput.value = values.content || '';
      contentInput.addEventListener('focus', () => revealJournalWritingAreaOnKeyboard(contentInput));
    }
    const tagsInput = container.querySelector('#journal-tags');
    if (tagsInput) {
      tagsInput.value = draft ? values.tags : (entry.tags || []).join(', ');
      tagsInput.addEventListener('focus', () => {
        const root = document.documentElement;
        const inset = parseFloat(root.style.getPropertyValue('--kb-inset')) || 0;
        if (!root.classList.contains('kb-open') && inset <= 120) revealJournalWritingAreaOnKeyboard(tagsInput);
      });
    }

    activeForm = {
      button: container.querySelector('#save-entry'), entryId: editingId, saved: false,
      owner: accountId(), base, initial: draft ? draft.initial : readDraft(),
      newEntryOrigin: editingId === null ? newEntryOrigin || null : null
    };

    if (window.lucide) window.lucide.createIcons();
  }

  function formatContent(raw) {
    if (!raw) return '';
    let str = raw.replace(/\\n/g, '\n');
    const div = document.createElement('div');
    div.textContent = str;
    let safe = div.innerHTML;
    safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    return safe;
  }

  function orderEntries(entries) {
    const calendar = window.Calendar;
    const hasDayKey = calendar && typeof calendar.getCalendarDateKey === 'function';
    const days = hasDayKey ? new Map(entries.map(entry => [entry, calendar.getCalendarDateKey(entry.date)])) : null;
    return entries.slice().sort((a, b) => {
      const dayA = days && days.get(a);
      const dayB = days && days.get(b);
      if (dayA && dayB && dayA !== dayB) return dayA < dayB ? 1 : -1;
      return new Date(b.date) - new Date(a.date);
    });
  }

  let listMarkup;
  let listObserver;
  function invalidateList() {
    listMarkup = null;
    listObserver.disconnect();
  }

  let restoredDraftChecked = false;

  function render() {
    if (!activeForm && !pendingDraft && !restoredDraftChecked && container && container.classList && container.classList.contains('active')) {
      restoredDraftChecked = true;
      const draft = loadPersistedDraft();
      if (draft) {
        editingId = draft.entryId;
        renderForm(draft);
        return;
      }
    }
    activeForm = null;
    const entries = orderEntries(window.MJStorage.getData('mj_journal'));

    let html = `
      <div class="section-header">
        <h2 class="section-title">${t('journal.title')}</h2>
        <div style="display: flex; gap: 0.5rem; align-items: center;">
          ${entries.length > 0 ? `
          <button id="export-journal-csv-btn" class="btn btn-secondary btn-sm" title="${window.escapeHTML(t('journal.export_csv', 'Export CSV'))}" style="display: inline-flex; align-items: center; gap: 0.4rem;">
            <i data-lucide="download" style="width: 14px; height: 14px;"></i>
            <span>${t('journal.export_csv')}</span>
          </button>
          ` : ''}
          <button id="new-entry-btn" class="btn btn-primary">${t('journal.new_entry')}</button>
        </div>
      </div>

      <div class="journal-list" style="display: flex; flex-direction: column; gap: 1rem;">
        ${entries.length === 0 ? `
          <div class="empty-state empty-state-block">
            <i data-lucide="book-open" class="empty-state-icon" aria-hidden="true"></i>
            <h3 class="empty-state-title">${window.escapeHTML(t('journal.empty_title', 'No journal entries yet'))}</h3>
            <p class="empty-state-subtitle">${window.escapeHTML(t('journal.empty_subtitle', 'Take a quiet moment to reflect on your day and log your mood.'))}</p>
            <button type="button" class="btn btn-primary empty-state-cta" data-empty-action="new-entry">${window.escapeHTML(t('journal.new_entry', 'New Entry'))}</button>
          </div>
        ` : entries.map(e => {
          const detailsId = 'journal-details-' + window.escapeHTML(e.id);
          const rawClean = (e.content || '').replace(/\\n/g, '\n');
          const previewLimit = 150;
          const beforeLimit = rawClean.charCodeAt(previewLimit - 1);
          const afterLimit = rawClean.charCodeAt(previewLimit);
          const cutoff = beforeLimit >= 0xD800 && beforeLimit <= 0xDBFF &&
            afterLimit >= 0xDC00 && afterLimit <= 0xDFFF ? previewLimit - 1 : previewLimit;
          const previewText = rawClean.length > previewLimit ? rawClean.substring(0, cutoff) + '...' : rawClean;
          const formattedPreview = formatContent(previewText);
          const formattedFull = formatContent(e.content);
          const dateObj = e.date == null ? null : new Date(e.date);
          const dateFmtOpts = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
          if (typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)) {
            dateFmtOpts.timeZone = 'UTC';
          }
          const dateStr = dateObj === null ? '' : isNaN(dateObj)
            ? e.date
            : ((window.I18n && typeof window.I18n.formatDate === 'function')
                ? window.I18n.formatDate(dateObj, dateFmtOpts)
                : dateObj.toLocaleDateString(undefined, dateFmtOpts));
          
          const entryTitle = (e.title || '').trim();
          const entryAriaLabel = window.escapeHTML(entryTitle || t('journal.title', 'Journal'));
          const exportMdLabel = t('braindump.export_md', 'Export .md');
          const shareCardLabel = t('braindump.share_card', 'Share as card');
          const editLabel = t('journal.edit_entry', 'Edit Entry');
          const deleteLabel = t('common.delete', 'Delete');
          const cardActionLabel = action => window.escapeHTML(entryTitle
            ? t('journal.card_action_label', '{action}: {title}', { action, title: entryTitle })
            : action);
          return `
          <div class="journal-entry card" data-id="${window.escapeHTML(e.id)}" style="padding: 1.5rem; overflow: hidden; view-transition-name: journal-${window.escapeHTML(e.id)};">
            <div class="journal-entry-header" style="display: flex; justify-content: space-between; align-items: flex-start; cursor: pointer;">
              <div class="journal-entry-heading" style="flex: 1;">
                <div style="color: var(--text-secondary); font-size: 0.9rem; margin-bottom: 0.5rem;">${window.escapeHTML(dateStr)}</div>
                <h3 style="margin: 0 0 0.5rem 0;" dir="auto">
                  <button type="button" class="journal-disclosure" aria-label="${entryAriaLabel}" aria-expanded="false" aria-controls="${detailsId}" dir="auto">
                    <i data-lucide="${moodIcons[e.mood] || 'meh'}" style="color: ${moodColors[e.mood] || 'inherit'}; width: 24px; height: 24px; flex-shrink: 0;"></i>
                    ${window.escapeHTML(e.title)}
                  </button>
                </h3>
                <div style="display: flex; gap: 0.5rem; margin-bottom: 1rem; flex-wrap: wrap;">
                  ${sampleBadgeHtml(e)}
                  ${(e.tags || []).map(tag => `<span class="tag journal-entry-tag" style="background: var(--bg-tertiary); padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem;" dir="auto">#${window.escapeHTML(tag)}</span>`).join('')}
                </div>
              </div>
              <div style="display: flex; gap: 0.5rem; margin-inline-start: 1rem;">
                <button class="btn-icon export-journal-md-btn" title="${window.escapeHTML(exportMdLabel)}" aria-label="${cardActionLabel(exportMdLabel)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="file-down"></i></button>
                <button class="btn-icon share-journal-btn" title="${window.escapeHTML(shareCardLabel)}" aria-label="${cardActionLabel(shareCardLabel)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="share-2"></i></button>
                <button class="btn-icon edit-btn" title="${window.escapeHTML(editLabel)}" aria-label="${cardActionLabel(editLabel)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="edit-2"></i></button>
                <button class="btn-icon delete-btn" title="${window.escapeHTML(deleteLabel)}" aria-label="${cardActionLabel(deleteLabel)}" style="background:none;border:none;cursor:pointer;"><i data-lucide="trash-2"></i></button>
              </div>
            </div>
            
            <div class="content-preview" dir="auto" style="color: var(--text-secondary); white-space: pre-wrap; overflow-wrap: break-word; line-height: 1.6;">${formattedPreview}</div>
            <div class="content-full" id="${detailsId}" dir="auto" style="display: none; margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--border);">
              <div class="journal-summary-container" style="display: none;"></div>
              <div class="journal-body-text" style="white-space: pre-wrap; overflow-wrap: break-word; line-height: 1.6; margin-bottom: 1.5rem;">${formattedFull}</div>
              <div class="journal-expanded-actions" style="display: flex; gap: 0.5rem; margin-bottom: 1.5rem; flex-wrap: wrap;">
                <button class="btn btn-secondary btn-sm journal-summarize-btn"><i data-lucide="sparkles"></i> ${t('braindump.summarize', 'Summarize')}</button>
                <button class="btn btn-secondary btn-sm share-journal-btn"><i data-lucide="share-2"></i> ${t('braindump.share_card', 'Share as card')}</button>
                <button class="btn btn-secondary btn-sm export-journal-md-btn"><i data-lucide="file-down"></i> ${t('braindump.export_md', 'Export .md')}</button>
              </div>
              <div class="journal-related-container" style="padding-top: 1rem; border-top: 1px solid rgba(0,0,0,0.05);"></div>
            </div>
          </div>
          `;
        }).join('')}
      </div>
    `;

    // Reuse only an untouched list with identical content and localized labels.
    if (listObserver && listMarkup === html && !listObserver.takeRecords().length) return;
    if (listObserver) invalidateList();
    container.innerHTML = html;
    if (window.lucide) {
      if (window.App && window.App.renderListIcons) window.App.renderListIcons(container);
      else window.lucide.createIcons({ root: container });
      // These icons are static until the list is rebuilt. Later global scans
      // must not replace thousands of already rendered SVGs in a hidden list.
      container.querySelectorAll('.journal-list svg[data-lucide]').forEach(icon => icon.removeAttribute('data-lucide'));
    }
    if (entries.length >= 100 && typeof MutationObserver === 'function') {
      listMarkup = html;
      if (!listObserver) listObserver = new MutationObserver(invalidateList);
      listObserver.observe(container, { childList: true });
      listObserver.observe(container.querySelector('.journal-list'), {
        childList: true, subtree: true, attributes: true, characterData: true
      });
    }
  }

  function revealEntry(id, restoreAfterHistory) {
    if (!container || !container.classList.contains('active') || activeForm || id == null) return;
    const card = Array.from(container.querySelectorAll('.journal-entry[data-id]'))
      .find(entry => entry.dataset.id === String(id));
    const disclosure = card && card.querySelector('.journal-disclosure');
    if (!disclosure) return;
    try {
      disclosure.focus({ preventScroll: true });
    } catch (err) {
      disclosure.focus();
    }
    revealFocusedJournalTarget(disclosure);
    if (!restoreAfterHistory || document.activeElement !== disclosure) return;

    // Same-section Search closes through Back, which may restore the old list scroll.
    const token = generation;
    let cancelled = false;
    const inputEvents = ['pointerdown', 'touchmove', 'wheel', 'keydown'];
    function cleanup() {
      window.removeEventListener('popstate', afterHistory);
      inputEvents.forEach(type => document.removeEventListener(type, cancel, true));
    }
    function cancel() {
      cancelled = true;
      cleanup();
    }
    function afterHistory() {
      window.removeEventListener('popstate', afterHistory);
      window.requestAnimationFrame(() => {
        if (!cancelled && generation === token && container.classList.contains('active') &&
            container.contains(disclosure)) revealFocusedJournalTarget(disclosure);
        cancel();
      });
    }
    window.addEventListener('popstate', afterHistory);
    inputEvents.forEach(type => document.addEventListener(type, cancel, true));
    window.setTimeout(cancel, 1500);
  }

  return { init, render, orderEntries, leaveSection, enterSection, discardDraft, captureWritingReview, openNewEntryFromFab, newEntryOpener, revealEntry };
})();

