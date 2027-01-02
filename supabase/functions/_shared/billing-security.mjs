// Purchase-token ownership and Google Pub/Sub push authentication.
// This module must not log tokens, authorization headers, purchase tokens,
// or claim payloads.

export const PLAY_BILLING_PUBSUB_AUDIENCE_ENV = "PLAY_BILLING_PUBSUB_AUDIENCE";
export const PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL_ENV = "PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const MAX_TOKEN_LENGTH = 16384;
const CLOCK_SKEW_SECONDS = 60;

// Google documents both forms. Push tokens use the https issuer.
const ALLOWED_ISSUERS = new Set([
  "accounts.google.com",
  "https://accounts.google.com",
]);

let jwksCache = null;

export function clearGoogleJwksCache() {
  jwksCache = null;
}

export function resolvePurchaseTokenClaim(existingUserId, requestingUserId) {
  if (typeof requestingUserId !== "string" || requestingUserId.length === 0) {
    return { action: "conflict", status: 409, error: "purchase_token_conflict" };
  }
  if (existingUserId == null || existingUserId === "") {
    return { action: "insert" };
  }
  if (existingUserId === requestingUserId) {
    return { action: "reverify" };
  }
  return { action: "conflict", status: 409, error: "purchase_token_conflict" };
}

export async function authorizePubSubPush(input) {
  const audience = configuredValue(input.audience);
  const serviceAccountEmail = configuredValue(input.serviceAccountEmail);
  if (!audience || !serviceAccountEmail) {
    return { ok: false, status: 401, error: "unauthorized", reason: "config_missing" };
  }

  const token = extractBearer(input.authorizationHeader);
  if (!token) {
    return { ok: false, status: 401, error: "unauthorized", reason: "missing_token" };
  }

  try {
    const verified = await verifyPubSubJwt(token, {
      audience,
      serviceAccountEmail,
      nowMs: input.nowMs ?? Date.now(),
      keys: input.keys,
      fetchImpl: input.fetchImpl,
    });
    if (!verified) {
      return { ok: false, status: 401, error: "unauthorized", reason: "invalid_token" };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 401, error: "unauthorized", reason: "invalid_token" };
  }
}

async function verifyPubSubJwt(token, options) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    return false;
  }

  const header = decodeJsonPart(parts[0]);
  if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || header.kid.length === 0) {
    return false;
  }

  const keys = options.keys ?? await loadGoogleJwks(options.fetchImpl ?? fetch);
  const signature = decodeBase64Url(parts[2]);
  const signingInput = `${parts[0]}.${parts[1]}`;
  let signatureOk = false;
  for (const jwk of keys) {
    if (jwk.kid !== header.kid || jwk.kty !== "RSA" || !jwk.n || !jwk.e) {
      continue;
    }
    if (await verifyRs256(signingInput, signature, jwk)) {
      signatureOk = true;
      break;
    }
  }
  if (!signatureOk) {
    return false;
  }

  const payload = decodeJsonPart(parts[1]);
  if (!payload) {
    return false;
  }
  return claimsAreTrusted(payload, options.audience, options.serviceAccountEmail, options.nowMs);
}

function claimsAreTrusted(payload, audience, serviceAccountEmail, nowMs) {
  if (typeof payload.iss !== "string" || !ALLOWED_ISSUERS.has(payload.iss)) {
    return false;
  }
  if (!audienceMatches(payload.aud, audience)) {
    return false;
  }
  if (payload.email !== serviceAccountEmail || payload.email_verified !== true) {
    return false;
  }
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
    return false;
  }
  if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) {
    return false;
  }
  if (payload.exp <= payload.iat) {
    return false;
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  if (nowSeconds > payload.exp + CLOCK_SKEW_SECONDS) {
    return false;
  }
  if (payload.iat > nowSeconds + CLOCK_SKEW_SECONDS) {
    return false;
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf)) {
      return false;
    }
    if (nowSeconds + CLOCK_SKEW_SECONDS < payload.nbf) {
      return false;
    }
  }
  return true;
}

function audienceMatches(aud, expected) {
  if (typeof aud === "string") {
    return aud === expected;
  }
  if (Array.isArray(aud)) {
    return aud.some((value) => value === expected);
  }
  return false;
}

