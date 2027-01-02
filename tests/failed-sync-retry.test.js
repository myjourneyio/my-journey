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

async function setup(initialStore = {}, options = {}) {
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
  const toasts = [];
  const win = { SupabaseClient: { client }, addEventListener() {}, dispatchEvent() {}, navigator: { onLine: options.online === false ? false : true } };
  if (options.failingClient) {
    win.SupabaseClient = { client: Object.assign({}, client, {
      from: () => ({
        select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { code: "boom" } }) }), then: undefined }),
        update: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { code: "boom" } }) }) }),
        upsert: () => Promise.resolve({ error: { code: "boom" } }),
      }),
    }) };
  }
  win.App = { showToast: (message, level) => { toasts.push({ message, level }); } };
  if (options.tombstones) {
    win.MJStorage = { getTombstones: () => options.tombstones };
  }
  const doc = {
    getElementById: () => loose(), querySelector: () => loose(), querySelectorAll: () => [],
    addEventListener() {}, createElement: () => loose(), body: loose(), documentElement: loose(), dispatchEvent() {},
  };
  const sandbox = {
    window: win, document: doc, navigator: win.navigator,
    console: { log() {}, warn() {}, error() {} },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        if (options.refuseQueueWrites && k === QUEUE_KEY) throw new Error('QuotaExceededError');
        store[k] = String(v);
      },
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
  return { Auth, store, toasts };
}

const op = { action: "update", key: "mj_journal", id: "j1", userId: "u1", data: { id: "j1", title: "x" }, retryCount: 3 };

test("nothing set aside means nothing to retry", async () => {
  const { Auth } = await setup();
  assert.equal(Auth.getFailedSyncCount(), 0);
  const result = await Auth.retryFailedSync();
  assert.equal(result.retried, 0);
});

test("retry puts the set-aside writes back in the queue and clears the list", async () => {
  const { Auth, store } = await setup({ [FAILED_KEY]: JSON.stringify([op]) }, { failingClient: true });
  assert.equal(Auth.getFailedSyncCount(), 1);

  const result = await Auth.retryFailedSync();

  assert.equal(result.retried, 1);
  assert.equal(store[FAILED_KEY], undefined, "the set-aside list is emptied once requeued");
  const queue = JSON.parse(store[QUEUE_KEY]);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, "j1");
});

test("a retry keeps writes that were already waiting", async () => {
  const waiting = [{ action: "add", key: "mj_journal", id: "j0", userId: "u1", data: { id: "j0" } }];
  const { Auth, store } = await setup({
    [FAILED_KEY]: JSON.stringify([op]),
    [QUEUE_KEY]: JSON.stringify(waiting),
  }, { failingClient: true });

  await Auth.retryFailedSync();

  const queue = JSON.parse(store[QUEUE_KEY]);
  assert.equal(queue.length, 2, "the waiting write survives the retry");
  assert.ok(queue.some((entry) => entry.id === "j0"));
  assert.ok(queue.some((entry) => entry.id === "j1"));
});

