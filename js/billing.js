/**
 * My Journey — Billing & Subscription Service
 * Centralizes Google Play Billing, product catalog, localized prices,
 * purchase token verification via Supabase Edge Function, and purchase restoration.
 */
window.Billing = (function() {
  const GATEWAY_VERIFY_URL = 'https://nikgaqbtuahtncbujgsn.supabase.co/functions/v1/verify-play-purchase';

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

  const PRICES_UNAVAILABLE = 'Prices unavailable right now. Try again';

  // Product catalog. Price strings stay empty until a store response fills them.
  const PRODUCTS = {
    plus_monthly: {
      id: 'plus_monthly',
      basePlanId: 'monthly',
      period: 'monthly',
      name: 'My Journey Plus Monthly',
      priceText: '',
      billingText: ' / month',
      monthlyEquivalent: '',
      currency: '',
      priceAmountMicros: null,
      credits: 100,
      description: '100 AI credits every month, Writing Assistant, Brain Dump Organizer, and Goal Planner.'
    },
    plus_annual: {
      id: 'plus_annual',
      basePlanId: 'annual',
      period: 'annual',
      name: 'My Journey Plus Annual',
      priceText: '',
      billingText: ' / year',
      monthlyEquivalent: '',
      savingsBadge: '',
      currency: '',
      priceAmountMicros: null,
      credits: 100,
      description: 'Best value. 100 AI credits delivered each calendar month, billed annually.'
    }
  };

  // Must match verify-play-purchase. The server rejects anything else.
  const ALLOWED_PRODUCTS = new Set(['plus_monthly', 'plus_annual']);

  let selectedProductId = 'plus_annual';
  let isProcessing = false;
  let pricesStatus = 'loading';
  let loadGeneration = 0;

  function init() {
    setupEventListeners();
    // Auth resolves after boot, so re-check once the session is known. The
    // auth-changed listener below covers sign-in and session restore; this call
    // covers a session that was already there when the app started.
    reverifyPurchasesSilently();
  }

  /**
   * Store price lookup hits Google Play. Guests keep the local catalog
   * and never call billing endpoints.
   */
  async function refreshStorePrices() {
    const session = await getAuthSession();
    if (!session || !session.user) return;
    await loadStorePrices();
  }

  function getProducts() {
    return { ...PRODUCTS };
  }

  function getSelectedProduct() {
    return PRODUCTS[selectedProductId] || PRODUCTS.plus_annual;
  }

  function isNativeBillingSupported() {
    return !!(
      (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ||
      (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.GooglePlayBilling) ||
      window.getDigitalGoodsService
    );
  }

  function clearStorePrices() {
    Object.keys(PRODUCTS).forEach((id) => {
      PRODUCTS[id].priceText = '';
      PRODUCTS[id].monthlyEquivalent = '';
      PRODUCTS[id].savingsBadge = '';
      PRODUCTS[id].currency = '';
      PRODUCTS[id].priceAmountMicros = null;
    });
  }

  function decimalToMicros(value) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value < 0) return null;
      return Math.round(value * 1e6);
    }
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
    const parts = trimmed.split('.');
    const whole = parts[0];
    const frac = parts[1] || '';
    return (Number(whole) * 1e6) + Number((frac + '000000').slice(0, 6));
  }

  function formatFromMicros(micros, currency) {
    if (micros == null || !currency) return '';
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: currency
      }).format(micros / 1e6);
    } catch (e) {
      // Keep the equivalent line empty. Do not log the store amount.
      return '';
    }
  }

  function readAmount(raw) {
    let micros = null;
    let currency = '';

    if (typeof raw.priceCurrencyCode === 'string' && raw.priceCurrencyCode) {
      currency = raw.priceCurrencyCode;
    } else if (typeof raw.currency === 'string' && raw.currency) {
      currency = raw.currency;
    }

    if (raw.priceAmountMicros != null && raw.priceAmountMicros !== '') {
      const parsed = Number(raw.priceAmountMicros);
      if (Number.isFinite(parsed) && parsed >= 0) micros = Math.round(parsed);
    }

    const priceObject = raw.price && typeof raw.price === 'object' ? raw.price : null;
    if (priceObject) {
      if (!currency && typeof priceObject.currency === 'string') currency = priceObject.currency;
      if (micros == null && priceObject.value != null) micros = decimalToMicros(priceObject.value);
    }

    if (micros == null && raw.value != null) micros = decimalToMicros(raw.value);
    if (micros == null && typeof raw.price === 'number') micros = decimalToMicros(raw.price);

    return { micros: micros, currency: currency };
  }

  function readFormattedPrice(raw, amount) {
    if (typeof raw.price === 'string' && raw.price.trim()) return raw.price.trim();
    if (typeof raw.formattedPrice === 'string' && raw.formattedPrice.trim()) return raw.formattedPrice.trim();
    if (typeof raw.priceText === 'string' && raw.priceText.trim()) return raw.priceText.trim();
    if (amount.micros != null && amount.currency) return formatFromMicros(amount.micros, amount.currency);
    return '';
  }

  function parseStoreProduct(raw) {
    if (!raw) return null;
    const id = raw.productId || raw.itemId || raw.sku;
    if (!PRODUCTS[id]) return null;

    const amount = readAmount(raw);
    const formatted = readFormattedPrice(raw, amount);
    if (!formatted) return null;

    return {
      id: id,
      priceText: formatted,
      currency: amount.currency || '',
      priceAmountMicros: amount.micros
    };
  }

  function stageStorePrices(details) {
    const staged = {};
    details.forEach((raw) => {
      const parsed = parseStoreProduct(raw);
      if (parsed) staged[parsed.id] = parsed;
    });
    const complete = Object.keys(PRODUCTS).every((id) => staged[id] && staged[id].priceText);
    return complete ? staged : null;
  }

  function commitStagedPrices(staged) {
    Object.keys(staged).forEach((id) => {
      PRODUCTS[id].priceText = staged[id].priceText;
      PRODUCTS[id].currency = staged[id].currency;
      PRODUCTS[id].priceAmountMicros = staged[id].priceAmountMicros;
      PRODUCTS[id].monthlyEquivalent = '';
      PRODUCTS[id].savingsBadge = '';
    });
  }

  function applyDerivedFigures() {
    const monthly = PRODUCTS.plus_monthly;
    const annual = PRODUCTS.plus_annual;
    monthly.monthlyEquivalent = '';
    annual.monthlyEquivalent = '';
    annual.savingsBadge = '';

    if (monthly.priceAmountMicros == null || annual.priceAmountMicros == null) return;
    if (!monthly.currency || monthly.currency !== annual.currency) return;

    const yearAtMonthlyRate = monthly.priceAmountMicros * 12;
    if (yearAtMonthlyRate > annual.priceAmountMicros) {
      const percent = Math.round((1 - (annual.priceAmountMicros / yearAtMonthlyRate)) * 100);
      if (percent > 0) annual.savingsBadge = t('billing.save_percent', 'Save {percent}%', { percent: percent });
    }

    const perMonthMicros = Math.round(annual.priceAmountMicros / 12);
    const formatted = formatFromMicros(perMonthMicros, annual.currency);
    if (formatted) annual.monthlyEquivalent = formatted + ' ' + t('billing.per_month_short', '/ mo');
  }

  /**
   * Loads localized prices from the store.
   * A failed or incomplete query never keeps a previous or invented price.
   */
  async function loadStorePrices() {
    const generation = ++loadGeneration;
    pricesStatus = 'loading';
    clearStorePrices();
    renderPriceState();

    let staged = null;
    try {
      const productIds = Object.keys(PRODUCTS);
      let details = null;

      if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.GooglePlayBilling && window.Capacitor.Plugins.GooglePlayBilling.querySkuDetails) {
        const skuResult = await window.Capacitor.Plugins.GooglePlayBilling.querySkuDetails({
          productIds: productIds
        });
        if (skuResult && Array.isArray(skuResult.products)) details = skuResult.products;
      } else if (typeof window.getDigitalGoodsService === 'function') {
        const service = await window.getDigitalGoodsService('https://play.google.com/billing');
        if (service && typeof service.getDetails === 'function') {
          const itemDetails = await service.getDetails(productIds);
          if (Array.isArray(itemDetails)) details = itemDetails;
        }
      }

      if (Array.isArray(details)) staged = stageStorePrices(details);
    } catch (e) {
      // Store errors can carry price payloads. Do not log them.
      staged = null;
    }

    if (generation !== loadGeneration) return;

    clearStorePrices();
    if (!staged) {
      pricesStatus = 'failed';
    } else {
      commitStagedPrices(staged);
      applyDerivedFigures();
      pricesStatus = 'ready';
    }
    renderPriceState();
  }

  function getPricesStatus() {
    return pricesStatus;
  }

  function getPricePresentation() {
    const ready = pricesStatus === 'ready';
    const monthly = PRODUCTS.plus_monthly;
    const annual = PRODUCTS.plus_annual;
    return {
      status: pricesStatus,
      showSkeleton: pricesStatus === 'loading',
      failed: pricesStatus === 'failed',
      subscribeEnabled: ready && !isProcessing,
      message: pricesStatus === 'failed' ? t('billing.prices_unavailable', PRICES_UNAVAILABLE) : '',
      annualPriceText: ready ? annual.priceText : '',
      annualEquivalent: ready ? (annual.monthlyEquivalent || '') : '',
      monthlyPriceText: ready ? monthly.priceText : '',
      savingsBadge: ready ? (annual.savingsBadge || '') : '',
      settingsLine: ready ? (monthly.priceText + t('billing.per_month', ' / month') + ' · ' + annual.priceText + t('billing.per_year', ' / year')) : ''
    };
  }

  /**
   * Initiates the purchase flow for the selected subscription product.
   */
  async function purchase(productId = selectedProductId) {
    if (isProcessing) return;

    const product = PRODUCTS[productId];
    if (!product) {
      window.App.showToast(t('billing.invalid_product', 'Invalid product selected.'), 'error');
      return;
    }

    if (pricesStatus !== 'ready' || !product.priceText) {
      window.App.showToast(t('billing.prices_unavailable', PRICES_UNAVAILABLE), 'warning');
      return;
    }

    // Require an authenticated account so purchases are tied permanently to user.
    // A rejected session lookup is a failed purchase, not a click that does nothing.
    let session = null;
    try {
      session = await getAuthSession();
    } catch (_err) {
      window.App.showToast(t('billing.purchase_failed', 'Purchase could not be completed.'), 'error');
      return;
    }
    if (!session || !session.user) {
      window.App.showToast(t('billing.signin_required_subscribe', 'Sign in from Settings, then Sync, before subscribing. Core features stay free on this device.'), 'warning');
      return;
    }

    isProcessing = true;
    updatePaywallUIState(true);

    try {
      let purchaseToken = null;
      let orderId = null;

      if (isNativeBillingSupported()) {
        // Native Google Play Billing Flow via Capacitor Bridge
        const flowResult = await launchNativeBillingFlow(product);
        if (flowResult && flowResult.state === 'pending') {
          window.App.showToast(
            t('billing.payment_pending', 'Payment pending. Plus will activate once Google Play confirms payment.'),
            'info'
          );
          return;
        }
        purchaseToken = flowResult ? flowResult.purchaseToken : null;
        orderId = flowResult ? flowResult.orderId : null;
      } else {
        // Web Staging / Sandbox Flow
        const confirmed = window.confirm(
          t('billing.confirm_subscribe', 'Google Play Billing Confirmation:\n\nSubscribe to {product} for {price}{billing}?\n\nThis will activate 100 monthly AI credits and Plus features.', {
            product: product.name,
            price: product.priceText,
            billing: product.billingText
          })
        );
        if (!confirmed) {
          isProcessing = false;
          updatePaywallUIState(false);
          return;
        }
        // Simulated token for test environment
        purchaseToken = `token_sandbox_${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
        orderId = `GPA.SANDBOX-${Date.now()}`;
      }

      if (!purchaseToken) {
        throw new Error('Purchase was cancelled or no token was returned.');
      }

      window.App.showToast(t('billing.verifying_purchase', 'Verifying purchase with Google Play...'), 'info');

      // Send token to backend for server-authoritative validation & acknowledgment
      const verification = await verifyPurchaseWithBackend(purchaseToken, product.id, product.basePlanId, orderId, session.access_token);

      // The server answers with the entitlement it wrote. Without that confirmation a
      // 200 on its own proves nothing, so Plus is not announced.
      const confirmed = Boolean(verification && verification.success === true &&
        verification.entitlement && verification.entitlement.plan === 'plus' &&
        verification.entitlement.status === 'active');
      if (!confirmed) {
        window.App.showToast(t('billing.payment_pending', 'Payment pending. Plus will activate once Google Play confirms payment.'), 'info');
        return;
      }

      window.App.showToast(t('billing.subscription_active', 'Subscription active! Welcome to My Journey Plus.'), 'success');
      closePaywall();

      // Refresh entitlements across the app
      if (window.Entitlements && window.Entitlements.refresh) {
        await window.Entitlements.refresh();
      }
    } catch (err) {
      console.error('Purchase flow failed:', err);
      window.App.showToast(err.message || t('billing.purchase_failed', 'Purchase could not be completed.'), 'error');
    } finally {
      isProcessing = false;
      updatePaywallUIState(false);
    }
  }

  /**
   * Restores existing purchases for the signed-in user.
   * Allowed Play tokens are sent to verify-play-purchase. The server stays
   * the authority: entitlements are read back after verification, then the
   * Plan pane is refreshed from that state.
   */
  async function restorePurchases() {
    // Same rule as purchase(): a lookup that fails has to say so.
    let session = null;
    try {
      session = await getAuthSession();
    } catch (_err) {
      window.App.showToast(t('billing.restore_failed', 'Could not restore purchases.'), 'error');
      return;
    }
    if (!session || !session.user) {
      window.App.showToast(t('billing.signin_required_restore', 'Sign in from Settings, then Sync, to restore purchases. Core features stay free on this device.'), 'warning');
      return;
    }

    window.App.showToast(t('billing.checking_subscriptions', 'Checking Google Play for active subscriptions...'), 'info');

    let activeToken = '';
    let verifiedPurchase = false;

    try {
      let hasPendingPurchase = false;
      if (isNativeBillingSupported() && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.GooglePlayBilling && window.Capacitor.Plugins.GooglePlayBilling.queryPurchases) {
        const result = await window.Capacitor.Plugins.GooglePlayBilling.queryPurchases();
        const purchasesList = Array.isArray(result && result.purchases) ? result.purchases : [];
        const activePurchase = purchasesList.find(p =>
          p && ALLOWED_PRODUCTS.has(p.productId) && p.purchaseToken && p.state !== 'pending'
        );
        hasPendingPurchase = purchasesList.some(p =>
          p && ALLOWED_PRODUCTS.has(p.productId) && p.state === 'pending'
        );
        if (activePurchase) {
          activeToken = activePurchase.purchaseToken;
          const product = PRODUCTS[activePurchase.productId];
          const verification = await verifyPurchaseWithBackend(
            activePurchase.purchaseToken,
            activePurchase.productId,
            product ? product.basePlanId : null,
            activePurchase.orderId,
            session.access_token
          );
          // Play reported this purchase and the server confirmed it, so a restore
          // actually happened. Plus alone proves nothing: referral credit and a
          // cached snapshot both read as an active Plus plan.
          verifiedPurchase = Boolean(verification && verification.success === true);
        }
      }

      // Server remains the authority. Do not grant Plus from the Play payload.
      // refresh() re-reads the entitlements endpoint into the in-memory snapshot.
      if (window.Entitlements && window.Entitlements.refresh) {
        await window.Entitlements.refresh();
      }

      const state = window.Entitlements.getState();
      if (verifiedPurchase && state.plan === 'plus' && state.status === 'active') {
        window.App.showToast(t('billing.purchases_restored', 'Purchases restored. Your Plus subscription is active.'), 'success');
      } else if (hasPendingPurchase) {
        window.App.showToast(t('billing.payment_pending', 'Payment pending. Plus will activate once Google Play confirms payment.'), 'info');
      } else {
        window.App.showToast(t('billing.no_active_subscription', 'No active Google Play subscription found for this account.'), 'info');
      }

      refreshPlanPane();
    } catch (err) {
      // Never log the purchase token. Server and Play errors can echo it.
      console.error('Failed to restore purchases');
      const safeMessage = redactPurchaseToken(err && err.message, activeToken);
      window.App.showToast(safeMessage || t('billing.restore_failed', 'Could not restore purchases.'), 'error');
    }
  }

  /**
   * Re-checks Play once per session, without a toast.
   *
   * A purchase made while offline, or a verification call that failed after the
   * payment went through, leaves the token unbound. The RTDN webhook
   * acknowledges unknown tokens and never retries them, and there is no
   * reconciliation job, so without this the user pays and stays on the free
   * plan until they find "Restore purchases".
   */
  let silentReverifyDone = false;
  let silentReverifyInFlight = null;

  function reverifyPurchasesSilently() {
    if (silentReverifyInFlight) return silentReverifyInFlight;
    if (silentReverifyDone) return Promise.resolve(false);

    let retryLater = false;
    const run = (async () => {
      try {
        if (!isNativeBillingSupported()) return false;
        if (typeof navigator !== 'undefined' && navigator && navigator.onLine === false) {
          retryLater = true;
          return false;
        }
        const session = await getAuthSession();
        if (!session || !session.user || !session.access_token) {
          retryLater = true;
          return false;
        }

        const state = (window.Entitlements && typeof window.Entitlements.getState === 'function')
          ? window.Entitlements.getState()
          : null;
        if (state && state.plan === 'plus' && state.status === 'active') return false;

        const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.GooglePlayBilling;
        if (!plugin || typeof plugin.queryPurchases !== 'function') return false;

        const result = await plugin.queryPurchases();
        const purchases = Array.isArray(result && result.purchases) ? result.purchases : [];
        const activePurchase = purchases.find((p) =>
          p && ALLOWED_PRODUCTS.has(p.productId) && p.purchaseToken && p.state !== 'pending'
        );
        if (!activePurchase) return false;

        const product = PRODUCTS[activePurchase.productId];
        await verifyPurchaseWithBackend(
          activePurchase.purchaseToken,
          activePurchase.productId,
          product ? product.basePlanId : null,
          activePurchase.orderId,
          session.access_token
        );

        // The server is the authority: read the entitlement back, do not grant
        // Plus from the Play payload.
        if (window.Entitlements && typeof window.Entitlements.refresh === 'function') {
          await window.Entitlements.refresh();
        }
        return true;
      } catch (err) {
        // Silent by design, and the token is never logged: Play and server
        // errors can echo it.
        console.warn('Silent purchase re-verify did not complete');
        return false;
      } finally {
        silentReverifyDone = !retryLater;
      }
    })();

    silentReverifyInFlight = run;
    run.finally(() => { silentReverifyInFlight = null; });
    return run;
  }

  // Registered at load so a sign-in that happens before Billing.init still
  // triggers the check.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('myjourney:auth-changed', () => { reverifyPurchasesSilently(); });
  }

  function refreshPlanPane() {
    if (window.Settings && typeof window.Settings.updatePlanDisplay === 'function') {
      window.Settings.updatePlanDisplay();
    }
  }

  function redactPurchaseToken(message, purchaseToken) {
    let text = message ? String(message) : '';
    if (!purchaseToken || !text) return text;
    const encoded = encodeURIComponent(purchaseToken);
    text = text.split(purchaseToken).join('[redacted]');
    if (encoded !== purchaseToken) {
      text = text.split(encoded).join('[redacted]');
    }
    return text;
  }

  /**
   * Calls the verify-play-purchase Supabase Edge Function.
   */
  async function verifyPurchaseWithBackend(purchaseToken, productId, basePlanId, orderId, accessToken) {
    const res = await fetch(GATEWAY_VERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`
      },
      body: JSON.stringify({
        purchaseToken,
        productId,
        basePlanId,
        orderId
      })
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(data.message || `Verification error: HTTP ${res.status}`);
    }

    return data;
  }

  /**
   * Native bridge runner for Capacitor Google Play Billing plugin.
   */
  async function launchNativeBillingFlow(product) {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.GooglePlayBilling && window.Capacitor.Plugins.GooglePlayBilling.launchBillingFlow) {
      const res = await window.Capacitor.Plugins.GooglePlayBilling.launchBillingFlow({
        productId: product.id,
        basePlanId: product.basePlanId
      });
      if (res && res.state === 'pending') {
        return { state: 'pending', purchaseToken: null, orderId: res.orderId || null };
      }
      return {
        state: (res && res.state) || 'purchased',
        purchaseToken: (res && res.purchaseToken) || null,
        orderId: (res && res.orderId) || null
      };
    }
    return null;
  }

  async function getAuthSession() {
    if (!window.SupabaseClient || !window.SupabaseClient.client) return null;
    const { data: { session } } = await window.SupabaseClient.client.auth.getSession();
    return session;
  }

  /**
   * Displays the Paywall Modal and updates localized price labels.
   */
  function openPaywall(source = 'general') {
    const modal = document.getElementById('modal-subscription-paywall');
    if (!modal) return;

    const user = window.Auth && window.Auth.getUser ? window.Auth.getUser() : null;
    if (user) refreshStorePrices();

    renderPaywallOptions();
    window.App.openModal('modal-subscription-paywall');
    if (window.lucide) window.lucide.createIcons();
  }

  function closePaywall() {
    window.App.closeModal('modal-subscription-paywall');
  }

  function renderPaywallOptions() {
    const annualCard = document.getElementById('paywall-card-annual');
    const monthlyCard = document.getElementById('paywall-card-monthly');

    if (annualCard && monthlyCard) {
      if (selectedProductId === 'plus_annual') {
        annualCard.classList.add('selected');
        monthlyCard.classList.remove('selected');
      } else {
        monthlyCard.classList.add('selected');
        annualCard.classList.remove('selected');
      }
    }

    renderPriceState();
  }

  function setPriceSlot(el, skeleton, text) {
    if (!el) return;
    if (skeleton) {
      el.textContent = '';
      if (el.classList) el.classList.add('price-skeleton');
      if (el.setAttribute) {
        el.setAttribute('aria-busy', 'true');
        el.setAttribute('aria-label', t('paywall.loading_price', 'Loading price'));
      }
      return;
    }
    if (el.classList) el.classList.remove('price-skeleton');
    if (el.removeAttribute) {
      el.removeAttribute('aria-busy');
      el.removeAttribute('aria-label');
    }
    el.textContent = text || '';
  }

  function setOptionalText(el, text) {
    if (!el) return;
    const value = text || '';
    el.textContent = value;
    el.hidden = value.length === 0;
  }

  function setShown(el, shown) {
    if (!el) return;
    el.hidden = !shown;
  }

  function renderPriceState() {
    const view = getPricePresentation();
    if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') {
      return view;
    }

    setPriceSlot(document.getElementById('paywall-annual-price'), view.showSkeleton, view.annualPriceText);
    setShown(document.getElementById('paywall-annual-period'), view.status === 'ready');
    setOptionalText(document.getElementById('paywall-annual-equivalent'), view.annualEquivalent);
    setPriceSlot(document.getElementById('paywall-monthly-price'), view.showSkeleton, view.monthlyPriceText);
    setShown(document.getElementById('paywall-monthly-period'), view.status === 'ready');
    setOptionalText(document.getElementById('paywall-savings-badge'), view.savingsBadge);

    const status = document.getElementById('paywall-price-status');
    const retry = document.getElementById('btn-paywall-retry-prices');
    if (status) status.hidden = !view.failed;
    if (retry && view.failed) retry.textContent = view.message;

    const settingsSkeleton = document.getElementById('plan-price-skeleton');
    const settingsText = document.getElementById('plan-price-text');
    const settingsRetry = document.getElementById('btn-plan-retry-prices');
    if (settingsSkeleton) {
      settingsSkeleton.hidden = !view.showSkeleton;
      if (view.showSkeleton && settingsSkeleton.setAttribute) {
        settingsSkeleton.setAttribute('aria-busy', 'true');
      } else if (settingsSkeleton.removeAttribute) {
        settingsSkeleton.removeAttribute('aria-busy');
      }
    }
    if (settingsText) settingsText.textContent = view.settingsLine;
    if (settingsRetry) {
      settingsRetry.hidden = !view.failed;
      if (view.failed) settingsRetry.textContent = view.message;
    }

    const subscribeBtn = document.getElementById('btn-paywall-subscribe');
    if (subscribeBtn && !isProcessing) {
      subscribeBtn.disabled = !view.subscribeEnabled;
      if (view.subscribeEnabled) {
        const activeProd = getSelectedProduct();
        subscribeBtn.textContent = t('billing.subscribe_for', 'Subscribe for ') + activeProd.priceText + activeProd.billingText;
      } else {
        subscribeBtn.textContent = t('billing.subscribe', 'Subscribe');
      }
    }

    return view;
  }

  function updatePaywallUIState(busy) {
    const subscribeBtn = document.getElementById('btn-paywall-subscribe');
    if (!subscribeBtn) return;
    if (busy) {
      subscribeBtn.disabled = true;
      subscribeBtn.textContent = t('billing.processing_google_play', 'Processing with Google Play...');
      return;
    }
    renderPriceState();
  }

  function setupEventListeners() {
    // Plan card selection (Monthly vs Annual)
    document.addEventListener('click', (e) => {
      const annualCard = e.target.closest('#paywall-card-annual');
      if (annualCard) {
        selectedProductId = 'plus_annual';
        renderPaywallOptions();
      }

      const monthlyCard = e.target.closest('#paywall-card-monthly');
      if (monthlyCard) {
        selectedProductId = 'plus_monthly';
        renderPaywallOptions();
      }

      // Upgrade triggers across settings & app
      if (e.target.closest('#btn-upgrade-plan') || e.target.closest('.trigger-upgrade-paywall')) {
        e.preventDefault();
        openPaywall();
      }

      // Restore purchases button
      if (e.target.closest('#btn-paywall-restore') || e.target.closest('#btn-restore-purchases-settings')) {
        e.preventDefault();
        restorePurchases().catch(() => {
          if (window.App && window.App.showToast) window.App.showToast(t('billing.restore_failed', 'Could not restore purchases.'), 'error');
        });
      }

      if (e.target.closest('#btn-paywall-retry-prices') || e.target.closest('#btn-plan-retry-prices')) {
        e.preventDefault();
        loadStorePrices();
      }

      // Subscribe button
      if (e.target.closest('#btn-paywall-subscribe')) {
        e.preventDefault();
        purchase(selectedProductId).catch(() => {
          if (window.App && window.App.showToast) window.App.showToast(t('billing.purchase_failed', 'Purchase could not be completed.'), 'error');
        });
      }
    });
  }

  return {
    init,
    getProducts,
    getSelectedProduct,
    getPricesStatus,
    getPricePresentation,
    loadStorePrices,
    isNativeBillingSupported,
    purchase,
    restorePurchases,
    reverifyPurchasesSilently,
    refreshStorePrices,
    openPaywall,
    closePaywall
  };
})();
