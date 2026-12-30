/* ============================================
 * Entitlements Module — My Journey
 * Manages user plans (Free vs Plus), AI credits,
 * monthly quota resets, and feature gating.
 *
 * Core Principle: Core notes, habits, goals, local backup,
 * and data export are 100% free forever without payment.
 * The server is the authority for Plus. mj_user_entitlement
 * in localStorage is a display cache only and is never
 * consulted when deciding Plus access.
 * ============================================ */

window.Entitlements = (function() {
  const STORAGE_KEY = 'mj_user_entitlement';

  const PLANS = {
    FREE: 'free',
    PLUS: 'plus'
  };

  const DEFAULT_QUOTAS = {
    free: 5,
    plus: 100
  };
  const SIGNED_OUT_CREDITS = 0;

  // The server is the authority and this copy is display only.
  const OPERATION_COSTS = {
    grammar: 1,
    refine: 1,
    improve: 1,
    rewrite: 1,
    mystyle: 1,
    structured: 1,
    summarize: 1,
    expand: 1,
    autotitle: 1,
    autotag: 1,
    extract_tasks: 1,
    organize_dump: 2,
    goal_plan: 2,
    insights: 1,
    asknotes: 2
  };

  const PLUS_FEATURES = {
    advanced_themes: true,
    formatted_reports: true,
    unlimited_byok: true
  };

  function tSafe(key, fallback) {
    if (typeof window !== 'undefined' && window.I18n && typeof window.I18n.t === 'function') {
      const val = window.I18n.t(key);
      if (val && val !== key) return val;
    }
    return fallback;
  }

  function createDefaultState(isAuthenticated = false) {
    const signedIn = Boolean(isAuthenticated);
    const initialCredits = signedIn ? DEFAULT_QUOTAS.free : SIGNED_OUT_CREDITS;
    return {
      plan: PLANS.FREE,
      status: 'active',
      isPlus: false,
      allocatedCredits: initialCredits,
      usedCredits: 0,
      reservedCredits: 0,
      availableCredits: initialCredits,
      periodStart: getUTCMonthStart().toISOString(),
      periodEnd: getUTCMonthEnd().toISOString(),
      lastFetched: 0,
      isAuthenticated: signedIn
    };
  }

  // Display and quota estimate. Never the source of Plus access.
  let state = createDefaultState();
  let suppressLocalCache = false;

  // In-memory snapshot from the entitlements endpoint. Null until a
  // successful server read in this session. Never restored from localStorage.
  let serverSnapshot = null;
  let fetchGeneration = 0;
  let listening = false;

  function getUTCMonthStart() {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0));
  }

  function getUTCMonthEnd() {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  }

  // One predicate, and every branch of it ends at a real expiry date.
  // Grace used to be exempt from the expiry test, so a lapsed grace row granted
  // Plus for as long as the row said grace; a referral grant used to be ignored
  // whenever a Play row was present; and a row with no status or no expiry used
  // to pass. The server is the authority, so this must not be more generous
  // than the server's own check.
  function snapshotGrantsPlus(snapshot) {
    if (!snapshot || snapshot.source !== 'server' || !snapshot.isAuthenticated) return false;

    const now = Date.now();

    // A referral grant stands on its own, whatever the Play row says.
    const creditMs = snapshot.creditUntil ? Date.parse(snapshot.creditUntil) : NaN;
    if (Number.isFinite(creditMs) && creditMs > now) return true;

    if (snapshot.plan !== PLANS.PLUS) return false;
    if (snapshot.status !== 'active' && snapshot.status !== 'grace_period' && snapshot.status !== 'cancelled') {
      return false;
    }

    // cancelled: auto-renew was turned off, but the paid period runs to expiry.
    // grace_period: Play limits grace in time, so it ends at expiry like the rest.
    // active: an active row written before expires_at was recorded still counts,
    // because tightening that would strip Plus from a paying user.
    const expiryMs = snapshot.expiresAt ? Date.parse(snapshot.expiresAt) : NaN;
    if (snapshot.status === 'active' && !snapshot.expiresAt) return true;
    return Number.isFinite(expiryMs) && expiryMs > now;
  }

  function nonNegativeNumber(value, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return n;
  }

  function syncDerivedCredits() {
    state.availableCredits = Math.max(0, state.allocatedCredits - (state.usedCredits + state.reservedCredits));
    state.isPlus = snapshotGrantsPlus(serverSnapshot);
  }

  function loadCachedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        saveCachedState();
        return;
      }

      const cached = JSON.parse(raw);
      if (!cached || typeof cached !== 'object') {
        saveCachedState();
        return;
      }

      // Plan, status, isPlus, and isAuthenticated from this blob are ignored.
      const cachedEnd = Date.parse(cached.periodEnd);
      const periodValid = !Number.isNaN(cachedEnd) && Date.now() < cachedEnd;

      if (periodValid) {
        state.usedCredits = nonNegativeNumber(cached.usedCredits, 0);
        state.reservedCredits = nonNegativeNumber(cached.reservedCredits, 0);
        if (typeof cached.periodStart === 'string') state.periodStart = cached.periodStart;
        if (typeof cached.periodEnd === 'string') state.periodEnd = cached.periodEnd;
      } else {
        state.usedCredits = 0;
        state.reservedCredits = 0;
        state.periodStart = getUTCMonthStart().toISOString();
        state.periodEnd = getUTCMonthEnd().toISOString();
      }

      // Without a live server snapshot: signed-in Free accounts see the Free allowance;
      // signed-out guests get 0 cloud AI credits.
      const user = currentUser();
      const isSignedIn = Boolean(user && user.id);
      if (!snapshotGrantsPlus(serverSnapshot)) {
        state.plan = PLANS.FREE;
        state.status = 'active';
        state.isAuthenticated = isSignedIn;
        state.allocatedCredits = isSignedIn ? DEFAULT_QUOTAS.free : SIGNED_OUT_CREDITS;
        if (!isSignedIn) {
          state.usedCredits = 0;
          state.reservedCredits = 0;
        }
      }

      syncDerivedCredits();
      saveCachedState();
    } catch (e) {
      console.warn('Failed to load cached entitlements');
    }
  }

  function saveCachedState() {
    if (suppressLocalCache) return;
    try {
      const display = {
        plan: snapshotGrantsPlus(serverSnapshot) ? state.plan : PLANS.FREE,
        status: serverSnapshot ? state.status : 'active',
        isPlus: false,
        allocatedCredits: state.allocatedCredits,
        usedCredits: state.usedCredits,
        reservedCredits: state.reservedCredits,
        availableCredits: state.availableCredits,
        periodStart: state.periodStart,
        periodEnd: state.periodEnd,
        lastFetched: serverSnapshot ? state.lastFetched : 0,
        isAuthenticated: false,
        displayCacheOnly: true
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(display));
    } catch (e) {
      console.warn('Failed to save entitlements cache');
    }
  }

  function dispatchEntitlementsChanged() {
    window.dispatchEvent(new CustomEvent('myjourney:entitlements-changed', { detail: getState() }));
  }

  function clearServerSnapshot() {
    const user = currentUser();
    const isSignedIn = Boolean(user && user.id);
    serverSnapshot = null;
    state.plan = PLANS.FREE;
    state.status = 'active';
    state.isAuthenticated = isSignedIn;
    state.lastFetched = 0;
    state.allocatedCredits = isSignedIn ? DEFAULT_QUOTAS.free : SIGNED_OUT_CREDITS;
    if (!isSignedIn) {
      state.usedCredits = 0;
      state.reservedCredits = 0;
    }
    syncDerivedCredits();
    saveCachedState();
    dispatchEntitlementsChanged();
  }

  function clearLocalCache() {
    suppressLocalCache = true;
    serverSnapshot = null;
    state = createDefaultState(false);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
  }

  /**
   * Guest / signed-out devices stay on the Free plan locally.
   * This does not call the network.
   */
  function applyGuestPlan() {
    clearServerSnapshot();
    return getState();
  }

  function rememberServerSnapshot(entData, periodData, refData, userId) {
    suppressLocalCache = false;
    const now = Date.now();

    // Play active check. Every accepted status ends at a real expiry date:
    // a grace period is time-limited by Play too, and a row without a usable
    // expiry is malformed rather than unlimited.
    const playExpiryMs = entData && entData.expires_at ? Date.parse(entData.expires_at) : NaN;
    const playExpiryOk = Number.isFinite(playExpiryMs)
      ? playExpiryMs > now
      : (entData && entData.status === 'active' && !entData.expires_at);
    const isPlayActive = !!(
      entData &&
      entData.plan === PLANS.PLUS &&
      (entData.status === 'active' || entData.status === 'grace_period' || entData.status === 'cancelled') &&
      playExpiryOk
    );

    // Referral credit active check (credit_until > now)
    const creditUntil = refData && refData.credit_until ? refData.credit_until : null;
    const isCreditActive = !!(creditUntil && Date.parse(creditUntil) > now);

    let plan = PLANS.FREE;
    let status = 'active';
    let expiresAt = null;

    if (isPlayActive) {
      plan = PLANS.PLUS;
      status = entData.status || 'active';
      expiresAt = entData.expires_at || null;
    } else if (isCreditActive) {
      plan = PLANS.PLUS;
      status = 'active';
      expiresAt = creditUntil;
    } else if (entData && entData.plan) {
      // A Plus row with no status cannot be trusted to grant anything: the
      // server is the authority and it always writes a status. Showing Free is
      // the safe direction; defaulting to 'active' used to grant Plus.
      const hasUsableStatus = Boolean(entData.status);
      plan = entData.plan === PLANS.PLUS && !hasUsableStatus ? PLANS.FREE : entData.plan;
      status = entData.status || 'active';
      expiresAt = entData.expires_at || null;
    }

    serverSnapshot = {
      source: 'server',
      isAuthenticated: true,
      userId: userId || null,
      plan: plan,
      status: status,
      expiresAt: expiresAt,
      isPlayActive: isPlayActive,
      isCreditActive: isCreditActive,
      creditUntil: creditUntil,
      fetchedAt: now
    };

    state.plan = plan;
    state.status = status;
    state.isAuthenticated = true;
    state.lastFetched = serverSnapshot.fetchedAt;
    state.isPlus = snapshotGrantsPlus(serverSnapshot);

    if (periodData) {
      state.allocatedCredits = nonNegativeNumber(periodData.allocated_credits, state.isPlus ? DEFAULT_QUOTAS.plus : DEFAULT_QUOTAS.free);
      state.usedCredits = nonNegativeNumber(periodData.used_credits, 0);
      state.reservedCredits = nonNegativeNumber(periodData.reserved_credits, 0);
      if (periodData.period_start) state.periodStart = periodData.period_start;
      if (periodData.period_end) state.periodEnd = periodData.period_end;
    } else {
      state.allocatedCredits = state.isPlus ? DEFAULT_QUOTAS.plus : DEFAULT_QUOTAS.free;
    }

    syncDerivedCredits();
    saveCachedState();
    dispatchEntitlementsChanged();
  }

  function currentUser() {
    if (!window.Auth || typeof window.Auth.getUser !== 'function') return null;
    try {
      return window.Auth.getUser() || null;
    } catch (e) {
      return null;
    }
  }

  /**
   * Reads the existing user_entitlements and ai_usage_periods endpoint.
   * A successful response replaces the in-memory snapshot. Failures leave
   * the previous snapshot untouched. Signed-out sessions drop it.
   */
  async function fetchServerEntitlements() {
    const generation = ++fetchGeneration;
    const user = currentUser();
    if (!user || !user.id) {
      if (generation !== fetchGeneration) return getState();
      clearServerSnapshot();
      return getState();
    }

    if (!serverSnapshot) {
      const wasSignedOut = !state.isAuthenticated;
      state.isAuthenticated = true;
      if (wasSignedOut && state.allocatedCredits === SIGNED_OUT_CREDITS) {
        state.allocatedCredits = DEFAULT_QUOTAS.free;
        syncDerivedCredits();
        dispatchEntitlementsChanged();
      }
    }

    if (!window.SupabaseClient || !window.SupabaseClient.client) {
      return getState();
    }
    const client = window.SupabaseClient.client;

    try {
      const { data: entData, error: entErr } = await client
        .from('user_entitlements')
        .select('plan, status, expires_at')
        .eq('user_id', user.id)
        .maybeSingle();

      if (generation !== fetchGeneration) return getState();
      if (entErr) return getState();

      let periodData = null;
      let refData = null;
      const monthStart = getUTCMonthStart().toISOString();

      try {
        const { data: refRow } = await client
          .from('referral_credits')
          .select('credit_until, total_days')
          .eq('user_id', user.id)
          .maybeSingle();
        if (refRow) refData = refRow;
      } catch (_refErr) {
        // Table may not exist yet if migration hasn't been applied
      }

      const { data: periodRow, error: periodErr } = await client
        .from('ai_usage_periods')
        .select('allocated_credits, used_credits, reserved_credits, period_start, period_end')
        .eq('user_id', user.id)
        .eq('period_start', monthStart)
        .maybeSingle();

      if (generation !== fetchGeneration) return getState();
      if (!periodErr && periodRow) periodData = periodRow;

      // A snapshot belongs to one account. Without this, switching accounts can
      // show the previous account's Plus until the next successful refresh.
      if (serverSnapshot && serverSnapshot.userId && serverSnapshot.userId !== user.id) {
        clearServerSnapshot();
      }

      rememberServerSnapshot(entData, periodData, refData, user.id);
    } catch (err) {
      console.warn('Error fetching server entitlements');
    }

    return getState();
  }

  function getPlan() {
    return isPlus() ? PLANS.PLUS : PLANS.FREE;
  }

  function isPlus() {
    return snapshotGrantsPlus(serverSnapshot);
  }

  /**
   * Read-only view of the in-memory server snapshot.
   * Call refresh() to replace it from the entitlements endpoint.
   * Callers must not treat localStorage as permission to grant a plan.
   */
  function getState() {
    const credits = getCredits();
    return {
      plan: getPlan(),
      status: serverSnapshot ? serverSnapshot.status : 'active',
      isPlus: isPlus(),
      isAuthenticated: !!(serverSnapshot && serverSnapshot.isAuthenticated),
      hasServerSnapshot: !!serverSnapshot,
      allocatedCredits: credits.allocated,
      usedCredits: credits.used,
      reservedCredits: credits.reserved,
      availableCredits: credits.available,
      periodStart: credits.periodStart,
      periodEnd: credits.periodEnd
    };
  }

  function isSignedInSession() {
    if (serverSnapshot && serverSnapshot.isAuthenticated) return true;
    if (state.isAuthenticated) return true;
    const user = currentUser();
    return Boolean(user && user.id);
  }

  function getCredits() {
    const isSignedIn = isSignedInSession();
    const allocated = isSignedIn ? state.allocatedCredits : SIGNED_OUT_CREDITS;
    const used = isSignedIn ? state.usedCredits : 0;
    const reserved = isSignedIn ? state.reservedCredits : 0;
    const available = isSignedIn ? Math.max(0, allocated - (used + reserved)) : SIGNED_OUT_CREDITS;
    return {
      plan: getPlan(),
      isPlus: isPlus(),
      isAuthenticated: isSignedIn,
      requiresAuth: !isSignedIn,
      allocated: allocated,
      used: used,
      reserved: reserved,
      available: available,
      periodStart: state.periodStart,
      periodEnd: state.periodEnd
    };
  }

  function getOperationCost(op) {
    return OPERATION_COSTS[op] || 1;
  }

  function canAfford(op) {
    if (!isSignedInSession()) return false;
    const cost = getOperationCost(op);
    const available = Math.max(0, state.allocatedCredits - (state.usedCredits + state.reservedCredits));
    return available >= cost;
  }

  function formatResetDate(isoString) {
    try {
      const d = new Date(isoString || state.periodEnd);
      return d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC'
      });
    } catch (e) {
      return 'next calendar month';
    }
  }

  /**
   * Centralized feature gating.
   * Core productivity features stay available offline and after expiry.
   * Plus features require the in-memory server snapshot.
   */
  function hasFeature(featureKey) {
    switch (featureKey) {
      case 'notes':
      case 'braindump':
      case 'habits':
      case 'goals':
      case 'tasks':
      case 'journal':
      case 'calendar':
      case 'local_backup':
      case 'export_data':
      case 'local_ai':
      case 'privacy_controls':
        return true;

      case 'ai_writing_assistant':
        return canAfford('grammar');

      case 'ai_organize_dump':
        return canAfford('organize_dump');

      case 'ai_goal_planner':
        return canAfford('goal_plan');

      case 'ai_insights':
        return canAfford('insights');

      case 'advanced_themes':
      case 'formatted_reports':
      case 'unlimited_byok':
        return !!PLUS_FEATURES[featureKey] && isPlus();

      default:
        return false;
    }
  }

  /**
   * Re-reads the server snapshot, then reports whether a Plus action is allowed.
   * Call this before any Plus-only action. Core feature keys stay allowed.
   */
  async function beforePlusAction(featureKey) {
    await fetchServerEntitlements();
    if (typeof featureKey === 'string' && featureKey) return hasFeature(featureKey);
    return isPlus();
  }

  function explainQuotaStatus(op) {
    const cost = getOperationCost(op);
    const credits = getCredits();
    const resetDateStr = formatResetDate(credits.periodEnd);

    if (!credits.isAuthenticated) {
      return {
        allowed: false,
        requiresAuth: true,
        cost: cost,
        available: 0,
        message: tSafe('settings.ai_signup_prompt', 'Sign up to try this feature')
      };
    }

    if (credits.available >= cost) {
      return {
        allowed: true,
        cost: cost,
        available: credits.available,
        message: `${cost} credit will be used (${credits.available - cost} remaining).`
      };
    }

    return {
      allowed: false,
      cost: cost,
      available: credits.available,
      resetDate: resetDateStr,
      message: `You have reached your monthly AI credit limit (${credits.used}/${credits.allocated} used). Credits reset on ${resetDateStr} (UTC). Your notes, goals, and local features remain completely accessible.`
    };
  }

  function init() {
    loadCachedState();

    if (!listening) {
      listening = true;
      window.addEventListener('myjourney:auth-changed', () => {
        fetchServerEntitlements();
      });
      window.addEventListener('online', () => {
        const user = currentUser();
        if (!user || !user.id) return;
        fetchServerEntitlements();
      });
    }

    fetchServerEntitlements();
  }

  return {
    init,
    PLANS,
    OPERATION_COSTS,
    DEFAULT_QUOTAS,
    SIGNED_OUT_CREDITS,
    getPlan,
    isPlus,
    getState,
    getCredits,
    getOperationCost,
    canAfford,
    hasFeature,
    formatResetDate,
    explainQuotaStatus,
    refresh: fetchServerEntitlements,
    beforePlusAction,
    applyGuestPlan,
    clearLocalCache
  };
})();
