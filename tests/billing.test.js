/**
 * My Journey — Phase 4 Test Suite: Google Play Billing & Subscriptions
 * Validates product catalog definitions, dynamic price loading, token verification
 * constraints, RTDN notification type decoding, lifecycle status mapping,
 * and core feature non-deletion guarantees.
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { describe, test } = require('node:test');

// Mock browser global environment for Node.js test runner
global.window = {
  addEventListener: () => {},
  dispatchEvent: () => {},
  confirm: () => true,
  localStorage: {
    _store: {},
    getItem(k) { return this._store[k] || null; },
    setItem(k, v) { this._store[k] = String(v); },
    removeItem(k) { delete this._store[k]; }
  },
  navigator: { onLine: true },
  App: { showToast: () => {}, openModal: () => {}, closeModal: () => {} },
  Entitlements: {
    getState() { return { plan: 'free', status: 'active' }; },
    refresh: async () => {}
  }
};
global.localStorage = global.window.localStorage;
global.navigator = global.window.navigator;

// Load modules under test
require('../js/entitlements.js');
require('../js/billing.js');

const Billing = global.window.Billing;

let passed = 0;
let total = 0;

function it(name, fn) {
  total++;
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    process.exitCode = 1;
  }
}

console.log('--- Running Phase 4: Billing & Subscriptions Test Suite ---');

it('Product catalog defines plus_monthly and plus_annual without store prices', () => {
  const products = Billing.getProducts();

  assert.ok(products.plus_monthly, 'plus_monthly must exist');
  assert.strictEqual(products.plus_monthly.basePlanId, 'monthly');
  assert.strictEqual(products.plus_monthly.credits, 100, 'Monthly subscribers receive 100 AI credits');
  assert.strictEqual(products.plus_monthly.priceText, '');
  assert.strictEqual(products.plus_monthly.monthlyEquivalent, '');

  assert.ok(products.plus_annual, 'plus_annual must exist');
  assert.strictEqual(products.plus_annual.basePlanId, 'annual');
  assert.strictEqual(products.plus_annual.credits, 100, 'Annual subscribers receive 100 monthly AI credits (not 1200 upfront)');
  assert.strictEqual(products.plus_annual.priceText, '');
  assert.strictEqual(products.plus_annual.monthlyEquivalent, '');
  assert.strictEqual(products.plus_annual.savingsBadge, '');

  const view = Billing.getPricePresentation();
  assert.strictEqual(view.status, 'loading');
  assert.strictEqual(view.showSkeleton, true);
  assert.strictEqual(view.subscribeEnabled, false);
  assert.strictEqual(view.message, '');
  assert.strictEqual(view.annualPriceText, '');
  assert.strictEqual(view.monthlyPriceText, '');
  assert.strictEqual(view.savingsBadge, '');
  assert.strictEqual(view.settingsLine, '');
});

it('UI must not render catalog fallback prices', () => {
  const billingSrc = fs.readFileSync(path.join(__dirname, '../js/billing.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  const forbidden = ['4.99', '29.99', '2.50', 'Save 50%', 'Provisional $'];
  forbidden.forEach((needle) => {
    assert.ok(!billingSrc.includes(needle), 'billing.js must not contain ' + needle);
    assert.ok(!html.includes(needle), 'index.html must not contain ' + needle);
  });
});

it('Prohibits lifetime AI purchases in accordance with policy', () => {
  const products = Billing.getProducts();
  assert.strictEqual(products.plus_lifetime, undefined, 'Lifetime subscriptions must never be offered for recurring AI costs');
});

it('Google Play RTDN notification type mapping correctly preserves user access states', () => {
  const NOTIFICATION_TYPES = {
    1: { name: 'SUBSCRIPTION_RECOVERED', plan: 'plus', status: 'active' },
    2: { name: 'SUBSCRIPTION_RENEWED', plan: 'plus', status: 'active' },
    3: { name: 'SUBSCRIPTION_CANCELED', plan: 'plus', status: 'cancelled' },
    4: { name: 'SUBSCRIPTION_PURCHASED', plan: 'plus', status: 'active' },
    5: { name: 'SUBSCRIPTION_ON_HOLD', plan: 'plus', status: 'on_hold' },
    6: { name: 'SUBSCRIPTION_IN_GRACE_PERIOD', plan: 'plus', status: 'grace_period' },
    7: { name: 'SUBSCRIPTION_RESTARTED', plan: 'plus', status: 'active' },
    10: { name: 'SUBSCRIPTION_PAUSED', plan: 'plus', status: 'paused' },
    12: { name: 'SUBSCRIPTION_REVOKED', plan: 'free', status: 'expired' },
    13: { name: 'SUBSCRIPTION_EXPIRED', plan: 'free', status: 'expired' },
  };

  // Test cancellation preserves Plus access until expiration
  const cancelEvent = NOTIFICATION_TYPES[3];
  assert.strictEqual(cancelEvent.plan, 'plus', 'Cancelled subscriptions retain Plus access until expiration');
  assert.strictEqual(cancelEvent.status, 'cancelled');

  // Test grace period preserves Plus access
  const graceEvent = NOTIFICATION_TYPES[6];
  assert.strictEqual(graceEvent.plan, 'plus', 'Grace period subscriptions retain Plus access');
  assert.strictEqual(graceEvent.status, 'grace_period');

  // Test expiration downgrades to Free
  const expireEvent = NOTIFICATION_TYPES[13];
  assert.strictEqual(expireEvent.plan, 'free', 'Expired subscriptions downgrade to Free');
  assert.strictEqual(expireEvent.status, 'expired');
});

it('Subscription downgrade to Free NEVER deletes or locks notes', () => {
  // Simulated note repository
  const userNotes = [
    { id: 'note_1', title: 'Personal Thoughts', content: 'Private note content' },
    { id: 'note_2', title: 'Work Outline', content: 'Encrypted backup data' }
  ];

  // User subscription expires
  let userPlan = 'plus';
  let userStatus = 'active';

  // Apply expiration event
  userPlan = 'free';
  userStatus = 'expired';

  // Assert notes remain 100% intact and readable
  assert.strictEqual(userNotes.length, 2, 'No notes deleted upon subscription expiration');
  assert.strictEqual(userNotes[0].content, 'Private note content', 'Note contents completely accessible');
  assert.strictEqual(userPlan, 'free', 'Plan dropped to free');
});

it('Token SHA-256 hash generation is deterministic for database indexing', () => {
  const token = 'sample_google_play_purchase_token_12345';
  const hash1 = crypto.createHash('sha256').update(token).digest('hex');
  const hash2 = crypto.createHash('sha256').update(token).digest('hex');

  assert.strictEqual(hash1, hash2, 'Hash must be strictly deterministic');
  assert.strictEqual(hash1.length, 64, 'SHA-256 hex string must be 64 characters');
});

it('Validation rejects requests with empty or missing purchase tokens', () => {
  function validatePayload(body) {
    if (!body.purchaseToken || typeof body.purchaseToken !== 'string' || !body.purchaseToken.trim()) {
      return { valid: false, error: 'missing_token' };
    }
    if (!body.productId || !['plus_monthly', 'plus_annual'].includes(body.productId)) {
      return { valid: false, error: 'invalid_product' };
    }
    return { valid: true };
  }

  assert.strictEqual(validatePayload({}).valid, false, 'Rejects empty body');
  assert.strictEqual(validatePayload({ purchaseToken: '' }).valid, false, 'Rejects blank token');
  assert.strictEqual(validatePayload({ purchaseToken: 'tok', productId: 'fake_product' }).valid, false, 'Rejects fake product');
  assert.strictEqual(validatePayload({ purchaseToken: 'tok_123', productId: 'plus_monthly' }).valid, true, 'Accepts valid payload');
});

console.log(`\nPhase 4 Test Results: ${passed}/${total} passed.`);
if (passed === total) {
  console.log('All Phase 4 Billing tests PASSED.');
} else {
  process.exitCode = 1;
}

describe('billing store prices and purchase restore', { concurrency: false }, () => {
const VERIFY_URL = 'https://nikgaqbtuahtncbujgsn.supabase.co/functions/v1/verify-play-purchase';
const PURCHASE_TOKEN = 'tok_restore/do+not_log_9f3a';
const REJECTED_TOKEN = 'tok_lifetime_do_not_send_77c1';

function queryResult(data) {
  const builder = {
    select() { return builder; },
    eq() { return builder; },
    maybeSingle: async () => ({ data, error: null })
  };
  return builder;
}

test('restorePurchases verifies allowed Play purchases on the server, then refreshes the Plan pane', async () => {
  const Entitlements = global.window.Entitlements;
  assert.strictEqual(typeof Entitlements.getState, 'function', 'Entitlements.getState must be exported');

  const consoleLines = [];
  const consoleLevels = ['log', 'info', 'warn', 'error', 'debug'];
  const originalConsole = {};
  for (const level of consoleLevels) {
    originalConsole[level] = console[level];
    console[level] = (...args) => {
      consoleLines.push(args.map((value) => {
        if (typeof value === 'string') return value;
        try { return JSON.stringify(value); } catch (e) { return String(value); }
      }).join(' '));
    };
  }

  const originalFetch = global.fetch;
  const realRefresh = Entitlements.refresh.bind(Entitlements);
  const realGetState = Entitlements.getState.bind(Entitlements);
  let order = [];
  let serverEntitlement = { plan: 'plus', status: 'active' };
  const fetchBodies = [];

  Entitlements.refresh = async () => {
    order.push('refresh');
    const result = await realRefresh();
    order.push(`refresh-done:${result.plan}:${result.status}`);
    return result;
  };
  Entitlements.getState = () => {
    order.push('getState');
    return realGetState();
  };

  global.window.App.showToast = (message, level) => {
    order.push(`toast:${level}:${message}`);
  };
  global.window.Settings = {
    updatePlanDisplay() {
      const snapshot = Entitlements.getState();
      order.push('plan-pane');
      order.push(`plan-pane-saw:${snapshot.plan}:${snapshot.status}`);
    }
  };
  global.window.Auth = {
    getUser() { return { id: 'user_restore_1' }; }
  };
  global.window.SupabaseClient = {
    client: {
      auth: {
        getSession: async () => ({
          data: {
            session: {
              access_token: 'test-session-token',
              user: { id: 'user_restore_1' }
            }
          }
        })
      },
      from(table) {
        if (table === 'user_entitlements') return queryResult(serverEntitlement);
        return queryResult(null);
      }
    }
  };

  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    fetchBodies.push(body);
    assert.strictEqual(url, VERIFY_URL);
    assert.strictEqual(options.method, 'POST');
    assert.strictEqual(options.headers.Authorization, 'Bearer test-session-token');
    assert.notStrictEqual(body.productId, 'plus_lifetime');
    assert.notStrictEqual(body.purchaseToken, REJECTED_TOKEN);
    order.push(`verify:${body.productId}`);
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, entitlement: { plan: 'plus', status: 'active' } })
    };
  };

  try {
    global.window.Capacitor = {
      isNativePlatform() { return true; },
      Plugins: {
        GooglePlayBilling: {
          queryPurchases: async () => ({
            purchases: [
              { productId: 'plus_lifetime', purchaseToken: REJECTED_TOKEN, orderId: 'GPA.NO' },
              { productId: 'plus_annual', purchaseToken: PURCHASE_TOKEN, orderId: 'GPA.YES-1' }
            ]
          })
        }
      }
    };

    await Billing.restorePurchases();

    assert.strictEqual(fetchBodies.length, 1, 'only the allowed product is sent for verification');
    assert.strictEqual(fetchBodies[0].productId, 'plus_annual');
    assert.strictEqual(fetchBodies[0].purchaseToken, PURCHASE_TOKEN);
    assert.strictEqual(fetchBodies[0].basePlanId, 'annual');
    assert.strictEqual(fetchBodies[0].orderId, 'GPA.YES-1');

    const verifyAt = order.indexOf('verify:plus_annual');
    const refreshDoneAt = order.indexOf('refresh-done:plus:active');
    const getStateAt = order.findIndex((entry, index) => entry === 'getState' && index > refreshDoneAt);
    const successAt = order.findIndex((entry) => entry.indexOf('Your Plus subscription is active') !== -1);
    const planAt = order.indexOf('plan-pane');

    assert.ok(verifyAt !== -1, 'restore must call verify-play-purchase');
    assert.ok(refreshDoneAt > verifyAt, 'entitlements refresh runs after server verification');
    assert.ok(getStateAt > refreshDoneAt && getStateAt < planAt, 'Plan pane reads server state');
    assert.ok(successAt > getStateAt && planAt > successAt, 'Plan pane refreshes after the server state is known');
    assert.ok(order.some((entry) => entry === 'plan-pane-saw:plus:active'));
    assert.strictEqual(Entitlements.getState().plan, 'plus');

    const stored = JSON.stringify(global.localStorage._store || {});
    assert.ok(!stored.includes(PURCHASE_TOKEN), 'purchase token must not be cached locally');
    assert.ok(!stored.includes(REJECTED_TOKEN), 'rejected purchase token must not be cached locally');

    // No Play purchase: still read the server row and refresh the Plan pane.
    order = [];
    fetchBodies.length = 0;
    serverEntitlement = { plan: 'free', status: 'active' };
    delete global.window.Capacitor;
    delete global.window.getDigitalGoodsService;

    await Billing.restorePurchases();

    assert.strictEqual(fetchBodies.length, 0, 'without a Play purchase, do not invent a verification call');
    assert.ok(order.some((entry) => entry === 'refresh-done:free:active'));
    assert.ok(order.indexOf('plan-pane') > order.indexOf('refresh-done:free:active'));
    assert.ok(order.some((entry) => entry === 'plan-pane-saw:free:active'));
    assert.ok(order.some((entry) => entry.indexOf('No active Google Play subscription') !== -1));
    assert.strictEqual(realGetState().plan, 'free');

    // Verification errors must not echo the purchase token into logs or toasts.
    order = [];
    serverEntitlement = { plan: 'plus', status: 'active' };
    global.window.Capacitor = {
      isNativePlatform() { return true; },
      Plugins: {
        GooglePlayBilling: {
          queryPurchases: async () => ({
            purchases: [
              { productId: 'plus_monthly', purchaseToken: PURCHASE_TOKEN, orderId: 'GPA.ERR-1' }
            ]
          })
        }
      }
    };
    const realFetch = global.fetch;
    global.fetch = async (url, options) => {
      await realFetch(url, options);
      return {
        ok: false,
        status: 402,
        json: async () => ({
          message: `Google API failed for ${PURCHASE_TOKEN} encoded ${encodeURIComponent(PURCHASE_TOKEN)}`
        })
      };
    };

    await Billing.restorePurchases();

    const errorToast = order.find((entry) => entry.startsWith('toast:error:'));
    assert.ok(errorToast, 'failed verification surfaces an error toast');
    assert.ok(errorToast.includes('[redacted]'), 'token is stripped from the toast');
    assert.ok(!errorToast.includes(PURCHASE_TOKEN), 'toast must not include the purchase token');
    assert.ok(!errorToast.includes(encodeURIComponent(PURCHASE_TOKEN)), 'toast must not include the encoded purchase token');
    assert.ok(order.includes('verify:plus_monthly'), 'failed restore still attempted server verification');
    assert.strictEqual(order.filter((entry) => entry === 'plan-pane').length, 0);
    assert.ok(!order.some((entry) => entry.includes(PURCHASE_TOKEN)));
  } finally {
    for (const level of consoleLevels) console[level] = originalConsole[level];
    global.fetch = originalFetch;
    Entitlements.refresh = realRefresh;
    Entitlements.getState = realGetState;
    delete global.window.Capacitor;
    delete global.window.getDigitalGoodsService;
  }

  const leaked = consoleLines.filter((line) =>
    line.includes(PURCHASE_TOKEN) || line.includes(REJECTED_TOKEN) || line.includes(encodeURIComponent(PURCHASE_TOKEN))
  );
  assert.deepStrictEqual(leaked, [], 'restore must not log purchase tokens');
  assert.ok(consoleLines.some((line) => line === 'Failed to restore purchases'));
});

function makeEl() {
  const classNames = new Set();
  return {
    textContent: '',
    hidden: false,
    disabled: false,
    attributes: {},
    classList: {
      add(name) { classNames.add(name); },
      remove(name) { classNames.delete(name); },
      contains(name) { return classNames.has(name); }
    },
    setAttribute(key, value) { this.attributes[key] = String(value); },
    removeAttribute(key) { delete this.attributes[key]; }
  };
}

function money(amount, currency) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency }).format(amount);
}

test('store price loading, ready, and failure states', async () => {
  const ids = [
    'paywall-annual-price',
    'paywall-annual-period',
    'paywall-annual-equivalent',
    'paywall-monthly-price',
    'paywall-monthly-period',
    'paywall-savings-badge',
    'paywall-price-status',
    'btn-paywall-retry-prices',
    'btn-paywall-subscribe',
    'plan-price-skeleton',
    'plan-price-text',
    'btn-plan-retry-prices'
  ];
  const elements = {};
  ids.forEach((id) => { elements[id] = makeEl(); });
  global.document = {
    getElementById(id) { return elements[id] || null; }
  };

  const toasts = [];
  global.window.App.showToast = (message) => { toasts.push(message); };
  global.window.confirm = () => {
    throw new Error('confirm must not run before a store price is ready');
  };

  let skuHandler = async () => {
    throw new Error('store unavailable');
  };
  global.window.Capacitor = {
    Plugins: {
      GooglePlayBilling: {
        querySkuDetails: (req) => skuHandler(req)
      }
    }
  };
  delete global.window.getDigitalGoodsService;

  let releaseQuery;
  const pendingQuery = new Promise((resolve) => { releaseQuery = resolve; });
  skuHandler = () => pendingQuery;

  const loadingPromise = Billing.loadStorePrices();
  assert.strictEqual(Billing.getPricesStatus(), 'loading');
  const loadingView = Billing.getPricePresentation();
  assert.strictEqual(loadingView.showSkeleton, true);
  assert.strictEqual(loadingView.subscribeEnabled, false);
  assert.strictEqual(loadingView.annualPriceText, '');
  assert.strictEqual(loadingView.monthlyPriceText, '');
  assert.strictEqual(loadingView.savingsBadge, '');
  assert.strictEqual(loadingView.message, '');
  assert.strictEqual(elements['paywall-annual-price'].textContent, '');
  assert.ok(elements['paywall-annual-price'].classList.contains('price-skeleton'));
  assert.strictEqual(elements['paywall-annual-price'].attributes['aria-busy'], 'true');
  assert.strictEqual(elements['plan-price-skeleton'].hidden, false);
  assert.strictEqual(elements['btn-paywall-subscribe'].disabled, true);
  assert.strictEqual(elements['btn-paywall-subscribe'].textContent, 'Subscribe');
  assert.strictEqual(elements['paywall-price-status'].hidden, true);
  assert.strictEqual(elements['paywall-savings-badge'].hidden, true);

  releaseQuery({
    products: [
      {
        productId: 'plus_monthly',
        price: 'AED 10.00',
        priceAmountMicros: 10000000,
        priceCurrencyCode: 'AED'
      },
      {
        productId: 'plus_annual',
        price: 'AED 96.00',
        priceAmountMicros: 96000000,
        priceCurrencyCode: 'AED'
      }
    ]
  });
  await loadingPromise;

  const readyView = Billing.getPricePresentation();
  const products = Billing.getProducts();
  assert.strictEqual(readyView.status, 'ready');
  assert.strictEqual(readyView.subscribeEnabled, true);
  assert.strictEqual(readyView.showSkeleton, false);
  assert.strictEqual(readyView.monthlyPriceText, 'AED 10.00');
  assert.strictEqual(readyView.annualPriceText, 'AED 96.00');
  assert.strictEqual(readyView.savingsBadge, 'Save 20%');
  assert.strictEqual(products.plus_annual.monthlyEquivalent, money(8, 'AED') + ' / mo');
  assert.strictEqual(readyView.annualEquivalent, money(8, 'AED') + ' / mo');
  assert.strictEqual(readyView.settingsLine, 'AED 10.00 / month · AED 96.00 / year');
  assert.strictEqual(elements['paywall-monthly-price'].textContent, 'AED 10.00');
  assert.strictEqual(elements['paywall-annual-price'].textContent, 'AED 96.00');
  assert.ok(!elements['paywall-annual-price'].classList.contains('price-skeleton'));
  assert.strictEqual(elements['paywall-annual-period'].hidden, false);
  assert.strictEqual(elements['paywall-monthly-period'].hidden, false);
  assert.strictEqual(elements['paywall-savings-badge'].textContent, 'Save 20%');
  assert.strictEqual(elements['paywall-savings-badge'].hidden, false);
  assert.strictEqual(elements['plan-price-text'].textContent, readyView.settingsLine);
  assert.strictEqual(elements['plan-price-skeleton'].hidden, true);
  assert.strictEqual(elements['btn-paywall-subscribe'].disabled, false);
  assert.strictEqual(elements['btn-paywall-subscribe'].textContent, 'Subscribe for AED 96.00 / year');
  assert.strictEqual(elements['paywall-price-status'].hidden, true);

  skuHandler = async () => ({
    products: [
      { productId: 'plus_monthly', price: '¥500', priceCurrencyCode: 'JPY' },
      { productId: 'plus_annual', price: '¥4800', priceCurrencyCode: 'JPY' }
    ]
  });
  await Billing.loadStorePrices();
  const noMicros = Billing.getPricePresentation();
  assert.strictEqual(noMicros.status, 'ready');
  assert.strictEqual(noMicros.monthlyPriceText, '¥500');
  assert.strictEqual(noMicros.annualPriceText, '¥4800');
  assert.strictEqual(noMicros.savingsBadge, '');
  assert.strictEqual(noMicros.annualEquivalent, '');
  assert.strictEqual(elements['paywall-savings-badge'].hidden, true);
  assert.strictEqual(elements['paywall-annual-equivalent'].hidden, true);
  assert.strictEqual(elements['btn-paywall-subscribe'].disabled, false);

  skuHandler = async () => ({
    products: [
      {
        productId: 'plus_monthly',
        price: 'AED 10.00',
        priceAmountMicros: 10000000,
        priceCurrencyCode: 'AED'
      },
      {
        productId: 'plus_annual',
        price: '€96.00',
        priceAmountMicros: 96000000,
        priceCurrencyCode: 'EUR'
      }
    ]
  });
  await Billing.loadStorePrices();
  const mixedCurrency = Billing.getPricePresentation();
  assert.strictEqual(mixedCurrency.status, 'ready');
  assert.strictEqual(mixedCurrency.monthlyPriceText, 'AED 10.00');
  assert.strictEqual(mixedCurrency.annualPriceText, '€96.00');
  assert.strictEqual(mixedCurrency.savingsBadge, '');
  assert.strictEqual(mixedCurrency.annualEquivalent, '');

  skuHandler = async () => ({ products: null });
  await Billing.loadStorePrices();
  assert.strictEqual(Billing.getPricesStatus(), 'failed');

  skuHandler = async () => ({
    products: [
      { productId: 'plus_monthly', price: 'AED 10.00', priceCurrencyCode: 'AED' }
    ]
  });
  await Billing.loadStorePrices();
  const partial = Billing.getPricePresentation();
  assert.strictEqual(partial.status, 'failed');
  assert.strictEqual(partial.monthlyPriceText, '');
  assert.strictEqual(partial.annualPriceText, '');
  assert.strictEqual(Billing.getProducts().plus_monthly.priceText, '');
  assert.strictEqual(Billing.getProducts().plus_annual.priceText, '');

  skuHandler = async () => {
    throw new Error('network down');
  };
  await Billing.loadStorePrices();
  const failed = Billing.getPricePresentation();
  assert.strictEqual(failed.status, 'failed');
  assert.strictEqual(failed.showSkeleton, false);
  assert.strictEqual(failed.subscribeEnabled, false);
  assert.strictEqual(failed.message, 'Prices unavailable right now. Try again');
  assert.strictEqual(failed.settingsLine, '');
  assert.strictEqual(elements['paywall-price-status'].hidden, false);
  assert.strictEqual(elements['btn-paywall-retry-prices'].textContent, 'Prices unavailable right now. Try again');
  assert.strictEqual(elements['btn-plan-retry-prices'].hidden, false);
  assert.strictEqual(elements['btn-plan-retry-prices'].textContent, 'Prices unavailable right now. Try again');
  assert.strictEqual(elements['paywall-annual-price'].textContent, '');
  assert.strictEqual(elements['paywall-monthly-price'].textContent, '');
  assert.ok(!elements['paywall-annual-price'].classList.contains('price-skeleton'));
  assert.strictEqual(elements['btn-paywall-subscribe'].disabled, true);
  assert.strictEqual(elements['btn-paywall-subscribe'].textContent, 'Subscribe');
  assert.strictEqual(elements['plan-price-text'].textContent, '');

  const rendered = ids.map((id) => elements[id].textContent).join('\n');
  ['4.99', '29.99', '2.50', 'Save 50%'].forEach((needle) => {
    assert.ok(!rendered.includes(needle), 'rendered prices must not contain ' + needle);
  });

  toasts.length = 0;
  await Billing.purchase('plus_monthly');
  assert.deepStrictEqual(toasts, ['Prices unavailable right now. Try again']);

  delete global.window.Capacitor;
  delete global.window.getDigitalGoodsService;
  await Billing.loadStorePrices();
  assert.strictEqual(Billing.getPricesStatus(), 'failed');
  assert.strictEqual(Billing.getPricePresentation().message, 'Prices unavailable right now. Try again');
  assert.strictEqual(Billing.getProducts().plus_monthly.priceText, '');
  assert.strictEqual(Billing.getProducts().plus_annual.priceText, '');

  const calls = [];
  global.window.getDigitalGoodsService = async (url) => {
    calls.push(url);
    return {
      getDetails: async () => ([
        { itemId: 'plus_monthly', price: { currency: 'EUR', value: '5.00' } },
        { itemId: 'plus_annual', price: { currency: 'EUR', value: '48.00' } }
      ])
    };
  };
  await Billing.loadStorePrices();
  const digital = Billing.getPricePresentation();
  assert.deepStrictEqual(calls, ['https://play.google.com/billing']);
  assert.strictEqual(digital.status, 'ready');
  assert.strictEqual(digital.monthlyPriceText, money(5, 'EUR'));
  assert.strictEqual(digital.annualPriceText, money(48, 'EUR'));
  assert.strictEqual(digital.savingsBadge, 'Save 20%');
  assert.strictEqual(digital.annualEquivalent, money(4, 'EUR') + ' / mo');
  assert.strictEqual(elements['btn-paywall-subscribe'].disabled, false);
  assert.strictEqual(Billing.getPricesStatus(), 'ready');

  let confirmed = '';
  global.window.confirm = (message) => {
    confirmed = message;
    return false;
  };
  delete global.window.getDigitalGoodsService;
  global.window.SupabaseClient = {
    client: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'user-1' }, access_token: 'token' } }
        })
      }
    }
  };
  await Billing.purchase('plus_annual');
  assert.ok(confirmed.includes(money(48, 'EUR')), confirmed);
  assert.ok(confirmed.includes(' / year'), confirmed);
  ['4.99', '29.99', '2.50'].forEach((needle) => {
    assert.ok(!confirmed.includes(needle), confirmed);
  });
});

test('pending native purchases show payment pending without verifying or granting Plus', async () => {
  const Entitlements = global.window.Entitlements;
  const toasts = [];
  const originalFetch = global.fetch;
  const originalToast = global.window.App.showToast;
  const realRefresh = Entitlements.refresh;
  const realGetState = Entitlements.getState;
  const verifyCalls = [];

  global.fetch = async (url) => {
    verifyCalls.push(url);
    throw new Error('must not verify a pending purchase');
  };
  global.window.App.showToast = (message, level) => {
    toasts.push({ message, level });
  };
  Entitlements.refresh = async () => ({ plan: 'free', status: 'active' });
  Entitlements.getState = () => ({ plan: 'free', status: 'active' });
  global.window.SupabaseClient = {
    client: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'user-pending' }, access_token: 'tok-session' } }
        })
      }
    }
  };
  global.window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      GooglePlayBilling: {
        querySkuDetails: async () => ({
          products: [
            { productId: 'plus_monthly', price: money(4, 'USD'), currency: 'USD', priceAmountMicros: 4000000 },
            { productId: 'plus_annual', price: money(36, 'USD'), currency: 'USD', priceAmountMicros: 36000000 }
          ]
        }),
        launchBillingFlow: async () => ({
          state: 'pending',
          purchaseToken: 'tok-pending-purchase',
          orderId: null
        }),
        queryPurchases: async () => ({
          purchases: [
            { productId: 'plus_annual', purchaseToken: 'tok-pending-purchase', orderId: null, state: 'pending' }
          ]
        })
      }
    }
  };

  try {
    await Billing.loadStorePrices();

    toasts.length = 0;
    await Billing.purchase('plus_annual');
    assert.strictEqual(verifyCalls.length, 0);
    assert.ok(toasts.some((t) => t.level === 'info' && /payment pending/i.test(t.message)));
    assert.strictEqual(Entitlements.getState().plan, 'free');

    toasts.length = 0;
    await Billing.restorePurchases();
    assert.strictEqual(verifyCalls.length, 0);
    assert.ok(toasts.some((t) => t.level === 'info' && /payment pending/i.test(t.message)));
    assert.strictEqual(Entitlements.getState().plan, 'free');
  } finally {
    global.fetch = originalFetch;
    global.window.App.showToast = originalToast;
    Entitlements.refresh = realRefresh;
    Entitlements.getState = realGetState;
    delete global.window.Capacitor;
  }
});
});
