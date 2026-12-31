// ====================================================================
// My Journey — Referrals Core Service (Shared Module)
// Runtime: Deno & Node.js Compatible ESM
// Purpose: Implements business logic for referral codes, claims,
//          eligibility checks, and server-side Plus entitlements.
// ====================================================================

export const MAX_REFERRAL_DAYS = 180;
export const DAYS_PER_REWARD = 30;

// A grant that failed for one of these reasons can succeed on the next check. The
// referral stays pending so that retry can happen; anything else (a capped or
// missing account) is final and the referral is spent without granting again.
const RETRYABLE_GRANT_FAILURES = new Set(["database_error", "credit_update_failed"]);
export const MAX_REWARDS_PER_USER = 6; // 180 / 30
export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
export const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
export const CODE_LENGTH = 8;
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/**
 * Generate an unambiguous 8-character random referral code.
 * Excludes easily confused characters: 0, O, 1, I.
 * Uses globalThis.crypto only (no require fallback).
 */
export function generateReferralCode() {
  let result = "";
  const randomBytes = new Uint8Array(CODE_LENGTH);
  globalThis.crypto.getRandomValues(randomBytes);
  for (let i = 0; i < CODE_LENGTH; i++) {
    result += CODE_ALPHABET[randomBytes[i] % CODE_ALPHABET.length];
  }
  return result;
}

/**
 * Validate format of a referral code (8 uppercase alphanumeric chars).
 */
export function isValidReferralCodeFormat(code) {
  return typeof code === "string" && /^[A-Z0-9]{8}$/.test(code.trim().toUpperCase());
}

/**
 * Retrieve or create a referral code for the signed-in user.
 */
export async function processGetCode({ supabaseAdmin, userId, now = new Date() }) {
  if (!userId) {
    return { ok: false, status: 401, error: "unauthorized", message: "Authentication required" };
  }

  // 1. Check for existing code
  const { data: existing, error: selectErr } = await supabaseAdmin
    .from("referral_codes")
    .select("code, created_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (selectErr) {
    return { ok: false, status: 500, error: "database_error", message: "Failed to query referral code" };
  }

  if (existing && existing.code) {
    return { ok: true, status: 200, data: { code: existing.code } };
  }

  // 2. Generate and insert a new code with retry on collision
  let code = "";
  let inserted = false;
  let attempts = 0;

  while (!inserted && attempts < 5) {
    attempts++;
    code = generateReferralCode();
    const { error: insertErr } = await supabaseAdmin
      .from("referral_codes")
      .insert({
        user_id: userId,
        code: code,
        created_at: now.toISOString(),
      });

    if (!insertErr) {
      inserted = true;
    } else if (insertErr.code !== "23505") {
      return { ok: false, status: 500, error: "database_error", message: "Failed to create referral code" };
    }
  }

  if (!inserted) {
    return { ok: false, status: 500, error: "code_generation_failed", message: "Could not allocate unique referral code" };
  }

  return { ok: true, status: 200, data: { code: code } };
}

/**
 * Claim a referral code as a new user.
 * Rejects:
 * - Rate limit verification failure (503 if RPC errors)
 * - Rate limit exceeded (429 with retry_after)
 * - Missing or invalid codes (400)
 * - Accounts older than 7 days (400)
 * - Accounts that already claimed a code (400)
 * - Unknown codes (404)
 * - Self-referral (400)
 */
