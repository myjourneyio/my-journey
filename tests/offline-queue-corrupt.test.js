/**
 * An unreadable offline queue must be preserved, never replaced by an empty one.
 *
 * The queue reader used to return [] on any failure. The next write then
 * overwrote the stored queue with a single operation, and every write that was
 * waiting went with it.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const QUEUE_KEY = "mj_pending_offline_sync";
const CORRUPT_KEY = "mj_pending_offline_sync_corrupt";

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
  const win = {
    SupabaseClient: { client },
    addEventListener() {},
    dispatchEvent() {},
    navigator: { onLine: false },
  };
  const doc = {
    getElementById: () => loose(),
    querySelector: () => loose(),
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => loose(),
    body: loose(),
    documentElement: loose(),
    dispatchEvent() {},
  };
  const sandbox = {
    window: win,
    document: doc,
    navigator: win.navigator,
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
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "auth.js"), "utf8"), sandbox);

  const Auth = win.Auth;
  await Auth.init();
  log.handler("SIGNED_IN", { user: { id: "u1", email: "me@example.com" } });
  await new Promise((r) => setTimeout(r, 50));
  return { Auth, store };
}

const corrupt = '{"half": "written"';

test("a corrupt queue is preserved under its own key before a new write", async () => {
  const { Auth, store } = await setup({ [QUEUE_KEY]: corrupt });
  Auth.syncAdd("mj_journal", { id: "j1", title: "t", body: "b", updatedAt: "2026-12-30T07:00:00.000Z" });

  assert.equal(store[CORRUPT_KEY], corrupt, "the unreadable queue is kept, byte for byte");
  const queue = JSON.parse(store[QUEUE_KEY]);
  assert.equal(queue.length, 1, "the new write is queued normally");
  assert.equal(queue[0].id, "j1");
});

test("a queue that is valid JSON but not a list is treated as corrupt", async () => {
  const { Auth, store } = await setup({ [QUEUE_KEY]: '{"not":"a list"}' });
  Auth.syncAdd("mj_journal", { id: "j2", title: "t", body: "b", updatedAt: "2026-12-30T07:00:00.000Z" });

  assert.equal(store[CORRUPT_KEY], '{"not":"a list"}');
  assert.equal(JSON.parse(store[QUEUE_KEY])[0].id, "j2");
});

test("a readable queue is never quarantined", async () => {
  const healthy = JSON.stringify([{ action: "add", key: "mj_journal", id: "j0", userId: "u1", data: { id: "j0" } }]);
  const { Auth, store } = await setup({ [QUEUE_KEY]: healthy });
  Auth.syncAdd("mj_journal", { id: "j3", title: "t", body: "b", updatedAt: "2026-12-30T07:00:00.000Z" });

  assert.equal(store[CORRUPT_KEY], undefined);
  assert.equal(JSON.parse(store[QUEUE_KEY]).length, 2, "the waiting write is kept alongside the new one");
});

test("replay stops instead of rewriting a queue it could not read", () => {
  const auth = fs.readFileSync(path.join(__dirname, "..", "js", "auth.js"), "utf8");
  const replay = auth.slice(auth.indexOf("async function processPendingOfflineQueue()"));
  const guard = replay.slice(0, 900);
  assert.match(guard, /catch\s*\(/, "the read is guarded");
  assert.match(guard, /offline_queue_unreadable/, "and the failure has its own reason");
  assert.match(guard, /return \{ success: false/, "and stops the replay");

  const cleanup = auth.slice(auth.indexOf("function clearPendingSyncForAccount"));
  const cleanupGuard = cleanup.slice(0, 1800);
  assert.match(cleanupGuard, /return;/, "cleanup leaves an unreadable queue untouched");
});

test('replay also stops when the deleted-note record cannot be read', () => {
  const auth = fs.readFileSync(path.join(__dirname, '..', 'js', 'auth.js'), 'utf8');
  const replayStart = auth.indexOf('async function processPendingOfflineQueue()');
  assert.ok(replayStart !== -1);
  const nextFn = auth.indexOf('\n  function ', replayStart);
  const replay = auth.slice(replayStart, nextFn === -1 ? auth.length : nextFn);
  assert.match(replay, /getTombstones/, 'the replay checks the deleted-note record');
  assert.match(replay, /tombstones_unreadable/, 'and stops with its own reason');
  const guardAt = replay.indexOf('getTombstones');
  const writeAt = replay.indexOf('client.from');
  assert.ok(guardAt !== -1 && writeAt !== -1 && guardAt < writeAt, 'the check comes before any write');
});

test('an unreadable queue is not reported as nothing pending', async () => {
  const { Auth } = await setup({ [QUEUE_KEY]: corrupt });
  assert.equal(Auth.hasUnreadablePendingQueue(), true, 'the caller can tell it could not be read');
});

test('a readable or absent queue is not flagged as unreadable', async () => {
  const empty = await setup({});
  assert.equal(empty.Auth.hasUnreadablePendingQueue(), false, 'no queue means nothing pending');

  const healthy = JSON.stringify([{ action: 'add', key: 'mj_journal', id: 'j0', userId: 'u1', data: { id: 'j0' } }]);
  const full = await setup({ [QUEUE_KEY]: healthy });
  assert.equal(full.Auth.hasUnreadablePendingQueue(), false);
});
