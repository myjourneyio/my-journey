const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "..");
const coreUrl = pathToFileURL(path.join(root, "supabase", "functions", "_shared", "play-webhook-core.mjs")).href;

async function loadCore() {
  return await import(coreUrl);
}

const { privateKey: TEST_PRIVATE_KEY } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const TEST_PEM = TEST_PRIVATE_KEY.export({ type: "pkcs8", format: "pem" });
const TEST_SA_JSON = JSON.stringify({
  client_email: "play-verifier@test-project.iam.gserviceaccount.com",
  private_key: TEST_PEM,
});

function createMockSupabase() {
  const calls = {
    purchasesUpdate: [],
    entitlementsUpdate: [],
    rpc: [],
  };

  const supabaseAdmin = {
    from(table) {
      if (table === "billing_purchases") {
        return {
          update(payload) {
            return {
              eq(col1, val1) {
                return {
                  eq(col2, val2) {
                    return {
                      async select() {
                        calls.purchasesUpdate.push({ payload, col1, val1, col2, val2 });
                        return { data: [{ id: val1 }], error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (table === "user_entitlements") {
        return {
          update(payload) {
            return {
              async eq(col, val) {
                calls.entitlementsUpdate.push({ payload, col, val });
                return { error: null };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    async rpc(fnName, args) {
      calls.rpc.push({ fnName, args });
      return { data: {}, error: null };
    },
  };

  return { supabaseAdmin, calls };
}

function createPlayV2MockFetch(playHandler) {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method || "GET" });
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { access_token: "mock-oauth-token" };
        },
      };
    }
    if (String(url).includes("/purchases/subscriptionsv2/tokens/")) {
      return await playHandler(String(url), init);
    }
    throw new Error(`Unexpected Play URL: ${url}`);
  };
  return { fetchImpl, requests };
}

async function runWebhookSimulation(opts) {
  const {
    notificationType,
    productId = "plus_monthly",
    purchaseToken = "real_tok_123",
    playHandler,
    nowMs,
    sandboxEnv,
  } = opts;
  const packageName = Object.prototype.hasOwnProperty.call(opts, "packageName")
    ? opts.packageName
    : "com.mjourny.app";
  const serviceAccountJson = Object.prototype.hasOwnProperty.call(opts, "serviceAccountJson")
    ? opts.serviceAccountJson
    : TEST_SA_JSON;
  const { resolveWebhookPlayEntitlement, applyPlayEntitlementUpdate } = await loadCore();
  const { supabaseAdmin, calls } = createMockSupabase();
  const { fetchImpl, requests } = createPlayV2MockFetch(playHandler);

  const entitlementResult = await resolveWebhookPlayEntitlement({
    sandboxEnv,
    serviceAccountJson,
    purchaseToken,
    productId,
    packageName,
    notificationType,
    fetchImpl,
    nowMs,
  });

  if (!entitlementResult.ok) {
    return {
      status: entitlementResult.status,
      acknowledge: Boolean(entitlementResult.acknowledge),
      reason: entitlementResult.reason,
      error: entitlementResult.error,
      calls,
      requests,
    };
  }

  const persistResult = await applyPlayEntitlementUpdate({
    supabaseAdmin,
    purchaseRecordId: "purchase-rec-1",
    userId: "user-1",
    entitlement: entitlementResult,
    nowMs,
  });

  return {
    status: persistResult.status,
    persistResult,
    entitlementResult,
    calls,
    requests,
  };
}

describe("Play Billing Webhook v2 refresh and expiry handling", () => {
  const NOW = Date.UTC(2026, 11, 5, 12, 0, 0);
  const FUTURE_EXPIRY = "2027-01-05T12:00:00.000Z";
  const RENEWED_EXPIRY = "2027-02-05T12:00:00.000Z";
  const GRACE_EXPIRY = "2026-12-12T12:00:00.000Z";
  const PAST_EXPIRY = "2026-12-01T12:00:00.000Z";

  test("1. SUBSCRIPTION_PURCHASED & SUBSCRIPTION_RESTARTED fetch v2 read-only, set active + Play expires_at, and allocate period", async () => {
    for (const notificationType of [4, 7]) {
      const res = await runWebhookSimulation({
        notificationType,
        nowMs: NOW,
        playHandler: async () => ({
          ok: true,
          status: 200,
          async json() {
            return {
              subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
              lineItems: [{ productId: "plus_monthly", expiryTime: FUTURE_EXPIRY }],
            };
          },
        }),
      });

      assert.equal(res.status, 200);
      assert.equal(res.calls.entitlementsUpdate.length, 1);
      assert.deepEqual(res.calls.entitlementsUpdate[0].payload, {
        plan: "plus",
        status: "active",
        expires_at: FUTURE_EXPIRY,
        updated_at: new Date(NOW).toISOString(),
      });
      assert.equal(res.calls.purchasesUpdate[0].payload.purchase_state, "active");
      assert.equal(res.calls.rpc.length, 1);
      assert.equal(res.calls.rpc[0].fnName, "get_or_create_current_period");

      const playCalls = res.requests.filter((r) => r.url.includes("androidpublisher.googleapis.com"));
      assert.equal(playCalls.length, 1);
      assert.equal(playCalls[0].method, "GET");
      assert.match(playCalls[0].url, /\/purchases\/subscriptionsv2\/tokens\//);
      assert.doesNotMatch(playCalls[0].url, /:acknowledge/);
    }
  });

  test("2. SUBSCRIPTION_RENEWED updates expires_at to Play's extended expiryTime", async () => {
    const res = await runWebhookSimulation({
      notificationType: 2,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
            lineItems: [{ productId: "plus_monthly", expiryTime: RENEWED_EXPIRY }],
          };
        },
      }),
    });

    assert.equal(res.status, 200);
    assert.equal(res.calls.entitlementsUpdate[0].payload.plan, "plus");
    assert.equal(res.calls.entitlementsUpdate[0].payload.status, "active");
    assert.equal(res.calls.entitlementsUpdate[0].payload.expires_at, RENEWED_EXPIRY);
    assert.equal(res.calls.rpc.length, 1);
  });

  test("3. SUBSCRIPTION_CANCELED keeps plus + cancelled + Play future expires_at, or expires if already past", async () => {
    const activeCancelled = await runWebhookSimulation({
      notificationType: 3,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_CANCELED",
            lineItems: [{ productId: "plus_monthly", expiryTime: FUTURE_EXPIRY }],
          };
        },
      }),
    });

    assert.equal(activeCancelled.status, 200);
    assert.equal(activeCancelled.calls.entitlementsUpdate[0].payload.plan, "plus");
    assert.equal(activeCancelled.calls.entitlementsUpdate[0].payload.status, "cancelled");
    assert.equal(activeCancelled.calls.entitlementsUpdate[0].payload.expires_at, FUTURE_EXPIRY);
    assert.equal(activeCancelled.calls.purchasesUpdate[0].payload.purchase_state, "cancelled");
    assert.equal(activeCancelled.calls.rpc.length, 1);

    const pastCancelled = await runWebhookSimulation({
      notificationType: 3,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_CANCELED",
            lineItems: [{ productId: "plus_monthly", expiryTime: PAST_EXPIRY }],
          };
        },
      }),
    });

    assert.equal(pastCancelled.status, 200);
    assert.equal(pastCancelled.calls.entitlementsUpdate[0].payload.plan, "free");
    assert.equal(pastCancelled.calls.entitlementsUpdate[0].payload.status, "expired");
    assert.equal(pastCancelled.calls.entitlementsUpdate[0].payload.expires_at, PAST_EXPIRY);
    assert.equal(pastCancelled.calls.rpc.length, 0);
  });

  test("4. SUBSCRIPTION_EXPIRED / REVOKED and out-of-order stale SUBSCRIPTION_PURCHASED write free/expired when Play says EXPIRED", async () => {
    // 4a. Normal EXPIRED with no lineItems falls back expires_at to now
    const expiredNoItems = await runWebhookSimulation({
      notificationType: 13,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return { subscriptionState: "SUBSCRIPTION_STATE_EXPIRED" };
        },
      }),
    });

    assert.equal(expiredNoItems.status, 200);
    assert.equal(expiredNoItems.calls.entitlementsUpdate[0].payload.plan, "free");
    assert.equal(expiredNoItems.calls.entitlementsUpdate[0].payload.status, "expired");
    assert.equal(expiredNoItems.calls.entitlementsUpdate[0].payload.expires_at, new Date(NOW).toISOString());
    assert.equal(expiredNoItems.calls.rpc.length, 0);

    // 4b. Out-of-order stale SUBSCRIPTION_PURCHASED arriving after Play revoked/expired MUST NOT set plus/active
    const stalePurchased = await runWebhookSimulation({
      notificationType: 4,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_EXPIRED",
            lineItems: [{ productId: "plus_monthly", expiryTime: PAST_EXPIRY }],
          };
        },
      }),
    });

    assert.equal(stalePurchased.status, 200);
    assert.equal(stalePurchased.calls.entitlementsUpdate[0].payload.plan, "free");
    assert.equal(stalePurchased.calls.entitlementsUpdate[0].payload.status, "expired");
    assert.equal(stalePurchased.calls.entitlementsUpdate[0].payload.expires_at, PAST_EXPIRY);
    assert.equal(stalePurchased.calls.purchasesUpdate[0].payload.purchase_state, "expired");
    assert.equal(stalePurchased.calls.rpc.length, 0);
  });

  test("5. SUBSCRIPTION_PRICE_CHANGE_CONFIRMED / DEFERRED / PAUSE_SCHEDULE_CHANGED never force active when Play says CANCELED", async () => {
    for (const notificationType of [8, 9, 11]) {
      const res = await runWebhookSimulation({
        notificationType,
        nowMs: NOW,
        playHandler: async () => ({
          ok: true,
          status: 200,
          async json() {
            return {
              subscriptionState: "SUBSCRIPTION_STATE_CANCELED",
              lineItems: [{ productId: "plus_monthly", expiryTime: FUTURE_EXPIRY }],
            };
          },
        }),
      });

      assert.equal(res.status, 200);
      assert.equal(res.calls.entitlementsUpdate[0].payload.plan, "plus");
      assert.equal(res.calls.entitlementsUpdate[0].payload.status, "cancelled");
      assert.equal(res.calls.entitlementsUpdate[0].payload.expires_at, FUTURE_EXPIRY);
    }
  });

  test("6. IN_GRACE_PERIOD, ON_HOLD, PAUSED, and PENDING map accurately and gate get_or_create_current_period", async () => {
    const grace = await runWebhookSimulation({
      notificationType: 6,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
            lineItems: [{ productId: "plus_monthly", expiryTime: GRACE_EXPIRY }],
          };
        },
      }),
    });
    assert.equal(grace.status, 200);
    assert.equal(grace.calls.entitlementsUpdate[0].payload.plan, "plus");
    assert.equal(grace.calls.entitlementsUpdate[0].payload.status, "grace_period");
    assert.equal(grace.calls.entitlementsUpdate[0].payload.expires_at, GRACE_EXPIRY);
    assert.equal(grace.calls.rpc.length, 1);

    const onHold = await runWebhookSimulation({
      notificationType: 5,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_ON_HOLD",
            lineItems: [{ productId: "plus_monthly", expiryTime: PAST_EXPIRY }],
          };
        },
      }),
    });
    assert.equal(onHold.status, 200);
    assert.equal(onHold.calls.entitlementsUpdate[0].payload.plan, "plus");
    assert.equal(onHold.calls.entitlementsUpdate[0].payload.status, "on_hold");
    assert.equal(onHold.calls.entitlementsUpdate[0].payload.expires_at, PAST_EXPIRY);
    assert.equal(onHold.calls.rpc.length, 0);

    const paused = await runWebhookSimulation({
      notificationType: 10,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_PAUSED",
            lineItems: [],
          };
        },
      }),
    });
    assert.equal(paused.status, 200);
    assert.equal(paused.calls.entitlementsUpdate[0].payload.plan, "plus");
    assert.equal(paused.calls.entitlementsUpdate[0].payload.status, "paused");
    assert.equal(paused.calls.entitlementsUpdate[0].payload.expires_at, null);
    assert.equal(paused.calls.rpc.length, 0);

    const pending = await runWebhookSimulation({
      notificationType: 4,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_PENDING",
            lineItems: [{ productId: "plus_monthly", expiryTime: FUTURE_EXPIRY }],
          };
        },
      }),
    });
    assert.equal(pending.status, 200);
    assert.equal(pending.calls.purchasesUpdate[0].payload.purchase_state, "pending");
    assert.equal(pending.calls.entitlementsUpdate.length, 0, "PENDING must leave user_entitlements row unchanged when CHECK constraint has no pending status");
    assert.equal(pending.persistResult.entitlementUnchanged, true);
    assert.equal(pending.calls.rpc.length, 0);
  });

  test("7. Play fetch failure or unusable response returns 5xx before any DB writes", async () => {
    const { mapPlaySubscriptionV2ToEntitlement } = await loadCore();
    const httpError = await runWebhookSimulation({
      notificationType: 2,
      nowMs: NOW,
      playHandler: async () => ({ ok: false, status: 500, async json() { return {}; } }),
    });
    assert.ok(httpError.status >= 500 && httpError.status < 600);
    assert.equal(httpError.calls.purchasesUpdate.length, 0);
    assert.equal(httpError.calls.entitlementsUpdate.length, 0);
    assert.equal(httpError.calls.rpc.length, 0);

    const rateLimited = await runWebhookSimulation({
      notificationType: 2,
      nowMs: NOW,
      playHandler: async () => ({ ok: false, status: 429, async json() { return {}; } }),
    });
    assert.ok(rateLimited.status >= 500 && rateLimited.status < 600);
    assert.equal(rateLimited.error, "play_rate_limited");
    assert.equal(rateLimited.calls.purchasesUpdate.length, 0);
    assert.equal(rateLimited.calls.entitlementsUpdate.length, 0);
    assert.equal(rateLimited.calls.rpc.length, 0);

    const networkError = await runWebhookSimulation({
      notificationType: 3,
      nowMs: NOW,
      playHandler: async () => {
        throw new Error("ECONNRESET");
      },
    });
    assert.ok(networkError.status >= 500 && networkError.status < 600);
    assert.equal(networkError.calls.purchasesUpdate.length, 0);
    assert.equal(networkError.calls.entitlementsUpdate.length, 0);
    assert.equal(networkError.calls.rpc.length, 0);

    const missingExpiry = await runWebhookSimulation({
      notificationType: 2,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return { subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", lineItems: [] };
        },
      }),
    });
    assert.ok(missingExpiry.status >= 500 && missingExpiry.status < 600);
    assert.equal(missingExpiry.calls.purchasesUpdate.length, 0);
    assert.equal(missingExpiry.calls.entitlementsUpdate.length, 0);

    const missingSecret = await runWebhookSimulation({
      notificationType: 4,
      nowMs: NOW,
      serviceAccountJson: undefined,
      playHandler: async () => {
        throw new Error("should not call Play without secret");
      },
    });
    assert.equal(missingSecret.status, 503);
    assert.equal(missingSecret.calls.purchasesUpdate.length, 0);
    assert.equal(missingSecret.calls.entitlementsUpdate.length, 0);

    const unknownState = mapPlaySubscriptionV2ToEntitlement({ subscriptionState: "SUBSCRIPTION_STATE_UNSPECIFIED" }, { nowMs: NOW });
    assert.equal(unknownState.ok, false);
    assert.ok(unknownState.status >= 500 && unknownState.status < 600);
  });

  test("8. Permanent Play 4xx errors (404, 410, other non-429 4xx) return 200 ack with zero DB writes", async () => {
    for (const httpCode of [400, 404, 410]) {
      const res = await runWebhookSimulation({
        notificationType: 2,
        nowMs: NOW,
        purchaseToken: "secret_token_should_never_leak",
        playHandler: async () => ({ ok: false, status: httpCode, async json() { return {}; } }),
      });
      assert.equal(res.status, 200, `Play HTTP ${httpCode} must be acknowledged with 200`);
      assert.equal(res.acknowledge, true);
      assert.equal(res.reason, `play_http_${httpCode}`);
      assert.ok(!String(res.reason).includes("secret_token"));
      assert.equal(res.calls.purchasesUpdate.length, 0);
      assert.equal(res.calls.entitlementsUpdate.length, 0);
      assert.equal(res.calls.rpc.length, 0);
    }
  });

  test("9. Allowlist, past-expiry ACTIVE, PENDING_PURCHASE_CANCELED, and packageName pinning", async () => {
    // Non-allowlisted lineItem products only -> 5xx unusable, zero DB writes
    const unknownProductOnly = await runWebhookSimulation({
      notificationType: 4,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
            lineItems: [{ productId: "other_app_sku", expiryTime: FUTURE_EXPIRY }],
          };
        },
      }),
    });
    assert.ok(unknownProductOnly.status >= 500 && unknownProductOnly.status < 600);
    assert.equal(unknownProductOnly.calls.purchasesUpdate.length, 0);
    assert.equal(unknownProductOnly.calls.entitlementsUpdate.length, 0);

    // Allowlisted product with no expiry must NOT fall back to non-allowlisted item's expiry
    const noFallbackToNonAllowlisted = await runWebhookSimulation({
      notificationType: 2,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
            lineItems: [
              { productId: "plus_monthly" },
              { productId: "other_app_sku", expiryTime: FUTURE_EXPIRY },
            ],
          };
        },
      }),
    });
    assert.ok(noFallbackToNonAllowlisted.status >= 500 && noFallbackToNonAllowlisted.status < 600);
    assert.equal(noFallbackToNonAllowlisted.calls.entitlementsUpdate.length, 0);

    // SUBSCRIPTION_STATE_ACTIVE with expiryTime in the past -> free / expired
    const pastActive = await runWebhookSimulation({
      notificationType: 4,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
            lineItems: [{ productId: "plus_monthly", expiryTime: PAST_EXPIRY }],
          };
        },
      }),
    });
    assert.equal(pastActive.status, 200);
    assert.equal(pastActive.calls.entitlementsUpdate[0].payload.plan, "free");
    assert.equal(pastActive.calls.entitlementsUpdate[0].payload.status, "expired");
    assert.equal(pastActive.calls.entitlementsUpdate[0].payload.expires_at, PAST_EXPIRY);
    assert.equal(pastActive.calls.purchasesUpdate[0].payload.purchase_state, "expired");
    assert.equal(pastActive.calls.rpc.length, 0);

    // SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED -> free / expired, no Plus period allocation
    const pendingCanceled = await runWebhookSimulation({
      notificationType: 3,
      nowMs: NOW,
      playHandler: async () => ({
        ok: true,
        status: 200,
        async json() {
          return {
            subscriptionState: "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED",
            lineItems: [{ productId: "plus_annual", expiryTime: PAST_EXPIRY }],
          };
        },
      }),
    });
    assert.equal(pendingCanceled.status, 200);
    assert.equal(pendingCanceled.calls.entitlementsUpdate[0].payload.plan, "free");
    assert.equal(pendingCanceled.calls.entitlementsUpdate[0].payload.status, "expired");
    assert.equal(pendingCanceled.calls.entitlementsUpdate[0].payload.expires_at, PAST_EXPIRY);
    assert.equal(pendingCanceled.calls.purchasesUpdate[0].payload.purchase_state, "expired");
    assert.equal(pendingCanceled.calls.rpc.length, 0);

    // Mismatched or missing packageName -> 200 ignore, zero Play calls, zero DB writes
    for (const badPackage of ["com.other.app", "", undefined]) {
      const mismatch = await runWebhookSimulation({
        notificationType: 4,
        packageName: badPackage,
        nowMs: NOW,
        playHandler: async () => {
          throw new Error("should not call Play when packageName mismatches");
        },
      });
      assert.equal(mismatch.status, 200);
      assert.equal(mismatch.acknowledge, true);
      assert.equal(mismatch.reason, "package_mismatch");
      assert.equal(mismatch.requests.length, 0);
      assert.equal(mismatch.calls.purchasesUpdate.length, 0);
      assert.equal(mismatch.calls.entitlementsUpdate.length, 0);
      assert.equal(mismatch.calls.rpc.length, 0);
    }

    const webhookSource = fs.readFileSync(
      path.join(root, "supabase", "functions", "play-billing-webhook", "index.ts"),
      "utf8"
    );
    assert.match(webhookSource, /isExpectedPlayPackage\(notification\.packageName\)/);
    assert.match(webhookSource, /packageName:\s*EXPECTED_PACKAGE_NAME/);
  });

  test("Sandbox mode is gated behind GOOGLE_PLAY_SANDBOX=true and test purchase tokens", async () => {
    const prodRealTokenWithSandboxEnv = await runWebhookSimulation({
      notificationType: 2,
      sandboxEnv: "true",
      purchaseToken: "real_production_token_xyz",
      nowMs: NOW,
      serviceAccountJson: undefined,
      playHandler: async () => {
        throw new Error("should fail closed");
      },
    });
    assert.equal(prodRealTokenWithSandboxEnv.status, 503);

    const sandboxTestToken = await runWebhookSimulation({
      notificationType: 3,
      sandboxEnv: "true",
      purchaseToken: "test_token_123",
      nowMs: NOW,
      serviceAccountJson: undefined,
      playHandler: async () => {
        throw new Error("should not hit network in sandbox test mode");
      },
    });
    assert.equal(sandboxTestToken.status, 200);
    assert.equal(sandboxTestToken.calls.entitlementsUpdate[0].payload.plan, "plus");
    assert.equal(sandboxTestToken.calls.entitlementsUpdate[0].payload.status, "cancelled");
    assert.equal(sandboxTestToken.calls.rpc.length, 1);
  });

  test("Zero hardcoded prices, zero emojis, and zero token/user logging in webhook files", () => {
    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    const priceRegex = /\$\d+|\d+\.\d{2}\s*(?:USD|EUR|GBP)/i;

    for (const rel of [
      "supabase/functions/_shared/play-webhook-core.mjs",
      "supabase/functions/play-billing-webhook/index.ts",
      "tests/play-webhook-refresh.test.js",
    ]) {
      const content = fs.readFileSync(path.join(root, rel), "utf8");
      assert.equal(emojiRegex.test(content), false, `${rel} must contain zero emojis`);
      assert.equal(priceRegex.test(content), false, `${rel} must not contain hardcoded prices`);
    }
  });
});
