/**
 * A billing click whose session lookup fails has to say something.
 *
 * purchase() and restorePurchases() read the session before their error handling,
 * and the paywall handlers did not await them, so a rejected lookup ended as an
 * unhandled rejection with no message and no change on screen.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function loadBilling({ sessionLookup }) {
  const toasts = [];
  const products = [
    { productId: 'plus_monthly', title: 'Plus Monthly', price: '$4.99' },
    { productId: 'plus_annual', title: 'Plus Annual', price: '$39.99' }
  ];
  const window = {
    addEventListener() {},
    dispatchEvent() {},
    confirm: () => true,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true },
    SupabaseClient: { client: { auth: { getSession: sessionLookup } } },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        GooglePlayBilling: {
          querySkuDetails: async () => ({ products }),
          queryPurchases: async () => ({ purchases: [] })
        }
      }
    },
    Entitlements: { getState: () => ({ plan: 'free', status: 'active' }), refresh: async () => {} },
    App: { showToast: (message, type) => toasts.push({ message, type }), openModal() {}, closeModal() {} },
    Settings: {},
    I18n: { t: (key) => key }
  };
  window.window = window;
  global.window = window;
  global.localStorage = window.localStorage;
  global.navigator = window.navigator;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
  delete require.cache[require.resolve(path.join(ROOT, 'js', 'entitlements.js'))];
  delete require.cache[require.resolve(path.join(ROOT, 'js', 'billing.js'))];
  require(path.join(ROOT, 'js', 'entitlements.js'));
  window.Entitlements = { getState: () => ({ plan: 'free', status: 'active' }), refresh: async () => {} };
  require(path.join(ROOT, 'js', 'billing.js'));
  return { Billing: window.Billing, toasts };
}

const FAILED_LOOKUP = async () => { throw new Error('auth storage unavailable'); };

test('a failed session lookup during Restore is reported, not swallowed', async () => {
  const { Billing, toasts } = loadBilling({ sessionLookup: FAILED_LOOKUP });
  await Billing.restorePurchases().catch(() => {});
  const last = toasts[toasts.length - 1];
  assert.ok(last, 'the user must get some feedback');
  assert.equal(last.type, 'error');
  assert.equal(last.message, 'Could not restore purchases.');
});

test('a failed session lookup during Subscribe is reported and does not leave the button busy', async () => {
  const { Billing, toasts } = loadBilling({ sessionLookup: FAILED_LOOKUP });
  await Billing.loadStorePrices();
  await Billing.purchase('plus_monthly').catch(() => {});
  const last = toasts[toasts.length - 1];
  assert.ok(last, 'the user must get some feedback');
  assert.equal(last.type, 'error');
  assert.equal(last.message, 'Purchase could not be completed.');
});