async function loadGoogleJwks(fetchImpl) {
  const now = Date.now();
  if (jwksCache && jwksCache.expiresAtMs > now) {
    return jwksCache.keys;
  }

  const response = await fetchImpl(GOOGLE_JWKS_URL, { method: "GET" });
  if (!response.ok) {
    throw new Error("jwks_unavailable");
  }
  const body = await response.json();
  if (!body || !Array.isArray(body.keys)) {
    throw new Error("jwks_unavailable");
  }

  let ttlMs = 60 * 60 * 1000;
  const cacheControl = response.headers.get("cache-control") || "";
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (match) {
    const seconds = Number(match[1]);
    if (Number.isFinite(seconds) && seconds >= 0 && seconds < 24 * 60 * 60) {
      ttlMs = seconds * 1000;
    }
  }
  jwksCache = { keys: body.keys, expiresAtMs: now + ttlMs };
  return body.keys;
}

async function verifyRs256(signingInput, signature, jwk) {
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      signature,
      new TextEncoder().encode(signingInput),
    );
  } catch {
    return false;
  }
}

function extractBearer(header) {
  if (typeof header !== "string") {
    return null;
  }
  const trimmed = header.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TOKEN_LENGTH + 64) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match || match[1].length > MAX_TOKEN_LENGTH) {
    return null;
  }
  return match[1];
}

