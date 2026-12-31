/**
 * A Play purchase that was not acknowledged must not be recorded as acknowledged.
 *
 * Google refunds a purchase that is never acknowledged, so recording the
 * acknowledgement without reading the response can leave an account holding Plus
 * for a purchase Google has taken back.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const rsaKeyPair = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const serviceAccountJson = {
  client_email: "test-billing@example.iam.gserviceaccount.com",
  private_key: rsaKeyPair.privateKey,
};

function mockFetch({ ackStatus, acknowledgementState }) {
  return async (url) => {
    if (url.includes("oauth2.googleapis.com")) {
      return { ok: true, status: 200, json: async () => ({ access_token: "token" }) };
    }
    if (url.includes(":acknowledge")) {
      return { ok: ackStatus < 400, status: ackStatus, json: async () => ({}) };
    }
    if (url.includes("androidpublisher.googleapis.com")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          paymentState: 1,
          acknowledgementState,
          expiryTimeMillis: String(Date.now() + 30 * 24 * 60 * 60 * 1000),
          orderId: "GPA.0000-0000-0000-00000",
        }),
      };
    }
    throw new Error(`Unhandled mock URL: ${url}`);
  };
}

const base = {
  serviceAccountJson,
  packageName: "com.myjourney.app",
  productId: "plus_monthly",
  purchaseToken: "valid_token",
};

test("a rejected acknowledgement fails the verification instead of being recorded", async () => {
  const { verifyWithGooglePlay } = await import("../supabase/functions/_shared/billing-security.mjs");
  await assert.rejects(
    () => verifyWithGooglePlay({ ...base, fetchImpl: mockFetch({ ackStatus: 500, acknowledgementState: 0 }) }),
    /google_play_acknowledgement_failed/
  );
});

test("an accepted acknowledgement still verifies the purchase", async () => {
  const { verifyWithGooglePlay } = await import("../supabase/functions/_shared/billing-security.mjs");
  const result = await verifyWithGooglePlay({ ...base, fetchImpl: mockFetch({ ackStatus: 200, acknowledgementState: 0 }) });
  assert.equal(result.acknowledged, true);
  assert.equal(result.orderId, "GPA.0000-0000-0000-00000");
});

test("an already acknowledged purchase does not call acknowledge again", async () => {
  const { verifyWithGooglePlay } = await import("../supabase/functions/_shared/billing-security.mjs");
  let ackCalls = 0;
  const inner = mockFetch({ ackStatus: 500, acknowledgementState: 1 });
  const result = await verifyWithGooglePlay({
    ...base,
    fetchImpl: async (url, options) => {
      if (url.includes(":acknowledge")) ackCalls += 1;
      return inner(url, options);
    },
  });
  assert.equal(ackCalls, 0);
  assert.equal(result.acknowledged, true);
});
