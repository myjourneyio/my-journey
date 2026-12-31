import { evaluatePlayVerificationPlan, getGoogleOAuthToken } from "./billing-security.mjs";

const PLAY_API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const DAY_MS = 24 * 60 * 60 * 1000;
// Must match the Android applicationId, which is what Play sells and what
// arrives in every RTDN notification.
export const EXPECTED_PACKAGE_NAME = "com.mjourny.app";
export const ALLOWED_PLUS_PRODUCT_IDS = new Set(["plus_monthly", "plus_annual"]);

export function isExpectedPlayPackage(packageName) {
  return typeof packageName === "string" && packageName === EXPECTED_PACKAGE_NAME;
}

export function extractPlayV2ExpiryIso(subData, productId) {
  const lineItems = Array.isArray(subData?.lineItems) ? subData.lineItems : [];
  if (lineItems.length === 0) return null;

  const allowlistedItems = lineItems.filter((item) => ALLOWED_PLUS_PRODUCT_IDS.has(item?.productId));
  if (allowlistedItems.length === 0) return null;

  const findLatestValidMs = (items) => {
    let bestMs = null;
    for (const item of items) {
      if (typeof item?.expiryTime !== "string" || item.expiryTime.trim() === "") continue;
      const ms = Date.parse(item.expiryTime.trim());
      if (Number.isFinite(ms) && (bestMs === null || ms > bestMs)) {
        bestMs = ms;
      }
    }
    return bestMs;
  };

  if (productId && ALLOWED_PLUS_PRODUCT_IDS.has(productId)) {
    const matchingItems = allowlistedItems.filter((item) => item?.productId === productId);
    const matchingMs = findLatestValidMs(matchingItems);
    if (matchingMs !== null) {
      return new Date(matchingMs).toISOString();
    }
  }

  const allowlistedMs = findLatestValidMs(allowlistedItems);
  return allowlistedMs !== null ? new Date(allowlistedMs).toISOString() : null;
}

