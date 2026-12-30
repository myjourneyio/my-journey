/**
 * Running out of AI credits must say so in the user's language, not only in English.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function boot() {
  const store = {};
  const toasts = [];
  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  };
  global.navigator = { onLine: true };
  global.document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ classList: { add() {}, remove() {} }, appendChild() {}, addEventListener() {}, style: {} }),
    body: { appendChild() {} }
  };
  global.window = {
    localStorage: global.localStorage,
    navigator: global.navigator,
    document: global.document,
    addEventListener() {},
    dispatchEvent() {},
    confirm: () => true,
    App: { showToast: (msg, type) => toasts.push({ msg, type }) }
  };

  delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'i18n.js'))];
  require(path.join(__dirname, '..', 'js', 'i18n.js'));
  delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'ai-provider.js'))];
  require(path.join(__dirname, '..', 'js', 'ai-provider.js'));

  store['mj_ai_settings'] = JSON.stringify({ mode: 'cloud', allowRemote: true, cloudConsentGranted: true });
  store['mj_ai_remote_consent'] = 'true';

  global.window.SupabaseClient = {
    client: {
      auth: { getSession: async () => ({ data: { session: { access_token: 'jwt', user: { id: 'u1' } } } }) },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { cloud_consent_granted: true, consent_version: '2.0' } }) }) }) })
    }
  };

  global.fetch = async () => ({
    ok: false,
    status: 429,
    headers: new Headers({}),
    json: async () => ({ error: 'quota_exceeded', availableCredits: 0, periodEnd: '2027-01-01T00:00:00.000Z' })
  });

  return { AIProvider: global.window.AIProvider, toasts, store };
}

test('running out of credits is reported through the translation, with the count and reset date', async () => {
  const { AIProvider } = boot();
  global.window.I18n = {
    t: (key, params) => (key === 'ai.quota_exceeded'
      ? `QUOTA available=${params.available} date=${params.date}`
      : key)
  };
  global.window.Entitlements = { formatResetDate: () => '1 January 2027', refresh: async () => {} };

  let err = null;
  try {
    await AIProvider.dispatchRequest('grammar', 'Some note text');
  } catch (e) {
    err = e;
  }

  assert.ok(err, 'the request rejects');
  assert.match(String(err.message), /^QUOTA available=0 date=1 January 2027$/, 'the translated sentence is used');
});

test('without a translation the English sentence still explains what happened', async () => {
  const { AIProvider } = boot();
  global.window.I18n = undefined;
  global.window.Entitlements = { formatResetDate: () => '1 January 2027', refresh: async () => {} };

  let err = null;
  try {
    await AIProvider.dispatchRequest('grammar', 'Some note text');
  } catch (e) {
    err = e;
  }

  assert.ok(err);
  assert.match(String(err.message), /Monthly AI credit limit reached \(0 available\)/);
  assert.match(String(err.message), /remain completely accessible/);
});

test('a 429 that is not a spent allowance is reported as a rate limit, not as an empty month', async () => {
  const { AIProvider, toasts } = boot();
  global.window.I18n = undefined;
  global.window.Entitlements = { formatResetDate: () => '1 January 2027', refresh: async () => {} };
  global.fetch = async () => ({
    ok: false,
    status: 429,
    headers: new Headers({ 'Retry-After': '30' }),
    json: async () => ({ error: 'too_many_requests', retryAfterSeconds: 30 })
  });

  let err = null;
  try {
    await AIProvider.dispatchRequest('grammar', 'Some note text');
  } catch (e) {
    err = e;
  }

  assert.ok(err, 'the request rejects');
  assert.equal(err.rateLimited, true, 'it is a rate limit');
  assert.doesNotMatch(String(err.message), /credit limit reached/, 'it is not described as a spent allowance');
  assert.ok(toasts.some((t) => /Too many requests/i.test(String(t.msg))), 'the calm rate-limit message is shown');
});