export async function processClaim({ supabaseAdmin, user, code, now = new Date() }) {
  if (!user || !user.id) {
    return { ok: false, status: 401, error: "unauthorized", message: "Authentication required" };
  }

  // 1. Rate-limit check per user (fail-closed: 503 on RPC error)
  try {
    const { data: rateCheck, error: rateErr } = await supabaseAdmin.rpc("check_referral_claim_rate_limit", {
      p_user_id: user.id,
      p_limit: 5,
      p_window_minutes: 15,
    });

    if (rateErr) {
      return {
        ok: false,
        status: 503,
        error: "service_unavailable",
        message: "Rate limit verification service temporarily unavailable",
      };
    }

    if (rateCheck && rateCheck.allowed === false) {
      return {
        ok: false,
        status: 429,
        error: "rate_limited",
        message: "Too many referral claim attempts. Please try again later.",
        retryAfter: rateCheck.retry_after_seconds || 60,
      };
    }
  } catch (_e) {
    return {
      ok: false,
      status: 503,
      error: "service_unavailable",
      message: "Rate limit verification service temporarily unavailable",
    };
  }

  // 2. Code format validation
  if (!isValidReferralCodeFormat(code)) {
    return { ok: false, status: 400, error: "invalid_code", message: "Invalid referral code format" };
  }
  const cleanCode = code.trim().toUpperCase();

  // 3. Reject accounts older than 7 days
  const accountCreatedAt = user.created_at ? new Date(user.created_at).getTime() : now.getTime();
  const accountAgeMs = now.getTime() - accountCreatedAt;
  if (accountAgeMs > SEVEN_DAYS_MS) {
    return {
      ok: false,
      status: 400,
      error: "account_too_old",
      message: "Referral codes can only be claimed within 7 days of account creation",
    };
  }

  // 4. Reject accounts that already claimed a code
  const { data: existingClaim, error: claimErr } = await supabaseAdmin
    .from("referrals")
    .select("id, status")
    .eq("referred_id", user.id)
    .maybeSingle();

  if (claimErr) {
    return { ok: false, status: 500, error: "database_error", message: "Failed to check existing claims" };
  }

  if (existingClaim) {
    return {
      ok: false,
      status: 400,
      error: "already_claimed",
      message: "A referral code has already been claimed for this account",
    };
  }

  // 5. Look up referral code
  const { data: codeRow, error: codeErr } = await supabaseAdmin
    .from("referral_codes")
    .select("user_id, code")
    .eq("code", cleanCode)
    .maybeSingle();

  if (codeErr) {
    return { ok: false, status: 500, error: "database_error", message: "Failed to verify referral code" };
  }

  if (!codeRow || !codeRow.user_id) {
    return { ok: false, status: 404, error: "unknown_code", message: "Referral code not found" };
  }

  // 6. Reject self-referral
  if (codeRow.user_id === user.id) {
    return {
      ok: false,
      status: 400,
      error: "self_referral",
      message: "You cannot claim your own referral code",
    };
  }

  // 7. Insert pending referral record
  const { data: newReferral, error: insertErr } = await supabaseAdmin
    .from("referrals")
    .insert({
      referrer_id: codeRow.user_id,
      referred_id: user.id,
      status: "pending",
      created_at: now.toISOString(),
    })
    .select("id, referrer_id, referred_id, status, created_at")
    .single();

  if (insertErr) {
    if (insertErr.code === "23505") {
      return { ok: false, status: 400, error: "already_claimed", message: "A referral has already been recorded for this account" };
    }
    return { ok: false, status: 500, error: "database_error", message: "Failed to record referral claim" };
  }

  return {
    ok: true,
    status: 200,
    data: {
      referral_id: newReferral.id,
      status: "pending",
      message: "Referral code claimed successfully",
    },
  };
}

/**
 * Grants server-side Plus credit to a user through the dedicated referral_credits table.
 * Extends credit_until from max(now, credit_until) and total_days, capped at 180.
 * Never writes referral days into user_entitlements or Google Play rows.
 */