function configuredValue(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function decodeJsonPart(segment) {
  try {
    const text = new TextDecoder().decode(decodeBase64Url(segment));
    const parsed = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function decodeBase64Url(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error("bad_segment");
  }
  const padded = segment + "=".repeat((4 - (segment.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isTestPurchaseRequest(token, orderId) {
  const t = (token || "").trim().toLowerCase();
  const o = (orderId || "").trim().toLowerCase();
  return (
    t.startsWith("token_sandbox_") ||
    t.startsWith("test_") ||
    t.includes("sandbox") ||
    t.includes("test") ||
    t.includes("android.test") ||
    o.startsWith("gpa.sandbox") ||
    o.includes("sandbox") ||
    o.includes("test")
  );
}

export function evaluatePlayVerificationPlan(input) {
  const isSandbox = input?.sandboxEnv === "true";
  const hasSecret = Boolean(
    input?.serviceAccountJson &&
    typeof input.serviceAccountJson === "string" &&
    input.serviceAccountJson.trim().length > 0
  );
  const isTest = isTestPurchaseRequest(input?.purchaseToken, input?.orderId);

  if (isSandbox && isTest) {
    return {
      allowed: true,
      mode: "sandbox",
    };
  }

  if (!hasSecret) {
    return {
      allowed: false,
      mode: "unavailable",
      status: 503,
      error: "play_verification_unavailable",
      message: "Google Play verification is currently unavailable",
    };
  }

  return {
    allowed: true,
    mode: "google_play",
  };
}

export async function verifyPlayPurchaseWorkflow(input) {
  const plan = evaluatePlayVerificationPlan({
    sandboxEnv: input.sandboxEnv,
    serviceAccountJson: input.serviceAccountJson,
    purchaseToken: input.purchaseToken,
    orderId: input.orderId,
  });

  if (!plan.allowed) {
    return {
      ok: false,
      status: plan.status,
      error: plan.error,
      message: plan.message,
      granted: false,
    };
  }

  let verificationDetails;
  if (plan.mode === "sandbox") {
    if (typeof input.onSandboxWarn === "function") {
      input.onSandboxWarn("[VerifyPlayPurchase] Processing purchase in sandbox/test mode");
    }
    const nowMs = input.nowMs || Date.now();
    const durationMs = input.productId === "plus_annual" ? 365 * 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
    verificationDetails = {
      orderId: input.orderId || `GPA.SANDBOX-${nowMs}`,
      startTimeMillis: String(nowMs),
      expiryTimeMillis: String(nowMs + durationMs),
      autoRenewing: true,
      acknowledged: true,
    };
  } else {
    try {
      verificationDetails = await (input.verifyWithGooglePlay || verifyWithGooglePlay)({
        serviceAccountJson: input.serviceAccountJson,
        packageName: input.packageName,
        productId: input.productId,
        purchaseToken: input.purchaseToken,
        fetchImpl: input.fetchImpl,
        nowMs: input.nowMs,
      });
      const rawExpiry = verificationDetails?.expiryTimeMillis;
      if (
        rawExpiry === undefined ||
        rawExpiry === null ||
        (typeof rawExpiry === "string" && rawExpiry.trim() === "")
      ) {
        throw new Error("google_play_missing_expiry_time");
      }
      if (typeof rawExpiry !== "string" && typeof rawExpiry !== "number") {
        throw new Error("google_play_invalid_expiry_time");
      }
      const expiryMs = typeof rawExpiry === "number" ? rawExpiry : Number(String(rawExpiry).trim());
      if (!Number.isFinite(expiryMs) || Number.isNaN(expiryMs)) {
        throw new Error("google_play_invalid_expiry_time");
      }
      if (input.nowMs != null && expiryMs <= input.nowMs) {
        throw new Error("google_play_expiry_in_past");
      }
    } catch {
      return {
        ok: false,
        status: 402,
        error: "verification_failed",
        message: "Google Play verification failed",
        granted: false,
      };
    }
  }

  if (typeof input.recordVerifiedPurchase === "function") {
    const purchaseWrite = await input.recordVerifiedPurchase(verificationDetails);
    if (!purchaseWrite.ok) {
      return {
        ok: false,
        status: purchaseWrite.status,
        error: purchaseWrite.error,
        granted: false,
      };
    }
  }

  if (typeof input.elevateEntitlement === "function") {
    await input.elevateEntitlement(verificationDetails);
  }

  return {
    ok: true,
    status: 200,
    granted: true,
    verificationDetails,
  };
}

export function base64UrlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function signRsaSha256(content, pemKey) {
  const cleanKey = pemKey
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");

  const binaryKey = atob(cleanKey);
  const keyBytes = new Uint8Array(binaryKey.length);
  for (let i = 0; i < binaryKey.length; i++) {
    keyBytes[i] = binaryKey.charCodeAt(i);
  }

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const sigBuf = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(content),
  );

  let binarySig = "";
  const sigBytes = new Uint8Array(sigBuf);
  for (let i = 0; i < sigBytes.length; i++) {
    binarySig += String.fromCharCode(sigBytes[i]);
  }
  return btoa(binarySig).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function getGoogleOAuthToken(sa, fetchImpl) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claim = {
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  };

  const b64Header = base64UrlEncode(JSON.stringify(header));
  const b64Claim = base64UrlEncode(JSON.stringify(claim));
  const unsignedToken = `${b64Header}.${b64Claim}`;

  const signature = await signRsaSha256(unsignedToken, sa.private_key);
  const jwt = `${unsignedToken}.${signature}`;

  const tokenRes = await (fetchImpl || fetch)("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error("google_oauth_token_failed");
  }

  const tokenData = await tokenRes.json();
  return tokenData.access_token;
}

export async function verifyWithGooglePlay(params) {
  const sa = typeof params.serviceAccountJson === "string" ? JSON.parse(params.serviceAccountJson) : params.serviceAccountJson;
  const accessToken = await getGoogleOAuthToken(sa, params.fetchImpl);

  // 1. Query Subscription Status via Google Play Android Publisher API
  const getUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(params.packageName)}/purchases/subscriptions/${encodeURIComponent(params.productId)}/tokens/${encodeURIComponent(params.purchaseToken)}`;
  const getRes = await (params.fetchImpl || fetch)(getUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!getRes.ok) {
    throw new Error("google_play_verification_failed");
  }

  const subData = await getRes.json();

  // Validate paymentState: 1 = Payment received, 2 = Free trial
  if (subData.paymentState !== 1 && subData.paymentState !== 2) {
    throw new Error(`Subscription payment is not confirmed (paymentState: ${subData.paymentState})`);
  }

  // Validate expiryTimeMillis: missing, empty, not a number, or in the past
  const rawExpiry = subData.expiryTimeMillis;
  if (
    rawExpiry === undefined ||
    rawExpiry === null ||
    (typeof rawExpiry === "string" && rawExpiry.trim() === "")
  ) {
    throw new Error("google_play_missing_expiry_time");
  }

  if (typeof rawExpiry !== "string" && typeof rawExpiry !== "number") {
    throw new Error("google_play_invalid_expiry_time");
  }

  const expiryMs = typeof rawExpiry === "number" ? rawExpiry : Number(String(rawExpiry).trim());
  if (!Number.isFinite(expiryMs) || Number.isNaN(expiryMs)) {
    throw new Error("google_play_invalid_expiry_time");
  }

  const nowMs = params.nowMs ?? Date.now();
  if (expiryMs <= nowMs) {
    throw new Error("google_play_expiry_in_past");
  }

  // 2. Acknowledge Purchase if not yet acknowledged. Google refunds a purchase
  // that is never acknowledged, so a failed acknowledgement must fail the
  // verification instead of being recorded as done: the caller retries, and the
  // retry re-runs the acknowledgement.
  if (!subData.acknowledgementState || subData.acknowledgementState === 0) {
    const ackUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(params.packageName)}/purchases/subscriptions/${encodeURIComponent(params.productId)}/tokens/${encodeURIComponent(params.purchaseToken)}:acknowledge`;
    const ackRes = await (params.fetchImpl || fetch)(ackUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ developerPayload: "my-journey-ack" }),
    });
    if (!ackRes || ackRes.ok !== true) {
      throw new Error("google_play_acknowledgement_failed");
    }
  }

  const orderId = subData.orderId != null && String(subData.orderId).trim() !== ""
    ? String(subData.orderId).trim()
    : null;
  const startTimeMillis = subData.startTimeMillis != null && String(subData.startTimeMillis).trim() !== ""
    ? String(subData.startTimeMillis).trim()
    : null;

  return {
    orderId,
    startTimeMillis,
    expiryTimeMillis: String(rawExpiry).trim(),
    autoRenewing: subData.autoRenewing !== false,
    acknowledged: true,
  };
}

