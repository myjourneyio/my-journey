const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

const rsaKeyPair = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const mockServiceAccount = {
  client_email: "test-billing@example.iam.gserviceaccount.com",
  private_key: rsaKeyPair.privateKey,
};

function createMockFetch(subDataOverrides = {}, status = 200) {
  return async (url, options = {}) => {
    if (url.includes("oauth2.googleapis.com")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: "mock_oauth_access_token" }),
      };
    }
    if (url.includes(":acknowledge")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
      };
    }
    if (url.includes("androidpublisher.googleapis.com")) {
      if (status !== 200) {
        return {
          ok: false,
          status,
          json: async () => ({ error: "request_failed" }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          paymentState: 1,
          acknowledgementState: 1,
          ...subDataOverrides,
        }),
      };
    }
    throw new Error(`Unhandled mock URL: ${url}`);
  };
}

describe("Google Play subscription expiry fail-closed verification", () => {
  test("missing expiryTimeMillis fails verification in verifyWithGooglePlay", async () => {
    const { verifyWithGooglePlay } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    // 1. Omitted (undefined) expiryTimeMillis
    await assert.rejects(
      async () => {
        await verifyWithGooglePlay({
          serviceAccountJson: mockServiceAccount,
          packageName: "com.mjourny.app",
          productId: "plus_monthly",
          purchaseToken: "valid_token_missing_expiry",
          fetchImpl: createMockFetch({ expiryTimeMillis: undefined }),
        });
      },
      /google_play_missing_expiry_time/,
      "Undefined expiryTimeMillis must throw"
    );

    // 2. Null expiryTimeMillis
    await assert.rejects(
      async () => {
        await verifyWithGooglePlay({
          serviceAccountJson: mockServiceAccount,
          packageName: "com.mjourny.app",
          productId: "plus_monthly",
          purchaseToken: "valid_token_null_expiry",
          fetchImpl: createMockFetch({ expiryTimeMillis: null }),
        });
      },
      /google_play_missing_expiry_time/,
      "Null expiryTimeMillis must throw"
    );

    // 3. Empty string expiryTimeMillis
    await assert.rejects(
      async () => {
        await verifyWithGooglePlay({
          serviceAccountJson: mockServiceAccount,
          packageName: "com.mjourny.app",
          productId: "plus_monthly",
          purchaseToken: "valid_token_empty_expiry",
          fetchImpl: createMockFetch({ expiryTimeMillis: "   " }),
        });
      },
      /google_play_missing_expiry_time/,
      "Empty expiryTimeMillis must throw"
    );
  });

  test("missing expiryTimeMillis fails workflow and leaves database untouched", async () => {
    const { verifyPlayPurchaseWorkflow } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    let recorded = false;
    let elevated = false;

    const result = await verifyPlayPurchaseWorkflow({
      sandboxEnv: "false",
      serviceAccountJson: JSON.stringify(mockServiceAccount),
      purchaseToken: "real_token_without_expiry",
      productId: "plus_monthly",
      packageName: "com.mjourny.app",
      verifyWithGooglePlay: async () => ({
        orderId: null,
        startTimeMillis: null,
        expiryTimeMillis: undefined,
        autoRenewing: true,
        acknowledged: true,
      }),
      recordVerifiedPurchase: async () => {
        recorded = true;
        return { ok: true };
      },
      elevateEntitlement: async () => {
        elevated = true;
      },
    });

    assert.equal(result.ok, false);
    assert.equal(result.status, 402);
    assert.equal(result.error, "verification_failed");
    assert.equal(result.granted, false);
    assert.equal(recorded, false, "Must never write purchase to database on missing expiry");
    assert.equal(elevated, false, "Must never elevate entitlement on missing expiry");
  });

  test("missing expiryTimeMillis fails renewal with 402", async () => {
    const { verifyPlaySubscriptionRenewal } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    const result = await verifyPlaySubscriptionRenewal({
      sandboxEnv: "false",
      serviceAccountJson: JSON.stringify(mockServiceAccount),
      purchaseToken: "real_renewal_token_no_expiry",
      productId: "plus_monthly",
      packageName: "com.mjourny.app",
      verifyWithGooglePlay: async () => ({
        orderId: null,
        startTimeMillis: null,
        expiryTimeMillis: null,
        autoRenewing: true,
        acknowledged: true,
      }),
    });

    assert.equal(result.ok, false);
    assert.equal(result.status, 402);
    assert.equal(result.error, "verification_failed");
  });

  test("non-numeric expiryTimeMillis fails verification in verifyWithGooglePlay", async () => {
    const { verifyWithGooglePlay } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    // Non-numeric string
    await assert.rejects(
      async () => {
        await verifyWithGooglePlay({
          serviceAccountJson: mockServiceAccount,
          packageName: "com.mjourny.app",
          productId: "plus_monthly",
          purchaseToken: "valid_token_alpha_expiry",
          fetchImpl: createMockFetch({ expiryTimeMillis: "invalid-timestamp" }),
        });
      },
      /google_play_invalid_expiry_time/,
      "Non-numeric string expiry must throw"
    );

    // Boolean value
    await assert.rejects(
      async () => {
        await verifyWithGooglePlay({
          serviceAccountJson: mockServiceAccount,
          packageName: "com.mjourny.app",
          productId: "plus_monthly",
          purchaseToken: "valid_token_boolean_expiry",
          fetchImpl: createMockFetch({ expiryTimeMillis: true }),
        });
      },
      /google_play_invalid_expiry_time/,
      "Boolean expiry must throw"
    );

    // Object value
    await assert.rejects(
      async () => {
        await verifyWithGooglePlay({
          serviceAccountJson: mockServiceAccount,
          packageName: "com.mjourny.app",
          productId: "plus_monthly",
          purchaseToken: "valid_token_object_expiry",
          fetchImpl: createMockFetch({ expiryTimeMillis: { time: 12345 } }),
        });
      },
      /google_play_invalid_expiry_time/,
      "Object expiry must throw"
    );
  });

  test("non-numeric expiryTimeMillis fails purchase workflow and renewal with 402", async () => {
    const { verifyPlayPurchaseWorkflow, verifyPlaySubscriptionRenewal } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    let recorded = false;
    let elevated = false;

    const purchaseRes = await verifyPlayPurchaseWorkflow({
      sandboxEnv: "false",
      serviceAccountJson: JSON.stringify(mockServiceAccount),
      purchaseToken: "token_abc",
      productId: "plus_monthly",
      packageName: "com.mjourny.app",
      verifyWithGooglePlay: async () => ({
        orderId: "GPA.1234",
        startTimeMillis: "1763000000000",
        expiryTimeMillis: "NaN",
        autoRenewing: true,
        acknowledged: true,
      }),
      recordVerifiedPurchase: async () => {
        recorded = true;
        return { ok: true };
      },
      elevateEntitlement: async () => {
        elevated = true;
      },
    });

    assert.equal(purchaseRes.ok, false);
    assert.equal(purchaseRes.status, 402);
    assert.equal(purchaseRes.error, "verification_failed");
    assert.equal(purchaseRes.granted, false);
    assert.equal(recorded, false);
    assert.equal(elevated, false);

    const renewalRes = await verifyPlaySubscriptionRenewal({
      sandboxEnv: "false",
      serviceAccountJson: JSON.stringify(mockServiceAccount),
      purchaseToken: "token_abc",
      productId: "plus_monthly",
      packageName: "com.mjourny.app",
      verifyWithGooglePlay: async () => ({
        orderId: "GPA.1234",
        startTimeMillis: "1763000000000",
        expiryTimeMillis: "not_a_number",
        autoRenewing: true,
        acknowledged: true,
      }),
    });

    assert.equal(renewalRes.ok, false);
    assert.equal(renewalRes.status, 402);
    assert.equal(renewalRes.error, "verification_failed");
  });

  test("expiryTimeMillis in the past fails verification in verifyWithGooglePlay", async () => {
    const { verifyWithGooglePlay, verifyPlaySubscriptionRenewal } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    const pastExpiry = String(Date.now() - 3600000);

    await assert.rejects(
      async () => {
        await verifyWithGooglePlay({
          serviceAccountJson: mockServiceAccount,
          packageName: "com.mjourny.app",
          productId: "plus_monthly",
          purchaseToken: "expired_token",
          fetchImpl: createMockFetch({ expiryTimeMillis: pastExpiry }),
        });
      },
      /google_play_expiry_in_past/,
      "Past expiry must throw"
    );

    const renewalRes = await verifyPlaySubscriptionRenewal({
      sandboxEnv: "false",
      serviceAccountJson: JSON.stringify(mockServiceAccount),
      purchaseToken: "token_past",
      productId: "plus_monthly",
      packageName: "com.mjourny.app",
      verifyWithGooglePlay: async () => ({
        orderId: "GPA.PAST",
        startTimeMillis: "1700000000000",
        expiryTimeMillis: pastExpiry,
        autoRenewing: false,
        acknowledged: true,
      }),
    });

    assert.equal(renewalRes.ok, false);
    assert.equal(renewalRes.status, 402);
    assert.equal(renewalRes.error, "verification_failed");
  });

  test("valid expiryTimeMillis is used as-is and orderId/startTimeMillis are not invented", async () => {
    const { verifyWithGooglePlay, verifyPlayPurchaseWorkflow, verifyPlaySubscriptionRenewal } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    const validFutureExpiry = String(Date.now() + 30 * 24 * 60 * 60 * 1000);

    // 1. When Google returns orderId and startTimeMillis, they are preserved
    const resultWithDetails = await verifyWithGooglePlay({
      serviceAccountJson: mockServiceAccount,
      packageName: "com.mjourny.app",
      productId: "plus_monthly",
      purchaseToken: "token_with_details",
      fetchImpl: createMockFetch({
        orderId: "GPA.9876-5432-1098",
        startTimeMillis: "1763100000000",
        expiryTimeMillis: validFutureExpiry,
        autoRenewing: true,
      }),
    });

    assert.equal(resultWithDetails.orderId, "GPA.9876-5432-1098");
    assert.equal(resultWithDetails.startTimeMillis, "1763100000000");
    assert.equal(resultWithDetails.expiryTimeMillis, validFutureExpiry);
    assert.equal(resultWithDetails.autoRenewing, true);
    assert.equal(resultWithDetails.acknowledged, true);

    // 2. When Google does NOT return orderId or startTimeMillis, they must be null, never invented
    const resultWithoutDetails = await verifyWithGooglePlay({
      serviceAccountJson: mockServiceAccount,
      packageName: "com.mjourny.app",
      productId: "plus_monthly",
      purchaseToken: "token_without_details",
      fetchImpl: createMockFetch({
        orderId: undefined,
        startTimeMillis: null,
        expiryTimeMillis: validFutureExpiry,
        autoRenewing: false,
      }),
    });

    assert.equal(resultWithoutDetails.orderId, null, "orderId must be null when Google omits it");
    assert.equal(resultWithoutDetails.startTimeMillis, null, "startTimeMillis must be null when Google omits it");
    assert.equal(resultWithoutDetails.expiryTimeMillis, validFutureExpiry);
    assert.equal(resultWithoutDetails.autoRenewing, false);

    // 3. Workflow passes exact details without inventing entitlement
    let recordedDetails = null;
    let elevatedDetails = null;

    const workflowRes = await verifyPlayPurchaseWorkflow({
      sandboxEnv: "false",
      serviceAccountJson: JSON.stringify(mockServiceAccount),
      purchaseToken: "token_verified",
      productId: "plus_monthly",
      packageName: "com.mjourny.app",
      verifyWithGooglePlay: async () => resultWithoutDetails,
      recordVerifiedPurchase: async (details) => {
        recordedDetails = details;
        return { ok: true };
      },
      elevateEntitlement: async (details) => {
        elevatedDetails = details;
      },
    });

    assert.equal(workflowRes.ok, true);
    assert.equal(workflowRes.status, 200);
    assert.equal(workflowRes.granted, true);
    assert.equal(recordedDetails.orderId, null);
    assert.equal(recordedDetails.startTimeMillis, null);
    assert.equal(recordedDetails.expiryTimeMillis, validFutureExpiry);
    assert.equal(elevatedDetails.expiryTimeMillis, validFutureExpiry);

    // 4. Renewal passes exact expiry without inventing entitlement
    const renewalRes = await verifyPlaySubscriptionRenewal({
      sandboxEnv: "false",
      serviceAccountJson: JSON.stringify(mockServiceAccount),
      purchaseToken: "token_verified_renewal",
      productId: "plus_monthly",
      packageName: "com.mjourny.app",
      verifyWithGooglePlay: async () => resultWithDetails,
    });

    assert.equal(renewalRes.ok, true);
    assert.equal(renewalRes.expiryTimeMillis, validFutureExpiry);
    assert.equal(renewalRes.expiresAt, new Date(Number(validFutureExpiry)).toISOString());
  });

  test("sandbox path still works with test tokens and synthetic expiry allowed only there", async () => {
    const { verifyPlayPurchaseWorkflow, verifyPlaySubscriptionRenewal, evaluatePlayVerificationPlan } = await import(
      "../supabase/functions/_shared/billing-security.mjs"
    );

    // 1. Sandbox mode allowed only when sandboxEnv is exactly "true" and token is test
    const sandboxPlan = evaluatePlayVerificationPlan({
      sandboxEnv: "true",
      serviceAccountJson: null,
      purchaseToken: "token_sandbox_test_123",
      orderId: "GPA.SANDBOX-1",
    });
    assert.equal(sandboxPlan.allowed, true);
    assert.equal(sandboxPlan.mode, "sandbox");

    let sandboxWarned = false;
    let purchaseRecorded = false;
    let entitlementElevated = false;

    const nowBefore = Date.now();
    const sandboxWorkflowRes = await verifyPlayPurchaseWorkflow({
      sandboxEnv: "true",
      serviceAccountJson: null,
      purchaseToken: "token_sandbox_test_123",
      productId: "plus_monthly",
      onSandboxWarn: () => {
        sandboxWarned = true;
      },
      recordVerifiedPurchase: async () => {
        purchaseRecorded = true;
        return { ok: true };
      },
      elevateEntitlement: async () => {
        entitlementElevated = true;
      },
    });
    const nowAfter = Date.now();

    assert.equal(sandboxWorkflowRes.ok, true);
    assert.equal(sandboxWorkflowRes.granted, true);
    assert.equal(sandboxWarned, true);
    assert.equal(purchaseRecorded, true);
    assert.equal(entitlementElevated, true);

    const syntheticExpiry = Number(sandboxWorkflowRes.verificationDetails.expiryTimeMillis);
    const expectedMin = nowBefore + 30 * 24 * 60 * 60 * 1000;
    const expectedMax = nowAfter + 30 * 24 * 60 * 60 * 1000;
    assert.ok(syntheticExpiry >= expectedMin && syntheticExpiry <= expectedMax, "Synthetic expiry only in sandbox");

    // 2. Renewal in sandbox mode
    let renewalWarned = false;
    const sandboxRenewalRes = await verifyPlaySubscriptionRenewal({
      sandboxEnv: "true",
      serviceAccountJson: null,
      purchaseToken: "token_sandbox_test_456",
      productId: "plus_annual",
      onSandboxWarn: () => {
        renewalWarned = true;
      },
    });

    assert.equal(sandboxRenewalRes.ok, true);
    assert.equal(renewalWarned, true);
    const renewalExpiry = Number(sandboxRenewalRes.expiryTimeMillis);
    const annualMin = nowBefore + 365 * 24 * 60 * 60 * 1000;
    assert.ok(renewalExpiry >= annualMin, "Sandbox annual renewal uses synthetic 365 days");

    // 3. Non-sandbox environments reject test tokens without Google Play API secrets
    const nonSandboxRes = await verifyPlayPurchaseWorkflow({
      sandboxEnv: "false",
      serviceAccountJson: null,
      purchaseToken: "token_sandbox_test_123",
      productId: "plus_monthly",
    });
    assert.equal(nonSandboxRes.ok, false);
    assert.equal(nonSandboxRes.status, 503);
    assert.equal(nonSandboxRes.granted, false);
  });
});

