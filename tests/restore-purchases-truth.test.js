/**
 * "Purchases restored" has to mean a purchase was found and confirmed.
 *
 * A referral-credit user, and anyone whose entitlement snapshot is stale, already
 * reads as an active Plus plan. Restore used to announce a restoration from that
 * state alone, even when Play reported no purchase at all.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const BILLING = path.join(__dirname, '..', 'js', 'billing.js');

function loadBilling({ purchases, entitlement, verification }) {
  const toasts = [];
  const window = {
    addEventListener() {},
    dispatchEvent() {},
    confirm: () => true,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    SupabaseClient: {
      client: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok', user: { id: 'u1' } } } }) } }
    },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: { GooglePlayBilling: { queryPurchases: async () => ({ purchases }) } }
    },
    Entitlements: { getState: () => entitlement, refresh: async () => {} },
    App: { showToast: (message, type) => toasts.push({ message, type }), openModal() {}, closeModal() {} },
    Settings: {},
    I18n: { t: (key) => key }
  };
  window.window = window;
  global.window = window;
  global.localStorage = window.localStorage;
  global.navigator = window.navigator;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => verification
  });
  delete require.cache[require.resolve(BILLING)];
  delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'entitlements.js'))];
  require(path.join(__dirname, '..', 'js', 'entitlements.js'));
  window.Entitlements = { getState: () => entitlement, refresh: async () => {} };
  require(BILLING);
  return { Billing: window.Billing, toasts };
}

const RESTORED = 'Purchases restored. Your Plus subscription is active.';
const NO_SUBSCRIPTION = 'No active Google Play subscription found for this account.';
const PLUS = { plan: 'plus', status: 'active' };
const PLAY_PURCHASE = [{ productId: 'plus_monthly', purchaseToken: 'play-token', state: 'purchased' }];
const CONFIRMED = { success: true, entitlement: { plan: 'plus', status: 'active' } };

test('Plus without a Play purchase found in this call is not called a restore', async () => {
  const { Billing, toasts } = loadBilling({ purchases: [], entitlement: PLUS, verification: CONFIRMED });
  await Billing.restorePurchases();
  const last = toasts[toasts.length - 1];
  assert.notEqual(last.message, RESTORED,
    'a referral-credit or cached Plus plan must not be announced as a restored purchase');
  assert.equal(last.message, NO_SUBSCRIPTION);
});

test('a purchase Play reported but the server did not confirm is not called a restore', async () => {
  const { Billing, toasts } = loadBilling({
    purchases: PLAY_PURCHASE,
    entitlement: PLUS,
    verification: { success: false, error: 'verification_failed' }
  });
  await Billing.restorePurchases();
  assert.notEqual(toasts[toasts.length - 1].message, RESTORED);
});

test('a confirmed Play purchase restores and says so', async () => {
  const { Billing, toasts } = loadBilling({ purchases: PLAY_PURCHASE, entitlement: PLUS, verification: CONFIRMED });
  await Billing.restorePurchases();
  assert.equal(toasts[toasts.length - 1].message, RESTORED);
});
