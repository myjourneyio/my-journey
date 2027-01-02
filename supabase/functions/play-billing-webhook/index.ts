// ====================================================================
// My Journey — Supabase Edge Function: Google Play Billing RTDN Webhook
// Runtime: Deno / TypeScript
// Purpose: Handles Google Cloud Pub/Sub Real-Time Developer Notifications (RTDN)
//          for subscription lifecycle events (renewals, cancellations, grace
//          periods, revocations, and expirations).
// Auth: Google Pub/Sub push OIDC is mandatory. Deploy with gateway
//       verify_jwt disabled so the Google bearer token reaches this function.
//       Required env: PLAY_BILLING_PUBSUB_AUDIENCE,
//       PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL. Missing config fails closed.
// ====================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";
import { authorizePubSubPush, resolvePurchaseTokenClaim } from "../_shared/billing-security.mjs";
import {
  EXPECTED_PACKAGE_NAME,
  applyPlayEntitlementUpdate,
  classifyRefundNotification,
  isExpectedPlayPackage,
  recordRefundEvent,
  resolveWebhookPlayEntitlement,
} from "../_shared/play-webhook-core.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Google Play Subscription Notification Types (v3)
const NOTIFICATION_TYPES: Record<number, string> = {
  1: "SUBSCRIPTION_RECOVERED",
  2: "SUBSCRIPTION_RENEWED",
  3: "SUBSCRIPTION_CANCELED",
  4: "SUBSCRIPTION_PURCHASED",
  5: "SUBSCRIPTION_ON_HOLD",
  6: "SUBSCRIPTION_IN_GRACE_PERIOD",
  7: "SUBSCRIPTION_RESTARTED",
  8: "SUBSCRIPTION_PRICE_CHANGE_CONFIRMED",
  9: "SUBSCRIPTION_DEFERRED",
  10: "SUBSCRIPTION_PAUSED",
  11: "SUBSCRIPTION_PAUSE_SCHEDULE_CHANGED",
  12: "SUBSCRIPTION_REVOKED",
  13: "SUBSCRIPTION_EXPIRED",
};

interface PubSubPayload {
  message?: {
    data?: string;
    messageId?: string;
    publishTime?: string;
  };
  subscription?: string;
}

