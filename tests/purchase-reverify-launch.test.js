/**
 * A purchase that was paid for but never bound server-side must not leave the
 * user on the free plan. The RTDN webhook acknowledges unknown tokens and never
 * retries them, so js/billing.js re-checks Play once per session without a toast.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const BILLING_PATH = require.resolve('../js/billing.js');

function makeEnv(options = {}) {
  const listeners = {};
  const env = {
    fetchCalls: [],
    refreshCalls: 0,
    entitlements: options.entitlements || { plan: 'free', status: 'active' },
    session: options.session === undefined ? { user: { id: 'u1' }, access_token: 'tok' } : options.session,
    purchases: options.purchases || [],
    verifyOk: options.verifyOk !== false,
    toasts: [],
    online: options.online !== false,
  };

  global.window = {
    addEventListener(name, fn) {
      (listeners[name] = listeners[name] || []).push(fn);
    },
    dispatchEvent(ev) {
      (listeners[ev.type] || []).forEach((fn) => fn(ev));
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        GooglePlayBilling: {
          queryPurchases: async () => ({ purchases: env.purchases }),
        },
      },
    },
    SupabaseClient: { client: { auth: { getSession: async () => ({ data: { session: env.session } }) } } },
    Entitlements: {
      getState: () => env.entitlements,
      refresh: async () => { env.refreshCalls += 1; },
    },
    App: { showToast: (...args) => { env.toasts.push(args); } },
  };
  global.localStorage = global.window.localStorage;
  global.navigator = {
    get onLine() { return env.online; },
  };

  global.fetch = async (url, init) => {
    env.fetchCalls.push({ url, init });
    return {
      ok: env.verifyOk,
      status: env.verifyOk ? 200 : 500,
      json: async () => (env.verifyOk ? { ok: true } : { message: 'verification failed' }),
    };
  };

  env.dispatchAuthChanged = () => {
    global.window.dispatchEvent({ type: 'myjourney:auth-changed' });
  };
  env.listeners = listeners;
  return env;
}

function loadBilling(env) {
  delete require.cache[BILLING_PATH];
  require(BILLING_PATH);
  return global.window.Billing;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const activePurchase = { productId: 'plus_monthly', purchaseToken: 'play-token-1', orderId: 'GPA.1', state: 'purchased' };

test('re-verifies an unbound purchase and reads the entitlement back', async () => {
  const env = makeEnv({ purchases: [activePurchase] });
  const Billing = loadBilling(env);

  const result = await Billing.reverifyPurchasesSilently();

  assert.equal(result, true);
  assert.equal(env.fetchCalls.length, 1);
  assert.match(env.fetchCalls[0].url, /verify-play-purchase$/);
  const body = JSON.parse(env.fetchCalls[0].init.body);
  assert.equal(body.purchaseToken, 'play-token-1');
  assert.equal(body.productId, 'plus_monthly');
  assert.equal(body.basePlanId, 'monthly');
  assert.equal(env.fetchCalls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(env.refreshCalls, 1, 'server state must be re-read after verification');
  assert.deepEqual(env.toasts, [], 'the silent re-verify must not toast');
});

test('does nothing when the user is already Plus', async () => {
  const env = makeEnv({ entitlements: { plan: 'plus', status: 'active' }, purchases: [activePurchase] });
  const Billing = loadBilling(env);

  assert.equal(await Billing.reverifyPurchasesSilently(), false);
  assert.equal(env.fetchCalls.length, 0);
});

test('ignores a pending purchase', async () => {
  const env = makeEnv({ purchases: [{ ...activePurchase, state: 'pending' }] });
  const Billing = loadBilling(env);

  assert.equal(await Billing.reverifyPurchasesSilently(), false);
  assert.equal(env.fetchCalls.length, 0);
});

test('ignores a product the server does not accept', async () => {
  const env = makeEnv({ purchases: [{ productId: 'plus_weekly', purchaseToken: 'x', state: 'purchased' }] });
  const Billing = loadBilling(env);

  assert.equal(await Billing.reverifyPurchasesSilently(), false);
  assert.equal(env.fetchCalls.length, 0);
});

test('waits for a session, then runs on the next auth change', async () => {
  const env = makeEnv({ session: null, purchases: [activePurchase] });
  const Billing = loadBilling(env);

  await flush();
  assert.equal(env.fetchCalls.length, 0, 'no session yet');

  env.session = { user: { id: 'u1' }, access_token: 'tok' };
  env.dispatchAuthChanged();
  await flush();
  await flush();

  assert.equal(env.fetchCalls.length, 1);
  assert.equal(env.refreshCalls, 1);
});

test('retries after being offline instead of giving up for the session', async () => {
  const env = makeEnv({ purchases: [activePurchase], online: false });
  const Billing = loadBilling(env);

  await flush();
  assert.equal(env.fetchCalls.length, 0);

  env.online = true;
  env.dispatchAuthChanged();
  await flush();
  await flush();

  assert.equal(env.fetchCalls.length, 1);
});

test('stays silent when verification fails and does not retry the same session', async () => {
  const env = makeEnv({ purchases: [activePurchase], verifyOk: false });
  const Billing = loadBilling(env);

  assert.equal(await Billing.reverifyPurchasesSilently(), false);
  assert.equal(env.fetchCalls.length, 1);
  assert.equal(env.refreshCalls, 0, 'no entitlement read after a failed verification');
  assert.deepEqual(env.toasts, []);

  assert.equal(await Billing.reverifyPurchasesSilently(), false);
  assert.equal(env.fetchCalls.length, 1, 'one attempt per session');
});

test('does nothing outside a native build', async () => {
  const env = makeEnv({ purchases: [activePurchase] });
  global.window.Capacitor.isNativePlatform = () => false;
  delete global.window.Capacitor.Plugins;
  const Billing = loadBilling(env);

  assert.equal(await Billing.reverifyPurchasesSilently(), false);
  assert.equal(env.fetchCalls.length, 0);
});
