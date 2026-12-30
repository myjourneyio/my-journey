/**
 * A write that stops retrying is set aside and can be sent again from Settings.
 *
 * Before this, the third failed replay dropped the operation silently: the note
 * stayed on the device but the account never saw it, and nothing said so.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const QUEUE_KEY = "mj_pending_offline_sync";
const FAILED_KEY = "mj_pending_offline_sync_failed";
const ROOT = path.join(__dirname, "..");

function loose() {
  const f = function () {};
  return new Proxy(f, {
    get: (t, k) => {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined;
      if (k === "length") return 0;
      if (k === "value" || k === "textContent" || k === "innerHTML") return "";
      return loose();
    },
    set: () => true,
    apply: () => loose(),
  });
}

async function setup(initialStore = {}) {
  const store = Object.assign({}, initialStore);
  const log = { handler: null };
  const client = {
    auth: {
      onAuthStateChange(fn) { log.handler = fn; },
      async getSession() { return { data: { session: null } }; },
      async signOut() {},
    },
    from: () => loose(),
  };
  const win = { SupabaseClient: { client }, addEventListener() {}, dispatchEvent() {}, navigator: { onLine: false } };
  const doc = {
    getElementById: () => loose(), querySelector: () => loose(), querySelectorAll: () => [],
    addEventListener() {}, createElement: () => loose(), body: loose(), documentElement: loose(), dispatchEvent() {},
  };
  const sandbox = {
    window: win, document: doc, navigator: win.navigator,
    console: { log() {}, warn() {}, error() {} },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    setTimeout, clearTimeout, setInterval() {}, clearInterval() {},
    Date, Math, JSON, Promise, CustomEvent: function () {}, Event: function () {},
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "auth.js"), "utf8"), sandbox);
  const Auth = win.Auth;
  await Auth.init();
  log.handler("SIGNED_IN", { user: { id: "u1", email: "me@example.com" } });
  await new Promise((r) => setTimeout(r, 50));
  return { Auth, store };
}

const op = { action: "update", key: "mj_journal", id: "j1", userId: "u1", data: { id: "j1", title: "x" }, retryCount: 3 };

test("nothing set aside means nothing to retry", async () => {
  const { Auth } = await setup();
  assert.equal(Auth.getFailedSyncCount(), 0);
  const result = await Auth.retryFailedSync();
  assert.equal(result.retried, 0);
});

test("retry puts the set-aside writes back in the queue and clears the list", async () => {
  const { Auth, store } = await setup({ [FAILED_KEY]: JSON.stringify([op]) });
  assert.equal(Auth.getFailedSyncCount(), 1);

  const result = await Auth.retryFailedSync();

  assert.equal(result.retried, 1);
  assert.equal(store[FAILED_KEY], undefined, "the set-aside list is emptied once requeued");
  const queue = JSON.parse(store[QUEUE_KEY]);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, "j1");
  assert.equal(queue[0].retryCount, 0, "the retry counter starts again");
});

test("a retry keeps writes that were already waiting", async () => {
  const waiting = [{ action: "add", key: "mj_journal", id: "j0", userId: "u1", data: { id: "j0" } }];
  const { Auth, store } = await setup({
    [FAILED_KEY]: JSON.stringify([op]),
    [QUEUE_KEY]: JSON.stringify(waiting),
  });

  await Auth.retryFailedSync();

  const queue = JSON.parse(store[QUEUE_KEY]);
  assert.equal(queue.length, 2, "the waiting write survives the retry");
  assert.ok(queue.some((entry) => entry.id === "j0"));
});

test("the replay sets a write aside instead of dropping it", () => {
  const auth = fs.readFileSync(path.join(ROOT, "js", "auth.js"), "utf8");
  const giveUps = auth.match(/setAsideFailedOperation\(op\)/g) || [];
  assert.ok(giveUps.length >= 4, "every give-up branch keeps the operation");
  assert.match(auth, /const OFFLINE_FAILED_KEY/, "the set-aside key exists");
  assert.match(auth, /retryFailedSync,/, "and the retry is exported");
});

test("Settings shows the row only when something is waiting, and wires Retry", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /id="failed-sync-row"/);
  assert.match(html, /id="btn-retry-failed-sync"/);
  assert.match(html, /data-i18n="settings\.failed_sync_message"/);

  const settings = fs.readFileSync(path.join(ROOT, "js", "settings", "account.js"), "utf8");
  assert.match(settings, /function refreshFailedSyncRow\(\)/);
  assert.match(settings, /getFailedSyncCount\(\)/);
  assert.match(settings, /row\.style\.display = 'none'/, "hidden when nothing is waiting");
  assert.match(settings, /retryFailedSync\(\)/, "the button calls the retry");
});

test("the row is translated in both languages", () => {
  const i18n = require(path.join(ROOT, "js", "i18n.js"));
  for (const key of ["settings.failed_sync_message", "settings.failed_sync_retry", "settings.failed_sync_done", "settings.failed_sync_still"]) {
    assert.ok(i18n.locales.en[key], "missing EN: " + key);
    assert.match(i18n.locales.ar[key] || "", /[\u0600-\u06FF]/, "missing AR: " + key);
  }
});