export async function grantReferralCredit({ supabaseAdmin, userId, now = new Date() }) {
  if (!userId) {
    return { granted: false, daysGranted: 0, reason: "invalid_user" };
  }

  // 1. Fetch current referral_credits record
  const { data: existingCredits, error: selectErr } = await supabaseAdmin
    .from("referral_credits")
    .select("credit_until, total_days")
    .eq("user_id", userId)
    .maybeSingle();

  if (selectErr) {
    return { granted: false, daysGranted: 0, reason: "database_error" };
  }

  const currentTotalDays = existingCredits?.total_days || 0;

  // 2. Check 180-day cap
  if (currentTotalDays >= MAX_REFERRAL_DAYS) {
    return {
      granted: false,
      daysGranted: 0,
      reason: "cap_reached",
      totalDays: MAX_REFERRAL_DAYS,
      creditUntil: existingCredits?.credit_until || null,
    };
  }

  const daysToGrant = Math.min(DAYS_PER_REWARD, MAX_REFERRAL_DAYS - currentTotalDays);
  const newTotalDays = currentTotalDays + daysToGrant;

  // 3. Extend credit_until from max(now, credit_until)
  const currentUntilMs = existingCredits?.credit_until ? new Date(existingCredits.credit_until).getTime() : 0;
  const baseMs = Math.max(now.getTime(), currentUntilMs);
  const newCreditUntil = new Date(baseMs + daysToGrant * 24 * 60 * 60 * 1000);

  // 4. Upsert into referral_credits table only
  const { error: upsertErr } = await supabaseAdmin
    .from("referral_credits")
    .upsert({
      user_id: userId,
      credit_until: newCreditUntil.toISOString(),
      total_days: newTotalDays,
      updated_at: now.toISOString(),
    });

  if (upsertErr) {
    return { granted: false, daysGranted: 0, reason: "credit_update_failed" };
  }

  // 5. Refresh AI usage period quota (100 credits for Plus). The referral days are
  // granted either way, but a failed RPC must not be reported as a confirmed period.
  let quotaConfirmed = true;
  try {
    const quotaResult = await supabaseAdmin.rpc("get_or_create_current_period", { p_user_id: userId });
    quotaConfirmed = !(quotaResult && quotaResult.error);
  } catch (_e) {
    // Allowed to fail gracefully in test sandbox
    quotaConfirmed = false;
  }

  return {
    granted: true,
    quotaConfirmed,
    daysGranted: daysToGrant,
    creditUntil: newCreditUntil.toISOString(),
    totalDays: newTotalDays,
  };
}

/**
 * Server-side entitlement decision.
 * Treats user as Plus if Google Play is active OR credit_until > now.
 */
export async function computeServerEntitlement({ supabaseAdmin, userId, now = new Date() }) {
  if (!userId) {
    return { isPlus: false, plan: "free", status: "active", source: "server" };
  }

  const [{ data: entData }, { data: refData }] = await Promise.all([
    supabaseAdmin.from("user_entitlements").select("plan, status, store, product_id, expires_at").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("referral_credits").select("credit_until, total_days").eq("user_id", userId).maybeSingle(),
  ]);

  const isPlayPlan = entData && entData.plan === "plus";
  const playStatus = entData && typeof entData.status === "string" ? entData.status : "active";
  const playExpiresAt = entData && entData.expires_at ? entData.expires_at : null;
  let isPlayActive = false;
  if (isPlayPlan && playStatus === "cancelled") {
    // Auto-renew off: access continues until the paid period ends.
    const cancelledExp = playExpiresAt ? new Date(playExpiresAt).getTime() : NaN;
    isPlayActive = !isNaN(cancelledExp) && now.getTime() < cancelledExp;
  } else if (isPlayPlan && (playStatus === "active" || playStatus === "grace_period")) {
    if (playExpiresAt) {
      const exp = new Date(playExpiresAt).getTime();
      isPlayActive = isNaN(exp) || now.getTime() < exp || playStatus === "grace_period";
    } else {
      isPlayActive = true;
    }
  }

  const creditUntil = refData && refData.credit_until ? refData.credit_until : null;
  let isCreditActive = false;
  if (creditUntil) {
    const creditExp = new Date(creditUntil).getTime();
    isCreditActive = !isNaN(creditExp) && now.getTime() < creditExp;
  }

  const isPlus = isPlayActive || isCreditActive;
  const plan = isPlus ? "plus" : "free";
  const status = isPlayActive ? playStatus : (isCreditActive ? "active" : (entData?.status || "active"));

  let effectiveExpiresAt = playExpiresAt;
  if (isCreditActive) {
    if (!playExpiresAt || new Date(creditUntil).getTime() > new Date(playExpiresAt).getTime()) {
      effectiveExpiresAt = creditUntil;
    }
  }

  return {
    isPlus,
    plan,
    status,
    expiresAt: effectiveExpiresAt,
    isPlayActive,
    isCreditActive,
    creditUntil,
    playExpiresAt,
    totalReferralDays: refData?.total_days || 0,
  };
}

/**
 * Check and reward pending referrals when the referred account is at least 3 days old.
 */
