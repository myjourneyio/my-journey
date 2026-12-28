/* ============================================
 * Settings Module - AI & Writing
 * ============================================ */

window.SettingsAI = (function() {
  function t(key, params) { return window.I18n ? window.I18n.t(key, params) : (key || ''); }

  function openSignUpFlow() {
    if (window.App && typeof window.App.closeModal === 'function') {
      window.App.closeModal('modal-settings');
    }
    if (window.Auth && typeof window.Auth.openSignUp === 'function') {
      window.Auth.openSignUp();
    } else if (window.Auth && typeof window.Auth.openSignIn === 'function') {
      window.Auth.openSignIn();
    }
  }

  function updateQuotaBanner() {
    if (!window.Entitlements) return;

    const credits = window.Entitlements.getCredits();
    const isPlus = window.Entitlements.isPlus();
    const isSignedIn = Boolean(credits && credits.isAuthenticated);
    const resetDateStr = window.Entitlements.formatResetDate(credits.periodEnd);

    // 2. AI & Writing Pane Quota Banner
    const aiQuotaCount = document.getElementById('ai-settings-quota-count');
    const aiQuotaBar = document.getElementById('ai-settings-quota-bar');
    const aiQuotaReset = document.getElementById('ai-settings-quota-reset');
    const aiPlanBadge = document.getElementById('ai-settings-plan-badge');
    const aiSignUpBtn = document.getElementById('btn-ai-signup');

    if (aiPlanBadge) {
      if (!isSignedIn) {
        aiPlanBadge.textContent = t('settings.ai_plan_guest');
        aiPlanBadge.style.background = 'rgba(128, 128, 128, 0.14)';
        aiPlanBadge.style.color = 'var(--text-secondary)';
      } else {
        aiPlanBadge.textContent = isPlus ? t('settings.ai_plan_plus') : t('settings.ai_plan_free');
        aiPlanBadge.style.background = isPlus ? 'rgba(139, 92, 246, 0.15)' : 'rgba(91, 127, 255, 0.15)';
        aiPlanBadge.style.color = isPlus ? '#8B5CF6' : 'var(--accent-primary)';
      }
    }

    if (aiQuotaCount) {
      aiQuotaCount.textContent = t('settings.ai_credits_count', { available: credits.available, allocated: credits.allocated });
    }
    if (aiQuotaBar) {
      const pct = (isSignedIn && credits.allocated > 0) ? Math.round((credits.available / credits.allocated) * 100) : 0;
      aiQuotaBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
      aiQuotaBar.style.background = (!isSignedIn || credits.available <= 1) ? 'var(--accent-warning, #926200)' : 'var(--accent-primary, #2A59FF)';
    }
    if (aiQuotaReset) {
      aiQuotaReset.textContent = isSignedIn
        ? t('settings.ai_credits_reset_short', { date: resetDateStr })
        : t('settings.ai_signup_prompt');
    }
    if (aiSignUpBtn) {
      aiSignUpBtn.hidden = isSignedIn;
    }
  }

  function setupEventListeners() {
    const aiSignUpBtn = document.getElementById('btn-ai-signup');
    if (aiSignUpBtn) {
      aiSignUpBtn.addEventListener('click', openSignUpFlow);
    }

    const revokeAiConsentBtn = document.getElementById('btn-revoke-ai-consent');
    if (revokeAiConsentBtn) {
      revokeAiConsentBtn.addEventListener('click', () => {
        localStorage.removeItem('mj_ai_remote_consent');
        if (window.AIProvider) {
          window.AIProvider.revokeRemoteConsent();
        }
        if (window.App && window.App.showToast) {
          window.App.showToast('Remote AI processing consent revoked. Local heuristic mode active.', 'info');
        }
      });
    }

    window.addEventListener('myjourney:auth-changed', () => {
      updateQuotaBanner();
    });
    window.addEventListener('myjourney:locale-changed', () => {
      updateQuotaBanner();
    });
  }

  const module = {
    updateQuotaBanner,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.ai = module;
  }

  return module;
})();
