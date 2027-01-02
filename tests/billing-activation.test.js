/**
 * Plus is announced only when the verification function says it activated the plan.
 * A 2xx with a malformed body used to be enough to show "Subscription active".
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function makeEnvironment() {
  const toasts = [];
  const products = [
    { productId: 'plus_monthly', formattedPrice: '$4.99', priceCurrencyCode: 'USD', priceAmountMicros: '4990000' },
    { productId: 'plus_annual', formattedPrice: '$39.99', priceCurrencyCode: 'USD', priceAmountMicros: '39990000' }
  ];
  const documentStub = {
    getElementById: () => ({
      classList: { add() {}, remove() {}, contains() { return false; } },
      style: {}, textContent: '', innerHTML: '', value: '',
      setAttribute() {}, removeAttribute() {}, appendChild() {}, addEventListener() {}
    }),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ classList: { add() {}, remove() {} }, style: {}, appendChild() {}, addEventListener() {} })
  };
  const windowMock = {
    addEventListener() {}, dispatchEvent() {}, confirm: () => true,
    localStorage: { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
    navigator: { onLine: true },
    App: { showToast: (message, level) => toasts.push({ message, level }), openModal() {}, closeModal() {}, closePaywall() {} },
    Entitlements: { getState: () => ({ plan: 'free', status: 'active' }), refresh: async () => {} },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        GooglePlayBilling: {
          querySkuDetails: async () => ({ products }),
          launchBillingFlow: async () => ({ state: 'purchased', purchaseToken: 'play-token-1', orderId: 'GPA.1' })
        }
      }
    },
    SupabaseClient: { client: { auth: { getSession: async () => ({ data: { session: { access_token: 'access', user: { id: 'u1' } } } }) } } }
  };
  global.window = windowMock;
  global.document = documentStub;
  global.localStorage = windowMock.localStorage;
  global.navigator = windowMock.navigator;

  delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'entitlements.js'))];
  delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'billing.js'))];
  require(path.join(__dirname, '..', 'js', 'entitlements.js'));
  require(path.join(__dirname, '..', 'js', 'billing.js'));

  return { Billing: windowMock.Billing, toasts };
}

test('a 2xx with no activation in it does not announce Plus', async () => {
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
  const { Billing, toasts } = makeEnvironment();
  await Billing.loadStorePrices();
  assert.equal(Billing.getPricesStatus(), 'ready');

  await Billing.purchase('plus_monthly');

  assert.ok(!toasts.some((t) => /Subscription active/i.test(String(t.message))), 'no activation claimed');
  assert.ok(toasts.some((t) => t.level === 'info' && /pending/i.test(String(t.message))), 'reported as pending');
});

test('the activation the server wrote is announced', async () => {
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, entitlement: { plan: 'plus', status: 'active' } })
  });
  const { Billing, toasts } = makeEnvironment();
  await Billing.loadStorePrices();

  await Billing.purchase('plus_monthly');

  assert.ok(toasts.some((t) => t.level === 'success' && /Subscription active/i.test(String(t.message))), 'Plus is announced');
});
