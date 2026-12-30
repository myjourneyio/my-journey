// ====================================================================
// My Journey - Supabase Edge Function: Delete Account
// Runtime: Deno / TypeScript
// Purpose: Deletes the calling user's login account and every record
//          linked to it, so an app that offers account creation also
//          offers in-app account deletion (Google Play requirement).
// Privacy: Logs the user id and outcome only. Never logs content.
// Requires: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// ====================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: Object.assign({ "Content-Type": "application/json" }, CORS_HEADERS),
  });
}

// Every table that can hold rows for a user. Deleting the auth user does not
// cascade these in Supabase, so each one is cleared explicitly.
// Tables keyed by user_id. Every one of these references auth.users(id) with
// ON DELETE CASCADE, so deleting the login account would clear them anyway;
// they are deleted explicitly first so a missing cascade never leaves rows.
const USER_TABLES = [
  "braindump",
  "goals",
  "tasks",
  "events",
  "journal",
  "habits",
  "user_ai_settings",
  "ai_usage_ledger",
  "ai_usage_periods",
  "ai_rate_limit_events",
  "billing_purchases",
  "user_entitlements",
  "referral_codes",
  "referral_credits",
  "referral_claim_attempts",
];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "missing_token" }, 401);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !anonKey || !serviceKey) return json({ error: "server_misconfigured" }, 500);

  // Identify the caller from their own token; never trust a user id in the body.
  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userError } = await caller.auth.getUser(token);
  if (userError || !userData || !userData.user) return json({ error: "invalid_token" }, 401);

  // A stolen session must not be able to destroy an account, so the caller has
  // to prove they know the password. The password is used once, here, and is
  // never logged, stored or echoed back.
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) return json({ error: "password_required" }, 400);

  const email = userData.user.email || "";
  if (!email) return json({ error: "no_email_on_account" }, 400);

  const { error: passwordError } = await caller.auth.signInWithPassword({ email, password });
  if (passwordError) return json({ error: "invalid_password" }, 401);

  const uid = userData.user.id;
  const admin = createClient(url, serviceKey);

  const cleared: string[] = [];
  const failed: string[] = [];

  // referrals links two accounts (referrer_id and referred_id), so it is not
  // covered by the user_id sweep above.
  const { error: referralError } = await admin
    .from("referrals")
    .delete()
    .or(`referrer_id.eq.${uid},referred_id.eq.${uid}`);
  if (referralError) failed.push(`referrals: ${referralError.message}`);
  else cleared.push("referrals");

  for (const table of USER_TABLES) {
    const { error } = await admin.from(table).delete().eq("user_id", uid);
    if (error) failed.push(`${table}: ${error.message}`);
    else cleared.push(table);
  }

  // Never delete the login account while any row delete failed. The login is the
  // only thing that lets the user retry, and losing it would strand rows nobody
  // can reach again. Report the failures and leave the account intact.
  if (failed.length > 0) {
    // The details stay in the server log. The client gets table names and counts
    // only: database error text can echo constraint values and personal data.
    console.error("delete-account data purge failed", { uid, cleared, failed });
    return json({
      error: "data_delete_failed",
      dataRemoved: false,
      clearedCount: cleared.length,
      failedTables: failed.map((entry) => entry.split(":")[0]),
    }, 500);
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(uid);
  if (deleteError) {
    // Everything the user owned is already gone at this point; only the login
    // row survives. Say so, so the app does not tell them nothing happened when
    // their notes have already been removed. Retrying finishes the job.
    console.error("delete-account login delete failed after the data purge", { uid, cleared, message: deleteError.message });
    return json({
      error: "delete_failed",
      dataRemoved: true,
      clearedCount: cleared.length,
    }, 500);
  }

  console.log("delete-account done", { uid, cleared });
  return json({ deleted: true, dataRemoved: true, clearedCount: cleared.length });
});
