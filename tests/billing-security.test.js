const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const AUDIENCE = "https://project.example.com/functions/v1/play-billing-webhook";
const SERVICE_ACCOUNT = "play-billing-push@example.iam.gserviceaccount.com";
const NOW_MS = Date.parse("2026-10-27T12:00:00Z");

const trusted = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const attacker = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const trustedJwk = publicJwk(trusted.publicKey, "trusted-key");

function publicJwk(publicKey, kid) {
  const jwk = publicKey.export({ format: "jwk" });
  return { kty: "RSA", n: jwk.n, e: jwk.e, kid, alg: "RS256", use: "sig" };
}

function signJwt(payload, privateKey, kid) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  const signature = crypto.sign("sha256", Buffer.from(data), {
    key: privateKey,
    padding: crypto.constants.RSA_PKCS1_PADDING,
  }).toString("base64url");
  return `${data}.${signature}`;
}

function validClaims(overrides = {}) {
  const nowSeconds = Math.floor(NOW_MS / 1000);
  return {
    iss: "https://accounts.google.com",
    aud: AUDIENCE,
    email: SERVICE_ACCOUNT,
    email_verified: true,
    iat: nowSeconds - 30,
    exp: nowSeconds + 3600,
    sub: "1234567890",
    ...overrides,
  };
}

async function loadSecurity() {
  return import("../supabase/functions/_shared/billing-security.mjs");
}

async function authorize(token, overrides = {}) {
  const { authorizePubSubPush } = await loadSecurity();
  return authorizePubSubPush({
    authorizationHeader: token == null ? null : `Bearer ${token}`,
    audience: AUDIENCE,
    serviceAccountEmail: SERVICE_ACCOUNT,
    nowMs: NOW_MS,
    keys: [trustedJwk],
    ...overrides,
  });
}

test("forged webhook rejected", async () => {
  const token = signJwt(validClaims(), attacker.privateKey, trustedJwk.kid);
  const result = await authorize(token);
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.equal(result.error, "unauthorized");
});

test("webhook auth fails closed when config env vars are absent", async () => {
  const token = signJwt(validClaims(), trusted.privateKey, trustedJwk.kid);
  const missingAudience = await authorize(token, { audience: undefined });
  const blankEmail = await authorize(token, { serviceAccountEmail: "  " });
  assert.equal(missingAudience.ok, false);
  assert.equal(missingAudience.status, 401);
  assert.equal(missingAudience.reason, "config_missing");
  assert.equal(blankEmail.ok, false);
  assert.equal(blankEmail.status, 401);
  assert.equal(blankEmail.reason, "config_missing");
});

test("signed pubsub token is accepted for Google issuers", async () => {
  const httpsIssuer = await authorize(signJwt(validClaims(), trusted.privateKey, trustedJwk.kid));
  const bareIssuer = await authorize(signJwt(
    validClaims({ iss: "accounts.google.com" }),
    trusted.privateKey,
    trustedJwk.kid,
  ));
  assert.equal(httpsIssuer.ok, true);
  assert.equal(bareIssuer.ok, true);
});

test("webhook rejects a signed token with the wrong audience, account, or expiry", async () => {
  const wrongAudience = await authorize(signJwt(
    validClaims({ aud: "https://evil.example/hook" }),
    trusted.privateKey,
    trustedJwk.kid,
  ));
  const wrongAccount = await authorize(signJwt(
    validClaims({ email: "other@example.iam.gserviceaccount.com" }),
    trusted.privateKey,
    trustedJwk.kid,
  ));
  const unverifiedEmail = await authorize(signJwt(
    validClaims({ email_verified: false }),
    trusted.privateKey,
    trustedJwk.kid,
  ));
  const expired = await authorize(signJwt(
    validClaims({ iat: Math.floor(NOW_MS / 1000) - 7200, exp: Math.floor(NOW_MS / 1000) - 3600 }),
    trusted.privateKey,
    trustedJwk.kid,
  ));
  const wrongIssuer = await authorize(signJwt(
    validClaims({ iss: "https://evil.example" }),
    trusted.privateKey,
    trustedJwk.kid,
  ));
  assert.equal(wrongAudience.status, 401);
  assert.equal(wrongAccount.status, 401);
  assert.equal(unverifiedEmail.status, 401);
  assert.equal(expired.status, 401);
  assert.equal(wrongIssuer.status, 401);
});

