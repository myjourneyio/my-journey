/**
 * Account deletion has to tell the truth about the device copy.
 *
 * js/storage.js wipeDeviceData() reports a failed clear by resolving false, not by
 * throwing. Auth used to await it and drop the result, so a device that still held
 * the user's notes still heard "Your account has been deleted."
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const AUTH_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'js', 'auth.js'), 'utf8');

function fakeElement() {
  return {
    value: '',
    textContent: '',
    style: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    _handlers: {},
    addEventListener(type, fn) { this._handlers[type] = fn; },
    removeEventListener(type) { delete this._handlers[type]; },
    click() { if (this._handlers.click) this._handlers.click({ preventDefault() {} }); },
    setAttribute() {},
    getAttribute() { return null; },
    focus() {}
  };
}

async function deleteWith(wipeResult) {
  const toasts = [];
  const elements = {
    'modal-account-delete-confirm': fakeElement(),
    'account-delete-password': fakeElement(),
    'btn-account-delete-confirm': fakeElement(),
    'btn-account-delete-cancel': fakeElement()
  };
  let authHandler = null;
  const client = {
    auth: {
      onAuthStateChange(fn) { authHandler = fn; },
      async getSession() { return { data: { session: null } }; },
      async signOut() { return { error: null }; },
      async signInWithPassword() {
        return { data: { session: { access_token: 'token-1' } }, error: null };
      }
    }
  };
  const win = {
    SupabaseClient: { client },
    MJStorage: { wipeDeviceData: async () => wipeResult },
    App: {
      showToast(message, type) { toasts.push({ message, type }); },
      closeModal() {}
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    navigator: { onLine: true },
    location: { reload() {} }
  };
  const doc = {
    getElementById: (id) => elements[id] || fakeElement(),
    querySelector: () => fakeElement(),
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => fakeElement(),
    body: fakeElement(),
    documentElement: fakeElement(),
    dispatchEvent() {}
  };
  const sandbox = {
    window: win,
    document: doc,
    navigator: win.navigator,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ deleted: true }) }),
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    setInterval() {},
    clearInterval() {},
    Date,
    Math,
    JSON,
    Promise,
    CustomEvent: function () {},
    Event: function () {},
    Response: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(AUTH_SOURCE, sandbox, { filename: 'js/auth.js' });

  const Auth = win.Auth;
  await Auth.init();
  // Establish a signed-in user through the module's own auth-state hook.
  authHandler('SIGNED_IN', { user: { id: 'u1', email: 'me@example.com' } });
  await new Promise((r) => setTimeout(r, 20));

  return { Auth, toasts, elements, sandbox, win };
}

test('a device that could not be cleared is reported, not called a clean delete', async () => {
  // The password prompt resolves from the confirm button, so answer it while the
  // deletion is in flight.
  const attempt = async (wipeResult) => {
    const ctx = await deleteWith(wipeResult);
    const promise = ctx.Auth.deleteAccount();
    await new Promise((r) => setTimeout(r, 10));
    ctx.elements['account-delete-password'].value = 'pw';
    ctx.elements['btn-account-delete-confirm'].click();
    return { result: await promise, toasts: ctx.toasts };
  };

  const clean = await attempt(true);
  const dirty = await attempt(false);

  const last = (toasts) => toasts[toasts.length - 1] || {};
  assert.equal(last(clean.toasts).type, 'success', 'a clean delete still confirms success');
  assert.equal(last(dirty.toasts).type, 'error', 'an uncleared device must not get the success toast');
  assert.notEqual(last(dirty.toasts).message, last(clean.toasts).message,
    'the two outcomes must not share a message');
  assert.match(String(last(dirty.toasts).message), /could not be cleared|cleanup_failed/);
  assert.equal(dirty.result.cleaned, false, 'the result must carry the failed clear');
});
