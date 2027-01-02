// ====================================================================
// My Journey — Supabase Edge Function: Referral
// Runtime: Deno / TypeScript
// Purpose: Server-authoritative referral handling:
//          - get_code: Returns or creates user's 8-char referral code
//          - claim: New user claims a code once (rate-limited, within 7 days)
//          - check: Rewards referrals >= 3 days old with 30 days Plus
//                   (capped at 180 days per user, preserves Play Billing)
// Privacy: Never logs user content or codes beyond user/referral IDs.
// ====================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";
import {
  processGetCode,
  processClaim,
  processCheck,
  computeServerEntitlement,
} from "../_shared/referral-core.mjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Expose-Headers": "Retry-After",
};

function jsonResponse(data: Record<string, unknown>, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

Deno.serve(async (req: Request) => {
  // 1. Handle CORS Preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  // 2. Environment Verification
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseServiceKey) {
    console.error("[Referral] Missing Supabase internal service role environment variables");
    return jsonResponse({ error: "server_misconfigured", message: "Backend service configuration error" }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

  // 3. Authenticate User via JWT
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "unauthorized", message: "Authentication required" }, 401);
  }

  const token = authHeader.replace("Bearer ", "").trim();
  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);

  if (authError || !user) {
    return jsonResponse({ error: "unauthorized", message: "Invalid or expired session" }, 401);
  }

  // 4. Parse Request Action and Payload
  const url = new URL(req.url);
  let action = url.searchParams.get("action");
  let body: Record<string, unknown> = {};

  if (req.method === "POST") {
    try {
      body = await req.json();
      if (body && typeof body.action === "string") {
        action = body.action;
      }
    } catch {
      // Empty or non-JSON body allowed if action is in query string
    }
  }

  if (!action) {
    action = req.method === "GET" ? "get_code" : null;
  }

  const now = new Date();

  // 5. Route to Action Handlers
  switch (action) {
    case "get_code": {
      console.log(`[Referral] get_code invoked for user ${user.id}`);
      const result = await processGetCode({ supabaseAdmin, userId: user.id, now });
      if (!result.ok) {
        return jsonResponse({ error: result.error, message: result.message }, result.status);
      }
      return jsonResponse({ success: true, ...result.data }, 200);
    }

    case "claim": {
      console.log(`[Referral] claim invoked for user ${user.id}`);
      const code = typeof body.code === "string" ? body.code : (url.searchParams.get("code") || "");
      const result = await processClaim({ supabaseAdmin, user, code, now });

      if (!result.ok) {
        const extraHeaders: Record<string, string> = {};
        if (result.retryAfter) {
          extraHeaders["Retry-After"] = String(result.retryAfter);
        }
        return jsonResponse(
          { error: result.error, message: result.message, retry_after: result.retryAfter },
          result.status,
          extraHeaders
        );
      }

      return jsonResponse({ success: true, ...result.data }, 200);
    }

    case "check": {
      console.log(`[Referral] check invoked for user ${user.id}`);
      const referralId = typeof body.referral_id === "string" ? body.referral_id : (url.searchParams.get("referral_id") || undefined);
      const result = await processCheck({ supabaseAdmin, user, referralId, now });

      if (!result.ok) {
        return jsonResponse({ error: result.error, message: result.message }, result.status);
      }

      return jsonResponse({ success: true, ...result.data }, 200);
    }

    case "entitlement": {
      console.log(`[Referral] entitlement invoked for user ${user.id}`);
      const result = await computeServerEntitlement({ supabaseAdmin, userId: user.id, now });
      return jsonResponse({ success: true, ...result }, 200);
    }

    default: {
      return jsonResponse({
        error: "invalid_action",
        message: "Supported actions are: get_code, claim, check, entitlement",
      }, 400);
    }
  }
});
