// ====================================================================
// My Journey — Supabase Edge Function: Verify Google Play Purchase
// Runtime: Deno / TypeScript
// Purpose: Validates in-app subscription purchases against Google Play
//          Developer API (v3), acknowledges purchases, records tokens in
//          billing_purchases, and elevates user entitlement to Plus.
// ====================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";
import { resolvePurchaseTokenClaim, evaluatePlayVerificationPlan, verifyWithGooglePlay } from "../_shared/billing-security.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Known valid subscription product IDs
const ALLOWED_PRODUCTS = new Set(["plus_monthly", "plus_annual"]);
// Must match the Android applicationId: Play answers about that package only.
const DEFAULT_PACKAGE_NAME = "com.mjourny.app";

interface VerifyRequestBody {
  purchaseToken: string;
  productId: string;
  basePlanId?: string;
  packageName?: string;
  orderId?: string;
}

Deno.serve(async (req: Request) => {
  // 1. Handle CORS Preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed", message: "Only POST requests are supported" }, 405);
  }

  // 2. Verify Supabase Environment Secrets
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseServiceKey) {
    console.error("Missing Supabase service role environment variables");
    return jsonResponse({ error: "server_misconfigured", message: "Backend configuration error" }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

  // 3. Authenticate Calling User via JWT
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "unauthorized", message: "Authentication required" }, 401);
  }

  const token = authHeader.replace("Bearer ", "");
  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);

  if (authError || !user) {
    return jsonResponse({ error: "unauthorized", message: "Invalid or expired session" }, 401);
  }

  // 4. Parse and Validate Request Payload
  let body: VerifyRequestBody;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "bad_request", message: "Malformed JSON body" }, 400);
  }

  const { purchaseToken, productId, basePlanId, packageName = DEFAULT_PACKAGE_NAME, orderId } = body;

  if (!purchaseToken || typeof purchaseToken !== "string" || !purchaseToken.trim()) {
    return jsonResponse({ error: "missing_token", message: "Purchase token is required" }, 400);
  }

  if (!productId || typeof productId !== "string" || !ALLOWED_PRODUCTS.has(productId)) {
    return jsonResponse({
      error: "invalid_product",
      message: `Product ID must be one of: ${Array.from(ALLOWED_PRODUCTS).join(", ")}`
    }, 400);
  }

  // 5. Compute SHA-256 Hash of Purchase Token for Storage and Lookup
  const tokenHash = await sha256(purchaseToken.trim());

  // 6. Verify with Google Play Developer API (or Sandbox Fallback)
  const isSandbox = Deno.env.get("GOOGLE_PLAY_SANDBOX");
  const googleKeyJson = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON");

  const plan = evaluatePlayVerificationPlan({
    sandboxEnv: isSandbox,
    serviceAccountJson: googleKeyJson,
    purchaseToken: purchaseToken.trim(),
    orderId,
  });

  if (!plan.allowed) {
    return jsonResponse({
      error: plan.error,
      message: plan.message,
    }, 503);
  }

  let verificationDetails: {
    orderId: string | null;
    startTimeMillis: string | null;
    expiryTimeMillis: string;
    autoRenewing: boolean;
    acknowledged: boolean;
  };

  if (plan.mode === "sandbox") {
    // Sandbox / Test Mode verification: only when GOOGLE_PLAY_SANDBOX is exactly "true" AND request is clearly a test
    console.warn("[VerifyPlayPurchase] Processing purchase in sandbox/test mode");
    const nowMs = Date.now();
    const durationMs = productId === "plus_annual" ? 365 * 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
    verificationDetails = {
      orderId: orderId || `GPA.SANDBOX-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      startTimeMillis: String(nowMs),
      expiryTimeMillis: String(nowMs + durationMs),
      autoRenewing: true,
      acknowledged: true,
    };
  } else {
    // Production Verification via Google Play Developer API v3 (fail-closed if secret is missing)
    if (!googleKeyJson || !googleKeyJson.trim()) {
      return jsonResponse({
        error: "play_verification_unavailable",
        message: "Google Play verification is currently unavailable",
      }, 503);
    }

    try {
      verificationDetails = await verifyWithGooglePlay({
        serviceAccountJson: googleKeyJson.trim(),
        packageName,
        productId,
        purchaseToken: purchaseToken.trim(),
      });
    } catch {
      console.error("Google Play Developer API verification failed");
      return jsonResponse({ error: "verification_failed", message: "Google Play verification failed" }, 402);
    }
  }

  const startsAt = (verificationDetails.startTimeMillis && !Number.isNaN(Number(verificationDetails.startTimeMillis)))
    ? new Date(Number(verificationDetails.startTimeMillis)).toISOString()
    : new Date().toISOString();
  const expiresAt = new Date(Number(verificationDetails.expiryTimeMillis)).toISOString();

  // 7. Bind the purchase token hash to this account. A hash already owned by
  // another account is a replay and must not grant Plus.
  const purchaseWrite = await recordVerifiedPurchase(supabaseAdmin, user.id, tokenHash, {
    store: "google_play",
    purchase_token_hash: tokenHash,
    order_id: verificationDetails.orderId,
    product_id: productId,
    base_plan_id: basePlanId || null,
    purchase_state: "active",
    payload_json: {
      autoRenewing: verificationDetails.autoRenewing,
      acknowledged: verificationDetails.acknowledged,
      packageName,
      verifiedAt: new Date().toISOString(),
    },
    verified_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  if (!purchaseWrite.ok) {
    const message = purchaseWrite.status === 409
      ? "This purchase is already linked to another account"
      : "Failed to record purchase";
    return jsonResponse({ error: purchaseWrite.error, message }, purchaseWrite.status);
  }

  // 8. Elevate User Entitlement to Plus
  const { data: updatedEntitlement, error: entitlementError } = await supabaseAdmin
    .from("user_entitlements")
    .upsert({
      user_id: user.id,
      plan: "plus",
      status: "active",
      product_id: productId,
      base_plan_id: basePlanId || null,
      store: "google_play",
      starts_at: startsAt,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (entitlementError) {
    console.error("Failed to update user entitlement:", entitlementError);
    return jsonResponse({ error: "entitlement_update_failed", message: "Failed to activate subscription plan" }, 500);
  }

  // 9. Refresh Current AI Quota Period (Allocating 100 credits). The client library
  // reports a failed RPC in the result, not by throwing, so the error has to be read:
  // otherwise activation claims 100 allocated credits that were never created.
  const quotaResult = await supabaseAdmin.rpc("get_or_create_current_period", { p_user_id: user.id });
  const quotaConfirmed = !(quotaResult && quotaResult.error);
  if (!quotaConfirmed) {
    console.error("Failed to initialize the usage period for an activated subscription");
  }

  return jsonResponse({
    success: true,
    message: "Subscription successfully verified and activated",
    entitlement: {
      plan: updatedEntitlement.plan,
      status: updatedEntitlement.status,
      productId: updatedEntitlement.product_id,
      store: updatedEntitlement.store,
      expiresAt: updatedEntitlement.expires_at,
    },
    quota: {
      allocatedCredits: quotaConfirmed ? 100 : null,
      confirmed: quotaConfirmed,
    },
  }, 200);
});

// Helper: Response Formatter
function jsonResponse(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status: status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

interface PurchaseWriteRow {
  store: string;
  purchase_token_hash: string;
  order_id: string | null;
  product_id: string;
  base_plan_id: string | null;
  purchase_state: string;
  payload_json: Record<string, unknown>;
  verified_at: string;
  updated_at: string;
}

type PurchaseWriteResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

// Insert a new token hash, or refresh the row when the same account re-verifies.
// Never updates user_id. A unique violation from a concurrent insert is re-read
// so the loser cannot take the winner's token.
async function recordVerifiedPurchase(
  supabaseAdmin: ReturnType<typeof createClient>,
  userId: string,
  tokenHash: string,
  purchaseRow: PurchaseWriteRow,
): Promise<PurchaseWriteResult> {
  const existing = await supabaseAdmin
    .from("billing_purchases")
    .select("id, user_id")
    .eq("purchase_token_hash", tokenHash)
    .maybeSingle();

  if (existing.error) {
    console.error("Failed to look up purchase ownership");
    return { ok: false, status: 500, error: "purchase_lookup_failed" };
  }

  const claim = resolvePurchaseTokenClaim(existing.data?.user_id ?? null, userId);
  if (claim.action === "conflict") {
    return { ok: false, status: 409, error: "purchase_token_conflict" };
  }

  if (claim.action === "reverify") {
    return updateOwnedPurchase(supabaseAdmin, existing.data?.id, userId, purchaseRow);
  }

  const inserted = await supabaseAdmin
    .from("billing_purchases")
    .insert({ ...purchaseRow, user_id: userId });

  if (!inserted.error) {
    return { ok: true };
  }
  if (inserted.error.code !== "23505") {
    console.error("Failed to record billing purchase");
    return { ok: false, status: 500, error: "purchase_record_failed" };
  }

  const raced = await supabaseAdmin
    .from("billing_purchases")
    .select("id, user_id")
    .eq("purchase_token_hash", tokenHash)
    .maybeSingle();

  if (raced.error || !raced.data) {
    console.error("Failed to look up purchase ownership");
    return { ok: false, status: 500, error: "purchase_lookup_failed" };
  }

  const raceClaim = resolvePurchaseTokenClaim(raced.data.user_id, userId);
  if (raceClaim.action !== "reverify") {
    return { ok: false, status: 409, error: "purchase_token_conflict" };
  }
  return updateOwnedPurchase(supabaseAdmin, raced.data.id, userId, purchaseRow);
}

async function updateOwnedPurchase(
  supabaseAdmin: ReturnType<typeof createClient>,
  purchaseId: string | undefined,
  userId: string,
  purchaseRow: PurchaseWriteRow,
): Promise<PurchaseWriteResult> {
  if (!purchaseId) {
    return { ok: false, status: 500, error: "purchase_lookup_failed" };
  }
  const updated = await supabaseAdmin
    .from("billing_purchases")
    .update(purchaseRow)
    .eq("id", purchaseId)
    .eq("user_id", userId)
    .select("id");

  if (updated.error) {
    console.error("Failed to record billing purchase");
    return { ok: false, status: 500, error: "purchase_record_failed" };
  }
  if (!updated.data || updated.data.length === 0) {
    return { ok: false, status: 409, error: "purchase_token_conflict" };
  }
  return { ok: true };
}

// Helper: SHA-256 Hex Hash
async function sha256(str: string): Promise<string> {
  const buf = new TextEncoder().encode(str);
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