describe("Verification failure handling in edge functions", () => {
  test("verify-play-purchase returns 402 on verification failure and does not write to database", () => {
    const fnSource = fs.readFileSync(
      path.join(root, "supabase", "functions", "verify-play-purchase", "index.ts"),
      "utf8"
    );

    // Catches verification failure and returns 402
    assert.match(
      fnSource,
      /catch\s*\{[\s\S]*?jsonResponse\(\{[\s\S]*?error:\s*["']verification_failed["'][\s\S]*?\},\s*402\)/,
      "Must return 402 on verification failure"
    );

    // Record purchase and update entitlement happen AFTER the verification block
    const verifyIndex = fnSource.indexOf("verifyWithGooglePlay");
    const purchaseWriteIndex = fnSource.indexOf("recordVerifiedPurchase(");
    const entitlementIndex = fnSource.indexOf('user_entitlements"');

    assert.ok(verifyIndex !== -1, "verifyWithGooglePlay must be called");
    assert.ok(purchaseWriteIndex > verifyIndex, "recordVerifiedPurchase must happen after verification");
    assert.ok(entitlementIndex > purchaseWriteIndex, "user_entitlements upsert must happen after verification");

    // Nullable orderId and startsAt fallback
    assert.match(fnSource, /orderId:\s*string\s*\|\s*null/, "orderId must allow null");
    assert.match(fnSource, /startTimeMillis:\s*string\s*\|\s*null/, "startTimeMillis must allow null");
  });

  test("play-billing-webhook refreshes state from Play v2 before touching database and fails 5xx on error", () => {
    const fnSource = fs.readFileSync(
      path.join(root, "supabase", "functions", "play-billing-webhook", "index.ts"),
      "utf8"
    );
    const coreSource = fs.readFileSync(
      path.join(root, "supabase", "functions", "_shared", "play-webhook-core.mjs"),
      "utf8"
    );

    const resolveIndex = fnSource.indexOf("resolveWebhookPlayEntitlement(");
    const applyIndex = fnSource.indexOf("applyPlayEntitlementUpdate(");

    assert.ok(resolveIndex !== -1, "Must call resolveWebhookPlayEntitlement");
    assert.ok(applyIndex !== -1, "Must call applyPlayEntitlementUpdate");
    assert.ok(
      resolveIndex < applyIndex,
      "Play v2 state refresh must happen before any database update"
    );
    assert.doesNotMatch(fnSource, /verifyWithGooglePlay/, "Webhook must not call v1 verifyWithGooglePlay");
    assert.doesNotMatch(coreSource, /:acknowledge/, "Webhook core must never acknowledge purchases");

    // Verification/Play fetch failure returns status (5xx) before touching DB
    assert.match(
      fnSource,
      /if\s*\(!entitlementResult\.ok\)\s*\{[\s\S]*?status:\s*entitlementResult\.status[\s\S]*?\}/,
      "Must return error response with status on Play refresh failure"
    );
  });

  test("zero logging of user tokens, user IDs, or user content", () => {
    const verifySource = fs.readFileSync(
      path.join(root, "supabase", "functions", "verify-play-purchase", "index.ts"),
      "utf8"
    );
    const webhookSource = fs.readFileSync(
      path.join(root, "supabase", "functions", "play-billing-webhook", "index.ts"),
      "utf8"
    );
    const securitySource = fs.readFileSync(
      path.join(root, "supabase", "functions", "_shared", "billing-security.mjs"),
      "utf8"
    );
    const webhookCoreSource = fs.readFileSync(
      path.join(root, "supabase", "functions", "_shared", "play-webhook-core.mjs"),
      "utf8"
    );

    for (const [name, source] of [
      ["verify-play-purchase", verifySource],
      ["play-billing-webhook", webhookSource],
      ["billing-security", securitySource],
      ["play-webhook-core", webhookCoreSource],
    ]) {
      assert.doesNotMatch(source, /console\.(?:log|warn|error|info)\(.*user\.id/, `${name} must not log user.id`);
      assert.doesNotMatch(source, /console\.(?:log|warn|error|info)\(.*userId/, `${name} must not log userId`);
      assert.doesNotMatch(source, /console\.(?:log|warn|error|info)\(.*user_id/, `${name} must not log user_id`);
      assert.doesNotMatch(source, /console\.(?:log|warn|error|info)\(.*purchaseToken/, `${name} must not log purchaseToken`);
    }
  });

  test("zero emojis across all modified and new files", () => {
    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

    const files = [
      "supabase/functions/_shared/billing-security.mjs",
      "supabase/functions/_shared/play-webhook-core.mjs",
      "supabase/functions/verify-play-purchase/index.ts",
      "supabase/functions/play-billing-webhook/index.ts",
      "tests/play-expiry-fail-closed.test.js",
    ];

    for (const rel of files) {
      const content = fs.readFileSync(path.join(root, rel), "utf8");
      assert.equal(emojiRegex.test(content), false, `${rel} must contain zero emojis`);
    }
  });
});
