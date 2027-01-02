const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Loads the real js/auth.js with a stubbed Supabase client (not a stubbed Auth).
const eq = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b);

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

async function setup(signIn) {
  const store = {};
  const log = { signIn: [], other: [], handler: null };
  const client = {
    auth: {
      onAuthStateChange(fn) { log.handler = fn; },
      async signInWithPassword(args) { log.signIn.push(args); return signIn(args); },
      async signOut() { log.other.push("signOut"); },
      async getSession() { return { data: { session: null } }; },
    },
  };
  const win = { SupabaseClient: { client }, addEventListener() {}, navigator: { onLine: true }, dispatchEvent() {} };
  const doc = {
    getElementById: () => loose(), querySelector: () => loose(), querySelectorAll: () => [],
    addEventListener() {}, createElement: () => loose(), body: loose(), documentElement: loose(), dispatchEvent() {},
  };
  const sandbox = {
    window: win, document: doc, navigator: win.navigator, console: { log() {}, warn() {}, error() {} },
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
  // Establish a signed-in user through the real auth state listener.
  log.handler("SIGNED_IN", { user: { id: "u1", email: "me@example.com" } });
  await new Promise((r) => setTimeout(r, 50));
  log.signIn.length = 0;
  return { Auth, log };
}

test("signed out: no request is made", async () => {
  const sandboxed = await (async () => {
    const s = await setup(async () => ({ data: { user: { id: "u1" } }, error: null }));
    s.log.handler("SIGNED_OUT", null);
    return s;
  })();
  const r = await sandboxed.Auth.reauthenticateWithPassword("pw");
  eq(r, { success: false, reason: "signed_out" });
  assert.equal(sandboxed.log.signIn.length, 0);
});

test("wrong password is invalid and leaves the existing session untouched", async () => {
  const { Auth, log } = await setup(async () => ({ data: { user: null, session: null }, error: { status: 400, message: "Invalid login credentials" } }));
  const before = Auth.getUser();
  const r = await Auth.reauthenticateWithPassword("wrong");
  eq(r, { success: false, reason: "invalid" });
  assert.equal(Auth.getUser(), before);
  assert.deepEqual(log.other, [], "no signOut or other client call");
  assert.equal(log.signIn.length, 1);
  assert.equal(log.signIn[0].email, "me@example.com");
});

test("success as the same user is accepted with no sign-in side effects", async () => {
  const { Auth, log } = await setup(async () => ({ data: { user: { id: "u1", email: "me@example.com" } }, error: null }));
  const before = Auth.getUser();
  const r = await Auth.reauthenticateWithPassword("right");
  eq(r, { success: true });
  assert.equal(Auth.getUser(), before, "current user object unchanged");
  assert.deepEqual(log.other, []);
});

test("a different user id is rejected", async () => {
  const { Auth } = await setup(async () => ({ data: { user: { id: "someone-else" } }, error: null }));
  const r = await Auth.reauthenticateWithPassword("pw");
  eq(r, { success: false, reason: "invalid" });
  assert.equal(Auth.getUser().id, "u1");
});

test("offline fetch failure and 5xx are network problems", async () => {
  const a = await setup(async () => ({ data: { user: null }, error: { status: 0, message: "Failed to fetch" } }));
  eq(await a.Auth.reauthenticateWithPassword("pw"), { success: false, reason: "offline" });
  const b = await setup(async () => ({ data: { user: null }, error: { status: 503, message: "Service unavailable" } }));
  eq(await b.Auth.reauthenticateWithPassword("pw"), { success: false, reason: "offline" });
  const c = await setup(async () => { throw new TypeError("NetworkError when attempting to fetch resource"); });
  eq(await c.Auth.reauthenticateWithPassword("pw"), { success: false, reason: "offline" });
});

test("429 is rate limited", async () => {
  const { Auth } = await setup(async () => ({ data: { user: null }, error: { status: 429, message: "Request rate limit reached" } }));
  eq(await Auth.reauthenticateWithPassword("pw"), { success: false, reason: "rate_limited" });
});

test("empty password is invalid without a request", async () => {
  const { Auth, log } = await setup(async () => ({ data: { user: { id: "u1" } }, error: null }));
  eq(await Auth.reauthenticateWithPassword(""), { success: false, reason: "invalid" });
  assert.equal(log.signIn.length, 0);
});