export async function fetchPlaySubscriptionV2(params) {
  const packageName = params.packageName;
  const purchaseToken = params.purchaseToken;
  const fetchImpl = params.fetchImpl || fetch;

  let sa;
  try {
    sa = typeof params.serviceAccountJson === "string"
      ? JSON.parse(params.serviceAccountJson)
      : params.serviceAccountJson;
  } catch {
    return {
      ok: false,
      status: 503,
      error: "play_verification_unavailable",
      message: "Google Play service account configuration is invalid",
    };
  }

  if (!sa || !sa.client_email || !sa.private_key) {
    return {
      ok: false,
      status: 503,
      error: "play_verification_unavailable",
      message: "Google Play service account configuration is incomplete",
    };
  }

  let accessToken;
  try {
    accessToken = await getGoogleOAuthToken(sa, fetchImpl);
  } catch {
    return {
      ok: false,
      status: 502,
      error: "play_oauth_failed",
      message: "Failed to authenticate with Google Play",
    };
  }

  if (!accessToken || typeof accessToken !== "string") {
    return {
      ok: false,
      status: 502,
      error: "play_oauth_failed",
      message: "Failed to obtain Google Play access token",
    };
  }

  const getUrl = `${PLAY_API_BASE}/${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
  let getRes;
  try {
    getRes = await fetchImpl(getUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    return {
      ok: false,
      status: 502,
      error: "play_fetch_failed",
      message: "Failed to query Google Play subscription state",
    };
  }

  if (!getRes || !getRes.ok) {
    const httpStatus = Number(getRes?.status || 0);
    if (httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429) {
      return {
        ok: false,
        acknowledge: true,
        status: 200,
        error: "play_permanent_error",
        reason: `play_http_${httpStatus}`,
        message: `Google Play permanently rejected subscription lookup (${httpStatus})`,
      };
    }

    return {
      ok: false,
      status: 502,
      error: httpStatus === 429 ? "play_rate_limited" : "play_fetch_failed",
      message: httpStatus === 429
        ? "Google Play rate limited subscription lookup"
        : "Google Play returned an unsuccessful subscription status response",
    };
  }

  let subData;
  try {
    subData = await getRes.json();
  } catch {
    return {
      ok: false,
      status: 502,
      error: "unusable_play_response",
      message: "Failed to parse Google Play subscription response",
    };
  }

  if (!subData || typeof subData !== "object") {
    return {
      ok: false,
      status: 502,
      error: "unusable_play_response",
      message: "Google Play subscription response is empty or invalid",
    };
  }

  return {
    ok: true,
    subData,
  };
}

export function mapPlaySubscriptionV2ToEntitlement(subData, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const state = typeof subData?.subscriptionState === "string" ? subData.subscriptionState.trim() : "";
  const lineItems = Array.isArray(subData?.lineItems) ? subData.lineItems : [];
  const allowlistedItems = lineItems.filter((item) => ALLOWED_PLUS_PRODUCT_IDS.has(item?.productId));
  if (lineItems.length > 0 && allowlistedItems.length === 0) {
    return {
      ok: false,
      status: 502,
      error: "unusable_play_response",
      message: "Play subscription response contains no allowlisted Plus products",
    };
  }

  const expiryIso = extractPlayV2ExpiryIso(subData, options.productId);
  const expiryMs = expiryIso ? Date.parse(expiryIso) : null;

  switch (state) {
    case "SUBSCRIPTION_STATE_ACTIVE": {
      if (!expiryIso || expiryMs === null) {
        return {
          ok: false,
          status: 502,
          error: "unusable_play_response",
          message: "Active Play subscription response is missing a valid expiryTime",
        };
      }
      if (expiryMs <= nowMs) {
        return {
          ok: true,
          plan: "free",
          status: "expired",
          expiresAt: expiryIso,
          purchaseState: "expired",
          hasPlusAccess: false,
          subscriptionState: state,
        };
      }
      return {
        ok: true,
        plan: "plus",
        status: "active",
        expiresAt: expiryIso,
        purchaseState: "active",
        hasPlusAccess: true,
        subscriptionState: state,
      };
    }

    case "SUBSCRIPTION_STATE_CANCELED": {
      if (!expiryIso || expiryMs === null) {
        return {
          ok: false,
          status: 502,
          error: "unusable_play_response",
          message: "Cancelled Play subscription response is missing a valid expiryTime",
        };
      }
      if (expiryMs > nowMs) {
        return {
          ok: true,
          plan: "plus",
          status: "cancelled",
          expiresAt: expiryIso,
          purchaseState: "cancelled",
          hasPlusAccess: true,
          subscriptionState: state,
        };
      }
      return {
        ok: true,
        plan: "free",
        status: "expired",
        expiresAt: expiryIso,
        purchaseState: "expired",
        hasPlusAccess: false,
        subscriptionState: state,
      };
    }

    case "SUBSCRIPTION_STATE_IN_GRACE_PERIOD": {
      if (!expiryIso || expiryMs === null) {
        return {
          ok: false,
          status: 502,
          error: "unusable_play_response",
          message: "Grace-period Play subscription response is missing a valid expiryTime",
        };
      }
      return {
        ok: true,
        plan: "plus",
        status: "grace_period",
        expiresAt: expiryIso,
        purchaseState: "grace_period",
        hasPlusAccess: expiryMs > nowMs,
        subscriptionState: state,
      };
    }

    case "SUBSCRIPTION_STATE_ON_HOLD":
      return {
        ok: true,
        plan: "plus",
        status: "on_hold",
        expiresAt: expiryIso,
        purchaseState: "on_hold",
        hasPlusAccess: false,
        subscriptionState: state,
      };

    case "SUBSCRIPTION_STATE_PAUSED":
      return {
        ok: true,
        plan: "plus",
        status: "paused",
        expiresAt: expiryIso,
        purchaseState: "paused",
        hasPlusAccess: false,
        subscriptionState: state,
      };

    case "SUBSCRIPTION_STATE_EXPIRED":
    case "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED":
      return {
        ok: true,
        plan: "free",
        status: "expired",
        expiresAt: expiryIso || new Date(nowMs).toISOString(),
        purchaseState: "expired",
        hasPlusAccess: false,
        subscriptionState: state,
      };

    case "SUBSCRIPTION_STATE_PENDING":
      return {
        ok: true,
        plan: null,
        status: null,
        skipEntitlementUpdate: true,
        expiresAt: expiryIso,
        purchaseState: "pending",
        hasPlusAccess: false,
        subscriptionState: state,
      };

    default:
      return {
        ok: false,
        status: 502,
        error: "unusable_play_response",
        message: "Unsupported or missing Google Play subscriptionState",
      };
  }
}

function buildSandboxSubscriptionV2Snapshot({ notificationType, productId, nowMs }) {
  const durationMs = productId === "plus_annual" ? 365 * DAY_MS : 30 * DAY_MS;

  switch (notificationType) {
    case 3:
      return {
        subscriptionState: "SUBSCRIPTION_STATE_CANCELED",
        lineItems: [{ productId, expiryTime: new Date(nowMs + durationMs).toISOString() }],
      };
    case 5:
      return {
        subscriptionState: "SUBSCRIPTION_STATE_ON_HOLD",
        lineItems: [{ productId, expiryTime: new Date(nowMs).toISOString() }],
      };
    case 6:
      return {
        subscriptionState: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
        lineItems: [{ productId, expiryTime: new Date(nowMs + 7 * DAY_MS).toISOString() }],
      };
    case 10:
      return {
        subscriptionState: "SUBSCRIPTION_STATE_PAUSED",
        lineItems: [],
      };
    case 12:
    case 13:
      return {
        subscriptionState: "SUBSCRIPTION_STATE_EXPIRED",
        lineItems: [{ productId, expiryTime: new Date(nowMs).toISOString() }],
      };
    default:
      return {
        subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
        lineItems: [{ productId, expiryTime: new Date(nowMs + durationMs).toISOString() }],
      };
  }
}

export async function resolveWebhookPlayEntitlement(input) {
  const nowMs = input.nowMs ?? Date.now();
  if (!isExpectedPlayPackage(input.packageName)) {
    return {
      ok: false,
      acknowledge: true,
      status: 200,
      error: "package_mismatch",
      reason: "package_mismatch",
      message: "Notification packageName does not match expected app package",
    };
  }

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
      input.onSandboxWarn("[RTDN Webhook] Processing webhook in sandbox/test mode");
    }
    const sandboxSub = buildSandboxSubscriptionV2Snapshot({
      notificationType: input.notificationType,
      productId: input.productId,
      nowMs,
    });
    return mapPlaySubscriptionV2ToEntitlement(sandboxSub, {
      nowMs,
      productId: input.productId,
    });
  }

  const fetchPlay = input.fetchPlaySubscriptionV2 || fetchPlaySubscriptionV2;
  const fetchResult = await fetchPlay({
    serviceAccountJson: input.serviceAccountJson,
    packageName: input.packageName,
    purchaseToken: input.purchaseToken,
    fetchImpl: input.fetchImpl,
  });

  if (!fetchResult?.ok) {
    if (fetchResult?.acknowledge) {
      return {
        ok: false,
        acknowledge: true,
        status: 200,
        error: fetchResult.error || "play_permanent_error",
        reason: fetchResult.reason || "play_permanent_error",
        message: fetchResult.message || "Google Play permanently rejected subscription lookup",
      };
    }
    return {
      ok: false,
      status: fetchResult?.status && fetchResult.status >= 500 ? fetchResult.status : 502,
      error: fetchResult?.error || "play_fetch_failed",
      message: fetchResult?.message || "Failed to fetch subscription state from Google Play",
    };
  }

  return mapPlaySubscriptionV2ToEntitlement(fetchResult.subData, {
    nowMs,
    productId: input.productId,
  });
}

/**
 * Refund and chargeback notifications.
 *
 * Google sends three kinds of notification this handler used to drop on the
 * floor: voidedPurchaseNotification (a refund), pendingRefundReviewNotification
 * (a chargeback we are invited to answer within 24 hours) and
 * oneTimeProductNotification (not applicable here, no one-time products).
 *
 * Nothing here changes an entitlement. Play's subscription state stays the
 * authority for access; a refund that revokes access also arrives as
 * SUBSCRIPTION_REVOKED or EXPIRED and is handled by the subscription path. What
 * this records is the financial event, so a refund or a chargeback stops being
 * invisible.
 */
export const REFUND_EVENT_KINDS = {
  VOIDED_PURCHASE: "voided_purchase",
  PENDING_REFUND_REVIEW: "pending_refund_review",
};

function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalInt(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : null;
}

/**
 * Reads whichever refund-shaped notification the envelope carries.
 * Returns null for anything else, so the caller keeps its existing path.
 */
export function classifyRefundNotification(notification) {
  if (!notification || typeof notification !== "object") return null;

  const voided = notification.voidedPurchaseNotification;
  if (voided && typeof voided === "object") {
    return {
      kind: REFUND_EVENT_KINDS.VOIDED_PURCHASE,
      orderId: trimmedString(voided.orderId),
      purchaseToken: trimmedString(voided.purchaseToken),
      pendingRefundToken: "",
      productType: optionalInt(voided.productType),
      refundType: optionalInt(voided.refundType),
    };
  }

  const pending = notification.pendingRefundReviewNotification;
  if (pending && typeof pending === "object") {
    return {
      kind: REFUND_EVENT_KINDS.PENDING_REFUND_REVIEW,
      orderId: trimmedString(pending.orderId),
      purchaseToken: trimmedString(pending.purchaseToken),
      pendingRefundToken: trimmedString(pending.pendingRefundToken),
      productType: optionalInt(pending.productType),
      refundType: optionalInt(pending.refundType),
    };
  }

  return null;
}

async function sha256Hex(value) {
  const buf = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Stores the refund event. Never binds a token to a user, never writes an
 * entitlement, never answers a chargeback.
 *
 * Returns { ok, status, body } in the same shape the handler returns.
 */
export async function recordRefundEvent(input) {
  const notification = input.notification;
  const supabaseAdmin = input.supabaseAdmin;
  const classified = classifyRefundNotification(notification);

  if (!classified) {
    return { ok: false, status: 200, body: { received: true, ignored: true } };
  }

  if (!classified.orderId) {
    // A refund event we cannot key is useless, and retrying will not fix it.
    console.error("[RTDN Webhook] Refund notification without an orderId");
    return {
      ok: false,
      status: 200,
      body: { received: true, recorded: false, reason: "missing_order_id" },
    };
  }

  const tokenHash = classified.purchaseToken ? await sha256Hex(classified.purchaseToken) : null;
  const pendingTokenHash = classified.pendingRefundToken
    ? await sha256Hex(classified.pendingRefundToken)
    : null;

  let userId = null;
  if (tokenHash) {
    const { data: purchaseRecord, error: findError } = await supabaseAdmin
      .from("billing_purchases")
      .select("user_id")
      .eq("purchase_token_hash", tokenHash)
      .maybeSingle();

    if (findError) {
      console.error("[RTDN Webhook] Refund event could not look up the purchase");
      return { ok: false, status: 500, body: { error: "purchase_lookup_failed" } };
    }
    userId = purchaseRecord && purchaseRecord.user_id ? purchaseRecord.user_id : null;
  }

  const payloadHash = await sha256Hex(JSON.stringify({
    kind: classified.kind,
    orderId: classified.orderId,
    tokenHash,
    pendingTokenHash,
    productType: classified.productType,
    refundType: classified.refundType,
    eventTimeMillis: trimmedString(input.eventTimeMillis),
  }));

  const { error: insertError } = await supabaseAdmin
    .from("play_refund_events")
    .insert({
      kind: classified.kind,
      order_id: classified.orderId,
      user_id: userId,
      purchase_token_hash: tokenHash,
      pending_refund_token_hash: pendingTokenHash,
      product_type: classified.productType,
      refund_type: classified.refundType,
      event_time_ms: optionalInt(input.eventTimeMillis),
      message_id: trimmedString(input.messageId) || null,
      payload_hash: payloadHash,
    });

  if (insertError) {
    // 23505 is a redelivery of a notification we already stored.
    if (insertError.code === "23505") {
      return {
        ok: true,
        status: 200,
        body: { received: true, recorded: false, duplicate: true, kind: classified.kind },
      };
    }
    console.error("[RTDN Webhook] Refund event could not be stored");
    return { ok: false, status: 500, body: { error: "refund_event_store_failed" } };
  }

  console.warn(`[RTDN Webhook] Recorded refund event: ${classified.kind}`);

  return {
    ok: true,
    status: 200,
    body: {
      received: true,
      recorded: true,
      kind: classified.kind,
      linkedToUser: Boolean(userId),
    },
  };
}

export async function applyPlayEntitlementUpdate(input) {
  const { supabaseAdmin, purchaseRecordId, entitlement } = input;
  const ownerId = input.userId;
  const nowIso = input.nowIso || new Date(input.nowMs ?? Date.now()).toISOString();

  const { data: updatedPurchases, error: purchaseUpdateError } = await supabaseAdmin
    .from("billing_purchases")
    .update({
      purchase_state: entitlement.purchaseState,
      updated_at: nowIso,
    })
    .eq("id", purchaseRecordId)
    .eq("user_id", ownerId)
    .select("id");

  if (purchaseUpdateError) {
    console.error("RTDN webhook failed to update purchase state");
    return {
      ok: false,
      status: 500,
      error: "purchase_update_failed",
    };
  }

  if (!updatedPurchases || updatedPurchases.length === 0) {
    console.warn("RTDN webhook refused to bind purchase token");
    return {
      ok: false,
      status: 409,
      error: "purchase_token_conflict",
    };
  }

  if (!entitlement.skipEntitlementUpdate) {
    const updateFields = {
      plan: entitlement.plan,
      status: entitlement.status,
      expires_at: entitlement.expiresAt ?? null,
      updated_at: nowIso,
    };

    const { error: entitlementUpdateError } = await supabaseAdmin
      .from("user_entitlements")
      .update(updateFields)
      .eq("user_id", ownerId);

    if (entitlementUpdateError) {
      console.error("RTDN webhook failed to update entitlement");
      return {
        ok: false,
        status: 500,
        error: "entitlement_update_failed",
      };
    }
  }

  if (entitlement.hasPlusAccess) {
    const { error: periodError } = await supabaseAdmin.rpc("get_or_create_current_period", {
      p_user_id: ownerId,
    });
    if (periodError) {
      console.error("RTDN webhook failed to initialize usage period");
      return {
        ok: false,
        status: 500,
        error: "period_allocation_failed",
      };
    }
  }

  return {
    ok: true,
    status: 200,
    plan: entitlement.plan,
    entitlementStatus: entitlement.status,
    entitlementUnchanged: Boolean(entitlement.skipEntitlementUpdate),
    expiresAt: entitlement.expiresAt ?? null,
    hasPlusAccess: entitlement.hasPlusAccess,
  };
}