interface DeveloperNotification {
  version?: string;
  packageName?: string;
  eventTimeMillis?: string;
  subscriptionNotification?: {
    version?: string;
    notificationType: number;
    purchaseToken: string;
    subscriptionId: string;
  };
  testNotification?: {
    version?: string;
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers: CORS_HEADERS });
  }

  // 1. Mandatory Google Pub/Sub push OIDC. Fail closed when config is absent.
  const audience = Deno.env.get("PLAY_BILLING_PUBSUB_AUDIENCE");
  const serviceAccountEmail = Deno.env.get("PLAY_BILLING_PUBSUB_SERVICE_ACCOUNT_EMAIL");
  const authResult = await authorizePubSubPush({
    authorizationHeader: req.headers.get("Authorization"),
    audience,
    serviceAccountEmail,
  });
  if (!authResult.ok) {
    if (authResult.reason === "config_missing") {
      console.error("Play billing webhook auth is not configured");
    } else {
      console.warn("Play billing webhook unauthorized");
    }
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // 2. Parse Pub/Sub Request Payload
  let payload: PubSubPayload;
  try {
    payload = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "bad_request" }), { status: 400, headers: CORS_HEADERS });
  }

  if (!payload.message?.data) {
    console.warn("RTDN webhook received message without data field");
    // Return 200 to acknowledge invalid messages so Pub/Sub does not endlessly retry
    return new Response(JSON.stringify({ received: true, ignored: true }), { status: 200, headers: CORS_HEADERS });
  }

  // 3. Base64 Decode Developer Notification
  let notification: DeveloperNotification;
  try {
    const decodedStr = atob(payload.message.data);
    notification = JSON.parse(decodedStr);
  } catch {
    console.error("Failed to decode RTDN notification data");
    return new Response(JSON.stringify({ received: true, error: "decode_failed" }), { status: 200, headers: CORS_HEADERS });
  }

  // Handle Google Play Test Notifications
  if (notification.testNotification) {
    console.log("[RTDN Webhook] Received Google Play test ping. System is operational.");
    return new Response(JSON.stringify({ success: true, test: true }), { status: 200, headers: CORS_HEADERS });
  }

  // 3b. Service-role client. Created here because the refund path below needs it
  // before the subscription path does.
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseServiceKey) {
    console.error("Missing Supabase backend credentials");
    return new Response(JSON.stringify({ error: "server_misconfigured" }), { status: 500, headers: CORS_HEADERS });
  }

  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

  // 3c. Refunds and chargebacks. These used to fall through the
  // subscriptionNotification guard below and be acknowledged without a trace.
  // They are recorded here and nothing else: Play's subscription state stays the
  // authority for access, and a chargeback is answered by a human, not by this
  // handler, because Google records only the first ReviewRefund call for an
  // order and ignores every later one.
  if (classifyRefundNotification(notification)) {
    if (!isExpectedPlayPackage(notification.packageName)) {
      console.warn("[RTDN Webhook] Ignored refund notification for unexpected packageName");
      return new Response(JSON.stringify({ received: true, ignored: true, reason: "package_mismatch" }), {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const recorded = await recordRefundEvent({
      supabaseAdmin,
      notification,
      eventTimeMillis: notification.eventTimeMillis,
      messageId: payload.message?.messageId,
    });

    return new Response(JSON.stringify(recorded.body), {
      status: recorded.status,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const subNotif = notification.subscriptionNotification;
  if (!subNotif || !subNotif.purchaseToken) {
    console.log("[RTDN Webhook] No subscriptionNotification in payload. Ignored.");
    return new Response(JSON.stringify({ received: true, ignored: true }), { status: 200, headers: CORS_HEADERS });
  }

  if (!isExpectedPlayPackage(notification.packageName)) {
    console.warn("[RTDN Webhook] Ignored notification for unexpected packageName");
    return new Response(JSON.stringify({ received: true, ignored: true, reason: "package_mismatch" }), {
      status: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const notificationType = subNotif.notificationType;
  const typeName = NOTIFICATION_TYPES[notificationType] || `UNKNOWN_${notificationType}`;
  const purchaseToken = subNotif.purchaseToken;
  const subscriptionId = subNotif.subscriptionId;

  console.log(`[RTDN Webhook] Event: ${typeName} (${notificationType}) for product: ${subscriptionId}`);

  // 4. Service-role client was created above, before the refund path.

  // 5. Hash Purchase Token to Locate Corresponding Purchase Record
  const tokenHash = await sha256(purchaseToken.trim());

  const { data: purchaseRecord, error: findError } = await supabaseAdmin
    .from("billing_purchases")
    .select("user_id, product_id, purchase_state, id")
    .eq("purchase_token_hash", tokenHash)
    .maybeSingle();

  if (findError) {
    console.error("RTDN webhook failed to query purchase record");
    return new Response(JSON.stringify({ error: "purchase_lookup_failed" }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  if (!purchaseRecord) {
    console.warn("RTDN webhook purchase token was not found");
    // Acknowledge Pub/Sub so it stops retrying for unlinked tokens
    return new Response(JSON.stringify({ received: true, status: "token_not_found" }), { status: 200, headers: CORS_HEADERS });
  }

  const userId = purchaseRecord.user_id;

  // This webhook cannot bind a token. A missing owner is a conflict, and the
  // update below is filtered by that owner and never writes user_id.
  // Cross-account replay is rejected by verify-play-purchase.
  const claim = resolvePurchaseTokenClaim(userId, userId);
  if (claim.action !== "reverify") {
    console.warn("RTDN webhook refused to bind purchase token");
    return new Response(JSON.stringify({ error: "purchase_token_conflict" }), {
      status: 409,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // 6. Refresh authoritative subscription state and expiry from Google Play v2
  // BEFORE any database write, regardless of notificationType.
  const isSandbox = Deno.env.get("GOOGLE_PLAY_SANDBOX");
  const googleKeyJson = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON");
  const productId = subscriptionId || purchaseRecord.product_id;
  const entitlementResult = await resolveWebhookPlayEntitlement({
    sandboxEnv: isSandbox,
    serviceAccountJson: googleKeyJson,
    purchaseToken: purchaseToken.trim(),
    productId,
    packageName: EXPECTED_PACKAGE_NAME,
    notificationType,
    onSandboxWarn: () => console.warn("[RTDN Webhook] Processing webhook in sandbox/test mode"),
  });

  if (!entitlementResult.ok) {
    if (entitlementResult.acknowledge) {
      console.warn(`[RTDN Webhook] Acknowledging permanent Play error (${entitlementResult.reason})`);
      return new Response(JSON.stringify({
        received: true,
        ignored: true,
        reason: entitlementResult.reason,
      }), {
        status: entitlementResult.status,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }
    console.error("Google Play subscription refresh failed");
    return new Response(JSON.stringify({ error: entitlementResult.error }), {
      status: entitlementResult.status,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // 7. Apply Play's authoritative state to billing_purchases, user_entitlements,
  // and period quota allocation (only when Plus access is currently active).
  const persistResult = await applyPlayEntitlementUpdate({
    supabaseAdmin,
    purchaseRecordId: purchaseRecord.id,
    userId,
    entitlement: entitlementResult,
  });

  if (!persistResult.ok) {
    return new Response(JSON.stringify({ error: persistResult.error }), {
      status: persistResult.status,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const newPlan = persistResult.plan;
  const newStatus = persistResult.entitlementStatus;

  if (persistResult.entitlementUnchanged) {
    console.log("[RTDN Webhook] Purchase pending; user entitlement row left unchanged");
  } else {
    console.log(`[RTDN Webhook] Successfully updated entitlement to plan: ${newPlan}, status: ${newStatus}`);
  }

  return new Response(JSON.stringify({
    success: true,
    eventType: typeName,
    userId,
    newPlan,
    newStatus,
    entitlementUnchanged: persistResult.entitlementUnchanged,
    expiresAt: persistResult.expiresAt,
  }), {
    status: 200,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
});

async function sha256(str: string): Promise<string> {
  const buf = new TextEncoder().encode(str);
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
