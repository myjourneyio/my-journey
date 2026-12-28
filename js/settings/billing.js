/* ============================================
 * Settings Module - Plan & Credits / Billing
 * ============================================ */

window.SettingsBilling = (function() {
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

  function updatePlanDisplay() {
    if (!window.Entitlements) return;

    const credits = window.Entitlements.getCredits();
    const isPlus = window.Entitlements.isPlus();
    const isSignedIn = Boolean(credits && credits.isAuthenticated);
    const resetDateStr = window.Entitlements.formatResetDate(credits.periodEnd);

    // 1. Plan & Credits Pane Elements
    const badge = document.getElementById('plan-status-badge');
    const title = document.getElementById('plan-status-title');
    const desc = document.getElementById('plan-status-desc');
    const creditsCount = document.getElementById('plan-credits-count');
    const creditsBar = document.getElementById('plan-credits-bar');
    const resetDate = document.getElementById('plan-reset-date');
    const upgradeBox = document.getElementById('plan-upgrade-box');
    const planSignUpBtn = document.getElementById('btn-plan-signup');

    if (badge) {
      if (!isSignedIn) {
        badge.textContent = t('settings.ai_plan_guest');
        badge.style.background = 'rgba(128, 128, 128, 0.14)';
        badge.style.color = 'var(--text-secondary)';
      } else {
        badge.textContent = isPlus ? t('settings.plan_plus_badge') : t('settings.plan_free_badge');
        badge.style.background = isPlus ? 'rgba(139, 92, 246, 0.15)' : 'rgba(91, 127, 255, 0.15)';
        badge.style.color = isPlus ? '#8B5CF6' : 'var(--accent-primary)';
      }
    }

    if (title) {
      title.textContent = isPlus ? t('settings.plan_plus_name') : t('settings.plan_free_name');
    }

    if (desc) {
      if (!isSignedIn) {
        const translated = t('settings.plan_guest_desc');
        desc.textContent = (translated && translated !== 'settings.plan_guest_desc')
          ? translated
          : 'All core notes, habits, goals, local backups, and exports are free forever. Sign up to try monthly cloud AI credits.';
      } else if (isPlus) {
        const translated = t('settings.plan_plus_desc');
        desc.textContent = (translated && translated !== 'settings.plan_plus_desc')
          ? translated
          : 'Active Plus subscription with 100 monthly AI credits and advanced capabilities.';
      } else {
        const translated = t('settings.plan_free_desc');
        desc.textContent = (translated && translated !== 'settings.plan_free_desc')
          ? translated
          : 'All core notes, habits, goals, local backups, and exports are free forever. Includes 5 AI credits each calendar month.';
      }
    }

    if (creditsCount) {
      creditsCount.textContent = t('settings.plan_credits_available', { available: credits.available, allocated: credits.allocated });
    }

    if (creditsBar) {
      const pct = (isSignedIn && credits.allocated > 0) ? Math.round((credits.available / credits.allocated) * 100) : 0;
      creditsBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
      creditsBar.style.background = (!isSignedIn || credits.available <= 1) ? 'var(--accent-warning, #926200)' : 'var(--accent-primary, #2A59FF)';
    }

    if (resetDate) {
      resetDate.textContent = isSignedIn
        ? t('settings.plan_credits_reset_auto', { date: resetDateStr })
        : t('settings.ai_signup_prompt');
    }

    if (planSignUpBtn) {
      planSignUpBtn.hidden = isSignedIn;
    }

    if (upgradeBox) {
      upgradeBox.style.display = isPlus ? 'none' : 'block';
    }

    if (window.Referrals && typeof window.Referrals.updateSettingsUI === 'function') {
      window.Referrals.updateSettingsUI();
    }

    // 2. Sync AI & Writing Pane Quota Banner via SettingsAI (or direct fallback)
    if (window.SettingsAI && typeof window.SettingsAI.updateQuotaBanner === 'function') {
      window.SettingsAI.updateQuotaBanner();
    } else {
      const aiQuotaCount = document.getElementById('ai-settings-quota-count');
      const aiQuotaBar = document.getElementById('ai-settings-quota-bar');
      const aiQuotaReset = document.getElementById('ai-settings-quota-reset');
      const aiPlanBadge = document.getElementById('ai-settings-plan-badge');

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
    }
  }

  function setupEventListeners() {
    const planSignUpBtn = document.getElementById('btn-plan-signup');
    if (planSignUpBtn) {
      planSignUpBtn.addEventListener('click', openSignUpFlow);
    }

    window.addEventListener('myjourney:entitlements-changed', () => {
      updatePlanDisplay();
    });
    window.addEventListener('myjourney:auth-changed', () => {
      updatePlanDisplay();
    });
    window.addEventListener('myjourney:locale-changed', () => {
      updatePlanDisplay();
    });
  }

  const module = {
    updatePlanDisplay,
    setupEventListeners
  };

  if (window.Settings) {
    window.Settings.billing = module;
    window.Settings.updatePlanDisplay = updatePlanDisplay;
  }

  return module;
})();
