/* ============================================
 * Referrals Module — My Journey
 * Client-side referral handling:
 * - Captures ?ref=CODE from URL, stores in localStorage
 * - Validates code format (letters and digits, sensible length)
 * - Claims pending referral on user sign-in/up (fail-safe, retries on 503/network)
 * - Checks rewards when Settings opens and refreshes Plus entitlements
 * - Generates invite link and handles copy / navigator.share
 * Privacy: Never logs referral codes, user IDs, tokens, or user content.
 * ============================================ */

window.Referrals = (function() {
  const STORAGE_KEY_PENDING = 'mj_pending_referral_code';
  const REFERRAL_FUNCTION_URL = 'https://nikgaqbtuahtncbujgsn.supabase.co/functions/v1/referral';
  const PRODUCTION_BASE_URL = 'https://app.mjourny.com/';

  // In-memory cache of signed-in user's referral code
  let userReferralCode = null;
  let claimInProgress = false;
  let checkInProgress = false;
  let fetchCodeInProgress = false;
  let initialized = false;

  function t(key, params) {
    return window.I18n ? window.I18n.t(key, params) : (key || '');
  }

  /**
   * Code validation: letters and digits only, sensible length (4 to 16 characters).
   */
  function isValidReferralCode(code) {
    if (typeof code !== 'string') return false;
    const clean = code.trim();
    return /^[A-Za-z0-9]{4,16}$/.test(clean);
  }

  function getPendingCode() {
    try {
      return localStorage.getItem(STORAGE_KEY_PENDING) || null;
    } catch (_err) {
      return null;
    }
  }

  function setPendingCode(code) {
    try {
      if (!code) {
        localStorage.removeItem(STORAGE_KEY_PENDING);
      } else {
        localStorage.setItem(STORAGE_KEY_PENDING, code.trim().toUpperCase());
      }
    } catch (_err) {}
  }

  function clearPendingCode() {
    try {
      localStorage.removeItem(STORAGE_KEY_PENDING);
    } catch (_err) {}
  }

  /**
   * Captures ?ref=CODE from the URL on app load.
   * Validates format, stores locally, and strips the parameter from the address bar.
   */
  function captureInviteCodeFromUrl(urlOrSearch) {
    try {
      let searchStr = '';
      if (typeof urlOrSearch === 'string') {
        if (urlOrSearch.includes('?')) {
          searchStr = urlOrSearch.split('?')[1].split('#')[0];
        } else {
          searchStr = urlOrSearch;
        }
      } else if (typeof window !== 'undefined' && window.location && window.location.search) {
        searchStr = window.location.search;
      }

      if (!searchStr) return null;

      const params = new URLSearchParams(searchStr);
      const rawCode = params.get('ref');
      if (!rawCode) return null;

      if (isValidReferralCode(rawCode)) {
        const clean = rawCode.trim().toUpperCase();
        setPendingCode(clean);

        // Remove ?ref= from the address bar without reloading
        if (typeof window !== 'undefined' && window.location && window.history && window.history.replaceState) {
          const currentUrl = new URL(window.location.href);
          currentUrl.searchParams.delete('ref');
          const cleanUrl = currentUrl.pathname + (currentUrl.search ? currentUrl.search : '') + (currentUrl.hash || '');
          const pageTitle = (typeof document !== 'undefined' && document && document.title) || (window.document && window.document.title) || '';
          window.history.replaceState({}, pageTitle, cleanUrl);
        }
        return clean;
      }
      return null;
    } catch (_err) {
      return null;
    }
  }

  /**
   * Constructs the full invite link: production URL + ?ref=CODE
   */
  function getInviteLink(code, baseOverride) {
    let base = baseOverride;
    if (!base) {
      if (typeof window !== 'undefined' && window.location && window.location.origin) {
        const origin = window.location.origin;
        if (!origin.includes('localhost') && !origin.includes('127.0.0.1')) {
          base = `${origin}${window.location.pathname || '/'}`;
        }
      }
      if (!base) base = PRODUCTION_BASE_URL;
    }

    const cleanBase = base.split('?')[0].split('#')[0];
    const url = new URL(cleanBase);
    url.searchParams.set('ref', (code || '').trim().toUpperCase());
    return url.toString();
  }

  async function getAuthToken() {
    if (!window.SupabaseClient || !window.SupabaseClient.client) return null;
    try {
      const { data: { session } } = await window.SupabaseClient.client.auth.getSession();
      return session && session.access_token ? session.access_token : null;
    } catch (_err) {
      return null;
    }
  }

  /**
   * Claims a pending referral code after sign-in / sign-up.
   * On success or final rejection, clears pending code and displays a message.
   * On network failure or 503, retains the code for retry. Never blocks sign-in.
   */
  async function claimPendingCode(tokenOverride = null, fetchFn = (typeof fetch !== 'undefined' ? fetch : null), endpoint = REFERRAL_FUNCTION_URL) {
    const pendingCode = getPendingCode();
    if (!pendingCode) {
      return { handled: false, reason: 'no_pending_code' };
    }

    if (claimInProgress) {
      return { handled: false, reason: 'in_progress' };
    }
    claimInProgress = true;

    try {
      const token = tokenOverride || (await getAuthToken());
      if (!token) {
        return { handled: false, reason: 'unauthenticated' };
      }
      if (!fetchFn) {
        return { handled: false, reason: 'no_fetch' };
      }

      let res;
      try {
        res = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ action: 'claim', code: pendingCode })
        });
      } catch (_netErr) {
        // Network failure: keep pending code for next attempt
        return { handled: false, retry: true, reason: 'network_error' };
      }

      // 503 Service Unavailable: keep pending code for retry
      if (res.status === 503) {
        return { handled: false, retry: true, status: 503, reason: 'service_unavailable' };
      }

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        clearPendingCode();
        if (window.App && window.App.showToast) {
          window.App.showToast(t('referrals.claim_success'), 'success');
        }
        return { handled: true, success: true, status: res.status, data };
      }

      // Final rejection codes
      const errorCode = data.error || '';
      const finalRejections = [
        'self_referral',
        'unknown_code',
        'account_too_old',
        'already_claimed',
        'invalid_code'
      ];

      if (finalRejections.includes(errorCode)) {
        clearPendingCode();
        let message = t('referrals.error_generic');
        if (errorCode === 'self_referral') message = t('referrals.error_self');
        else if (errorCode === 'unknown_code') message = t('referrals.error_unknown');
        else if (errorCode === 'account_too_old') message = t('referrals.error_too_old');
        else if (errorCode === 'already_claimed') message = t('referrals.error_already_claimed');

        if (window.App && window.App.showToast) {
          window.App.showToast(message, 'info');
        }
        return { handled: true, success: false, cleared: true, status: res.status, error: errorCode, message };
      }

      // 401, 403, 429, 5xx, or any other response not carrying a final error code: keep for retry
      return { handled: false, retry: true, status: res.status, error: errorCode };
    } finally {
      claimInProgress = false;
    }
  }

  /**
   * Retrieves the signed-in user's referral code from the Edge Function.
   */
  async function fetchUserCode(tokenOverride = null, fetchFn = (typeof fetch !== 'undefined' ? fetch : null), endpoint = REFERRAL_FUNCTION_URL) {
    if (userReferralCode) return userReferralCode;
    if (fetchCodeInProgress) return null;
    fetchCodeInProgress = true;

    try {
      const token = tokenOverride || (await getAuthToken());
      if (!token || !fetchFn) return null;

      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ action: 'get_code' })
      });

      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      if (data.success && data.code) {
        userReferralCode = data.code;
        return userReferralCode;
      }
      return null;
    } catch (_err) {
      return null;
    } finally {
      fetchCodeInProgress = false;
    }
  }

  /**
   * Checks pending referrals and grants Plus credit when accounts reach qualification age.
   */
  async function checkRewards(tokenOverride = null, fetchFn = (typeof fetch !== 'undefined' ? fetch : null), endpoint = REFERRAL_FUNCTION_URL) {
    if (checkInProgress) return { checked: false, reason: 'in_progress' };
    checkInProgress = true;

    try {
      const token = tokenOverride || (await getAuthToken());
      if (!token || !fetchFn) return { checked: false, reason: 'unauthenticated' };

      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ action: 'check' })
      });

      if (!res.ok) return { checked: false, status: res.status };

      const data = await res.json().catch(() => ({}));
      if (data.success && Array.isArray(data.rewarded) && data.rewarded.length > 0) {
        // Refresh entitlements so server remains the only authority
        if (window.Entitlements && window.Entitlements.refresh) {
          await window.Entitlements.refresh();
        }
        if (window.Settings && window.Settings.updatePlanDisplay) {
          window.Settings.updatePlanDisplay();
        }
        if (window.App && window.App.showToast) {
          window.App.showToast(t('referrals.reward_granted_toast'), 'success');
        }
        return { checked: true, creditGranted: true, count: data.rewarded.length };
      }

      return { checked: true, creditGranted: false, count: 0 };
    } catch (_err) {
      return { checked: false, reason: 'network_error' };
    } finally {
      checkInProgress = false;
    }
  }

  async function copyInviteLink() {
    const code = userReferralCode;
    if (!code) return;
    const link = getInviteLink(code);
    const nav = (typeof window !== 'undefined' && window.navigator) ? window.navigator : (typeof navigator !== 'undefined' ? navigator : null);
    const doc = (typeof document !== 'undefined' && document) ? document : (typeof window !== 'undefined' ? window.document : null);

    try {
      if (nav && nav.clipboard && nav.clipboard.writeText) {
        await nav.clipboard.writeText(link);
      } else if (doc && doc.createElement && doc.body) {
        const textarea = doc.createElement('textarea');
        textarea.value = link;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        doc.body.appendChild(textarea);
        textarea.select();
        // execCommand reports a refused copy by returning false. Ignoring that told
        // the inviter the link was ready when the clipboard still held old text.
        const copied = doc.execCommand ? doc.execCommand('copy') : undefined;
        doc.body.removeChild(textarea);
        if (copied === false) {
          if (window.App && window.App.showToast) {
            window.App.showToast(t('settings.invite_copy_failed_toast'), 'error');
          }
          return;
        }
      }
      if (window.App && window.App.showToast) {
        window.App.showToast(t('settings.invite_copied_toast'), 'success');
      }
    } catch (_err) {
      if (window.App && window.App.showToast) {
        window.App.showToast(t('settings.invite_copy_failed_toast'), 'error');
      }
    }
  }

  async function shareInviteLink() {
    const code = userReferralCode;
    if (!code) return;
    const link = getInviteLink(code);
    const nav = (typeof window !== 'undefined' && window.navigator) ? window.navigator : (typeof navigator !== 'undefined' ? navigator : null);

    if (nav && nav.share) {
      try {
        await nav.share({
          title: t('settings.invite_share_title'),
          text: t('settings.invite_share_text'),
          url: link
        });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    // Fall back to copy
    await copyInviteLink();
  }

  function updateSettingsUI() {
    const doc = (typeof document !== 'undefined' && document) ? document : (typeof window !== 'undefined' ? window.document : null);
    if (!doc || !doc.getElementById) return;
    const section = doc.getElementById('settings-invite-section');
    if (!section) return;

    const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    if (!user || !user.id) {
      section.hidden = true;
      return;
    }

    section.hidden = false;
    const codeEl = doc.getElementById('settings-referral-code');
    if (codeEl) {
      codeEl.textContent = userReferralCode || '...';
    }
  }

  async function onSettingsOpened() {
    const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    if (!user || !user.id) {
      updateSettingsUI();
      return;
    }

    updateSettingsUI();

    // 1. Fetch referral code if not yet loaded
    if (!userReferralCode) {
      await fetchUserCode();
      updateSettingsUI();
    }

    // 2. Call check to verify pending rewards
    checkRewards().catch(() => {});
  }

  function setupEventListeners() {
    const copyBtn = document.getElementById('btn-copy-invite-link');
    if (copyBtn) {
      copyBtn.addEventListener('click', copyInviteLink);
    }

    const shareBtn = document.getElementById('btn-share-invite-link');
    if (shareBtn) {
      shareBtn.addEventListener('click', shareInviteLink);
    }

    window.addEventListener('myjourney:auth-changed', () => {
      const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
      if (user && user.id) {
        claimPendingCode().catch(() => {});
      } else {
        userReferralCode = null;
      }
      updateSettingsUI();
    });
  }

  function init() {
    if (initialized) return;
    initialized = true;

    // Capture code from URL immediately on app load
    captureInviteCodeFromUrl();
    setupEventListeners();

    // Check if user already signed in on app load with pending code
    setTimeout(() => {
      const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
      if (user && user.id && getPendingCode()) {
        claimPendingCode().catch(() => {});
      }
    }, 500);
  }

  const module = {
    init,
    isValidReferralCode,
    getPendingCode,
    setPendingCode,
    clearPendingCode,
    captureInviteCodeFromUrl,
    getInviteLink,
    claimPendingCode,
    fetchUserCode,
    checkRewards,
    copyInviteLink,
    shareInviteLink,
    onSettingsOpened,
    updateSettingsUI,
    setUserReferralCode(code) { userReferralCode = code; },
    resetState() {
      userReferralCode = null;
      claimInProgress = false;
      checkInProgress = false;
      fetchCodeInProgress = false;
      clearPendingCode();
    }
  };

  return module;
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = window.Referrals;
}
