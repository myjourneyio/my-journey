/* ============================================
 * AI Notes Intelligence Module - My Journey
 * Orchestrates Related Notes, Duplicate Detection,
 * Ask My Notes, Summarize, and Auto-Tag
 * by combining AISearch embeddings with AIProvider LLM
 * ============================================ */
window.AINotes = (function() {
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
    return key || '';
  }

  /**
   * Find notes related to the given text.
   * Uses AISearch semantic embeddings for similarity.
   * @param {string} text - The note content to find relations for
   * @param {string} excludeId - The note's own ID to exclude from results
   * @param {number} limit - Max results to return
   * @returns {Promise<Array>} Array of related note objects with scores
   */
  async function findRelated(text, excludeId, limit) {
    limit = limit || 3;
    if (!window.AISearch || !window.AISearch.isReady || !text.trim()) return [];

    try {
      const results = await window.AISearch.search(text);
      return results
        .filter(r => r.id !== excludeId && r.score > 0.3)
        .slice(0, limit);
    } catch (e) {
      console.warn('findRelated failed:', e);
      return [];
    }
  }

  /**
   * Check if a note is potentially a duplicate of an existing one.
   * Returns the best match if similarity is very high.
   * @param {string} text - The new note text to check
   * @returns {Promise<object|null>} The duplicate candidate or null
   */
  async function checkDuplicate(text) {
    if (!window.AISearch || !window.AISearch.isReady || !text.trim()) return null;

    try {
      const results = await window.AISearch.search(text);
      if (results.length > 0 && results[0].score > 0.85) {
        return results[0];
      }
      return null;
    } catch (e) {
      console.warn('checkDuplicate failed:', e);
      return null;
    }
  }

  /**
   * Ask a question and get an answer based only on the user's own notes.
   * Uses semantic search to find relevant notes, then sends to BYOK LLM.
   * @param {string} question - The user's question
   * @returns {Promise<string>} The AI-generated answer
   */
  async function askMyNotes(question) {
    if (!question.trim()) throw new Error(t('ai_notes.empty_question', 'Please type a question.'));

    // Step 1: Find relevant notes via semantic search
    let relevantNotes = [];
    if (window.AISearch && window.AISearch.isReady) {
      relevantNotes = await window.AISearch.search(question);
      relevantNotes = relevantNotes.slice(0, 5);
    }

    if (relevantNotes.length === 0) {
      // Fallback: grab the most recent notes if AI search isn't ready
      const all = window.MJStorage.getAllItems();
      const recent = [
        ...all.braindump.map(b => {
          const itemTexts = (Array.isArray(b.items) ? b.items.map(it => it.text || '').join(' ') : '');
          return { type: 'braindump', text: `${b.title || ''}: ${b.text || ''} ${itemTexts}`.trim(), rawItem: b };
        }),
        ...all.journal.map(j => ({ type: 'journal', text: `${j.title || ''}: ${j.content}`, rawItem: j }))
      ].slice(0, 5);
      relevantNotes = recent;
    }

    if (relevantNotes.length === 0) {
      return t('ai_notes.no_notes_found', 'No notes found in your workspace yet. Create some notes or journals first, then ask questions about them!');
    }

    // Step 2: Build context from relevant notes
    const context = relevantNotes.map((n, i) => {
      let noteText = n.text || '';
      if (!noteText && n.rawItem) {
        const itemTexts = (Array.isArray(n.rawItem.items) ? n.rawItem.items.map(it => it.text || '').join(' ') : '');
        noteText = `${n.rawItem.title || ''}: ${n.rawItem.text || n.rawItem.content || ''} ${itemTexts}`.trim();
      }
      // Strip HTML tags for cleaner context
      const clean = noteText.replace(/<[^>]*>?/gm, '').trim();
      return `[Note ${i + 1} (${n.type || 'note'})]: ${clean}`;
    }).join('\n\n');

    // Step 3: Send to BYOK LLM
    const fullPrompt = `USER'S NOTES:\n${context}\n\nUSER'S QUESTION:\n${question}`;
    return await window.AIProvider.dispatchRequest('asknotes', fullPrompt);
  }

  /**
   * Summarize a long note into a concise version.
   * @param {string} text - The note content to summarize
   * @returns {Promise<string>} The summary
   */
  async function summarize(text) {
    if (!text.trim()) throw new Error('Nothing to summarize.');
    // Strip HTML for cleaner input
    const clean = text.replace(/<[^>]*>?/gm, '').trim();
    return await window.AIProvider.dispatchRequest('summarize', clean);
  }

  /**
   * Auto-generate tags for a note using the BYOK LLM.
   * @param {string} text - The note content
   * @returns {Promise<Array<string>>} Array of tag strings
   */
  async function autoTag(text) {
    if (!text.trim()) return [];
    const clean = text.replace(/<[^>]*>?/gm, '').trim();
    const response = await window.AIProvider.dispatchRequest('autotag', clean);
    
    try {
      // LLM should return a JSON array, but let's be safe
      const parsed = JSON.parse(response);
      if (Array.isArray(parsed)) return parsed.map(t => String(t).trim()).filter(Boolean);
    } catch (e) {
      // If LLM didn't return valid JSON, try to extract tags from text
      return response.split(',').map(t => t.trim().replace(/["\[\]]/g, '')).filter(Boolean);
    }
    return [];
  }

  /**
   * Auto-generate a title for a note using the BYOK LLM.
   * @param {string} text - The note content
   * @returns {Promise<string>} Generated title
   */
  async function autoTitle(text) {
    if (!text.trim()) return "Untitled Note";
    const clean = text.replace(/<[^>]*>?/gm, '').trim();
    const response = await window.AIProvider.dispatchRequest('autotitle', clean);
    return response.trim().replace(/^["']|["']$/g, '');
  }

  let openDialogFn = null;
  let closeDialogFn = null;
  let customPreviewHandler = null;

  function setPreviewHandler(fn) {
    customPreviewHandler = fn;
  }

  function ensureMetadataPreviewModal() {
    if (typeof document === 'undefined') return null;
    let modal = document.getElementById('modal-ai-metadata-preview');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'modal-ai-metadata-preview';
      modal.className = 'modal-overlay';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'ai-metadata-preview-title');
      modal.setAttribute('aria-describedby', 'ai-metadata-preview-subtitle');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('tabindex', '-1');

      const content = document.createElement('div');
      content.className = 'modal-content modal-sm';
      content.style.maxWidth = '520px';
      content.style.width = '94%';
      content.style.borderRadius = 'var(--radius-lg)';
      content.style.overflow = 'hidden';
      content.style.padding = '0';

      const header = document.createElement('div');
      header.className = 'modal-header';
      header.style.padding = '1.25rem 1.5rem';
      header.style.borderBottom = '1px solid var(--border)';

      const headerLeft = document.createElement('div');
      headerLeft.style.display = 'flex';
      headerLeft.style.alignItems = 'center';
      headerLeft.style.gap = '0.6rem';
      headerLeft.innerHTML = `
        <div style="width: 34px; height: 34px; border-radius: 8px; background: var(--accent-subtle); display: flex; align-items: center; justify-content: center; color: var(--accent-primary);">
          <i data-lucide="sparkles" style="width: 18px; height: 18px;" aria-hidden="true"></i>
        </div>
        <div>
          <h3 id="ai-metadata-preview-title" style="margin: 0; font-size: 1.15rem;" data-i18n="ai.metadata_preview_title">Suggested Title &amp; Tags</h3>
          <div id="ai-metadata-preview-subtitle" style="font-size: 0.775rem; color: var(--text-secondary); margin-top: 2px;" data-i18n="ai.metadata_preview_subtitle">Review suggestions before applying them. Nothing is changed until you tap Apply.</div>
        </div>
      `;
      header.appendChild(headerLeft);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'modal-close';
      closeBtn.id = 'btn-ai-metadata-close';
      closeBtn.setAttribute('data-close-modal', 'modal-ai-metadata-preview');
      closeBtn.setAttribute('aria-label', t('common.dismiss', 'Dismiss'));
      closeBtn.setAttribute('data-i18n-aria-label', 'common.dismiss');
      closeBtn.innerHTML = '<i data-lucide="x" aria-hidden="true"></i>';
      header.appendChild(closeBtn);
      content.appendChild(header);

      const body = document.createElement('div');
      body.className = 'modal-body';
      body.style.padding = '1.5rem';
      body.style.background = 'var(--bg-primary)';
      body.style.display = 'flex';
      body.style.flexDirection = 'column';
      body.style.gap = '1rem';
      body.innerHTML = `
        <div id="ai-metadata-preview-title-group" class="ai-metadata-preview-card" style="display: none;">
          <div class="ai-metadata-label" data-i18n="ai.metadata_preview_title_label">Suggested Title</div>
          <div id="ai-metadata-preview-title-val" class="ai-metadata-title-value"></div>
        </div>
        <div id="ai-metadata-preview-tags-group" class="ai-metadata-preview-card" style="display: none;">
          <div class="ai-metadata-label" data-i18n="ai.metadata_preview_tags_label">Suggested Tags</div>
          <div id="ai-metadata-preview-tags-val" class="ai-metadata-tags-list"></div>
        </div>
      `;
      content.appendChild(body);

      const footer = document.createElement('div');
      footer.className = 'modal-footer';
      footer.style.padding = '1rem 1.5rem';
      footer.style.background = 'var(--bg-secondary)';
      footer.style.borderTop = '1px solid var(--border)';
      footer.style.display = 'flex';
      footer.style.justifyContent = 'flex-end';
      footer.style.gap = '0.5rem';

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'btn btn-secondary';
      dismissBtn.id = 'btn-ai-metadata-dismiss';
      dismissBtn.setAttribute('data-initial-focus', '');
      dismissBtn.setAttribute('data-close-modal', 'modal-ai-metadata-preview');
      dismissBtn.setAttribute('data-i18n', 'ai.metadata_preview_dismiss');
      dismissBtn.textContent = t('ai.metadata_preview_dismiss', 'Dismiss');
      footer.appendChild(dismissBtn);

      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'btn btn-primary';
      applyBtn.id = 'btn-ai-metadata-apply';
      applyBtn.setAttribute('data-i18n', 'ai.metadata_preview_apply');
      applyBtn.textContent = t('ai.metadata_preview_apply', 'Apply');
      footer.appendChild(applyBtn);

      content.appendChild(footer);
      modal.appendChild(content);

      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(modal);
      }
    }
    return modal;
  }

  function previewMetadata(options) {
    const { collection, id, title, tags, onApply } = options || {};
    if (!collection || !id || (!title && (!tags || tags.length === 0))) {
      return Promise.resolve(false);
    }

    if (typeof customPreviewHandler === 'function') {
      return Promise.resolve(customPreviewHandler(options)).then((applied) => {
        if (applied && typeof onApply === 'function') {
          try { onApply(); } catch (e) {}
        }
        return Boolean(applied);
      });
    }

    return new Promise((resolve) => {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
        return resolve(false);
      }

      const modal = ensureMetadataPreviewModal();
      if (!modal) return resolve(false);

      const titleGroup = document.getElementById('ai-metadata-preview-title-group');
      const titleVal = document.getElementById('ai-metadata-preview-title-val');
      const tagsGroup = document.getElementById('ai-metadata-preview-tags-group');
      const tagsVal = document.getElementById('ai-metadata-preview-tags-val');
      const applyBtn = document.getElementById('btn-ai-metadata-apply');
      const dismissBtn = document.getElementById('btn-ai-metadata-dismiss');
      const closeBtn = document.getElementById('btn-ai-metadata-close');

      if (title && titleGroup && titleVal) {
        titleGroup.style.display = 'block';
        titleVal.textContent = title;
      } else if (titleGroup) {
        titleGroup.style.display = 'none';
      }

      if (tags && tags.length > 0 && tagsGroup && tagsVal) {
        tagsGroup.style.display = 'block';
        tagsVal.textContent = '';
        tags.forEach(tag => {
          const chip = document.createElement('span');
          chip.className = 'ai-metadata-tag-chip';
          chip.innerHTML = '<i data-lucide="tag" style="width:12px;height:12px;" aria-hidden="true"></i>';
          chip.appendChild(document.createTextNode('#' + tag));
          tagsVal.appendChild(chip);
        });
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: tagsVal });
        }
      } else if (tagsGroup) {
        tagsGroup.style.display = 'none';
      }

      if (typeof window.I18n !== 'undefined' && typeof window.I18n.translateDOM === 'function') {
        window.I18n.translateDOM(modal);
      }

      let settled = false;

      function finish(applied) {
        if (settled) return;
        settled = true;

        if (applyBtn) applyBtn.removeEventListener('click', onApplyClick);
        if (dismissBtn) dismissBtn.removeEventListener('click', onDismissClick);
        if (closeBtn) closeBtn.removeEventListener('click', onDismissClick);
        modal.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKeyDown);

        let confirmed = false;
        if (applied) {
          // Only an entry that exists and a write that landed may be reported as applied.
          let stored = false;
          if (window.MJStorage && typeof window.MJStorage.getItem === 'function') {
            const current = window.MJStorage.getItem(collection, id);
            if (current) {
              const updates = {};
              if (title) updates.title = title;
              if (tags && tags.length > 0) updates.tags = tags;
              stored = Boolean(window.MJStorage.updateItem(collection, id, updates));
            }
          }
          if (stored) {
            confirmed = true;
            if (typeof onApply === 'function') {
              onApply();
            }
            if (window.App && typeof window.App.showToast === 'function') {
              const msg = (window.I18n && typeof window.I18n.t === 'function')
                ? window.I18n.t('ai.metadata_applied_toast')
                : 'Applied suggestions to entry.';
              window.App.showToast(msg, 'success');
            }
          }
        }

        if (window.App && typeof window.App.closeModal === 'function') {
          window.App.closeModal('modal-ai-metadata-preview');
        } else {
          modal.classList.remove('active');
          modal.setAttribute('aria-hidden', 'true');
        }

        resolve(confirmed);
      }

      function onApplyClick(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        finish(true);
      }

      function onDismissClick(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        finish(false);
      }

      function onBackdrop(e) {
        if (e && e.target === modal) {
          finish(false);
        }
      }

      function onKeyDown(e) {
        if (e && e.key === 'Escape') {
          if (e.preventDefault) e.preventDefault();
          finish(false);
        }
      }

      if (applyBtn) applyBtn.addEventListener('click', onApplyClick);
      if (dismissBtn) dismissBtn.addEventListener('click', onDismissClick);
      if (closeBtn) closeBtn.addEventListener('click', onDismissClick);
      modal.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKeyDown);

      if (window.App && typeof window.App.openModal === 'function') {
        window.App.openModal('modal-ai-metadata-preview');
      } else {
        modal.classList.add('active');
        modal.setAttribute('aria-hidden', 'false');
        if (dismissBtn && typeof dismissBtn.focus === 'function') {
          dismissBtn.focus();
        }
      }
    });
  }

  // The conversation lives in the DOM. A keep-data sign-out does not reload the page,
  // so whoever signs in next would find the previous account's questions and answers
  // in the chat. It is cleared whenever the signed-in account changes, and an answer
  // that arrives after that change is dropped instead of being appended.
  let chatEl = null;
  let conversationGeneration = 0;

  function clearConversation() {
    conversationGeneration++;
    if (!chatEl) return;
    if (typeof chatEl.replaceChildren === 'function') chatEl.replaceChildren();
    else chatEl.innerHTML = '';
  }

  function init() {
    const fab = document.getElementById('ask-notes-fab');
    const mobileBtn = document.getElementById('mobile-ask-notes-btn');
    const modal = document.getElementById('ask-notes-modal');
    const closeBtn = document.getElementById('close-ask-notes');
    const form = document.getElementById('ask-notes-form');
    const input = document.getElementById('ask-notes-input');
    const chat = document.getElementById('ask-notes-chat');

    if (!modal || (!fab && !mobileBtn)) return;

    chatEl = chat;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('myjourney:auth-changed', clearConversation);
    }

    let lastTriggerEl = null;

    function resolveTriggerEl(trigger) {
      if (typeof trigger === 'string') {
        if (trigger.startsWith('#') && typeof document.getElementById === 'function') {
          return document.getElementById(trigger.slice(1));
        }
        return typeof document.querySelector === 'function' ? document.querySelector(trigger) : null;
      }
      if (trigger && typeof trigger.focus === 'function') {
        return trigger;
      }
      return null;
    }

    function isModalOpen() {
      return Boolean(modal && modal.classList && modal.classList.contains('active'));
    }

    function openDialog(trigger) {
      if (isModalOpen()) return;
      lastTriggerEl = resolveTriggerEl(trigger);
      if (modal.classList) modal.classList.add('active');
      modal.setAttribute('aria-hidden', 'false');
      if (window.App && typeof window.App.openLayer === 'function') {
        window.App.openLayer('ask-notes', closeDialogDOM);
      }
      const hoverNoneMedia = (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
        ? window.matchMedia('(hover: none)')
        : null;
      const isTouch = Boolean(hoverNoneMedia && hoverNoneMedia.matches);
      if (isTouch) {
        const heading = (typeof document !== 'undefined' && typeof document.getElementById === 'function' && document.getElementById('ask-notes-title'))
          || (typeof modal.querySelector === 'function' ? modal.querySelector('.chat-header h3') : null);
        if (heading && typeof heading.focus === 'function') {
          if (typeof heading.hasAttribute === 'function' && !heading.hasAttribute('tabindex') && typeof heading.setAttribute === 'function') {
            heading.setAttribute('tabindex', '-1');
          }
          heading.focus();
        } else if (input && typeof input.focus === 'function') {
          input.focus();
        }
      } else if (input && typeof input.focus === 'function') {
        input.focus();
      }
    }

    function closeDialogDOM() {
      if (modal.classList) modal.classList.remove('active');
      modal.setAttribute('aria-hidden', 'true');
      const restoreEl = lastTriggerEl || fab || mobileBtn;
      lastTriggerEl = null;
      if (restoreEl) restoreEl.focus();
      // The original launcher may have disappeared across the mobile breakpoint.
      if (document.activeElement !== restoreEl) {
        if (restoreEl === fab && mobileBtn) mobileBtn.focus();
        else if (restoreEl !== fab && fab) fab.focus();
      }
    }

    function closeDialog(options) {
      if (window.App && typeof window.App.closeLayer === 'function') {
        const closed = window.App.closeLayer('ask-notes', options);
        if (!closed) closeDialogDOM();
      } else {
        closeDialogDOM();
      }
    }

    openDialogFn = openDialog;
    closeDialogFn = closeDialog;

    function getFocusableElements(root) {
      const selector = [
        'a[href]',
        'button:not([disabled])',
        'textarea:not([disabled])',
        'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])',
        '[tabindex]:not([tabindex="-1"])'
      ].join(', ');
      return Array.from(root.querySelectorAll(selector)).filter((el) => {
        if (el.disabled || el.getAttribute('aria-hidden') === 'true' || el.tabIndex < 0) return false;
        let node = el;
        while (node && node !== document.body) {
          const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
          if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
          node = node.parentElement;
        }
        return true;
      });
    }

    function trapFocus(e) {
      if (!isModalOpen()) return;
      const focusable = getFocusableElements(modal);
      if (focusable.length === 0) {
        e.preventDefault();
        if (!modal.hasAttribute('tabindex')) {
          modal.setAttribute('tabindex', '-1');
        }
        modal.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;
      const outside = !modal.contains(current);

      if (e.shiftKey) {
        if (outside || current === first || current.id === 'ask-notes-title') {
          e.preventDefault();
          last.focus();
        }
      } else if (current === last || outside) {
        e.preventDefault();
        first.focus();
      }
    }

    if (fab) {
      fab.addEventListener('click', () => {
        if (isModalOpen()) {
          closeDialog();
        } else {
          openDialog(fab);
        }
      });
    }

    if (mobileBtn) {
      mobileBtn.addEventListener('click', () => {
        if (isModalOpen()) {
          closeDialog();
        } else {
          openDialog('#mobile-ask-notes-btn');
        }
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        closeDialog();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (!isModalOpen()) return;
      if (e.defaultPrevented) return;
      if (document.querySelector && document.querySelector('.modal-overlay.active')) return;
      if (window.App && typeof window.App.getLayers === 'function') {
        const currentLayers = window.App.getLayers();
        if (currentLayers.length > 0 && currentLayers[currentLayers.length - 1].id !== 'ask-notes') return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        closeDialog();
        return;
      }

      if (e.key === 'Tab') {
        trapFocus(e);
      }
    });

    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const question = input.value.trim();
      if (!question) return;

      // Add user message with safe textContent
      const userBubble = document.createElement('div');
      userBubble.style.cssText = 'background: var(--accent-solid, var(--accent-primary)); color: var(--accent-contrast, #FFFFFF); padding: 0.85rem 1.2rem; border-radius: 16px; border-bottom-right-radius: 4px; align-self: flex-end; max-width: 85%; font-size: 0.95rem; line-height: 1.5; box-shadow: 0 2px 4px rgba(0,0,0,0.05); word-break: break-word;';
      userBubble.textContent = question;
      chat.appendChild(userBubble);
      input.value = '';
      
      // Add loading state
      const loadingBubble = document.createElement('div');
      loadingBubble.style.cssText = 'background: var(--bg-primary); padding: 0.85rem 1.2rem; border-radius: 16px; border-bottom-left-radius: 4px; align-self: flex-start; max-width: 85%; font-size: 0.95rem; line-height: 1.5; color: var(--text-primary); border: 1px solid rgba(0,0,0,0.05); box-shadow: 0 2px 4px rgba(0,0,0,0.02); display: flex; align-items: center; gap: 0.5rem;';
      loadingBubble.innerHTML = `<i data-lucide="loader" class="rotating" style="width: 16px; height: 16px; color: var(--accent-primary);"></i> <span>${t('ai_notes.thinking', 'Thinking...')}</span>`;
      chat.appendChild(loadingBubble);
      if (window.lucide) window.lucide.createIcons({ root: loadingBubble });
      chat.scrollTop = chat.scrollHeight;

      const generation = conversationGeneration;
      try {
        const answer = await askMyNotes(question);
        if (generation !== conversationGeneration) return;
        loadingBubble.remove();
        const answerBubble = document.createElement('div');
        answerBubble.style.cssText = 'background: var(--bg-primary); padding: 0.85rem 1.2rem; border-radius: 16px; border-bottom-left-radius: 4px; align-self: flex-start; max-width: 85%; font-size: 0.95rem; line-height: 1.5; color: var(--text-primary); border: 1px solid rgba(0,0,0,0.05); box-shadow: 0 2px 4px rgba(0,0,0,0.02); word-break: break-word;';
        const safeFormatted = window.sanitizeHTML ? window.sanitizeHTML(window.escapeHTML(answer).replace(/\n/g, '<br>')) : window.escapeHTML(answer).replace(/\n/g, '<br>');
        answerBubble.innerHTML = safeFormatted;
        chat.appendChild(answerBubble);
      } catch (err) {
        if (generation !== conversationGeneration) return;
        loadingBubble.remove();
        const errBubble = document.createElement('div');
        errBubble.style.cssText = 'background: #FEE2E2; color: #991B1B; padding: 0.85rem 1.2rem; border-radius: 16px; border-bottom-left-radius: 4px; align-self: flex-start; max-width: 85%; font-size: 0.95rem; line-height: 1.5; border: 1px solid rgba(153, 27, 27, 0.2); word-break: break-word;';
        errBubble.textContent = (err && err.idempotentReplay)
          ? err.message
          : t('ai_notes.error_prefix', 'Error: ') + (err && err.message ? err.message : String(err));
        chat.appendChild(errBubble);
      }
      chat.scrollTop = chat.scrollHeight;
    });
  }

  return {
    init,
    findRelated,
    checkDuplicate,
    askMyNotes,
    summarize,
    autoTag,
    autoTitle,
    previewMetadata,
    setPreviewHandler,
    openDialog: (trigger) => openDialogFn && openDialogFn(trigger),
    closeDialog: () => closeDialogFn && closeDialogFn(),
    clearConversation
  };
})();
