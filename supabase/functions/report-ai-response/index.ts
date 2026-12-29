// Records a user's report about an AI response, so the app can offer in-app
// reporting without the user leaving it (Google Play AI-Generated Content policy).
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

const REASONS = new Set(["offensive", "harmful", "wrong", "other"]);
const clip = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : null;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "missing_token" }, 401);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !anonKey || !serviceKey) return json({ error: "server_misconfigured" }, 500);

  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: userError } = await caller.auth.getUser(token);
  if (userError || !userData || !userData.user) return json({ error: "invalid_token" }, 401);

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const reason = typeof body.reason === "string" ? body.reason : "";
  if (!REASONS.has(reason)) return json({ error: "invalid_reason" }, 400);

  const admin = createClient(url, serviceKey);

  // Ten reports an hour is far more than a real user needs, and it stops the
  // endpoint being used to flood the review queue.
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await admin
    .from("ai_response_reports")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userData.user.id)
    .gte("created_at", since);
  if (!countError && typeof count === "number" && count >= 10) {
    return json({ error: "rate_limited" }, 429);
  }

  const { error } = await admin.from("ai_response_reports").insert({
    user_id: userData.user.id,
    reason,
    note: clip(body.note, 2000),
    provider: clip(body.provider, 40),
    operation: clip(body.operation, 120),
    excerpt: clip(body.excerpt, 4000),
  });

  if (error) {
    console.error("report-ai-response insert failed", { message: error.message });
    return json({ error: "report_failed" }, 500);
  }
  return json({ received: true });
});