export async function verifyPlaySubscriptionRenewal(input) {
  const plan = evaluatePlayVerificationPlan({
    sandboxEnv: input.sandboxEnv,
    serviceAccountJson: input.serviceAccountJson,
    purchaseToken: input.purchaseToken,
  });

  if (!plan.allowed) {
    return {
      ok: false,
      status: plan.status || 503,
      error: plan.error,
      message: plan.message,
    };
  }

  if (plan.mode === "sandbox") {
    if (typeof input.onSandboxWarn === "function") {
      input.onSandboxWarn("[RTDN Webhook] Processing renewal in sandbox/test mode");
    }
    const nowMs = input.nowMs || Date.now();
    const durationMs = input.productId === "plus_annual" ? 365 * 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
    return {
      ok: true,
      expiryTimeMillis: String(nowMs + durationMs),
      expiresAt: new Date(nowMs + durationMs).toISOString(),
    };
  }

  try {
    const verification = await (input.verifyWithGooglePlay || verifyWithGooglePlay)({
      serviceAccountJson: input.serviceAccountJson,
      packageName: input.packageName,
      productId: input.productId,
      purchaseToken: input.purchaseToken,
      fetchImpl: input.fetchImpl,
      nowMs: input.nowMs,
    });
    const rawExpiry = verification?.expiryTimeMillis;
    if (
      rawExpiry === undefined ||
      rawExpiry === null ||
      (typeof rawExpiry === "string" && rawExpiry.trim() === "")
    ) {
      return {
        ok: false,
        status: 402,
        error: "verification_failed",
        message: "Google Play verification failed",
      };
    }
    if (typeof rawExpiry !== "string" && typeof rawExpiry !== "number") {
      return {
        ok: false,
        status: 402,
        error: "verification_failed",
        message: "Google Play verification failed",
      };
    }
    const expiryMs = typeof rawExpiry === "number" ? rawExpiry : Number(String(rawExpiry).trim());
    const nowMs = input.nowMs ?? Date.now();
    if (!Number.isFinite(expiryMs) || Number.isNaN(expiryMs) || expiryMs <= nowMs) {
      return {
        ok: false,
        status: 402,
        error: "verification_failed",
        message: "Google Play verification failed",
      };
    }
    return {
      ok: true,
      expiryTimeMillis: String(rawExpiry).trim(),
      expiresAt: new Date(expiryMs).toISOString(),
      verification,
    };
  } catch {
    return {
      ok: false,
      status: 402,
      error: "verification_failed",
      message: "Google Play verification failed",
    };
  }
}
