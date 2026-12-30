/**
 * A queued write for the same record must not lose what the earlier one carried.
 *
 * An offline add holds the whole record; an offline update holds only the fields
 * that changed. Replacing the add with the patch replayed a note that was
 * missing its title and body, so a note created offline and then edited offline
 * came back on the server as a fragment.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const QUEUE_KEY = "mj_pending_offline_sync";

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

async function setup() {
  const store = {};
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

  const queue = () => JSON.parse(store[QUEUE_KEY] || "[]");
  const signInAs = (id) => log.handler("SIGNED_IN", { user: { id, email: id + "@example.com" } });
  return { Auth, queue, store, signInAs };
}

const note = {
  id: "j1",
  title: "Groceries",
  body: "milk, eggs",
  updatedAt: "2026-12-30T07:00:00.000Z",
  createdAt: "2026-12-30T07:00:00.000Z",
};

test("an offline add followed by an offline edit keeps every field", async () => {
  const { Auth, queue } = await setup();
  Auth.syncAdd("mj_journal", note);
  Auth.syncUpdate("mj_journal", "j1", { title: "Groceries and bread" });

  const pending = queue();
  assert.equal(pending.length, 1, "one operation for one record");
  assert.equal(pending[0].data.title, "Groceries and bread", "the edit is kept");
  assert.equal(pending[0].data.body, "milk, eggs", "and the fields the edit did not mention are kept too");
});

test("two offline edits to different fields both survive", async () => {
  const { Auth, queue } = await setup();
  Auth.syncAdd("mj_journal", note);
  Auth.syncUpdate("mj_journal", "j1", { title: "New title" });
  Auth.syncUpdate("mj_journal", "j1", { body: "bread, milk" });

  const pending = queue();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].data.title, "New title");
  assert.equal(pending[0].data.body, "bread, milk");
});

test("an offline delete still wins over a pending edit", async () => {
  const { Auth, queue } = await setup();
  Auth.syncAdd("mj_journal", note);
  Auth.syncUpdate("mj_journal", "j1", { title: "x" });
  Auth.syncDelete("mj_journal", "j1");

  const pending = queue();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].action, "delete");
});

test("a re-created record is not merged into the old delete", async () => {
  const { Auth, queue } = await setup();
  Auth.syncAdd("mj_journal", note);
  Auth.syncDelete("mj_journal", "j1");
  Auth.syncAdd("mj_journal", Object.assign({}, note, { title: "Back again" }));

  const pending = queue();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].action, "add");
  assert.equal(pending[0].data.title, "Back again");
});

test("another account's pending write is never merged or replaced", async () => {
  const { Auth, queue, signInAs } = await setup();
  Auth.syncAdd("mj_journal", note);

  signInAs("u2");
  Auth.syncUpdate("mj_journal", "j1", { title: "u2 edit" });

  const pending = queue();
  assert.equal(pending.length, 2, "each account keeps its own operation");
  const owners = pending.map((op) => op.userId).sort();
  assert.deepEqual(owners, ["u1", "u2"]);
  const u1 = pending.find((op) => op.userId === "u1");
  assert.equal(u1.data.title, "Groceries", "the first account's write is untouched");
});

test("merging does not hand an operation a fresh attempt budget", async () => {
  const { Auth, queue, store } = await setup();
  Auth.syncAdd("mj_journal", note);
  // Simulate two failed attempts already spent on this operation.
  const stored = queue();
  stored[0].retryCount = 2;
  store["mj_pending_offline_sync"] = JSON.stringify(stored);

  Auth.syncUpdate("mj_journal", "n1", { title: "edited again" });

  assert.equal(queue()[0].retryCount, 2, "the attempts already spent are kept");
});