test("a retry does not let an older set-aside write overwrite a newer queued one", async () => {
  const older = { action: "update", key: "mj_journal", id: "j1", userId: "u1", data: { id: "j1", title: "old" }, timestamp: 1000, retryCount: 3 };
  const newer = { action: "update", key: "mj_journal", id: "j1", userId: "u1", data: { id: "j1", title: "new" }, timestamp: 2000 };
  const { Auth, store } = await setup({
    [FAILED_KEY]: JSON.stringify([older]),
    [QUEUE_KEY]: JSON.stringify([newer]),
  }, { failingClient: true });

  await Auth.retryFailedSync();

  const queue = JSON.parse(store[QUEUE_KEY]);
  assert.equal(queue.length, 1, "one operation for the record, not two");
  assert.equal(queue[0].data.title, "new", "the newer value is kept");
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

test("the user is told once when a write is set aside, and the message points at Settings", async () => {
  const pending = [{ action: "update", key: "mj_journal", id: "j9", userId: "u1", data: { id: "j9" }, retryCount: 2 }];
  const { Auth, store, toasts } = await setup({ [QUEUE_KEY]: JSON.stringify(pending) }, { failingClient: true });

  await Auth.processPendingOfflineQueue();

  assert.equal(Auth.getFailedSyncCount(), 1, "the write is set aside, not dropped");
  const notice = toasts.find((entry) => /Settings/i.test(entry.message));
  assert.ok(notice, "the user hears about it without opening Settings");
  assert.equal(notice.level, "error");
  assert.equal(JSON.parse(store[QUEUE_KEY] || "[]").length, 0, "and it is out of the retry queue");
});

test("the notice is translated in both languages", () => {
  const i18n = require(path.join(ROOT, "js", "i18n.js"));
  assert.match(i18n.locales.en["settings.failed_sync_notice"] || "", /Settings/);
  assert.match(i18n.locales.ar["settings.failed_sync_notice"] || "", /[\u0600-\u06FF]/);
});

test("retrying while offline does not report success", async () => {
  const { Auth } = await setup({ [FAILED_KEY]: JSON.stringify([op]) }, { online: false });
  const result = await Auth.retryFailedSync();
  assert.equal(result.success, false);
  assert.equal(result.reason, "offline");
  assert.equal(Auth.getFailedSyncCount(), 1, "the writes are still waiting");
});

test("a set-aside write is not revived after its record was deleted", async () => {
  const addOp = { action: "add", key: "mj_journal", id: "j7", userId: "u1", data: { id: "j7", title: "gone" } };
  const { Auth, store } = await setup(
    { [FAILED_KEY]: JSON.stringify([addOp]) },
    { failingClient: true, tombstones: { mj_journal: { j7: Date.now() } } }
  );

  const result = await Auth.retryFailedSync();

  assert.equal(result.retried, 0, "nothing is revived for a deleted record");
  assert.equal(store[FAILED_KEY], undefined, "and it is cleared rather than kept forever");
  assert.equal(JSON.parse(store[QUEUE_KEY] || "[]").length, 0);
});

test("signing out takes the set-aside writes with it", () => {
  const auth = fs.readFileSync(path.join(ROOT, "js", "auth.js"), "utf8");
  const cleanup = auth.slice(auth.indexOf("function clearPendingSyncForAccount"));
  const block = cleanup.slice(0, 1200);
  assert.match(block, /OFFLINE_FAILED_KEY/, "the per-account cleanup knows about the set-aside list");
  assert.match(block, /op\.userId === userId/, "and removes only that account's writes");

  const logout = auth.slice(auth.indexOf("removeItem(OFFLINE_QUEUE_KEY)"));
  const logoutBlock = logout.slice(0, 300);
  assert.match(logoutBlock, /OFFLINE_FAILED_KEY/, "removing device data drops the set-aside list");
  assert.match(logoutBlock, /OFFLINE_QUEUE_CORRUPT_KEY/, "and the quarantined copy");
});

test("a sync tells Settings to re-check, even when the status widgets are absent", () => {
  const auth = fs.readFileSync(path.join(ROOT, "js", "auth.js"), "utf8");
  const start = auth.indexOf("function updateSyncStatus(state, message, customTextKey)");
  assert.ok(start > -1);
  const body = auth.slice(start, start + 1400);
  const dispatchAt = body.indexOf("myjourney:sync-status");
  const earlyReturnAt = body.indexOf("if (!indicator || !dot || !text) return;");
  assert.ok(dispatchAt > -1, "the status change is announced");
  assert.ok(earlyReturnAt > -1 && dispatchAt < earlyReturnAt, "and announced before the early return");

  const settings = fs.readFileSync(path.join(ROOT, "js", "settings", "account.js"), "utf8");
  assert.match(settings, /addEventListener\('myjourney:sync-status', refreshFailedSyncRow\)/);
});

test("a retry that leaves another account's writes waiting does not report success", async () => {
  const otherOp = { action: "update", key: "mj_journal", id: "j2", userId: "u2", data: { id: "j2" }, retryCount: 3 };
  const { Auth } = await setup({ [FAILED_KEY]: JSON.stringify([otherOp]) });

  const result = await Auth.retryFailedSync();

  assert.equal(result.retried, 0, "another account's write is not ours to send");
  assert.equal(result.remaining, 1, "it is still waiting");
  assert.equal(result.success, false,
    "Settings must not announce everything synced while the row shows outstanding changes");
});

test("a queue the device would not store is still counted as unsent work", async () => {
  // The device refuses to store the queue, so the operation lives only in memory.
  const { Auth, store } = await setup({}, { online: false, refuseQueueWrites: true });
  assert.equal(Auth.getPendingSyncCount('u1'), 0);

  Auth.syncAdd('mj_journal', { id: 'j-memory', title: 'Written offline' });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(store[QUEUE_KEY], undefined, 'the queue really was not stored');
  assert.equal(Auth.getPendingSyncCount('u1'), 1,
    'the sign-out warning must count a write held only in memory');
});