test("webhook rejects a missing bearer and an unsigned token", async () => {
  const missing = await authorize(null);
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT", kid: trustedJwk.kid })).toString("base64url");
  const body = Buffer.from(JSON.stringify(validClaims())).toString("base64url");
  const unsigned = await authorize(`${header}.${body}.sig`);
  assert.equal(missing.status, 401);
  assert.equal(missing.reason, "missing_token");
  assert.equal(unsigned.status, 401);
});

test("webhook auth fails closed when Google signing keys are unavailable", async () => {
  const { authorizePubSubPush, clearGoogleJwksCache } = await loadSecurity();
  clearGoogleJwksCache();
  const token = signJwt(validClaims(), trusted.privateKey, trustedJwk.kid);
  const result = await authorizePubSubPush({
    authorizationHeader: `Bearer ${token}`,
    audience: AUDIENCE,
    serviceAccountEmail: SERVICE_ACCOUNT,
    nowMs: NOW_MS,
    fetchImpl: async () => {
      throw new Error("network");
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
});

test("token replay to another user rejected", async () => {
  const { resolvePurchaseTokenClaim } = await loadSecurity();
  const result = resolvePurchaseTokenClaim("user-a", "user-b");
  assert.equal(result.action, "conflict");
  assert.equal(result.status, 409);
  assert.equal(result.error, "purchase_token_conflict");
});

test("same-user re-verify ok", async () => {
  const { resolvePurchaseTokenClaim } = await loadSecurity();
  const first = resolvePurchaseTokenClaim(null, "user-a");
  const again = resolvePurchaseTokenClaim("user-a", "user-a");
  assert.equal(first.action, "insert");
  assert.equal(again.action, "reverify");
  assert.equal(Object.hasOwn(again, "status"), false);
});

test("purchase token migration adds a unique constraint", () => {
  const migrationsDir = path.join("supabase", "migrations");
  const files = fs.readdirSync(migrationsDir).filter((name) => name.endsWith("_unique_billing_purchase_token.sql"));
  assert.equal(files.length, 1);
  const sql = fs.readFileSync(path.join(migrationsDir, files[0]), "utf8");
  assert.match(sql, /ADD CONSTRAINT billing_purchases_purchase_token_hash_key/);
  assert.match(sql, /UNIQUE \(purchase_token_hash\)/);
});

test("play billing handlers enforce webhook auth and purchase ownership", () => {
  const webhook = fs.readFileSync("supabase/functions/play-billing-webhook/index.ts", "utf8");
  const verify = fs.readFileSync("supabase/functions/verify-play-purchase/index.ts", "utf8");
  assert.match(webhook, /authorizePubSubPush\(/);
  assert.match(webhook, /PLAY_BILLING_PUBSUB_AUDIENCE/);
  assert.match(webhook, /PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL/);
  assert.match(webhook, /resolvePurchaseTokenClaim\(/);
  assert.doesNotMatch(webhook, /RTDN_WEBHOOK_SECRET/);
  assert.match(verify, /resolvePurchaseTokenClaim\(/);
  assert.match(verify, /purchase_token_conflict/);
  assert.match(verify, /\b409\b/);
  assert.doesNotMatch(verify, /onConflict/);
});

test("missing Google Play service account secret returns 503 with no grant", async () => {
  const { verifyPlayPurchaseWorkflow, evaluatePlayVerificationPlan } = await loadSecurity();

  let recorded = false;
  let elevated = false;
  let warned = false;

  const mockCallbacks = {
    recordVerifiedPurchase: async () => { recorded = true; return { ok: true }; },
    elevateEntitlement: async () => { elevated = true; },
    onSandboxWarn: () => { warned = true; },
    verifyWithGooglePlay: async () => { throw new Error("should not be called"); },
  };

  // 1. Missing secret in production returns 503 and grants nothing
  const prodMissing = await verifyPlayPurchaseWorkflow({
    sandboxEnv: undefined,
    serviceAccountJson: undefined,
    purchaseToken: "real_play_token_abc123",
    orderId: "GPA.1234-5678-9012",
    productId: "plus_monthly",
    ...mockCallbacks,
  });

  assert.equal(prodMissing.ok, false);
  assert.equal(prodMissing.status, 503);
  assert.equal(prodMissing.error, "play_verification_unavailable");
  assert.equal(prodMissing.granted, false);
  assert.equal(recorded, false, "Must not record purchase when secret is missing");
  assert.equal(elevated, false, "Must not elevate entitlement when secret is missing");

  // 2. Empty secret string in production returns 503 and grants nothing
  const prodEmpty = await verifyPlayPurchaseWorkflow({
    sandboxEnv: "false",
    serviceAccountJson: "   ",
    purchaseToken: "real_play_token_abc123",
    orderId: "GPA.1234-5678-9012",
    productId: "plus_annual",
    ...mockCallbacks,
  });

  assert.equal(prodEmpty.status, 503);
  assert.equal(prodEmpty.granted, false);
  assert.equal(recorded, false);
  assert.equal(elevated, false);

  // 3. In sandbox mode, non-test request without secret returns 503 and grants nothing
  const sandboxNonTest = await verifyPlayPurchaseWorkflow({
    sandboxEnv: "true",
    serviceAccountJson: null,
    purchaseToken: "real_production_token_xyz999",
    orderId: "GPA.9999-8888-7777",
    productId: "plus_monthly",
    ...mockCallbacks,
  });

  assert.equal(sandboxNonTest.status, 503);
  assert.equal(sandboxNonTest.granted, false);
  assert.equal(recorded, false);
  assert.equal(elevated, false);

  // 4. Test plan evaluation directly
  const planMissing = evaluatePlayVerificationPlan({
    sandboxEnv: "false",
    serviceAccountJson: "",
    purchaseToken: "token_abc",
  });
  assert.equal(planMissing.allowed, false);
  assert.equal(planMissing.status, 503);
  assert.equal(planMissing.error, "play_verification_unavailable");
});

test("normal path verifies with Google Play Developer API and grants on success", async () => {
  const { verifyPlayPurchaseWorkflow } = await loadSecurity();

  let recordedPurchase = null;
  let elevatedDetails = null;
  let googlePlayCalled = false;

  const validServiceAccount = JSON.stringify({
    client_email: "play-service@example.iam.gserviceaccount.com",
    private_key: "dummy-key",
  });

  // Successful verification
  const successResult = await verifyPlayPurchaseWorkflow({
    sandboxEnv: "false",
    serviceAccountJson: validServiceAccount,
    purchaseToken: "real_token_12345",
    orderId: "GPA.1234-5678-9012",
    productId: "plus_annual",
    packageName: "com.mjourny.app",
    verifyWithGooglePlay: async (params) => {
      googlePlayCalled = true;
      assert.equal(params.productId, "plus_annual");
      assert.equal(params.purchaseToken, "real_token_12345");
      return {
        orderId: "GPA.1234-5678-9012",
        startTimeMillis: "1763000000000",
        expiryTimeMillis: "1794536000000",
        autoRenewing: true,
        acknowledged: true,
      };
    },
    recordVerifiedPurchase: async (details) => {
      recordedPurchase = details;
      return { ok: true };
    },
    elevateEntitlement: async (details) => {
      elevatedDetails = details;
    },
  });

  assert.equal(googlePlayCalled, true, "Normal path must verify with Google Play API");
  assert.equal(successResult.ok, true);
  assert.equal(successResult.status, 200);
  assert.equal(successResult.granted, true);
  assert.ok(recordedPurchase, "Purchase must be recorded on successful verification");
  assert.ok(elevatedDetails, "Entitlement must be elevated on successful verification");

  // Failed Google Play verification returns 402 and grants nothing
  let failRecorded = false;
  let failElevated = false;

  const failResult = await verifyPlayPurchaseWorkflow({
    sandboxEnv: "false",
    serviceAccountJson: validServiceAccount,
    purchaseToken: "invalid_or_refunded_token",
    orderId: "GPA.0000-0000-0000",
    productId: "plus_monthly",
    verifyWithGooglePlay: async () => {
      throw new Error("google_play_verification_failed");
    },
    recordVerifiedPurchase: async () => { failRecorded = true; return { ok: true }; },
    elevateEntitlement: async () => { failElevated = true; },
  });

  assert.equal(failResult.ok, false);
  assert.equal(failResult.status, 402);
  assert.equal(failResult.error, "verification_failed");
  assert.equal(failResult.granted, false);
  assert.equal(failRecorded, false, "Must not record purchase when Google Play rejects");
  assert.equal(failElevated, false, "Must not grant Plus when Google Play rejects");
});

test("sandbox grant only allowed when GOOGLE_PLAY_SANDBOX is exactly true AND request is a test", async () => {
  const { verifyPlayPurchaseWorkflow, isTestPurchaseRequest } = await loadSecurity();

  // Test isTestPurchaseRequest identification
  assert.equal(isTestPurchaseRequest("token_sandbox_12345"), true);
  assert.equal(isTestPurchaseRequest("test_token"), true);
  assert.equal(isTestPurchaseRequest("any_token", "GPA.SANDBOX-12345"), true);
  assert.equal(isTestPurchaseRequest("real_prod_token_abc", "GPA.1234-5678"), false);

  let warningLogged = null;
  let sandboxRecorded = false;
  let sandboxElevated = false;

  // Sandbox grant allowed when GOOGLE_PLAY_SANDBOX is exactly "true" and token is a test
  const sandboxResult = await verifyPlayPurchaseWorkflow({
    sandboxEnv: "true",
    serviceAccountJson: null,
    purchaseToken: "token_sandbox_web_test_123",
    orderId: "GPA.SANDBOX-999",
    productId: "plus_monthly",
    onSandboxWarn: (msg) => { warningLogged = msg; },
    recordVerifiedPurchase: async () => { sandboxRecorded = true; return { ok: true }; },
    elevateEntitlement: async () => { sandboxElevated = true; },
  });

  assert.equal(sandboxResult.ok, true);
  assert.equal(sandboxResult.granted, true);
  assert.equal(sandboxRecorded, true);
  assert.equal(sandboxElevated, true);
  assert.ok(warningLogged, "Must log a warning in sandbox mode");
  assert.ok(!warningLogged.includes("user"), "Warning must not contain user data");
  assert.ok(!warningLogged.includes("token_sandbox"), "Warning must not contain token data");

  // Not allowed if GOOGLE_PLAY_SANDBOX is not exactly "true" (e.g. "TRUE", "1", "yes")
  const invalidSandboxEnv = await verifyPlayPurchaseWorkflow({
    sandboxEnv: "TRUE",
    serviceAccountJson: null,
    purchaseToken: "token_sandbox_123",
  });
  assert.equal(invalidSandboxEnv.status, 503);
  assert.equal(invalidSandboxEnv.granted, false);
});

test("verify-play-purchase function fails closed and contains zero user data logging", () => {
  const verifySource = fs.readFileSync("supabase/functions/verify-play-purchase/index.ts", "utf8");

  // Must fail closed with 503
  assert.match(verifySource, /\b503\b/, "Must return 503 when Play verification is unavailable");
  assert.match(verifySource, /play_verification_unavailable/, "Must return play_verification_unavailable error code");

  // Never log user data or content
  assert.doesNotMatch(verifySource, /console\.(?:log|warn|error|info)\(.*user\.id/, "Must never log user.id");
  assert.doesNotMatch(verifySource, /console\.(?:log|warn|error|info)\(.*user\.email/, "Must never log user.email");
  assert.doesNotMatch(verifySource, /console\.(?:log|warn|error|info)\(.*purchaseToken/, "Must never log purchaseToken");

  // Sandbox must require both exactly "true" and test check
  assert.match(verifySource, /evaluatePlayVerificationPlan\(/, "Must evaluate verification plan");
});
