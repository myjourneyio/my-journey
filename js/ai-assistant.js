/**
 * AI Writing Assistant — My Journey
 * Features:
 * 1. Correct Grammar: Fixes spelling, punctuation, capitalization while strictly preserving the author's words, phrasing, and style.
 * 2. Refine Voice: Polishes brain dumps into articulate prose while strictly preserving the author's authentic voice, emotional tone, colloquialisms, and rhythm.
 * 3. Summarize Notes: Produces 1-2 sentence core idea + bulleted key takeaways.
 * 4. Actionable Tasks: Extracts actionable to-dos with priorities, allows interactive editing, and creates them in mj_tasks with 1 click.
 */
window.AIAssistant = (function() {
  let activePreview = null;
  let latestWritingRequest = null;
  let extractedTasks = [];
  let activeTaskSource = null;
  let latestTaskRequest = null;
  let organizedItems = [];
  let activeOrganizeSource = null;
  let latestOrganizeRequest = null;

  function init() {
    setupActionListeners();
    setupPreviewModalListeners();
    setupTasksModalListeners();
    setupOrganizeModalListeners();
    // A report that could not be sent is retried when the app next opens.
    if (typeof window !== 'undefined' && window.SupabaseClient) {
      flushAiReportQueue().catch(() => {});
    }
  }

  function countWords(str) {
    if (!str) return 0;
    return str.trim().split(/\s+/).filter(Boolean).length;
  }

  function writingStatusText(key, fallback, params) {
    const i18n = window.I18n;
    const label = i18n && typeof i18n.t === 'function' ? i18n.t(key, params) : '';
    return label && label !== key ? label : fallback;
  }

  function reviewCounts(text) {
    const i18n = window.I18n;
    const count = value => i18n && typeof i18n.formatNumber === 'function'
      ? i18n.formatNumber(value) || String(value) : String(value);
    const words = count(countWords(text));
    const chars = count(text.length);
    const key = 'ai.writing_counts';
    const label = i18n && typeof i18n.t === 'function' ? i18n.t(key, { words, chars }) : '';
    return label && label !== key ? label : `Words: ${words}, chars: ${chars}`;
  }

  /**
   * Discovers the current active text editing context.
   * Priority:
   * 1. View Braindump modal if currently open.
   * 2. Journal content textarea if Journal section is active and visible.
   * 3. Brain Dump quick-add Quill instance if open.
   */
  function getTargetContext(explicitTarget) {
    // 1. Check if Note View Modal is active
    const viewBraindumpModal = document.getElementById('modal-view-braindump');
    if (viewBraindumpModal && viewBraindumpModal.classList.contains('active') && window.modalQuillInstance) {
      const q = window.modalQuillInstance;
      const sel = q.getSelection();
      const hasSel = sel && sel.length > 0;
      const text = hasSel ? q.getText(sel.index, sel.length) : q.getText();
      return {
        target: 'modal-quill',
        instance: q,
        selection: hasSel ? { index: sel.index, length: sel.length } : null,
        text: (text || '').trim(),
        title: (document.getElementById('view-braindump-title') ? document.getElementById('view-braindump-title').value : '').trim()
      };
    }

    // 2. Check if Journal section is active or explicitTarget is journal
    const journalSec = document.getElementById('section-journal');
    const journalTextarea = document.getElementById('journal-content');
    if (explicitTarget === 'journal' || (journalSec && journalSec.classList.contains('active') && journalTextarea)) {
      if (journalTextarea) {
        const hasSel = journalTextarea.selectionStart !== journalTextarea.selectionEnd;
        const text = hasSel
          ? journalTextarea.value.substring(journalTextarea.selectionStart, journalTextarea.selectionEnd)
          : journalTextarea.value;
        return {
          target: 'journal',
          instance: journalTextarea,
          selection: hasSel ? { start: journalTextarea.selectionStart, end: journalTextarea.selectionEnd } : null,
          text: (text || '').trim(),
          title: (document.getElementById('journal-title') ? document.getElementById('journal-title').value : '').trim()
        };
      }
    }

    // 3. Check if Brain Dump quick-add form is active
    if (window.BrainDump && typeof window.BrainDump.getQuillInstance === 'function') {
      const q = window.BrainDump.getQuillInstance();
      if (q) {
        const sel = q.getSelection();
        const hasSel = sel && sel.length > 0;
        const text = hasSel ? q.getText(sel.index, sel.length) : q.getText();
        return {
          target: 'quick-quill',
          instance: q,
          selection: hasSel ? { index: sel.index, length: sel.length } : null,
          text: (text || '').trim(),
          title: (document.getElementById('thought-title') ? document.getElementById('thought-title').value : '').trim()
        };
      }
    }

    return {
      target: 'unknown',
      instance: null,
      selection: null,
      text: '',
      title: ''
    };
  }

  function startWritingRequest() {
    const request = {};
    latestWritingRequest = request;
    return () => latestWritingRequest === request;
  }

  function requestDirectWritingReview(request, options) {
    const isLatest = startWritingRequest();
    request().then(refinedText => {
      if (isLatest()) showPreviewModal({ ...options, refinedText });
    }).catch(err => {
      if (isLatest()) handleAIError(err);
    });
  }

  function startTaskRequest() {
    // Both extraction entry points write to the same task review.
    const request = {};
    latestTaskRequest = request;
    return () => latestTaskRequest === request;
  }

  function startOrganizeRequest() {
    // The toolbar and direct call both write to the Organize review.
    const request = {};
    latestOrganizeRequest = request;
    return () => latestOrganizeRequest === request;
  }

  function handleAIError(err, logError = false) {
    if (err && (err.cancelled || err.fallbackAttempted || err.byokFailed || err.rateLimited || err.idempotentReplay || err.requiresAuth)) {
      return;
    }
    if (logError) {
      console.error('AIAssistant error:', err);
    }
    if (window.App && typeof window.App.showToast === 'function') {
      window.App.showToast((err && err.message) || 'AI request failed.', 'error');
    }
  }

  /**
   * Executes one of the four AI writing assistant actions.
   */
  async function runAction(action, explicitTarget) {
    if (!window.AIProvider) {
      window.App.showToast('AI Provider is not loaded.', 'error');
      return;
    }

    const ctx = getTargetContext(explicitTarget);
    if (!ctx.text || !ctx.text.trim()) {
      window.App.showToast(writingStatusText('ai.writing_no_source', 'Please type or highlight some text first.'), 'warning');
      return;
    }

    const quick = ctx.target === 'quick-quill';
    const reviewEditor = ctx.target === 'journal' ? window.Journal : window.BrainDump;
    const captureMethod = quick ? 'captureQuickWritingReview' : 'captureWritingReview';
    const guardedTasks = action === 'tasks' && (ctx.target === 'journal' || ctx.target === 'modal-quill' || quick);
    const guardedOrganize = action === 'organize_dump' && ctx.target === 'modal-quill';
    const writingAction = ['grammar', 'refine', 'summarize', 'expand'].includes(action);
    const writingReview = (ctx.target === 'journal' || ctx.target === 'modal-quill' || quick) && writingAction;
    if (writingReview || guardedTasks || guardedOrganize) {
      const isCurrent = reviewEditor && typeof reviewEditor[captureMethod] === 'function'
        ? reviewEditor[captureMethod](ctx.instance) : null;
      if (!isCurrent) return;
      if (guardedTasks) ctx.isCurrentTaskReview = isCurrent;
      else if (guardedOrganize) ctx.isCurrentOrganizeReview = isCurrent;
      else ctx.isCurrentWritingReview = isCurrent;
    }

    if (writingAction) ctx.isLatestWritingRequest = startWritingRequest();
    const isLatestTaskRequest = action === 'tasks' ? startTaskRequest() : null;
    const isLatestOrganizeRequest = action === 'organize_dump' ? startOrganizeRequest() : null;
    const dismissProcessing = window.App.showToast(writingStatusText('ai.writing_processing', 'AI Writing Assistant is processing...'), 'info');
    const awaitResult = async (request) => {
      try {
        return await request();
      } finally {
        if (typeof dismissProcessing === 'function') dismissProcessing();
      }
    };

    try {
      if (action === 'grammar') {
        const refined = await awaitResult(() => window.AIProvider.correctGrammar(ctx.text));
        showPreviewModal({
          action: 'grammar',
          title: 'Grammar & Spelling Correction',
          subtitleKey: 'ai.writing_review_grammar',
          subtitle: 'Spelling, punctuation, and capitalization corrected while strictly preserving your exact phrasing.',
          originalText: ctx.text,
          refinedText: refined,
          context: ctx,
          allowAppend: false
        });
      } else if (action === 'refine') {
        const refined = await awaitResult(() => window.AIProvider.refineVoice(ctx.text));
        showPreviewModal({
          action: 'refine',
          title: 'Voice-Preserved Refinement',
          subtitleKey: 'ai.writing_review_refine',
          subtitle: 'Polished into articulate prose while strictly preserving your authentic voice, tone, and rhythm.',
          originalText: ctx.text,
          refinedText: refined,
          context: ctx,
          allowAppend: false
        });
      } else if (action === 'summarize') {
        const summary = await awaitResult(() => window.AIProvider.summarize(ctx.text));
        showPreviewModal({
          action: 'summarize',
          title: 'Summary & Key Takeaways',
          subtitleKey: 'ai.writing_review_summarize',
          subtitle: 'Core idea and bulleted key takeaways extracted from your note.',
          originalText: ctx.text,
          refinedText: summary,
          context: ctx,
          allowAppend: true
        });
      } else if (action === 'expand') {
        const expanded = await awaitResult(() => window.AIProvider.expand(ctx.text));
        showPreviewModal({
          action: 'expand',
          title: 'Elaborate & Expand Idea',
          subtitleKey: 'ai.writing_review_expand',
          subtitle: 'Expands your core thought with practical considerations while preserving your personal voice.',
          originalText: ctx.text,
          refinedText: expanded,
          context: ctx,
          allowAppend: true
        });
      } else if (action === 'tasks') {
        const rawResult = await awaitResult(() => window.AIProvider.extractTasks(ctx.text));
        if (!isLatestTaskRequest() || (ctx.isCurrentTaskReview && !ctx.isCurrentTaskReview())) return;
        showTasksModal(readExtractedTasks(rawResult, ctx.text, true), ctx);
      } else if (action === 'organize_dump') {
        const rawResult = await awaitResult(() => window.AIProvider.organizeBrainDump(ctx.text));
        if (!isLatestOrganizeRequest() || (ctx.isCurrentOrganizeReview && !ctx.isCurrentOrganizeReview())) return;
        showOrganizeModal(readOrganizeResponse(rawResult, ctx.text), ctx);
      }
    } catch (err) {
      if ((isLatestTaskRequest && !isLatestTaskRequest()) ||
          (isLatestOrganizeRequest && !isLatestOrganizeRequest()) ||
          (ctx.isLatestWritingRequest && !ctx.isLatestWritingRequest()) ||
          (ctx.isCurrentWritingReview && !ctx.isCurrentWritingReview()) ||
          (ctx.isCurrentTaskReview && !ctx.isCurrentTaskReview()) ||
          (ctx.isCurrentOrganizeReview && !ctx.isCurrentOrganizeReview())) return;
      handleAIError(err, true);
    }
  }

  /**
   * Opens the shared review dialog. Existing text is not changed here.
   * Returns false when there is nothing to apply.
   */
  function reviewTextChange(opts) {
    const before = opts && opts.before != null ? String(opts.before) : '';
    const after = opts && opts.after != null ? String(opts.after) : '';
    if (before === after) {
      if (window.App && window.App.showToast) {
        window.App.showToast(writingStatusText('ai.writing_no_changes', 'No changes to review.'), 'info');
      }
      return false;
    }
    showPreviewModal({
      action: 'review',
      goalPlanConfirmation: Boolean(opts && opts.goalPlanConfirmation),
      subtitle: opts && opts.subtitle,
      originalText: before,
      refinedText: after,
      context: {
        onApply: (finalText) => {
          if (opts && typeof opts.onApply === 'function') return opts.onApply(finalText);
        }
      },
      allowAppend: false
    });
    return true;
  }

  /**
   * Displays the Comparison/Diff Preview Modal.
   */
  function showPreviewModal(opts) {
    const ctx = opts.context;
    if (ctx && ((ctx.isLatestWritingRequest && !ctx.isLatestWritingRequest()) ||
                (ctx.isCurrentWritingReview && !ctx.isCurrentWritingReview()))) return;
    const before = opts.originalText == null ? '' : String(opts.originalText);
    const after = opts.refinedText == null ? '' : String(opts.refinedText);
    if (before === after) {
      if (window.App && window.App.showToast) {
        window.App.showToast(writingStatusText('ai.writing_no_changes', 'No changes to review.'), 'info');
      }
      return;
    }

    const modal = document.getElementById('modal-ai-writing-preview');
    if (!modal) return;
    if (opts.goalPlanConfirmation) modal.classList.add('is-goal-plan-confirmation');
    else modal.classList.remove('is-goal-plan-confirmation');
    activePreview = opts;

    const titleEl = document.getElementById('ai-preview-title');
    const subEl = document.getElementById('ai-preview-subtitle');
    const origBox = document.getElementById('ai-preview-original');
    const origCount = document.getElementById('ai-preview-original-count');
    const refBox = document.getElementById('ai-preview-refined');
    const refCount = document.getElementById('ai-preview-refined-count');
    const btnAppend = document.getElementById('btn-ai-preview-append');

  const btnApply = document.getElementById('btn-ai-preview-apply');

    const aiSettings = (typeof window !== 'undefined' && window.AIProvider && typeof window.AIProvider.getSettings === 'function')
      ? window.AIProvider.getSettings() : null;
    const hasSignedInUser = Boolean(typeof window !== 'undefined' && window.Auth && typeof window.Auth.getUser === 'function' && window.Auth.getUser());
    const hasByokKey = Boolean(aiSettings && aiSettings.mode === 'byok' && aiSettings.apiKey);
    const isLocalFallback = opts.localFallback === true || (!hasByokKey && (!hasSignedInUser || (aiSettings && (aiSettings.allowRemote === false || aiSettings.mode === 'local'))));

    if (titleEl) {
      titleEl.textContent = isLocalFallback && !opts.goalPlanConfirmation
        ? writingStatusText('ai.writing_preview_title_local', 'Review local text fixes')
        : writingStatusText('ai.writing_preview_title', 'Review AI changes');
    }
    if (subEl) {
      if (isLocalFallback && !opts.goalPlanConfirmation && (opts.action === 'grammar' || opts.action === 'refine')) {
        subEl.setAttribute('data-i18n', 'ai.writing_preview_local_subtitle');
        subEl.textContent = writingStatusText('ai.writing_preview_local_subtitle', 'Local basic fixes only (no AI provider connected). Connect an AI provider in Settings for full AI editing.');
      } else {
        const subtitleKey = opts.subtitleKey || (opts.subtitle ? '' : 'ai.writing_preview_subtitle');
        const fallback = opts.subtitle || 'Compare before and after. Nothing changes until you choose Apply.';
        // Opening the modal translates its data-i18n nodes again. Keep caller text out of that pass.
        if (subtitleKey) subEl.setAttribute('data-i18n', subtitleKey);
        else subEl.removeAttribute('data-i18n');
        subEl.textContent = subtitleKey ? writingStatusText(subtitleKey, fallback) : fallback;
      }
    }
    if (origBox) origBox.textContent = before;
    if (origCount) origCount.textContent = reviewCounts(before);

    if (refBox) {
      refBox.value = after;
      updateRefinedCount();
    }

    if (btnAppend) {
      btnAppend.style.display = opts.allowAppend ? 'inline-flex' : 'none';
    }

    if (btnApply) {
      const label = btnApply.querySelector('span');
      if (label) label.textContent = 'Apply';
    }

    if (window.App && window.App.openModal) {
      window.App.openModal('modal-ai-writing-preview');
    }
    if (window.lucide) window.lucide.createIcons();
  }

  function updateRefinedCount() {
    const refBox = document.getElementById('ai-preview-refined');
    const refCount = document.getElementById('ai-preview-refined-count');
    if (refBox && refCount) {
      const val = refBox.value;
      refCount.textContent = reviewCounts(val);
    }
  }

  /**
   * Applies the preview changes to the editor.
   */
  function applyPreview(mode) {
    const modal = document.getElementById('modal-ai-writing-preview');
    if (!modal || !modal.classList.contains('active')) return;
    if (!activePreview || !activePreview.context) return;
    const ctx = activePreview.context;
    if (ctx.isCurrentWritingReview && !ctx.isCurrentWritingReview()) {
      activePreview = null;
      window.App.closeModal('modal-ai-writing-preview');
      const note = ctx.target === 'modal-quill' || ctx.target === 'quick-quill';
      const key = note ? 'braindump.review_source_changed' : 'journal.review_source_changed';
      const fallback = note ? 'This edit no longer matches the note. No text was changed.' : 'This edit no longer matches the draft. No text was changed.';
      const label = window.I18n && typeof window.I18n.t === 'function' ? window.I18n.t(key) : '';
      window.App.showToast(label && label !== key ? label : fallback, 'warning');
      return;
    }
    const refBox = document.getElementById('ai-preview-refined');
    const newText = refBox ? refBox.value.trim() : '';

    if (!newText) {
      window.App.showToast(writingStatusText('ai.writing_empty_text', 'Content is empty.'), 'warning');
      return;
    }

    if (mode === 'append') {
      const appendStr = `\n\n---\nSummary:\n${newText}\n`;
      if (ctx.target === 'modal-quill' && ctx.instance) {
        const q = ctx.instance;
        const len = q.getLength();
        q.insertText(Math.max(0, len - 1), appendStr);
      } else if (ctx.target === 'quick-quill') {
        const q = ctx.instance;
        if (q) {
          const len = q.getLength();
          q.insertText(Math.max(0, len - 1), appendStr);
        }
      } else if (ctx.target === 'journal') {
        const ta = ctx.instance;
        if (ta) ta.value = (ta.value ? ta.value + '\n\n' : '') + `Summary:\n${newText}`;
      }
    } else {
      // Replace mode
      if (ctx.target === 'modal-quill' && ctx.instance) {
        const q = ctx.instance;
        if (ctx.selection && ctx.selection.length > 0) {
          q.deleteText(ctx.selection.index, ctx.selection.length);
          q.insertText(ctx.selection.index, newText);
        } else {
          q.setText(newText + '\n');
        }
      } else if (ctx.target === 'quick-quill') {
        const q = ctx.instance;
        if (q) {
          if (ctx.selection && ctx.selection.length > 0) {
            q.deleteText(ctx.selection.index, ctx.selection.length);
            q.insertText(ctx.selection.index, newText);
          } else {
            q.setText(newText + '\n');
          }
        }
      } else if (ctx.target === 'journal') {
        const ta = ctx.instance;
        if (ta) {
          if (ctx.selection && ctx.selection.start !== ctx.selection.end) {
            const before = ta.value.substring(0, ctx.selection.start);
            const after = ta.value.substring(ctx.selection.end);
            ta.value = before + newText + after;
          } else {
            ta.value = newText;
          }
        }
      } else if (ctx.onApply) {
        if (ctx.onApply(newText) === false) {
          activePreview = null;
          window.App.closeModal('modal-ai-writing-preview');
          return;
        }
      }
    }

    activePreview = null;
    window.App.closeModal('modal-ai-writing-preview');
    window.App.showToast(writingStatusText('ai.writing_applied', 'Changes applied successfully.'), 'success');
  }

  function discardReview() {
    activePreview = null;
    const modal = document.getElementById('modal-ai-writing-preview');
    if (modal) modal.classList.remove('is-goal-plan-confirmation');
  }

  function suggestedTaskDueDate(value) {
    if (typeof value !== 'string' || value.length !== 10) return null;
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!parts) return null;
    const year = Number(parts[1]);
    const month = Number(parts[2]);
    const day = Number(parts[3]);
    if (year < 1 || month < 1 || month > 12 || day < 1) return null;
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysPerMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= daysPerMonth[month - 1] ? value : null;
  }

  function readExtractedTasks(raw, sourceText, fallbackOnEmpty) {
    let parsed = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch (_) {
        parsed = null;
      }
    }
    if (!Array.isArray(parsed) || (fallbackOnEmpty && parsed.length === 0)) {
      return window.AIProvider.extractTasksLocal(sourceText);
    }
    return parsed;
  }

  /**
   * Displays the Extracted Actionable Tasks Modal.
   */
  function showTasksModal(tasks, context) {
    const modal = document.getElementById('modal-ai-actionable-tasks');
    if (!modal) return;

    activeTaskSource = context && context.isCurrentTaskReview
      ? { isCurrent: context.isCurrentTaskReview, target: context.target } : null;
    extractedTasks = [];
    (Array.isArray(tasks) ? tasks : []).forEach((task, idx) => {
      const rawTitle = typeof task === 'string' ? task : task && task.title;
      const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
      if (!title) return;
      const priority = typeof task.priority === 'string' ? task.priority.toLowerCase() : '';
      extractedTasks.push({
        id: 'task_' + idx + '_' + Date.now(),
        title,
        priority: ['high', 'medium', 'low'].includes(priority) ? priority : 'medium',
        dueDate: suggestedTaskDueDate(task.dueDate),
        category: typeof task.category === 'string' && task.category ? task.category : 'Personal',
        selected: true
      });
    });

    renderTasksList();
    window.App.openModal('modal-ai-actionable-tasks');
    if (window.lucide) window.lucide.createIcons();
  }

  function updateTaskSelectionSummary() {
    const badge = document.getElementById('ai-tasks-count-badge');
    const saveBtn = document.getElementById('btn-save-extracted-tasks');
    const selected = extractedTasks.filter(t => t.selected).length;
    const total = extractedTasks.length;
    if (badge) badge.textContent = writingStatusText('ai.tasks_selection_count', `${selected} of ${total} selected`, { selected, total });
    if (!saveBtn) return;
    saveBtn.disabled = selected === 0;
    const label = saveBtn.querySelector('span');
    if (label) {
      label.removeAttribute('data-i18n');
      const singular = selected === 1;
      label.textContent = writingStatusText(singular ? 'ai.tasks_add_one' : 'ai.tasks_add_many',
        `Add ${selected} ${singular ? 'Task' : 'Tasks'} to To-Do`, { count: selected });
    }
  }

  function renderTasksList() {
    const listEl = document.getElementById('ai-tasks-list');
    if (!listEl) return;
    updateTaskSelectionSummary();

    if (extractedTasks.length === 0) {
      listEl.innerHTML = `
        <div class="ai-task-review-empty" style="text-align: center; padding: 2rem; color: var(--text-secondary);">
          <i data-lucide="check-circle-2" style="width: 32px; height: 32px; margin-bottom: 0.5rem; opacity: 0.4;"></i>
          <p style="margin: 0; font-size: 0.9rem;">${window.escapeHTML(writingStatusText('ai.tasks_empty', 'No actionable tasks were detected in this note.'))}</p>
          <p style="margin: 4px 0 0 0; font-size: 0.775rem; opacity: 0.7;">${window.escapeHTML(writingStatusText('ai.tasks_empty_hint', 'Try writing to-do items like "Need to call dentist", "Finish report by Friday", or bullet points.'))}</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    const label = (key, fallback) => window.escapeHTML(writingStatusText(key, fallback));
    const titleLabel = label('tasks.task_title_placeholder', 'Task Title');
    const categoryLabel = label('common.category', 'Category');
    const dateLabel = label('ai.tasks_due_optional', 'Due Date (optional)');
    const selectLabel = label('ai.tasks_select_row', 'Select task');
    const removeLabel = label('ai.tasks_remove_row', 'Remove task');
    const priorityLabel = label('quick_capture.priority', 'Priority');
    const high = label('tasks.priority_high', 'High Priority');
    const medium = label('tasks.priority_medium', 'Medium Priority');
    const low = label('tasks.priority_low', 'Low Priority');

    listEl.innerHTML = extractedTasks.map((task, idx) => `
      <div class="ai-task-card ${task.selected ? '' : 'excluded'}" data-index="${idx}" style="display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg-secondary); margin-bottom: 0.5rem; transition: all var(--transition-fast);">
        <input type="checkbox" class="ai-task-checkbox" data-index="${idx}" aria-label="${selectLabel}" ${task.selected ? 'checked' : ''} style="width: 18px; height: 18px; cursor: pointer; accent-color: var(--accent-primary);">
        <div style="flex: 1; display: flex; flex-direction: column; gap: 0.4rem; min-width: 0;">
          <input type="text" class="ai-task-title-input" data-index="${idx}" value="${window.escapeHTML(task.title)}" placeholder="${titleLabel}" aria-label="${titleLabel}" style="width: 100%; font-size: 0.875rem; font-weight: 500; border: 1px solid transparent; background: transparent; color: var(--text-primary); padding: 4px 6px; border-radius: 4px; outline: none; transition: all var(--transition-fast);">
          <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
            <select class="ai-task-priority-select input" data-index="${idx}" aria-label="${priorityLabel}" style="font-size: 0.75rem; padding: 2px 6px; height: 26px; width: auto; cursor: pointer;">
              <option value="high" ${task.priority === 'high' ? 'selected' : ''}>${high}</option>
              <option value="medium" ${task.priority === 'medium' ? 'selected' : ''}>${medium}</option>
              <option value="low" ${task.priority === 'low' ? 'selected' : ''}>${low}</option>
            </select>
            <input type="date" class="ai-task-due-input input" data-index="${idx}" value="${task.dueDate || ''}" style="font-size: 0.75rem; padding: 2px 6px; height: 26px; width: auto;" title="${dateLabel}" aria-label="${dateLabel}">
            <input type="text" class="ai-task-category-input input" data-index="${idx}" value="${window.escapeHTML(task.category || 'Personal')}" placeholder="${categoryLabel}" aria-label="${categoryLabel}" style="font-size: 0.75rem; padding: 2px 6px; height: 26px; width: 100px;">
          </div>
        </div>
        <button type="button" class="btn-icon ai-task-delete-btn" data-index="${idx}" title="${removeLabel}" aria-label="${removeLabel}" style="background: none; border: none; color: var(--text-secondary); cursor: pointer; padding: 4px; border-radius: 4px;">
          <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
        </button>
      </div>
    `).join('');

    if (window.lucide) window.lucide.createIcons();
  }

  /**
   * Saves selected tasks into mj_tasks in Storage.
   */
  function discardTaskReview() {
    if (!activeTaskSource) return;
    activeTaskSource = null;
    extractedTasks = [];
  }

  function saveExtractedTasks() {
    if (activeTaskSource && !activeTaskSource.isCurrent()) {
      const note = activeTaskSource.target === 'modal-quill' || activeTaskSource.target === 'quick-quill';
      discardTaskReview();
      window.App.closeModal('modal-ai-actionable-tasks');
      const key = note ? 'braindump.task_review_source_changed' : 'journal.task_review_source_changed';
      const fallback = note ? 'This task list no longer matches the note. No tasks were added.' : 'This task list no longer matches the draft. No tasks were added.';
      window.App.showToast(writingStatusText(key, fallback), 'warning');
      return;
    }
    const selected = extractedTasks.filter(t => t.selected && t.title.trim().length > 0);
    if (selected.length === 0) {
      window.App.showToast(writingStatusText('ai.tasks_no_selection', 'No tasks selected.'), 'warning');
      return;
    }

    selected.forEach(t => {
      window.MJStorage.addItem('mj_tasks', {
        title: t.title.trim(),
        description: 'Extracted from notes via Personal AI Writing Assistant',
        category: t.category.trim() || 'Personal',
        dueDate: t.dueDate || null,
        priority: t.priority || 'medium',
        status: 'todo',
        tags: ['ai-extracted']
      });
    });

    if (window.Reminders) {
      window.Reminders.updateRemindersBadge();
    }

    if (window.Tasks && document.getElementById('section-tasks') && document.getElementById('section-tasks').classList.contains('active')) {
      window.Tasks.render();
    }

    discardTaskReview();
    window.App.closeModal('modal-ai-actionable-tasks');
    const count = selected.length;
    const singular = count === 1;
    window.App.showToast(writingStatusText(singular ? 'ai.tasks_added_one' : 'ai.tasks_added_many',
      `Added ${count} ${singular ? 'task' : 'tasks'} to your to-do list.`, { count }), 'success');
  }

  // ----------------------------------------------------
  // Reporting an AI response (in-app)
  // ----------------------------------------------------
  function openAiReportDialog() {
    return new Promise((resolve) => {
      const modal = document.getElementById('modal-ai-report');
      const reason = document.getElementById('ai-report-reason');
      const note = document.getElementById('ai-report-note');
      const ok = document.getElementById('btn-ai-report-submit');
      const cancel = document.getElementById('btn-ai-report-cancel');
      if (!modal || !reason || !note || !ok || !cancel) { resolve(null); return; }

      note.value = '';
      reason.value = 'offensive';
      const finish = (value) => {
        ok.removeEventListener('click', onOk);
        cancel.removeEventListener('click', onCancel);
        if (window.App && typeof window.App.closeModal === 'function') window.App.closeModal('modal-ai-report');
        else {
          modal.classList.remove('active');
          modal.setAttribute('aria-hidden', 'true');
        }
        resolve(value);
      };
      const onOk = () => finish({ reason: reason.value || 'other', note: (note.value || '').slice(0, 2000) });
      const onCancel = () => finish(null);
      ok.addEventListener('click', onOk);
      cancel.addEventListener('click', onCancel);
      if (window.App && typeof window.App.openModal === 'function') window.App.openModal('modal-ai-report');
      else {
        modal.classList.add('active');
        modal.removeAttribute('aria-hidden');
      }
    });
  }

  const REPORT_QUEUE_KEY = 'mj_ai_reports';
  const REPORT_EXCERPT_LIMIT = 4000;
  const REPORT_QUEUE_LIMIT = 20;
  const REPORT_FUNCTION_URL = 'https://nikgaqbtuahtncbujgsn.supabase.co/functions/v1/report-ai-response';

  function readReportQueue() {
    try {
      const parsed = JSON.parse(localStorage.getItem(REPORT_QUEUE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return [];
    }
  }

  function writeReportQueue(list) {
    try {
      const trimmed = list.slice(-REPORT_QUEUE_LIMIT);
      if (trimmed.length === 0) localStorage.removeItem(REPORT_QUEUE_KEY);
      else localStorage.setItem(REPORT_QUEUE_KEY, JSON.stringify(trimmed));
    } catch (err) {}
  }

  // Sends one report. Returns true only when the server confirmed it stored it.
  async function sendAiReport(entry) {
    const client = window.SupabaseClient && window.SupabaseClient.client;
    const session = client ? (await client.auth.getSession()).data.session : null;
    if (!client || !session || !session.access_token) return false;
    const res = await fetch(REPORT_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify({
        reason: entry.reason,
        note: entry.note,
        provider: entry.provider,
        operation: entry.operation,
        excerpt: entry.excerpt,
      }),
    });
    return !!(res && res.ok);
  }

  // Sends whatever is still queued from an earlier attempt. Called on launch.
  async function flushAiReportQueue() {
    const queue = readReportQueue();
    if (queue.length === 0) return 0;
    const remaining = [];
    for (const entry of queue) {
      let sent = false;
      try {
        sent = await sendAiReport(entry);
      } catch (err) {
        sent = false;
      }
      if (!sent) remaining.push(entry);
    }
    writeReportQueue(remaining);
    return queue.length - remaining.length;
  }

  async function submitAiReport(report) {
    const entry = {
      at: new Date().toISOString(),
      reason: report.reason,
      note: report.note || '',
      provider: (typeof getActiveProviderId === 'function' ? getActiveProviderId() : '') || 'unknown',
      operation: (document.getElementById('ai-preview-title') || {}).textContent || 'writing',
      // The output being reported, so the report can actually be reviewed.
      excerpt: String(report.excerpt || '').slice(0, REPORT_EXCERPT_LIMIT),
    };

    let sent = false;
    try {
      sent = await sendAiReport(entry);
    } catch (err) {
      sent = false;
    }

    // Keep it on the device only when it did not reach the server, and retry it
    // on the next launch rather than telling the user it was sent.
    if (!sent) {
      const queue = readReportQueue();
      queue.push(entry);
      writeReportQueue(queue);
    }

    if (window.App && window.App.showToast) {
      const key = sent ? 'ai.report_sent' : 'ai.report_queued';
      const fallback = sent
        ? 'Report sent. Thank you.'
        : 'Report not sent yet. It will be sent automatically the next time you are online.';
      window.App.showToast(writingStatusText(key, fallback), sent ? 'success' : 'info');
    }
    return sent;
  }

  function setupActionListeners() {
    // Delegate clicks on any .ai-toolbar-btn across the app
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.ai-toolbar-btn');
      if (!btn) return;
      e.preventDefault();
      const action = btn.dataset.aiAction;
      const explicitTarget = btn.dataset.target || null;
      if (action) {
        runAction(action, explicitTarget);
      }
    });
  }

  function setupPreviewModalListeners() {
    const modal = document.getElementById('modal-ai-writing-preview');
    if (!modal) return;

    const refBox = document.getElementById('ai-preview-refined');
    if (refBox) {
      refBox.addEventListener('input', updateRefinedCount);
    }

    const btnCopy = document.getElementById('btn-ai-preview-copy');
    if (btnCopy) {
      btnCopy.addEventListener('click', async () => {
        const text = refBox ? refBox.value : '';
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
        } catch (_) {
          window.App.showToast(writingStatusText('ai.writing_copy_failed', 'Failed to copy to clipboard.'), 'error');
          return;
        }
        window.App.showToast(writingStatusText('ai.writing_copy_success', 'Copied to clipboard.'), 'success');
      });
    }

    const btnReport = document.getElementById('btn-ai-report');
    if (btnReport) {
      btnReport.addEventListener('click', () => {
        // Google Play requires reporting AI output from inside the app, so this
        // opens a dialog and submits without leaving it. Nothing is sent unless
        // the user presses Send.
        openAiReportDialog().then((report) => {
          if (!report) return;
          const reportedOutput = activePreview && typeof activePreview.refinedText === 'string'
            ? activePreview.refinedText
            : '';
          submitAiReport({ ...report, excerpt: reportedOutput });
        }).catch(() => {});
      });
    }

    const btnApply = document.getElementById('btn-ai-preview-apply');
    if (btnApply) {
      btnApply.addEventListener('click', () => applyPreview('replace'));
    }

    const btnAppend = document.getElementById('btn-ai-preview-append');
    if (btnAppend) {
      btnAppend.addEventListener('click', () => applyPreview('append'));
    }
  }

  function setupTasksModalListeners() {
    const modal = document.getElementById('modal-ai-actionable-tasks');
    if (!modal) return;

    // Select all / Deselect all
    const selectAllBtn = document.getElementById('ai-tasks-select-all');
    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', () => {
        extractedTasks.forEach(t => t.selected = true);
        renderTasksList();
      });
    }

    const deselectAllBtn = document.getElementById('ai-tasks-deselect-all');
    if (deselectAllBtn) {
      deselectAllBtn.addEventListener('click', () => {
        extractedTasks.forEach(t => t.selected = false);
        renderTasksList();
      });
    }

    // Task list event delegation (checkbox, text input, select, delete)
    const listEl = document.getElementById('ai-tasks-list');
    if (listEl) {
      listEl.addEventListener('change', (e) => {
        const target = e.target;
        const idx = parseInt(target.dataset.index, 10);
        if (isNaN(idx) || !extractedTasks[idx]) return;

        if (target.classList.contains('ai-task-checkbox')) {
          extractedTasks[idx].selected = target.checked;
          const card = target.closest('.ai-task-card');
          if (card) {
            if (target.checked) card.classList.remove('excluded');
            else card.classList.add('excluded');
          }
          updateTaskSelectionSummary();
        } else if (target.classList.contains('ai-task-priority-select')) {
          extractedTasks[idx].priority = target.value;
        } else if (target.classList.contains('ai-task-due-input')) {
          extractedTasks[idx].dueDate = target.value || null;
        } else if (target.classList.contains('ai-task-category-input')) {
          extractedTasks[idx].category = target.value || 'Personal';
        }
      });

      listEl.addEventListener('input', (e) => {
        const target = e.target;
        const idx = parseInt(target.dataset.index, 10);
        if (isNaN(idx) || !extractedTasks[idx]) return;

        if (target.classList.contains('ai-task-title-input')) {
          extractedTasks[idx].title = target.value;
        }
      });

      listEl.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.ai-task-delete-btn');
        if (!delBtn) return;
        const idx = parseInt(delBtn.dataset.index, 10);
        if (!extractedTasks[idx]) return;
        const restoreFocus = document.activeElement === delBtn;
        extractedTasks.splice(idx, 1);
        renderTasksList();
        if (restoreFocus) {
          const remaining = listEl.querySelectorAll('.ai-task-delete-btn');
          const next = remaining[idx] || remaining[idx - 1] ||
            modal.querySelector('.modal-footer button[data-close-modal="modal-ai-actionable-tasks"]');
          if (next) next.focus();
        }
      });
    }

    const saveBtn = document.getElementById('btn-save-extracted-tasks');
    if (saveBtn) {
      saveBtn.addEventListener('click', saveExtractedTasks);
    }
  }

  function readOrganizeResponse(raw, sourceText) {
    const parsed = window.AIProvider.safeParseJSON(raw, null);
    if (parsed && [parsed.tasks, parsed.goals, parsed.habits, parsed.ideas].some(Array.isArray)) {
      return parsed;
    }
    return window.AIProvider.organizeBrainDumpLocal(sourceText);
  }

  /**
   * Displays the AI Brain Dump Organizer Modal.
   */
  function showOrganizeModal(data, context) {
    const modal = document.getElementById('modal-ai-organize-dump');
    if (!modal) return;
    activeOrganizeSource = context && context.isCurrentOrganizeReview || null;

    const response = data || {};
    const list = key => Array.isArray(response[key]) ? response[key] : [];
    const rowText = (row, key) => {
      const value = typeof row === 'string' ? row : row && row[key];
      return typeof value === 'string' ? value.trim() : '';
    };

    const summaryEl = document.getElementById('ai-organize-summary');
    if (summaryEl) {
      summaryEl.textContent = (typeof response.summary === 'string' && response.summary) || writingStatusText('ai.organize_summary_fallback', 'Overview of your brain dump.');
    }

    organizedItems = [];
    let counter = 0;

    // 1. Tasks
    list('tasks').forEach(t => {
      const title = rowText(t, 'title');
      if (!title) return;
      const priority = typeof t.priority === 'string' ? t.priority.toLowerCase() : '';
      organizedItems.push({
        id: 'org_item_' + (counter++),
        type: 'task',
        title: title,
        priority: ['high', 'medium', 'low'].includes(priority) ? priority : 'medium',
        dueDate: suggestedTaskDueDate(t.dueDate),
        category: 'Personal',
        selected: true
      });
    });

    // 2. Goals
    list('goals').forEach(g => {
      const title = rowText(g, 'title');
      if (!title) return;
      organizedItems.push({
        id: 'org_item_' + (counter++),
        type: 'goal',
        title: title,
        category: (g.category && ['Personal', 'Career', 'Health'].includes(g.category)) ? g.category : 'Personal',
        selected: true
      });
    });

    // 3. Habits
    list('habits').forEach(h => {
      const name = rowText(h, 'name');
      if (!name) return;
      organizedItems.push({
        id: 'org_item_' + (counter++),
        type: 'habit',
        title: name,
        selected: true
      });
    });

    // 4. Ideas
    list('ideas').forEach(idea => {
      const text = rowText(idea, 'text');
      if (!text) return;
      organizedItems.push({
        id: 'org_item_' + (counter++),
        type: 'idea',
        title: text,
        selected: true
      });
    });

    renderOrganizeItems();
    window.App.openModal('modal-ai-organize-dump');
    if (window.lucide) window.lucide.createIcons();
  }

  function updateOrganizeCreateLabel() {
    const saveBtn = document.getElementById('btn-create-organized-items');
    if (!saveBtn) return;
    const count = organizedItems.filter(item => item.selected).length;
    saveBtn.disabled = count === 0;
    const label = saveBtn.querySelector('span');
    if (label) {
      label.removeAttribute('data-i18n');
      const singular = count === 1;
      label.textContent = writingStatusText(singular ? 'ai.organize_create_one' : 'ai.organize_create_many',
        `Create ${count} Selected ${singular ? 'Item' : 'Items'}`, { count });
    }
  }

  function renderOrganizeItems() {
    const container = document.getElementById('ai-organize-items-container');
    if (!container) return;
    updateOrganizeCreateLabel();

    if (organizedItems.length === 0) {
      container.innerHTML = `
        <div class="ai-organize-review-empty" style="text-align: center; padding: 2rem; color: var(--text-secondary);">
          <i data-lucide="check-circle-2" style="width: 32px; height: 32px; margin-bottom: 0.5rem; opacity: 0.4;"></i>
          <p style="margin: 0; font-size: 0.9rem;">${window.escapeHTML(writingStatusText('ai.organize_empty', 'No distinct items were identified from this note.'))}</p>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons();
      return;
    }

    const label = (key, fallback) => window.escapeHTML(writingStatusText(key, fallback));
    const selectLabel = label('ai.organize_select_row', 'Select item');
    const titleLabel = label('ai.organize_row_title', 'Item title');
    const removeLabel = label('ai.organize_remove_row', 'Remove item');
    const priorityLabel = label('quick_capture.priority', 'Priority');
    const categoryLabel = label('common.category', 'Category');
    const high = label('ai.organize_priority_high', 'High');
    const medium = label('ai.organize_priority_medium', 'Medium');
    const low = label('ai.organize_priority_low', 'Low');
    const personal = label('categories.personal', 'Personal');
    const career = label('categories.career', 'Career');
    const health = label('categories.health', 'Health');

    const typeBadges = {
      task: { label: label('search.task', 'Task'), color: 'var(--accent-primary)', bg: 'var(--accent-subtle)', icon: 'check-square' },
      goal: { label: label('search.goal', 'Goal'), color: '#10B981', bg: 'rgba(16, 185, 129, 0.1)', icon: 'target' },
      habit: { label: label('search.habit', 'Habit'), color: '#F59E0B', bg: 'rgba(245, 158, 11, 0.1)', icon: 'repeat' },
      idea: { label: label('ai.organize_type_idea', 'Idea'), color: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.1)', icon: 'lightbulb' }
    };

    container.innerHTML = organizedItems.map((item, idx) => {
      const meta = typeBadges[item.type] || typeBadges.task;
      return `
        <div class="ai-organize-item-card ${item.selected ? '' : 'excluded'}" data-index="${idx}" style="display: flex; align-items: flex-start; gap: 0.75rem; padding: 0.75rem 1rem; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg-secondary); margin-bottom: 0.5rem; transition: all var(--transition-fast);">
          <input type="checkbox" class="ai-org-checkbox" data-index="${idx}" aria-label="${selectLabel}" ${item.selected ? 'checked' : ''} style="width: 18px; height: 18px; margin-top: 4px; cursor: pointer; accent-color: var(--accent-primary);">
          <div style="flex: 1; display: flex; flex-direction: column; gap: 0.4rem; min-width: 0;">
            <div style="display: flex; align-items: center; gap: 0.5rem;">
              <span class="tag" style="background: ${meta.bg}; color: ${meta.color}; font-weight: 600; font-size: 0.75rem; display: inline-flex; align-items: center; gap: 4px;">
                <i data-lucide="${meta.icon}" style="width: 12px; height: 12px;"></i> ${meta.label}
              </span>
              ${item.type === 'task' ? `
                <select class="ai-org-priority-select input" data-index="${idx}" aria-label="${priorityLabel}" style="font-size: 0.75rem; padding: 2px 6px; height: 24px; width: auto;">
                  <option value="high" ${item.priority === 'high' ? 'selected' : ''}>${high}</option>
                  <option value="medium" ${item.priority === 'medium' ? 'selected' : ''}>${medium}</option>
                  <option value="low" ${item.priority === 'low' ? 'selected' : ''}>${low}</option>
                </select>
              ` : ''}
              ${item.type === 'goal' ? `
                <select class="ai-org-category-select input" data-index="${idx}" aria-label="${categoryLabel}" style="font-size: 0.75rem; padding: 2px 6px; height: 24px; width: auto;">
                  <option value="Personal" ${item.category === 'Personal' ? 'selected' : ''}>${personal}</option>
                  <option value="Career" ${item.category === 'Career' ? 'selected' : ''}>${career}</option>
                  <option value="Health" ${item.category === 'Health' ? 'selected' : ''}>${health}</option>
                </select>
              ` : ''}
            </div>
            <input type="text" class="ai-org-title-input" data-index="${idx}" aria-label="${titleLabel}" value="${window.escapeHTML(item.title)}" style="width: 100%; font-size: 0.875rem; font-weight: 500; border: 1px solid transparent; background: transparent; color: var(--text-primary); padding: 2px 4px; border-radius: 4px; outline: none;">
          </div>
          <button type="button" class="btn-icon ai-org-delete-btn" data-index="${idx}" title="${removeLabel}" aria-label="${removeLabel}" style="background: none; border: none; color: var(--text-secondary); cursor: pointer; padding: 4px; border-radius: 4px;">
            <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
          </button>
        </div>
      `;
    }).join('');

    if (window.lucide) window.lucide.createIcons();
  }

  function discardOrganizeReview() {
    activeOrganizeSource = null;
    organizedItems = [];
  }

  function saveOrganizedItems() {
    if (activeOrganizeSource && !activeOrganizeSource()) {
      window.App.closeModal('modal-ai-organize-dump');
      window.App.showToast(writingStatusText('braindump.organize_review_source_changed',
        'These suggested items no longer match the note. No items were created.'), 'warning');
      return;
    }
    const selected = organizedItems.filter(item => item.selected && item.title.trim().length > 0);
    if (selected.length === 0) {
      window.App.showToast(writingStatusText('ai.organize_no_selection', 'No items selected.'), 'warning');
      return;
    }

    let createdCount = 0;
    selected.forEach(item => {
      const title = item.title.trim();
      if (item.type === 'task') {
        window.MJStorage.addItem('mj_tasks', {
          title: title,
          description: 'Organized from brain dump',
          category: 'Personal',
          dueDate: item.dueDate || null,
          priority: item.priority || 'medium',
          status: 'todo',
          tags: ['ai-organized']
        });
        createdCount++;
      } else if (item.type === 'goal') {
        window.MJStorage.addItem('mj_goals', {
          title: title,
          description: 'Goal organized from brain dump',
          pitfalls: 'Maintain consistency and focus on initial milestones.',
          category: item.category || 'Personal',
          deadline: '',
          status: 'active',
          milestones: [],
          tags: ['ai-organized']
        });
        createdCount++;
      } else if (item.type === 'habit') {
        window.MJStorage.addItem('mj_habits', {
          name: title,
          color: '#3B82F6',
          entries: {}
        });
        createdCount++;
      } else if (item.type === 'idea') {
        window.MJStorage.addItem('mj_tasks', {
          title: `Idea: ${title}`,
          description: 'Captured idea from brain dump',
          category: 'Personal',
          dueDate: null,
          priority: 'low',
          status: 'todo',
          tags: ['ai-idea']
        });
        createdCount++;
      }
    });

    if (window.Reminders) window.Reminders.updateRemindersBadge();
    if (window.Tasks && document.getElementById('section-tasks') && document.getElementById('section-tasks').classList.contains('active')) window.Tasks.render();
    if (window.Goals && document.getElementById('section-goals') && document.getElementById('section-goals').classList.contains('active')) window.Goals.render();
    if (window.Progress && document.getElementById('section-progress') && document.getElementById('section-progress').classList.contains('active')) window.Progress.render();

    window.App.closeModal('modal-ai-organize-dump');
    const singular = createdCount === 1;
    window.App.showToast(writingStatusText(singular ? 'ai.organize_created_one' : 'ai.organize_created_many',
      `Created ${createdCount} ${singular ? 'item' : 'items'}. Your original note is preserved.`, { count: createdCount }), 'success');
  }

  function setupOrganizeModalListeners() {
    const modal = document.getElementById('modal-ai-organize-dump');
    if (!modal) return;

    const selectAllBtn = document.getElementById('ai-organize-select-all');
    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', () => {
        organizedItems.forEach(i => i.selected = true);
        renderOrganizeItems();
      });
    }

    const deselectAllBtn = document.getElementById('ai-organize-deselect-all');
    if (deselectAllBtn) {
      deselectAllBtn.addEventListener('click', () => {
        organizedItems.forEach(i => i.selected = false);
        renderOrganizeItems();
      });
    }

    const container = document.getElementById('ai-organize-items-container');
    if (container) {
      container.addEventListener('change', (e) => {
        const target = e.target;
        const idx = parseInt(target.dataset.index, 10);
        if (isNaN(idx) || !organizedItems[idx]) return;

        if (target.classList.contains('ai-org-checkbox')) {
          organizedItems[idx].selected = target.checked;
          const card = target.closest('.ai-organize-item-card');
          if (card) {
            if (target.checked) card.classList.remove('excluded');
            else card.classList.add('excluded');
          }
          updateOrganizeCreateLabel();
        } else if (target.classList.contains('ai-org-priority-select')) {
          organizedItems[idx].priority = target.value;
        } else if (target.classList.contains('ai-org-category-select')) {
          organizedItems[idx].category = target.value;
        }
      });

      container.addEventListener('input', (e) => {
        const target = e.target;
        const idx = parseInt(target.dataset.index, 10);
        if (isNaN(idx) || !organizedItems[idx]) return;

        if (target.classList.contains('ai-org-title-input')) {
          organizedItems[idx].title = target.value;
        }
      });

      container.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.ai-org-delete-btn');
        if (!delBtn) return;
        const idx = parseInt(delBtn.dataset.index, 10);
        if (!organizedItems[idx]) return;
        const restoreFocus = document.activeElement === delBtn;
        organizedItems.splice(idx, 1);
        renderOrganizeItems();
        if (restoreFocus) {
          const remaining = container.querySelectorAll('.ai-org-delete-btn');
          const next = remaining[idx] || remaining[idx - 1] ||
            modal.querySelector('.modal-footer button[data-close-modal="modal-ai-organize-dump"]');
          if (next) next.focus();
        }
      });
    }

    const createBtn = document.getElementById('btn-create-organized-items');
    if (createBtn) {
      createBtn.addEventListener('click', saveOrganizedItems);
    }
  }

  return {
    init,
    runAction,
    reviewTextChange,
    startWritingRequest,
    discardReview,
    discardTaskReview,
    discardOrganizeReview,
    getTargetContext,
    correctGrammar: (text, onApply) => {
      if (typeof text === 'string') {
        requestDirectWritingReview(() => window.AIProvider.correctGrammar(text), {
          action: 'grammar',
          title: 'Grammar & Spelling Correction',
          subtitleKey: 'ai.writing_review_grammar_direct',
          subtitle: 'Corrected spelling, punctuation, and capitalization while strictly preserving your exact phrasing.',
          originalText: text,
          context: { onApply },
          allowAppend: false
        });
      } else {
        runAction('grammar');
      }
    },
    refineVoice: (text, onApply) => {
      if (typeof text === 'string') {
        requestDirectWritingReview(() => window.AIProvider.refineVoice(text), {
          action: 'refine',
          title: 'Voice-Preserved Refinement',
          subtitleKey: 'ai.writing_review_refine',
          subtitle: 'Polished into articulate prose while strictly preserving your authentic voice, tone, and rhythm.',
          originalText: text,
          context: { onApply },
          allowAppend: false
        });
      } else {
        runAction('refine');
      }
    },
    summarize: (text, onApply) => {
      if (typeof text === 'string') {
        requestDirectWritingReview(() => window.AIProvider.summarize(text), {
          action: 'summarize',
          title: 'Summary & Key Takeaways',
          subtitleKey: 'ai.writing_review_summarize',
          subtitle: 'Core idea and bulleted key takeaways extracted from your note.',
          originalText: text,
          context: { onApply },
          allowAppend: true
        });
      } else {
        runAction('summarize');
      }
    },
    expand: (text, onApply) => {
      if (typeof text === 'string') {
        requestDirectWritingReview(() => window.AIProvider.expand(text), {
          action: 'expand',
          title: 'Elaborate & Expand Idea',
          subtitleKey: 'ai.writing_review_expand',
          subtitle: 'Expands your core thought with practical considerations while preserving your personal voice.',
          originalText: text,
          context: { onApply },
          allowAppend: true
        });
      } else {
        runAction('expand');
      }
    },
    extractTasks: (text) => {
      if (typeof text === 'string') {
        const isLatestTaskRequest = startTaskRequest();
        window.AIProvider.extractTasks(text).then(res => {
          if (!isLatestTaskRequest()) return;
          showTasksModal(readExtractedTasks(res, text, false), {});
        }).catch(err => {
          if (isLatestTaskRequest()) handleAIError(err);
        });
      } else {
        runAction('tasks');
      }
    },
    organizeBrainDump: (text) => {
      if (typeof text === 'string') {
        const isLatestOrganizeRequest = startOrganizeRequest();
        window.AIProvider.organizeBrainDump(text).then(res => {
          if (!isLatestOrganizeRequest()) return;
          showOrganizeModal(readOrganizeResponse(res, text), {});
        }).catch(err => {
          if (isLatestOrganizeRequest()) handleAIError(err);
        });
      } else {
        runAction('organize_dump');
      }
    },
    // Exposed for tests and for a manual retry after the queue is filled.
    flushAiReportQueue,
    submitAiReport
  };
})();
