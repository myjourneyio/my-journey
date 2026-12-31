/**
 * Refund and chargeback notifications must leave a record.
 *
 * The webhook used to acknowledge anything that was not a subscription
 * notification, so a refund and a chargeback (which needs a ReviewRefund call
 * within 24 hours) vanished. These tests cover the record path only: it must
 * never touch an entitlement and never store a raw purchase token.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const coreUrl = pathToFileURL(
  path.join(__dirname, "..", "supabase", "functions", "_shared", "play-webhook-core.mjs")
).href;

async function loadCore() {
  return await import(coreUrl);
}

function makeSupabase(options = {}) {
  const calls = { purchaseLookups: [], inserts: [], entitlementWrites: 0 };
  return {
    calls,
    from(table) {
      if (table === "billing_purchases") {
        return {
          select() {
            return {
              eq(column, value) {
                calls.purchaseLookups.push({ column, value });
                return {
                  async maybeSingle() {
                    if (options.lookupError) {
                      return { data: null, error: { code: "boom" } };
                    }
                    return { data: options.purchase || null, error: null };
                  },
                };
              },
            };
          },
        };
      }
      if (table === "user_entitlements") {
        return {
          update() {
            calls.entitlementWrites += 1;
            return { eq() { return { async select() { return { data: [], error: null }; } }; } };
          },
        };
      }
      if (table === "play_refund_events") {
        return {
          insert(row) {
            calls.inserts.push(row);
            return Promise.resolve({ error: options.insertError || null });
          },
        };
      }
      throw new Error("unexpected table " + table);
    },
  };
}

test("classifies a voided purchase notification", async () => {
  const { classifyRefundNotification } = await loadCore();
  const classified = classifyRefundNotification({
    voidedPurchaseNotification: {
      purchaseToken: "play-token-1",
      orderId: "GPA.1234-5678-9012-34567",
      productType: 1,
      refundType: 1,
    },
  });

  assert.equal(classified.kind, "voided_purchase");
  assert.equal(classified.orderId, "GPA.1234-5678-9012-34567");
  assert.equal(classified.productType, 1);
  assert.equal(classified.refundType, 1);
});

test("classifies a pending refund review notification", async () => {
  const { classifyRefundNotification } = await loadCore();
  const classified = classifyRefundNotification({
    pendingRefundReviewNotification: {
      orderId: "GPA.9999-0000-1111-22222",
      pendingRefundToken: "pending-token",
      purchaseToken: "play-token-2",
    },
  });

  assert.equal(classified.kind, "pending_refund_review");
  assert.equal(classified.orderId, "GPA.9999-0000-1111-22222");
  assert.equal(classified.pendingRefundToken, "pending-token");
});

test("leaves subscription notifications to the subscription path", async () => {
  const { classifyRefundNotification } = await loadCore();
  assert.equal(
    classifyRefundNotification({ subscriptionNotification: { notificationType: 12, purchaseToken: "t" } }),
    null
  );
  assert.equal(classifyRefundNotification({ testNotification: { version: "1.0" } }), null);
  assert.equal(classifyRefundNotification(null), null);
});

test("records a void for a known purchase without touching the entitlement", async () => {
  const { recordRefundEvent } = await loadCore();
  const supabaseAdmin = makeSupabase({ purchase: { user_id: "user-1" } });

  const result = await recordRefundEvent({
    supabaseAdmin,
    notification: {
      voidedPurchaseNotification: { purchaseToken: "play-token-1", orderId: "GPA.1", productType: 1, refundType: 1 },
    },
    eventTimeMillis: "1700000000000",
    messageId: "msg-1",
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.body.recorded, true);
  assert.equal(result.body.linkedToUser, true);
  assert.equal(supabaseAdmin.calls.inserts.length, 1);
  assert.equal(supabaseAdmin.calls.inserts[0].user_id, "user-1");
  assert.equal(supabaseAdmin.calls.inserts[0].order_id, "GPA.1");
  assert.equal(supabaseAdmin.calls.entitlementWrites, 0);
  assert.equal(JSON.stringify(supabaseAdmin.calls.inserts[0]).includes("play-token-1"), false, "raw token must never be stored");
});

test("records a void for an unknown token and links no user", async () => {
  const { recordRefundEvent } = await loadCore();
  const supabaseAdmin = makeSupabase({ purchase: null });

  const result = await recordRefundEvent({
    supabaseAdmin,
    notification: { voidedPurchaseNotification: { purchaseToken: "unknown-token", orderId: "GPA.2", productType: 1, refundType: 1 } },
    eventTimeMillis: "1700000000000",
    messageId: "msg-2",
  });

  assert.equal(result.ok, true);
  assert.equal(result.body.linkedToUser, false);
  assert.equal(supabaseAdmin.calls.inserts[0].user_id, null);
  assert.ok(supabaseAdmin.calls.inserts[0].purchase_token_hash, "the token is still hashed for later reconciliation");
});

test("treats a redelivered notification as a duplicate, not an error", async () => {
  const { recordRefundEvent } = await loadCore();
  const supabaseAdmin = makeSupabase({ purchase: { user_id: "user-1" }, insertError: { code: "23505" } });

  const result = await recordRefundEvent({
    supabaseAdmin,
    notification: { pendingRefundReviewNotification: { orderId: "GPA.3", pendingRefundToken: "p" } },
    eventTimeMillis: "1700000000000",
    messageId: "msg-3",
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.equal(result.body.duplicate, true);
});

test("returns 500 when the event cannot be stored, so Pub/Sub retries", async () => {
  const { recordRefundEvent } = await loadCore();
  const supabaseAdmin = makeSupabase({ purchase: { user_id: "user-1" }, insertError: { code: "42P01" } });

  const result = await recordRefundEvent({
    supabaseAdmin,
    notification: { voidedPurchaseNotification: { purchaseToken: "t", orderId: "GPA.4", productType: 1, refundType: 1 } },
    eventTimeMillis: "1700000000000",
    messageId: "msg-4",
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 500);
});

test("acknowledges but flags a refund event with no order id", async () => {
  const { recordRefundEvent } = await loadCore();
  const supabaseAdmin = makeSupabase();

  const result = await recordRefundEvent({
    supabaseAdmin,
    notification: { voidedPurchaseNotification: { purchaseToken: "t" } },
    eventTimeMillis: "1700000000000",
    messageId: "msg-5",
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.recorded, false);
  assert.equal(result.body.reason, "missing_order_id");
  assert.equal(supabaseAdmin.calls.inserts.length, 0);
});

test("does nothing for a notification that is neither a refund nor a chargeback", async () => {
  const { recordRefundEvent } = await loadCore();
  const supabaseAdmin = makeSupabase();

  const result = await recordRefundEvent({
    supabaseAdmin,
    notification: { subscriptionNotification: { notificationType: 2, purchaseToken: "t" } },
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 200);
  assert.equal(supabaseAdmin.calls.inserts.length, 0);
});
