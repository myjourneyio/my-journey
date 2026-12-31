/* ============================================
 * AI Provider Module - My Journey
 * Abstraction layer for AI Writing Assistant
 * Supports BYOK (OpenAI, Groq, Anthropic), Local NLP, and Cloud
 * ============================================ */
window.AIProvider = (function() {
  const SETTINGS_KEY = 'mj_ai_settings';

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
  
  const CURRENT_CONSENT_VERSION = '2.0';

  const DEFAULT_SETTINGS = {
    mode: 'local', // 'cloud' (managed monthly allowance), 'byok', 'local'
    provider: 'openai', // 'openai', 'groq', 'anthropic'
    apiKey: '',
    wordingMode: 'clearer', // 'clearer', 'grammar_only'
    preserveStyle: true,
    confirmApply: true, // approval is mandatory; stored prefs cannot turn it off
    autoMetadata: false,
    allowRemote: false
  };

  let settings = { ...DEFAULT_SETTINGS };

  function loadSettings() {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          settings = {
            ...DEFAULT_SETTINGS,
            ...parsed,
            confirmApply: true
          };
          // Existing users who never chose a setting also get safe defaults
          if (parsed.mode === undefined) settings.mode = 'local';
          if (parsed.allowRemote === undefined) settings.allowRemote = false;
          if (parsed.autoMetadata === undefined) settings.autoMetadata = false;
        } else {
          settings = { ...DEFAULT_SETTINGS };
        }
      } else {
        settings = { ...DEFAULT_SETTINGS };
      }
      settings.confirmApply = true;
    } catch (e) {
      console.error('Failed to load AI settings', e);
      settings = { ...DEFAULT_SETTINGS };
    }
  }
  loadSettings();

  function tSafe(key, fallback) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key);
      if (val && val !== key) return val;
    }
    return fallback;
  }

  function saveSettings() {
    return persistSettings(true);
  }

  // announce=false keeps a silent path silent on success but still says so on failure.
  function persistSettings(announce) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (err) {
      // The switch has already moved, and the handlers set the value in memory before
      // saving. Put the stored settings back and say the change did not save, or the
      // screen shows a preference the device never kept.
      let stored = null;
      try {
        stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      } catch (readErr) {
        stored = null;
      }
      settings = Object.assign({}, DEFAULT_SETTINGS, stored && typeof stored === 'object' ? stored : {});
      try {
        syncUIFromSettings();
      } catch (syncErr) {
        // The controls keep their old value if they cannot be reached.
      }
      if (window.App && window.App.showToast) {
        window.App.showToast(tSafe('storage.write_failed_banner', 'Changes are not being saved right now. Try again in a moment.'), 'error');
      }
      return false;
    }
    if (announce && window.App && window.App.showToast) {
      window.App.showToast(tSafe('toast.ai_settings_saved', 'AI settings saved on this device'), 'success', { source: 'settings-save' });
    }
    return true;
  }

  function syncUIFromSettings() {
    const modeEl = document.getElementById('ai-mode-select');
    if (modeEl) modeEl.value = settings.mode || 'local';

    const provEl = document.getElementById('ai-provider-select');
    if (provEl) provEl.value = settings.provider || 'openai';

    const keyEl = document.getElementById('ai-api-key');
    if (keyEl) keyEl.value = settings.apiKey || '';

    const wordingEl = document.getElementById('ai-wording-mode');
    if (wordingEl) wordingEl.value = settings.wordingMode || 'clearer';

    const styleEl = document.getElementById('ai-preserve-style');
    if (styleEl) styleEl.checked = settings.preserveStyle !== false;

    const metaEl = document.getElementById('ai-auto-metadata');
    if (metaEl) metaEl.checked = Boolean(settings.autoMetadata);

    const remoteEl = document.getElementById('ai-allow-remote');
    if (remoteEl) remoteEl.checked = Boolean(settings.allowRemote);

    toggleBYOKPanel((settings.mode || 'local') === 'byok');
  }

  function readSettingsFromUI() {
    const modeEl = document.getElementById('ai-mode-select');
    if (modeEl) settings.mode = modeEl.value;

    const provEl = document.getElementById('ai-provider-select');
    if (provEl) settings.provider = provEl.value;

    const keyEl = document.getElementById('ai-api-key');
    if (keyEl) settings.apiKey = keyEl.value.trim();

    const wordingEl = document.getElementById('ai-wording-mode');
    if (wordingEl) settings.wordingMode = wordingEl.value;

    const styleEl = document.getElementById('ai-preserve-style');
    if (styleEl) settings.preserveStyle = styleEl.checked;

    settings.confirmApply = true;

    const metaEl = document.getElementById('ai-auto-metadata');
    if (metaEl) settings.autoMetadata = metaEl.checked;

    const remoteEl = document.getElementById('ai-allow-remote');
    if (remoteEl) settings.allowRemote = remoteEl.checked;
  }

  function initUI() {
    loadSettings();

    const settingsBtn = document.getElementById('settings-btn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', () => {
        syncUIFromSettings();
      });
    }

    const modeSelect = document.getElementById('ai-mode-select');
    if (modeSelect) {
      modeSelect.addEventListener('change', async (e) => {
        const newMode = e.target.value;
        if (newMode === 'cloud') {
          let user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
          if (!user && window.SupabaseClient && window.SupabaseClient.client && window.SupabaseClient.client.auth && typeof window.SupabaseClient.client.auth.getSession === 'function') {
            try {
              const sessRes = await window.SupabaseClient.client.auth.getSession();
              user = sessRes && sessRes.data && sessRes.data.session ? sessRes.data.session.user : null;
            } catch (err) {}
          }
          if (!user) {
            settings.mode = 'local';
            settings.allowRemote = false;
            toggleBYOKPanel(false);
            try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (err) {}
            syncUIFromSettings();
            showSignUpToast();
            return;
          }

          const allowed = await promptCloudConsent();
          if (allowed) {
            settings.mode = 'cloud';
            settings.allowRemote = true;

            if (user && user.id && window.SupabaseClient && window.SupabaseClient.client && typeof window.SupabaseClient.client.from === 'function') {
              try {
                await window.SupabaseClient.client
                  .from('user_ai_settings')
                  .upsert({
                    user_id: user.id,
                    cloud_consent_granted: true,
                    consent_version: CURRENT_CONSENT_VERSION,
                    consent_timestamp: new Date().toISOString(),
                    writing_style_prefs: {
                      wordingMode: settings.wordingMode || 'clearer',
                      preserveStyle: settings.preserveStyle !== false,
                      confirmApply: true
                    }
                  });
              } catch (err) {
                console.warn('Could not sync user_ai_settings consent:', err);
              }
            }

            toggleBYOKPanel(false);
            saveSettings();
            syncUIFromSettings();
          } else {
            settings.mode = 'local';
            toggleBYOKPanel(false);
            saveSettings();
            syncUIFromSettings();
          }
          return;
        }

        settings.mode = newMode;
        toggleBYOKPanel(newMode === 'byok');
        saveSettings();
      });
    }

    const provSelect = document.getElementById('ai-provider-select');
    if (provSelect) {
      provSelect.addEventListener('change', (e) => {
        settings.provider = e.target.value;
        saveSettings();
      });
    }

    const wordingSelect = document.getElementById('ai-wording-mode');
    if (wordingSelect) {
      wordingSelect.addEventListener('change', (e) => {
        settings.wordingMode = e.target.value;
        saveSettings();
      });
    }

    const styleToggle = document.getElementById('ai-preserve-style');
    if (styleToggle) {
      styleToggle.addEventListener('change', (e) => {
        settings.preserveStyle = e.target.checked;
        saveSettings();
      });
    }

    const metaToggle = document.getElementById('ai-auto-metadata');
    if (metaToggle) {
      metaToggle.addEventListener('change', (e) => {
        settings.autoMetadata = e.target.checked;
        saveSettings();
      });
    }

    const remoteToggle = document.getElementById('ai-allow-remote');
    if (remoteToggle) {
      remoteToggle.addEventListener('change', (e) => {
        settings.allowRemote = e.target.checked;
        saveSettings();
      });
    }

    const clearKeysBtn = document.getElementById('btn-clear-ai-keys');
    if (clearKeysBtn) {
      clearKeysBtn.addEventListener('click', clearCredentials);
    }

    const auditBtn = document.getElementById('btn-privacy-audit');
    if (auditBtn) {
      auditBtn.addEventListener('click', exportPrivacyAudit);
    }

    const saveBtn = document.getElementById('save-settings-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        readSettingsFromUI();
        saveSettings();
      });
    }
  }

  // Clearing on the device must also withdraw the consent recorded for the account.
  // Otherwise the next cloud request finds consent still granted and never asks again.
  async function revokeCloudConsent() {
    const user = window.Auth && typeof window.Auth.getUser === 'function' ? window.Auth.getUser() : null;
    const client = window.SupabaseClient && window.SupabaseClient.client;
    if (!user || !user.id || !client || typeof client.from !== 'function') return true;
    try {
      const { error } = await client
        .from('user_ai_settings')
        .update({ cloud_consent_granted: false, consent_timestamp: new Date().toISOString() })
        .eq('user_id', user.id);
      if (error) {
        console.warn('Could not revoke cloud consent:', error);
        return false;
      }
      return true;
    } catch (e) {
      console.warn('Could not revoke cloud consent:', e);
      return false;
    }
  }

  function clearCredentials() {
    settings.apiKey = '';
    settings.mode = 'local';
    settings.allowRemote = false;
    settings.autoMetadata = false;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    localStorage.removeItem('mj_ai_remote_consent');
    syncUIFromSettings();
    const announce = (revoked) => {
      if (!window.App || !window.App.showToast) return;
      if (!revoked) {
        // The keys are gone locally but the account still records consent.
        const key = 'ai.consent_revoke_failed';
        const fallback = 'AI keys cleared on this device, but the cloud consent on your account could not be withdrawn. Try again in a moment.';
        const label = window.I18n && typeof window.I18n.t === 'function' ? window.I18n.t(key) : '';
        window.App.showToast(label && label !== key ? label : fallback, 'warning');
        return;
      }
      window.App.showToast('All stored AI keys and remote consent tokens cleared.', 'success');
    };
    revokeCloudConsent().then(announce, () => announce(false));
  }

  function exportPrivacyAudit() {
    const allData = window.MJStorage ? window.MJStorage.getAllItems() : {};
    const audit = {
      title: "My Journey — Privacy & Data Audit Report",
      generatedAt: new Date().toISOString(),
      storageType: "Client-side LocalStorage + Optional User Supabase Database",
      localEntityCounts: {
        notes: (allData.braindump || []).length,
        habits: (allData.habits || []).length,
        goals: (allData.goals || []).length,
        tasks: (allData.tasks || []).length,
        journal: (allData.journal || []).length,
        events: (allData.events || []).length
      },
      aiConfiguration: {
        mode: settings.mode || 'local',
        allowRemote: settings.allowRemote !== false,
        provider: settings.mode === 'byok' ? (settings.provider || 'openai') : 'none (local heuristic engine)',
        hasApiKeyStored: Boolean(settings.apiKey),
        remoteConsentGranted: Boolean(localStorage.getItem('mj_ai_remote_consent'))
      },
      offlineSyncStatus: {
        isOnline: navigator.onLine,
        pendingOfflineOperationsCount: (window.Auth && window.Auth.getPendingOfflineQueue ? window.Auth.getPendingOfflineQueue().length : 0)
      },
      telemetry: "Zero third-party trackers. Zero analytics scripts. Full client-side isolation."
    };

    const blob = new Blob([JSON.stringify(audit, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-journey-privacy-audit-${getLocalDateStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    if (window.App && window.App.showToast) {
      window.App.showToast('Privacy audit report downloaded.', 'success');
    }
  }

  function toggleBYOKPanel(show) {
    const panel = document.getElementById('byok-settings-panel');
    if (panel) panel.style.display = show ? 'block' : 'none';
  }

  // ---- Cloud Gateway & Consent Management ----

  let customConsentHandler = null;

  function setConsentHandler(fn) {
    customConsentHandler = fn;
  }

  function ensureCloudConsentModal() {
    if (typeof document === 'undefined') return null;
    let modal = document.getElementById('modal-ai-cloud-consent');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'modal-ai-cloud-consent';
      modal.className = 'modal-overlay';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'ai-cloud-consent-title');
      modal.setAttribute('aria-describedby', 'ai-cloud-consent-desc');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('tabindex', '-1');

      const content = document.createElement('div');
      content.className = 'modal-content modal-sm';

      const header = document.createElement('div');
      header.className = 'modal-header';

      const title = document.createElement('h3');
      title.id = 'ai-cloud-consent-title';
      title.setAttribute('data-i18n', 'ai.cloud_consent_title');
      title.textContent = 'Enable Cloud AI Processing?';
      header.appendChild(title);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'modal-close';
      closeBtn.id = 'ai-cloud-consent-close-btn';
      closeBtn.setAttribute('data-close-modal', 'modal-ai-cloud-consent');
      closeBtn.setAttribute('data-i18n-aria-label', 'common.close');
      closeBtn.setAttribute('aria-label', 'Close');
      closeBtn.innerHTML = '<svg class="lucide" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18M6 6l12 12"/></svg>';
      header.appendChild(closeBtn);

      content.appendChild(header);

      const body = document.createElement('div');
      body.className = 'modal-body';
      const desc = document.createElement('p');
      desc.id = 'ai-cloud-consent-desc';
      desc.setAttribute('data-i18n', 'ai.cloud_consent_body');
      desc.textContent = 'To provide advanced suggestions, your note or journal text snippet is sent securely to our cloud AI gateway. For Ask My Notes, your question and the text of up to 5 of your notes that match your question are sent. Cloud AI is completely optional. If you decline, all writing tools stay local on this device with zero data transmitted.';
      body.appendChild(desc);
      content.appendChild(body);

      const footer = document.createElement('div');
      footer.className = 'modal-footer';
      footer.style.display = 'flex';
      footer.style.justifyContent = 'flex-end';
      footer.style.gap = '0.5rem';

      const declineBtn = document.createElement('button');
      declineBtn.type = 'button';
      declineBtn.className = 'btn btn-secondary';
      declineBtn.id = 'ai-cloud-consent-decline-btn';
      declineBtn.setAttribute('data-initial-focus', '');
      declineBtn.setAttribute('data-close-modal', 'modal-ai-cloud-consent');
      declineBtn.setAttribute('data-i18n', 'ai.cloud_consent_decline');
      declineBtn.textContent = 'Keep Local';
      footer.appendChild(declineBtn);

      const allowBtn = document.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'btn btn-primary';
      allowBtn.id = 'ai-cloud-consent-allow-btn';
      allowBtn.setAttribute('data-i18n', 'ai.cloud_consent_allow');
      allowBtn.textContent = 'Allow Cloud AI';
      footer.appendChild(allowBtn);

      content.appendChild(footer);
      modal.appendChild(content);

      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(modal);
      }
    }
    return modal;
  }

  function promptCloudConsent() {
    if (typeof customConsentHandler === 'function') {
      return Promise.resolve(customConsentHandler());
    }

    return new Promise((resolve) => {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
        return resolve(false);
      }

      const modal = ensureCloudConsentModal();
      if (!modal) {
        return resolve(false);
      }

      const allowBtn = document.getElementById('ai-cloud-consent-allow-btn');
      const declineBtn = document.getElementById('ai-cloud-consent-decline-btn');
      const closeBtn = document.getElementById('ai-cloud-consent-close-btn');

      if (typeof window.I18n !== 'undefined' && typeof window.I18n.translateDOM === 'function') {
        window.I18n.translateDOM(modal);
      }

      // A replacement prompt reuses the open modal and its history entry.
      if (modal.dismissCloudConsent) modal.dismissCloudConsent();

      let settled = false;

      function dismiss() {
        finish(false, false);
      }

      function finish(allowed, closeModal = true) {
        if (settled) return;
        settled = true;
        delete modal.dismissCloudConsent;

        if (allowBtn) allowBtn.removeEventListener('click', onAllow);
        if (declineBtn) declineBtn.removeEventListener('click', onDecline);
        if (closeBtn) closeBtn.removeEventListener('click', onDecline);
        modal.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKeyDown);

        if (!closeModal) return resolve(false);

        if (window.App && typeof window.App.closeModal === 'function') {
          window.App.closeModal('modal-ai-cloud-consent');
        } else {
          modal.classList.remove('active');
          modal.setAttribute('aria-hidden', 'true');
        }

        resolve(Boolean(allowed));
      }

      function onAllow(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        finish(true);
      }

      function onDecline(e) {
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
          finish(false);
        }
      }

      modal.dismissCloudConsent = dismiss;
      if (allowBtn) allowBtn.addEventListener('click', onAllow);
      if (declineBtn) declineBtn.addEventListener('click', onDecline);
      if (closeBtn) closeBtn.addEventListener('click', onDecline);
      modal.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKeyDown);

      if (window.App && typeof window.App.openModal === 'function') {
        window.App.openModal('modal-ai-cloud-consent');
      } else {
        modal.classList.add('active');
        modal.setAttribute('aria-hidden', 'false');
        if (declineBtn && typeof declineBtn.focus === 'function') {
          declineBtn.focus();
        }
      }
    });
  }

  async function ensureCloudConsent() {
    loadSettings();
    if (settings.mode !== 'cloud' || !settings.allowRemote) {
      return false;
    }

    if (!window.SupabaseClient || !window.SupabaseClient.client) {
      return false;
    }

    let user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    if (!user && window.SupabaseClient.client.auth) {
      try {
        const sessRes = await window.SupabaseClient.client.auth.getSession();
        user = sessRes && sessRes.data && sessRes.data.session ? sessRes.data.session.user : null;
      } catch (e) {}
    }

    if (!user || !user.id || typeof window.SupabaseClient.client.from !== 'function') {
      return false;
    }

    try {
      const { data } = await window.SupabaseClient.client
        .from('user_ai_settings')
        .select('cloud_consent_granted, consent_version')
        .eq('user_id', user.id)
        .maybeSingle();

      if (data && data.cloud_consent_granted === true && data.consent_version === CURRENT_CONSENT_VERSION) {
        return true;
      }
    } catch (e) {
      console.warn('Could not check user_ai_settings consent:', e);
      return false;
    }

    // First use: show a clear first-use consent dialog
    const allowed = await promptCloudConsent();
    if (!allowed) {
      // If they decline, send nothing and keep using local mode
      settings.mode = 'local';
      saveSettings();
      syncUIFromSettings();
      return false;
    }

    // Only write consent after the user taps Allow
    try {
      await window.SupabaseClient.client
        .from('user_ai_settings')
        .upsert({
          user_id: user.id,
          cloud_consent_granted: true,
          consent_version: CURRENT_CONSENT_VERSION,
          consent_timestamp: new Date().toISOString(),
          writing_style_prefs: {
            wordingMode: settings.wordingMode || 'clearer',
            preserveStyle: settings.preserveStyle !== false,
            confirmApply: true
          }
        });
      return true;
    } catch (e) {
      console.warn('Could not sync user_ai_settings consent:', e);
      return false;
    }
  }

  function getSignUpPromptMessage() {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const translated = window.I18n.t('settings.ai_signup_prompt');
      if (translated && translated !== 'settings.ai_signup_prompt') return translated;
    }
    return 'Sign up to try this feature';
  }

  function getSignUpCtaLabel() {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const translated = window.I18n.t('settings.ai_signup_cta');
      if (translated && translated !== 'settings.ai_signup_cta') return translated;
    }
    return 'Sign up';
  }

  function showSignUpToast() {
    if (typeof window === 'undefined' || !window.App || typeof window.App.showToast !== 'function') return;
    window.App.showToast(getSignUpPromptMessage(), 'warning', {
      actionLabel: getSignUpCtaLabel(),
      onAction: () => {
        if (window.App && typeof window.App.closeModal === 'function') {
          window.App.closeModal('modal-settings');
        }
        if (window.Auth && typeof window.Auth.openSignUp === 'function') {
          window.Auth.openSignUp();
        } else if (window.Auth && typeof window.Auth.openSignIn === 'function') {
          window.Auth.openSignIn();
        }
      }
    });
  }

  async function callGateway(operation, text, context) {
    loadSettings();
    if (settings.mode !== 'cloud' || !settings.allowRemote) {
      throw new Error('Cloud AI processing requires mode cloud and allowRemote enabled.');
    }

    if (!window.SupabaseClient || !window.SupabaseClient.client) {
      const currentUser = window.Auth && typeof window.Auth.getUser === 'function' ? window.Auth.getUser() : null;
      if (!currentUser) {
        const msg = getSignUpPromptMessage();
        if (!settings.apiKey) showSignUpToast();
        const err = new Error(msg);
        err.requiresAuth = true;
        throw err;
      }
      throw new Error('Supabase client is not loaded.');
    }

    const { data: { session } } = await window.SupabaseClient.client.auth.getSession();
    if (!session || !session.access_token) {
      const msg = getSignUpPromptMessage();
      if (!settings.apiKey) showSignUpToast();
      const err = new Error(msg);
      err.requiresAuth = true;
      throw err;
    }

    const consentGranted = await ensureCloudConsent();
    if (!consentGranted) {
      throw new Error('Cloud AI processing requires your explicit consent.');
    }

    const gatewayUrl = 'https://nikgaqbtuahtncbujgsn.supabase.co/functions/v1/ai-gateway';
    const idempotencyKey = window.MJStorage && window.MJStorage.generateId ? window.MJStorage.generateId() : crypto.randomUUID();

    const res = await fetch(gatewayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`
      },
      body: JSON.stringify({
        operation,
        text,
        context: {
          wordingMode: settings.wordingMode,
          preserveStyle: settings.preserveStyle,
          ...context
        },
        idempotencyKey
      })
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (data.error === 'rate_limited') {
        const rateLimitMsg = getRateLimitedMessage();
        if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
          window.App.showToast(rateLimitMsg, 'warning');
        }
        const err = new Error(rateLimitMsg);
        err.rateLimited = true;
        err.noByokFallback = true;
        err.retryAfterSeconds = data.retryAfterSeconds;
        throw err;
      }
      if (data.error === 'quota_exceeded') {
        const resetDate = window.Entitlements ? window.Entitlements.formatResetDate(data.periodEnd) : 'next month';
        const availCredits = data.availableCredits != null ? data.availableCredits : 0;
        const key = 'ai.quota_exceeded';
        const fallback = `Monthly AI credit limit reached (${availCredits} available). Credits reset on ${resetDate} (UTC). Your notes and local features remain completely accessible.`;
        const label = window.I18n && typeof window.I18n.t === 'function'
          ? window.I18n.t(key, { available: availCredits, date: resetDate })
          : '';
        throw new Error(label && label !== key ? label : fallback);
      }
      if (res.status === 429) {
        // A 429 that does not say the allowance is spent is a rate limit, not an
        // empty month. Saying otherwise tells the user to wait for a reset they do
        // not need.
        const rateLimitMsg = getRateLimitedMessage();
        if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
          window.App.showToast(rateLimitMsg, 'warning');
        }
        const err = new Error(rateLimitMsg);
        err.rateLimited = true;
        err.noByokFallback = true;
        err.retryAfterSeconds = data.retryAfterSeconds;
        throw err;
      }
      if (data.error === 'consent_required') {
        throw new Error('Cloud AI consent is required. Please check "Allow Remote AI Processing" in Settings.');
      }
      if (
        data.error === 'idempotency_conflict' ||
        data.error === 'idempotent_in_progress' ||
        data.error === 'idempotency_replay_rejected'
      ) {
        const err = new Error(data.message || getIdempotentReplayMessage());
        err.noByokFallback = true;
        err.idempotentReplay = true;
        throw err;
      }
      throw new Error(data.message || `AI Gateway Error: ${res.status}`);
    }

    if (window.Entitlements && window.Entitlements.refresh) {
      window.Entitlements.refresh();
    }

    if (data && data.idempotent === true && (data.result === undefined || data.result === null || data.result === '')) {
      const replayMsg = getIdempotentReplayMessage();
      if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
        window.App.showToast(replayMsg, 'info');
      }
      const err = new Error(replayMsg);
      err.idempotentReplay = true;
      err.noByokFallback = true;
      throw err;
    }

    return data.result;
  }

  // ---- Providers ----

  async function callOpenAICompatible(url, model, systemPrompt, userText, apiKey) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userText }
        ],
        temperature: 0.7
      })
    });
    
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error((errorData.error && errorData.error.message) || `API Error: ${res.status}`);
    }
    
    const data = await res.json();
    return data.choices[0].message.content;
  }

  async function callAnthropic(systemPrompt, userText, apiKey) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerously-allow-browser': 'true'
      },
      body: JSON.stringify({
        model: 'claude-3-haiku-20240307',
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: 'user', content: userText }]
      })
    });
    
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error((errorData.error && errorData.error.message) || `API Error: ${res.status}`);
    }
    
    const data = await res.json();
    return data.content[0].text;
  }

  // ---- Local Heuristic Fallbacks (Active when offline or no API key) ----
  function correctGrammarLocal(text) {
    if (!text) return '';
    let str = text;
    const replacements = [
      [/\bteh\b/gi, 'the'],
      [/\badn\b/gi, 'and'],
      [/\bwaht\b/gi, 'what'],
      [/\btaht\b/gi, 'that'],
      [/\bwiht\b/gi, 'with'],
      [/\brecieve\b/gi, 'receive'],
      [/\bseperate\b/gi, 'separate'],
      [/\bdefinately\b/gi, 'definitely'],
      [/\boccured\b/gi, 'occurred'],
      [/\bim\b/g, "I'm"],
      [/\bi\b/g, 'I'],
      [/\bdont\b/gi, "don't"],
      [/\bcant\b/gi, "can't"],
      [/\bwont\b/gi, "won't"],
      [/\bdidnt\b/gi, "didn't"],
      [/\bdoesnt\b/gi, "doesn't"],
      [/\bhavent\b/gi, "haven't"],
      [/\bhasnt\b/gi, "hasn't"],
      [/\bisnt\b/gi, "isn't"],
      [/\barent\b/gi, "aren't"],
      [/\bwasnt\b/gi, "wasn't"],
      [/\bwerent\b/gi, "weren't"],
      [/\byoure\b/gi, "you're"],
      [/\btheyre\b/gi, "they're"],
      [/\bweve\b/gi, "we've"],
      [/\bcoult\b/gi, 'could'],
      [/\s+([,\.!?;:])/g, '$1'],
      [/\b([a-z]+)\s+\1\b/gi, '$1']
    ];
    for (const [pattern, rep] of replacements) {
      str = str.replace(pattern, rep);
    }
    str = str.replace(/(^\s*|[.!?]\s+)([a-z])/g, (m, p1, p2) => p1 + p2.toUpperCase());
    if (/[a-zA-Z0-9]$/.test(str.trim())) {
      str = str.trim() + '.';
    }
    return str;
  }

  function refineVoiceLocal(text) {
    if (!text) return '';
    let str = correctGrammarLocal(text);
    str = str.replace(/[ \t]+/g, ' ');
    str = str.replace(/\n\s*\n\s*\n+/g, '\n\n');
    return str.trim();
  }

  function summarizeLocal(text) {
    if (!text) return '';
    const clean = text.replace(/<[^>]*>?/gm, '').trim();
    const sentences = clean.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 10);
    if (sentences.length <= 2) return clean;
    const core = sentences[0];
    const points = sentences.slice(1, 4).map(s => `- ${s.trim()}`).join('\n');
    return `${core}\n\nKey Takeaways:\n${points}`;
  }

  function extractTasksLocal(text) {
    if (!text) return [];
    const clean = text.replace(/<[^>]*>?/gm, '').trim();
    const lines = clean.split(/\r?\n/);
    const tasks = [];
    const taskKeywords = [
      /^(?:[-*•]\s*(?:\[[\sXx]?\]\s*)?)(.+)$/,
      /^(?:todo|task|action):\s*(.+)$/i,
      /\b(?:need to|have to|must|remember to|don't forget to|make sure to)\s+([^.,;\n]+)/i,
      /^(?:call|email|send|buy|finish|schedule|submit|prepare|write|fix|review|update)\s+([^.,;\n]+)/i
    ];

    for (let line of lines) {
      line = line.trim();
      if (!line) continue;
      for (const regex of taskKeywords) {
        const match = line.match(regex);
        if (match && match[1]) {
          let taskTitle = match[1].trim();
          taskTitle = taskTitle.charAt(0).toUpperCase() + taskTitle.slice(1);
          taskTitle = taskTitle.replace(/[.!?]+$/, '');
          let priority = 'medium';
          if (/\b(urgent|asap|today|important|critical)\b/i.test(line)) priority = 'high';
          else if (/\b(someday|later|minor|maybe)\b/i.test(line)) priority = 'low';

          if (taskTitle.length > 3 && !tasks.some(t => t.title.toLowerCase() === taskTitle.toLowerCase())) {
            tasks.push({
              title: taskTitle,
              priority,
              dueDate: null,
              category: 'Personal'
            });
          }
          break;
        }
      }
    }
    return tasks;
  }

  function expandLocal(text) {
    if (!text) return '';
    const clean = text.replace(/<[^>]*>?/gm, '').trim();
    return `${clean}\n\nKey Considerations:\n- Explore actionable next steps.\n- Identify primary dependencies and resources needed.\n- Review milestones for practical execution.`;
  }

  function organizeBrainDumpLocal(text) {
    if (!text) return { summary: '', tasks: [], ideas: [], goals: [], habits: [], notes: '' };
    const clean = text.replace(/<[^>]*>?/gm, '').trim();
    const rawSegments = clean.split(/\r?\n/);
    const lines = [];
    for (const seg of rawSegments) {
      const trimmed = seg.trim();
      if (!trimmed) continue;
      const sentences = trimmed.split(/(?<=[.!?])\s+/).filter(Boolean);
      if (sentences.length > 1) {
        lines.push(...sentences);
      } else {
        lines.push(trimmed);
      }
    }

    const tasks = [];
    const ideas = [];
    const goals = [];
    const habits = [];
    const remainingNotes = [];

    const taskKeywords = [
      /^(?:[-*•]\s*(?:\[[\sXx]?\]\s*)?)(.+)$/,
      /^(?:todo|task|action):\s*(.+)$/i,
      /\b(?:need to|have to|must|remember to|don't forget to|make sure to)\s+([^.,;\n]+)/i,
      /^(?:call|email|send|buy|finish|schedule|submit|prepare|write|fix|review|update)\s+([^.,;\n]+)/i
    ];

    for (const line of lines) {
      // 1. Goal heuristic
      if (/^(?:goal|aim|target):\s*(.+)/i.test(line) || /\b(?:my goal is to|aiming to|want to achieve)\b/i.test(line)) {
        const goalTitle = line.replace(/^(?:goal|aim|target):\s*/i, '').trim();
        let cat = 'Personal';
        if (/\b(work|career|project|job|client|code)\b/i.test(line)) cat = 'Career';
        else if (/\b(health|run|workout|diet|exercise|sleep)\b/i.test(line)) cat = 'Health';
        goals.push({ title: goalTitle, category: cat });
        continue;
      }

      // 2. Habit heuristic
      if (/^(?:habit|routine|daily):\s*(.+)/i.test(line) || /\b(?:every day|daily|every morning|every evening)\b/i.test(line)) {
        const habitName = line.replace(/^(?:habit|routine|daily):\s*/i, '').trim();
        habits.push(habitName);
        continue;
      }

      // 3. Idea heuristic
      if (/^(?:idea|thought|concept):\s*(.+)/i.test(line) || /\b(?:what if|maybe we could|consider creating|thought:)\b/i.test(line)) {
        const ideaText = line.replace(/^(?:idea|thought|concept):\s*/i, '').trim();
        ideas.push(ideaText);
        continue;
      }

      // 4. Task heuristic
      let isTask = false;
      for (const regex of taskKeywords) {
        const match = line.match(regex);
        if (match && match[1]) {
          let taskTitle = match[1].trim();
          taskTitle = taskTitle.charAt(0).toUpperCase() + taskTitle.slice(1);
          taskTitle = taskTitle.replace(/[.!?]+$/, '');
          let priority = 'medium';
          if (/\b(urgent|asap|today|important|critical)\b/i.test(line)) priority = 'high';
          else if (/\b(someday|later|minor|maybe)\b/i.test(line)) priority = 'low';

          if (taskTitle.length > 2 && !tasks.some(t => t.title.toLowerCase() === taskTitle.toLowerCase())) {
            tasks.push({ title: taskTitle, priority, dueDate: null });
          }
          isTask = true;
          break;
        }
      }
      if (isTask) continue;

      // 5. Remaining note context
      remainingNotes.push(line);
    }

    const summary = lines.length > 0 ? (lines[0].replace(/[.!?]+$/, '') + '.') : 'Brain dump summary';

    return {
      summary,
      tasks,
      ideas,
      goals,
      habits,
      notes: remainingNotes.join('\n')
    };
  }

  function planGoalLocal(title, constraints) {
    const cleanTitle = (title || 'Personal Goal').trim();
    const timeframe = (constraints && constraints.deadline) ? 'Until scheduled deadline' : '30 days';

    const milestones = [
      {
        title: 'Phase 1: Setup, Baseline & Resources',
        targetDay: 7,
        tasks: [
          `Define scope and target metrics for "${cleanTitle}"`,
          'Gather necessary materials, tools, and schedule time blocks',
          'Establish a daily 15-minute tracking baseline'
        ]
      },
      {
        title: 'Phase 2: Core Execution & Consistency',
        targetDay: 21,
        tasks: [
          'Complete initial prototype or first major milestone deliverable',
          'Maintain regular check-in cadence for 14 consecutive days',
          'Eliminate identified friction points and distractions'
        ]
      },
      {
        title: 'Phase 3: Final Review, Refinement & Delivery',
        targetDay: 30,
        tasks: [
          'Audit progress against initial target metrics',
          'Refine deliverables and resolve remaining gaps',
          'Document learnings and celebrate completion'
        ]
      }
    ];

    const pitfalls = [
      'Overcommitting in the first week leading to fatigue. Keep daily steps small and sustainable.',
      'Failing to track daily progress. Review your goal dashboard every morning or evening.',
      'Letting unexpected blockers derail momentum. Adjust timelines rather than abandoning the goal.'
    ];

    return {
      goalTitle: cleanTitle,
      timeframe,
      milestones,
      pitfalls
    };
  }

  function generateInsightsLocal(metrics) {
    const totalHabits = (metrics && metrics.totalHabits != null) ? metrics.totalHabits : 0;
    const bestStreak = (metrics && metrics.bestStreak != null) ? metrics.bestStreak : 0;
    const completionRate = (metrics && metrics.completionRate7d != null) ? metrics.completionRate7d : 0;
    const totalGoals = (metrics && metrics.totalGoals != null) ? metrics.totalGoals : 0;
    const completedGoals = (metrics && metrics.completedGoals != null) ? metrics.completedGoals : 0;

    let consistencyObservation = '';
    if (completionRate >= 80) {
      consistencyObservation = `Your 7-day habit completion rate is outstanding at ${completionRate}%. You are maintaining strong momentum across ${totalHabits} active habit${totalHabits === 1 ? '' : 's'}, with your top streak standing at ${bestStreak} days.`;
    } else if (completionRate >= 50) {
      consistencyObservation = `Your 7-day habit completion rate is solid at ${completionRate}%. You have established consistent check-in habits across ${totalHabits} tracked habit${totalHabits === 1 ? '' : 's'}, with a peak streak of ${bestStreak} days.`;
    } else if (totalHabits > 0) {
      consistencyObservation = `Your 7-day habit completion rate is currently at ${completionRate}%. Rebuilding momentum with 1 or 2 core habits will help stabilize your streak (current best: ${bestStreak} days).`;
    } else {
      consistencyObservation = 'You do not have any habits logged yet. Adding 1-2 small daily habits is the fastest way to build steady momentum.';
    }

    let goalObservation = '';
    if (totalGoals > 0) {
      goalObservation = ` On goals, you have completed ${completedGoals} of ${totalGoals} objective${totalGoals === 1 ? '' : 's'}.`;
    }

    const nextSteps = [
      bestStreak > 3 ? `Protect your current ${bestStreak}-day streak by completing your priority habit before noon.` : 'Pick your single most impactful habit and check it off today.',
      totalGoals > 0 ? 'Review your active goal milestones and schedule 2 concrete subtasks for this week.' : 'Set one clear 30-day goal to focus your weekly efforts.'
    ];

    return `${consistencyObservation}${goalObservation}\n\nSuggested Next Steps:\n1. ${nextSteps[0]}\n2. ${nextSteps[1]}`;
  }

  function safeParseJSON(raw, fallback) {
    if (!raw) return fallback;
    if (typeof raw === 'object') return raw;
    let text = String(raw).trim();
    if (text.startsWith('```')) {
      text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    }
    const firstBrace = text.indexOf('{');
    const firstBracket = text.indexOf('[');
    let startIdx = -1;
    let endIdx = -1;

    if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
      startIdx = firstBrace;
      endIdx = text.lastIndexOf('}');
    } else if (firstBracket !== -1) {
      startIdx = firstBracket;
      endIdx = text.lastIndexOf(']');
    }

    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      text = text.substring(startIdx, endIdx + 1);
    }

    try {
      return JSON.parse(text);
    } catch (e) {
      return fallback;
    }
  }

  // ---- Public Abstraction ----

  // ---- BYOK Fallback Confirmation & Prompt ----

  let customConfirmHandler = null;

  function setConfirmHandler(fn) {
    customConfirmHandler = typeof fn === 'function' ? fn : null;
  }

  function getCloudUnavailableMessage() {
    if (typeof I18n !== 'undefined' && typeof I18n.t === 'function') {
      return I18n.t('ai.cloud_unavailable_toast');
    }
    return 'Cloud AI is unavailable.';
  }

  function getByokFailedMessage() {
    if (typeof I18n !== 'undefined' && typeof I18n.t === 'function') {
      return I18n.t('ai.byok_failed_toast');
    }
    return "Couldn't reach your provider. Check the key in Settings.";
  }

  function getRateLimitedMessage() {
    if (typeof I18n !== 'undefined' && typeof I18n.t === 'function') {
      return I18n.t('ai.rate_limited_toast');
    }
    if (typeof window !== 'undefined' && window.i18n && typeof window.i18n.t === 'function') {
      return window.i18n.t('ai.rate_limited_toast');
    }
    return "Too many requests. Try again in a moment.";
  }

  function getIdempotentReplayMessage() {
    if (typeof I18n !== 'undefined' && typeof I18n.t === 'function') {
      return I18n.t('ai.idempotent_replay_toast');
    }
    if (typeof window !== 'undefined' && window.i18n && typeof window.i18n.t === 'function') {
      return window.i18n.t('ai.idempotent_replay_toast');
    }
    return "This request was already processed. Please try again for a new result.";
  }

  function handleByokFallbackCancelled() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
      window.App.showToast(getCloudUnavailableMessage(), 'info');
    }
  }

  function handleByokCallFailed() {
    if (typeof window !== 'undefined' && window.App && typeof window.App.showToast === 'function') {
      window.App.showToast(getByokFailedMessage(), 'error');
    }
  }

  function ensureByokFallbackModal() {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    let modal = document.getElementById('modal-ai-byok-fallback');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'modal-ai-byok-fallback';
      modal.className = 'modal-overlay';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('tabindex', '-1');

      const content = document.createElement('div');
      content.className = 'modal-content modal-sm';

      const header = document.createElement('div');
      header.className = 'modal-header';

      const title = document.createElement('h3');
      title.id = 'ai-byok-fallback-title';
      title.textContent = 'Use your own AI key?';
      header.appendChild(title);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'modal-close';
      closeBtn.id = 'ai-byok-fallback-close-btn';
      closeBtn.setAttribute('aria-label', 'Cancel');
      closeBtn.innerHTML = '<i data-lucide="x" aria-hidden="true"></i>';
      header.appendChild(closeBtn);

      content.appendChild(header);

      const body = document.createElement('div');
      body.className = 'modal-body';
      const desc = document.createElement('p');
      desc.id = 'ai-byok-fallback-desc';
      desc.textContent = "Cloud AI isn't available. Your note would be sent to your provider with the key saved on this device. Nothing is sent to our servers.";
      body.appendChild(desc);
      content.appendChild(body);

      const footer = document.createElement('div');
      footer.className = 'modal-footer logout-dialog-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary';
      cancelBtn.id = 'ai-byok-fallback-cancel-btn';
      cancelBtn.textContent = 'Cancel';
      footer.appendChild(cancelBtn);

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn btn-primary';
      confirmBtn.id = 'ai-byok-fallback-confirm-btn';
      confirmBtn.textContent = 'Use my key';
      footer.appendChild(confirmBtn);

      content.appendChild(footer);
      modal.appendChild(content);

      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(modal);
      }
    }
    return modal;
  }

  function promptBYOKConfirm() {
    if (typeof customConfirmHandler === 'function') {
      return Promise.resolve(customConfirmHandler());
    }

    return new Promise((resolve) => {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
        return resolve(false);
      }

      const modal = ensureByokFallbackModal();
      if (!modal) {
        return resolve(false);
      }

      const titleEl = document.getElementById('ai-byok-fallback-title');
      const descEl = document.getElementById('ai-byok-fallback-desc');
      const confirmBtn = document.getElementById('ai-byok-fallback-confirm-btn');
      const cancelBtn = document.getElementById('ai-byok-fallback-cancel-btn');
      const closeBtn = document.getElementById('ai-byok-fallback-close-btn');

      if (typeof I18n !== 'undefined' && typeof I18n.t === 'function') {
        if (titleEl) titleEl.textContent = I18n.t('ai.byok_confirm_title');
        if (descEl) descEl.textContent = I18n.t('ai.byok_confirm_body');
        if (confirmBtn) confirmBtn.textContent = I18n.t('ai.byok_confirm_use_key');
        if (cancelBtn) cancelBtn.textContent = I18n.t('ai.byok_confirm_cancel');
      }

      let settled = false;

      function finish(result) {
        if (settled) return;
        settled = true;

        if (modal && modal.classList) {
          modal.classList.remove('active');
        }
        if (modal && typeof modal.setAttribute === 'function') {
          modal.setAttribute('aria-hidden', 'true');
        }

        if (confirmBtn && typeof confirmBtn.removeEventListener === 'function') {
          confirmBtn.removeEventListener('click', onConfirmClick);
        }
        if (cancelBtn && typeof cancelBtn.removeEventListener === 'function') {
          cancelBtn.removeEventListener('click', onCancelClick);
        }
        if (closeBtn && typeof closeBtn.removeEventListener === 'function') {
          closeBtn.removeEventListener('click', onCancelClick);
        }
        if (modal && typeof modal.removeEventListener === 'function') {
          modal.removeEventListener('click', onBackdropClick);
        }
        if (typeof document.removeEventListener === 'function') {
          document.removeEventListener('keydown', onKeyDown);
        }

        resolve(Boolean(result));
      }

      function onConfirmClick(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        finish(true);
      }

      function onCancelClick(e) {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        finish(false);
      }

      function onBackdropClick(e) {
        if (e && e.target === modal) {
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          finish(false);
        }
      }

      function onKeyDown(e) {
        if (e && e.key === 'Escape') {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          finish(false);
        }
      }

      if (confirmBtn && typeof confirmBtn.addEventListener === 'function') {
        confirmBtn.addEventListener('click', onConfirmClick);
      }
      if (cancelBtn && typeof cancelBtn.addEventListener === 'function') {
        cancelBtn.addEventListener('click', onCancelClick);
      }
      if (closeBtn && typeof closeBtn.addEventListener === 'function') {
        closeBtn.addEventListener('click', onCancelClick);
      }
      if (modal && typeof modal.addEventListener === 'function') {
        modal.addEventListener('click', onBackdropClick);
      }
      if (typeof document.addEventListener === 'function') {
        document.addEventListener('keydown', onKeyDown);
      }

      if (modal.classList) {
        modal.classList.add('active');
      }
      if (typeof modal.setAttribute === 'function') {
        modal.setAttribute('aria-hidden', 'false');
      }

      // Default Cancel: Cancel button receives focus
      if (cancelBtn && typeof cancelBtn.focus === 'function') {
        cancelBtn.focus();
      } else if (modal && typeof modal.focus === 'function') {
        modal.focus();
      }
    });
  }

  let fallbackInProgress = false;

  async function fallbackToBYOKWithConfirm(intent, text, context, originalErr) {
    if (originalErr && (originalErr.rateLimited || originalErr.noByokFallback || originalErr.idempotentReplay)) {
      throw originalErr;
    }
    if (!settings.apiKey) {
      if (originalErr) throw originalErr;
      throw new Error(getCloudUnavailableMessage());
    }

    if (fallbackInProgress) {
      const err = new Error(getCloudUnavailableMessage());
      err.fallbackAttempted = true;
      throw err;
    }

    fallbackInProgress = true;
    try {
      const confirmed = await promptBYOKConfirm();
      if (!confirmed) {
        handleByokFallbackCancelled();
        const cancelErr = new Error(getCloudUnavailableMessage());
        cancelErr.cancelled = true;
        cancelErr.fallbackAttempted = true;
        throw cancelErr;
      }

      try {
        if (typeof localStorage !== 'undefined' && localStorage.setItem) {
          localStorage.setItem('mj_ai_remote_consent', 'true');
        }
      } catch (_) {}

      try {
        return await callBYOK(intent, text, context, { skipConsentPrompt: true });
      } catch (byokErr) {
        handleByokCallFailed();
        const failureErr = byokErr instanceof Error ? byokErr : new Error(String(byokErr || getByokFailedMessage()));
        failureErr.fallbackAttempted = true;
        failureErr.byokFailed = true;
        throw failureErr;
      }
    } finally {
      fallbackInProgress = false;
    }
  }

  async function callBYOK(intent, text, context, options = {}) {
    const consentKey = 'mj_ai_remote_consent';
    if (!options.skipConsentPrompt && !localStorage.getItem(consentKey)) {
      const providerName = settings.provider === 'openai' ? 'OpenAI' : (settings.provider === 'groq' ? 'Groq' : 'Anthropic');
      const confirmed = window.confirm(
        `Privacy Notice:\n\nYou are about to send note text to ${providerName} for processing. Your prompt and note excerpts will be transmitted directly from your browser to ${providerName}'s servers.\n\nDo you want to proceed?`
      );
      if (!confirmed) {
        throw new Error('Remote AI request cancelled by user.');
      }
      localStorage.setItem(consentKey, 'true');
    }

    let systemPrompt = "You are a personalized writing assistant. Follow the user's intent precisely.";
    
    if (intent === 'grammar') {
      systemPrompt = "You are an expert copyeditor. Fix all spelling, grammar, punctuation, and typographical mistakes in the text. You must strictly preserve the author's original words, vocabulary, phrasing, and personal voice. Do NOT rewrite or rephrase. Output ONLY the corrected text, no quotes, no markdown fences, no preamble.";
    } else if (intent === 'refine') {
      systemPrompt = "You are a personal writing editor. Refine and polish the user's brain dump into clear, articulate, cohesive prose. You MUST preserve the author's unique personal voice, emotional tone, colloquialisms, and vocabulary. Do not sound corporate or robotic. Fix awkward phrasing and improve flow while staying completely authentic to the user's voice. Output ONLY the refined text.";
    } else if (intent === 'expand') {
      systemPrompt = "The user has provided a note or thought. Elucidate and expand upon the core idea by exploring logical next considerations, practical details, or related perspectives. Maintain the author's original tone and style. Do not use filler or corporate buzzwords. Output ONLY the expanded content.";
    } else if (intent === 'organize_dump') {
      systemPrompt = "Analyze the provided brain dump text and organize it into structured items. Return ONLY a valid JSON object matching this schema: {\"summary\": \"Brief note overview\", \"tasks\": [{\"title\": \"Task title\", \"priority\": \"high\"|\"medium\"|\"low\", \"dueDate\": null}], \"ideas\": [\"Idea string\"], \"goals\": [{\"title\": \"Goal title\", \"category\": \"Personal\"|\"Career\"|\"Health\"}], \"habits\": [\"Habit name\"], \"notes\": \"Remaining context\"}. Do not fabricate deadlines. Return raw JSON only.";
    } else if (intent === 'goal_plan') {
      systemPrompt = "Convert the user's goal statement into an actionable plan. Return ONLY a valid JSON object with the schema: {\"goalTitle\": \"Refined goal\", \"timeframe\": \"Estimated duration\", \"milestones\": [{\"title\": \"Milestone title\", \"targetDay\": 7, \"tasks\": [\"Actionable task 1\", \"Actionable task 2\"]}], \"pitfalls\": [\"Potential obstacle and mitigation\"]}. Return raw JSON only.";
    } else if (intent === 'insights') {
      systemPrompt = "The user has provided deterministic progress metrics (streaks, completion rates, category distributions). Explain what these computed facts indicate about the user's recent consistency and suggest 1-2 small, practical next steps. Do NOT invent statistics or make overconfident psychological claims. Be encouraging, concise, and realistic. Output ONLY the brief insight explanation.";
    } else if (intent === 'extract_tasks') {
      systemPrompt = "Analyze the following text and extract all actionable tasks and to-dos. Return ONLY a valid JSON array of objects with the schema: [{\"title\": \"Task title\", \"priority\": \"high\"|\"medium\"|\"low\", \"dueDate\": null, \"category\": \"Personal\"|\"Work\"}]. If a due date is explicitly mentioned, format as YYYY-MM-DD, otherwise null. Return ONLY the raw JSON array, with no markdown code fences or explanatory text.";
    } else if (intent === 'improve') {
      if (settings.wordingMode === 'grammar_only') {
        systemPrompt = "Fix spelling, grammar, and punctuation mistakes only. Do not alter phrasing or word choices. Output only the corrected text.";
      } else {
        systemPrompt = "Improve clarity, flow, and grammatical correctness while keeping the core meaning intact. Output only the improved text.";
      }
      if (settings.preserveStyle) {
        systemPrompt += " Maintain the author's original voice, colloquial style, tone, and rhythm.";
      }
    } else if (intent === 'rewrite') {
      systemPrompt = "Rewrite the text to make it clearer and more natural while preserving the core meaning. Output only the rewritten text.";
      if (settings.preserveStyle) {
        systemPrompt += " Maintain the author's personal voice and vocabulary.";
      }
    } else if (intent === 'mystyle') {
      systemPrompt = "Rewrite the text using the user's personal writing style profile.\n" + 
                     (context ? `Context Style: ${JSON.stringify(context)}\n` : '') +
                     "Output only the rewritten text.";
    } else if (intent === 'structured') {
      systemPrompt = "Convert the following brain dump into a clearly structured note with bullet points. Output only the formatted markdown.";
    } else if (intent === 'summarize') {
      systemPrompt = "Summarize the following note concisely. Keep the core ideas and key points. Output only the summary, nothing else.";
    } else if (intent === 'autotag') {
      systemPrompt = "Extract 3-5 short, relevant tags from the following note. Return ONLY a valid JSON array of lowercase strings. Example: [\"productivity\", \"backend\", \"deadline\"]. No explanation, no markdown.";
    } else if (intent === 'autotitle') {
      systemPrompt = "Read the following note and generate a short, catchy, and highly relevant title for it (maximum 5 words). Return ONLY the title text, no quotes, no explanation.";
    } else if (intent === 'asknotes') {
      systemPrompt = "You are a personal knowledge assistant. Answer the user's question based ONLY on the provided notes. If the answer is not in the notes, say 'I couldn't find anything about that in your notes.' Be concise and direct.";
    }

    try {
      if (settings.provider === 'openai') {
        return await callOpenAICompatible('https://api.openai.com/v1/chat/completions', 'gpt-4o-mini', systemPrompt, text, settings.apiKey);
      } else if (settings.provider === 'groq') {
        return await callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions', 'llama3-8b-8192', systemPrompt, text, settings.apiKey);
      } else if (settings.provider === 'anthropic') {
        return await callAnthropic(systemPrompt, text, settings.apiKey);
      }
    } catch (e) {
      console.error('AI Request failed:', e);
      throw e;
    }
  }

  function runLocalHeuristic(intent, text, context) {
    if (intent === 'grammar') return correctGrammarLocal(text);
    if (intent === 'refine' || intent === 'improve' || intent === 'rewrite') return refineVoiceLocal(text);
    if (intent === 'summarize') return summarizeLocal(text);
    if (intent === 'expand') return expandLocal(text);
    if (intent === 'organize_dump') return JSON.stringify(organizeBrainDumpLocal(text));
    if (intent === 'goal_plan') return JSON.stringify(planGoalLocal(text, context));
    if (intent === 'insights') return generateInsightsLocal(context && context.metrics ? context.metrics : {});
    if (intent === 'extract_tasks') return JSON.stringify(extractTasksLocal(text));
    if (intent === 'autotitle') {
      const firstLine = text.trim().split(/\n/)[0].replace(/<[^>]*>?/gm, '').trim();
      return firstLine.slice(0, 30) || 'Untitled Note';
    }
    if (intent === 'autotag') return JSON.stringify(['notes', 'personal']);
    if (intent === 'asknotes') {
      const currentUser = (typeof window !== 'undefined' && window.Auth && typeof window.Auth.getUser === 'function')
        ? window.Auth.getUser()
        : null;
      if (!currentUser) {
        const msg = getSignUpPromptMessage();
        showSignUpToast();
        const err = new Error(msg);
        err.requiresAuth = true;
        err.noByokFallback = true;
        throw err;
      }
      throw new Error('Ask My Notes requires an active network connection.');
    }
    return '';
  }

  async function dispatchRequest(intent, text, context) {
    loadSettings();
    // Fallback to local heuristic engine if offline, local mode, or no API key set
    const isOffline = (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') ? !navigator.onLine : false;
    const isLocalMode = settings.allowRemote === false ||
                        settings.mode === 'local' ||
                        isOffline ||
                        (settings.mode === 'byok' && !settings.apiKey);

    if (isLocalMode) {
      return runLocalHeuristic(intent, text, context);
    }

    // Managed Cloud AI Mode: require mode cloud AND allowRemote true
    if (settings.mode === 'cloud' && settings.allowRemote) {
      try {
        return await callGateway(intent, text, context);
      } catch (err) {
        if (err && (err.cancelled || err.fallbackAttempted || err.byokFailed || err.rateLimited || err.noByokFallback || err.idempotentReplay)) {
          throw err;
        }
        // Fallback to BYOK if user has custom key configured
        if (settings.apiKey) {
          return await fallbackToBYOKWithConfirm(intent, text, context, err);
        }
        if (settings.mode === 'local' || !settings.allowRemote) {
          return runLocalHeuristic(intent, text, context);
        }
        throw err;
      }
    }

    // Bring Your Own Key Mode
    return await callBYOK(intent, text, context);
  }

  return {
    initUI,
    dispatchRequest,
    callGateway,
    ensureCloudConsent,
    promptCloudConsent,
    setConsentHandler,
    correctGrammar: (text) => dispatchRequest('grammar', text),
    refineVoice: (text) => dispatchRequest('refine', text),
    expand: (text) => dispatchRequest('expand', text),
    organizeBrainDump: (text) => dispatchRequest('organize_dump', text),
    planGoal: (title, constraints) => dispatchRequest('goal_plan', title, constraints),
    generateInsights: (summary, context) => dispatchRequest('insights', summary, context),
    extractTasks: (text) => dispatchRequest('extract_tasks', text),
    correctGrammarLocal,
    refineVoiceLocal,
    summarizeLocal,
    expandLocal,
    organizeBrainDumpLocal,
    planGoalLocal,
    generateInsightsLocal,
    extractTasksLocal,
    safeParseJSON,
    improve: (text, ctx) => dispatchRequest('improve', text, ctx),
    rewrite: (text, ctx) => dispatchRequest('rewrite', text, ctx),
    myStyle: (text, ctx) => dispatchRequest('mystyle', text, ctx),
    structure: (text, ctx) => dispatchRequest('structured', text, ctx),
    summarize: (text) => dispatchRequest('summarize', text),
    autoTag: (text) => dispatchRequest('autotag', text),
    askNotes: (text) => dispatchRequest('asknotes', text),
    getSettings: () => settings,
    revokeRemoteConsent() {
      settings.allowRemote = false;
      const toggle = document.getElementById('ai-allow-remote');
      if (toggle) toggle.checked = false;
      // A refused save puts the stored value back and says so, so the switch cannot
      // keep showing a consent the device never recorded. Revoking stays silent on
      // success, as it was before.
      persistSettings(false);
    },
    CURRENT_CONSENT_VERSION,
    getConsentVersion: () => CURRENT_CONSENT_VERSION,
    setConfirmHandler,
    promptBYOKConfirm,
    fallbackToBYOKWithConfirm,
    getRateLimitedMessage,
    getIdempotentReplayMessage
  };
})();
