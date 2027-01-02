const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

global.window = {
  addEventListener: () => {},
  dispatchEvent: () => {},
  localStorage: {
    _store: {},
    getItem(k) { return this._store[k] || null; },
    setItem(k, v) { this._store[k] = String(v); },
    removeItem(k) { delete this._store[k]; },
  },
};
global.localStorage = global.window.localStorage;
require("../js/entitlements.js");
const Entitlements = global.window.Entitlements;

function mockClient(entRow) {
  return {
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        async maybeSingle() { return { data: table === "user_entitlements" ? entRow : null, error: null }; },
      };
      return q;
    },
  };
}

async function planFor(entRow) {
  global.window.SupabaseClient = { client: mockClient(entRow) };
  global.window.Auth = { getUser: () => ({ id: "u1" }) };
  Entitlements.init();
  await Entitlements.refresh();
  return Entitlements.isPlus();
}

const DAY = 86400000;

test("cancelled subscription keeps Plus until the paid period ends", async () => {
  const exp = new Date(Date.now() + 10 * DAY).toISOString();
  assert.equal(await planFor({ plan: "plus", status: "cancelled", expires_at: exp }), true);
});

test("cancelled subscription loses Plus after expiry", async () => {
  const exp = new Date(Date.now() - DAY).toISOString();
  assert.equal(await planFor({ plan: "plus", status: "cancelled", expires_at: exp }), false);
});

test("cancelled subscription without an expiry date does not grant Plus", async () => {
  assert.equal(await planFor({ plan: "plus", status: "cancelled", expires_at: null }), false);
});

test("on_hold and paused still do not grant Plus", async () => {
  const exp = new Date(Date.now() + 10 * DAY).toISOString();
  assert.equal(await planFor({ plan: "plus", status: "on_hold", expires_at: exp }), false);
  assert.equal(await planFor({ plan: "plus", status: "paused", expires_at: exp }), false);
});

test("server computeServerEntitlement honors cancelled until expiry", async () => {
  const { computeServerEntitlement } = await import("../supabase/functions/_shared/referral-core.mjs");
  const mk = (row) => ({
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        async maybeSingle() { return { data: table === "user_entitlements" ? row : null, error: null }; },
      };
      return q;
    },
  });
  const future = new Date(Date.now() + 5 * DAY).toISOString();
  const past = new Date(Date.now() - DAY).toISOString();
  const a = await computeServerEntitlement({ supabaseAdmin: mk({ plan: "plus", status: "cancelled", expires_at: future }), userId: "u1" });
  const b = await computeServerEntitlement({ supabaseAdmin: mk({ plan: "plus", status: "cancelled", expires_at: past }), userId: "u1" });
  assert.equal(a.isPlus, true);
  assert.equal(b.isPlus, false);
});

// Static check only (does not execute against Postgres).
test("cancelled-keeps-plus-credits migration updates get_or_create_current_period safely", () => {
  const migrationPath = path.join(
    __dirname,
    "..",
    "supabase",
    "migrations",
    "20261205093000_cancelled_keeps_plus_credits.sql"
  );
  assert.equal(fs.existsSync(migrationPath), true, "Expected migration file to exist");

  const sql = fs.readFileSync(migrationPath, "utf8");
  assert.match(
    sql,
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:public\.)?get_or_create_current_period\s*\(\s*p_user_id\s+UUID\s*\)/i
  );
  assert.match(sql, /SECURITY\s+DEFINER/i);
  assert.match(sql, /SET\s+search_path\s*=\s*public/i);
  assert.match(sql, /'cancelled'/);
  assert.match(sql, /expires_at[\s\S]*?>\s*now\(\)/i);
  assert.match(sql, /reviewed[\s-]+and[\s-]+applied[\s-]+manually/i);

  const withoutDollarQuotes = sql.replace(/\$\$/g, "");
  assert.doesNotMatch(withoutDollarQuotes, /\$\s*\d|\b(?:USD|EUR|GBP)\b|\b\d+\.\d{2}\b/i);
  assert.doesNotMatch(sql, /\p{Extended_Pictographic}/u);
});
