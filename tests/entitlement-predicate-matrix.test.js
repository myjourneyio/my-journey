/**
 * One Plus predicate, eight states.
 *
 * The client used to answer this question differently depending on which branch
 * of the snapshot it looked at: grace was exempt from the expiry test, a live
 * referral credit was ignored whenever a Play row existed, and a row with no
 * status passed. This locks the answer for every state so a later change to one
 * branch cannot silently disagree with the others.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");

const ENTITLEMENTS_PATH = require.resolve("../js/entitlements.js");

const DAY = 24 * 60 * 60 * 1000;
const future = () => new Date(Date.now() + 10 * DAY).toISOString();
const past = () => new Date(Date.now() - 10 * DAY).toISOString();

function loadEntitlements(entitlementRow, referralRow) {
  const listeners = {};
  global.window = {
    addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    dispatchEvent(ev) { (listeners[ev.type] || []).forEach((fn) => fn(ev)); },
    localStorage: {
      _store: {},
      getItem(k) { return this._store[k] || null; },
      setItem(k, v) { this._store[k] = String(v); },
      removeItem(k) { delete this._store[k]; },
    },
    Auth: { getUser: () => ({ id: "user-1" }) },
    SupabaseClient: {
      client: {
        from(table) {
          const query = {
            select() { return query; },
            eq() { return query; },
            async maybeSingle() {
              if (table === "user_entitlements") return { data: entitlementRow, error: null };
              if (table === "referral_credits") return { data: referralRow || null, error: null };
              return { data: null, error: null };
            },
          };
          return query;
        },
      },
    },
  };
  global.localStorage = global.window.localStorage;
  delete require.cache[ENTITLEMENTS_PATH];
  require(ENTITLEMENTS_PATH);
  return global.window.Entitlements;
}

async function isPlusFor(entitlementRow, referralRow) {
  const Entitlements = loadEntitlements(entitlementRow, referralRow);
  Entitlements.init();
  await Entitlements.refresh();
  return Entitlements.isPlus();
}

test("active with a future expiry is Plus", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "active", expires_at: future() }), true);
});

test("active with a past expiry is not Plus", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "active", expires_at: past() }), false);
});

test("an active row with no expiry still counts, for rows written before we recorded one", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "active" }), true);
});

test("grace with a future expiry is Plus", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "grace_period", expires_at: future() }), true);
});

test("grace with a past expiry is not Plus", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "grace_period", expires_at: past() }), false);
});

test("cancelled with a future expiry keeps Plus until the paid period ends", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "cancelled", expires_at: future() }), true);
});

test("cancelled with a past expiry is not Plus", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "cancelled", expires_at: past() }), false);
});

test("on hold is not Plus", async () => {
  assert.equal(await isPlusFor({ plan: "plus", status: "on_hold", expires_at: future() }), false);
});

test("a live referral credit is Plus with no subscription at all", async () => {
  assert.equal(
    await isPlusFor({ plan: "free", status: "active", expires_at: null }, { credit_until: future(), total_days: 30 }),
    true
  );
});

test("a live referral credit keeps Plus after the subscription lapses", async () => {
  assert.equal(
    await isPlusFor({ plan: "plus", status: "cancelled", expires_at: past() }, { credit_until: future(), total_days: 30 }),
    true
  );
});

test("an expired referral credit does not keep Plus alive", async () => {
  assert.equal(
    await isPlusFor({ plan: "plus", status: "cancelled", expires_at: past() }, { credit_until: past(), total_days: 30 }),
    false
  );
});

test("a row with no status is not Plus", async () => {
  assert.equal(await isPlusFor({ plan: "plus", expires_at: future() }), false);
});