export async function processCheck({ supabaseAdmin, user, referralId, now = new Date() }) {
  if (!user || !user.id) {
    return { ok: false, status: 401, error: "unauthorized", message: "Authentication required" };
  }

  // 1. Fetch pending referral(s)
  let query = supabaseAdmin
    .from("referrals")
    .select("id, referrer_id, referred_id, status, created_at")
    .eq("status", "pending");

  if (referralId) {
    query = query.eq("id", referralId);
  } else {
    // Only check referrals related to the signed-in user
    query = query.or(`referrer_id.eq.${user.id},referred_id.eq.${user.id}`);
  }

  const { data: pendingReferrals, error: queryErr } = await query;

  if (queryErr) {
    return { ok: false, status: 500, error: "database_error", message: "Failed to query pending referrals" };
  }

  if (!pendingReferrals || pendingReferrals.length === 0) {
    return {
      ok: true,
      status: 200,
      data: { checked: 0, rewarded: [], message: "No pending referrals found" },
    };
  }

  const rewarded = [];
  const skipped = [];
  const failed = [];

  for (const ref of pendingReferrals) {
    // 2. Fetch referred user account creation timestamp
    let referredCreatedAt = null;

    try {
      if (supabaseAdmin.auth && supabaseAdmin.auth.admin && supabaseAdmin.auth.admin.getUserById) {
        const { data: userData } = await supabaseAdmin.auth.admin.getUserById(ref.referred_id);
        if (userData && userData.user && userData.user.created_at) {
          referredCreatedAt = new Date(userData.user.created_at);
        }
      }
    } catch (_e) {
      // Fallback below
    }

    if (!referredCreatedAt && ref.created_at) {
      referredCreatedAt = new Date(ref.created_at);
    }

    if (!referredCreatedAt) {
      continue;
    }

    const ageMs = now.getTime() - referredCreatedAt.getTime();
    if (ageMs < THREE_DAYS_MS) {
      // Account is not yet 3 days old; remains pending
      continue;
    }

    // 3. Grant both sides first, then mark. Marking first burned the reward
    // whenever a grant failed: the row left the pending query and nobody could
    // retry it, while the user was told they had earned days. A retry after a
    // partial failure can grant the side that succeeded a second time, which the
    // 180-day cap bounds; losing the reward outright is the worse outcome.
    const referrerCredit = await grantReferralCredit({
      supabaseAdmin,
      userId: ref.referrer_id,
      now,
    });

    const referredCredit = await grantReferralCredit({
      supabaseAdmin,
      userId: ref.referred_id,
      now,
    });

    const retryableFailure = [referrerCredit, referredCredit].find(
      (credit) => credit && credit.granted === false && RETRYABLE_GRANT_FAILURES.has(credit.reason)
    );

    if (retryableFailure) {
      // Nothing is marked, so the next check picks this referral up again.
      failed.push({
        referral_id: ref.id,
        referrer_id: ref.referrer_id,
        referred_id: ref.referred_id,
        reason: retryableFailure.reason,
      });
      continue;
    }

    // 4. Mark the referral rewarded only now that the grants have run.
    const { data: updatedRef, error: updateErr } = await supabaseAdmin
      .from("referrals")
      .update({
        status: "rewarded",
        rewarded_at: now.toISOString(),
      })
      .eq("id", ref.id)
      .eq("status", "pending")
      .select()
      .maybeSingle();

    if (updateErr || !updatedRef) {
      failed.push({
        referral_id: ref.id,
        referrer_id: ref.referrer_id,
        referred_id: ref.referred_id,
        reason: "mark_failed",
      });
      continue;
    }

    const entry = {
      referral_id: ref.id,
      referrer_id: ref.referrer_id,
      referred_id: ref.referred_id,
      referrer_credit: referrerCredit,
      referred_credit: referredCredit,
    };

    // Neither side gained days (both at the cap, say). The referral is spent, but
    // calling it a reward would tell the user they earned days they did not get.
    if (referrerCredit.granted === true || referredCredit.granted === true) {
      rewarded.push(entry);
    } else {
      skipped.push(entry);
    }
  }

  return {
    ok: true,
    status: 200,
    data: {
      checked: pendingReferrals.length,
      rewarded,
      skipped,
      failed,
    },
  };
}
