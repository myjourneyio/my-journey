const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export function normalizeIdempotencyKey(rawKey) {
  if (rawKey === undefined || rawKey === null) {
    return { ok: true, key: null };
  }
  if (typeof rawKey !== "string") {
    return {
      ok: false,
      status: 400,
      error: "invalid_idempotency_key",
      message: "Idempotency key must be a string",
    };
  }
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return {
      ok: false,
      status: 400,
      error: "invalid_idempotency_key",
      message: "Idempotency key cannot be blank",
    };
  }
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: "invalid_idempotency_key",
      message: "Idempotency key exceeds maximum length",
    };
  }
  return { ok: true, key: trimmed };
}

function sortJsonValue(val) {
  if (Array.isArray(val)) {
    return val.map(sortJsonValue);
  }
  if (val && typeof val === "object") {
    const sorted = {};
    for (const key of Object.keys(val).sort()) {
      const child = val[key];
      if (child !== undefined) {
        sorted[key] = sortJsonValue(child);
      }
    }
    return sorted;
  }
  return val;
}

export async function computeAiRequestHash({ operation, text, context }) {
  const canonicalPayload = JSON.stringify({
    operation: String(operation || ""),
    text: String(text || ""),
    context: sortJsonValue(context && typeof context === "object" ? context : {}),
  });
  const encoded = new TextEncoder().encode(canonicalPayload);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function evaluateReservationForGateway({ reserveResult, reserveError, operation, creditsRequired }) {
  if (reserveError) {
    return {
      proceed: false,
      status: 503,
      body: {
        error: "reservation_unavailable",
        message: "Credit verification service is temporarily unavailable. Please try again shortly.",
      },
    };
  }

  if (!reserveResult || typeof reserveResult !== "object") {
    return {
      proceed: false,
      status: 503,
      body: {
        error: "reservation_unavailable",
        message: "Credit verification service returned an empty response.",
      },
    };
  }

  // Fail closed if database migration enforcing idempotency rules has not been applied yet.
  if (reserveResult.idempotency_enforced !== true) {
    return {
      proceed: false,
      status: 503,
      body: {
        error: "reservation_unavailable",
        message: "AI credit verification upgrade is pending. Please try again shortly.",
      },
    };
  }

  if (!reserveResult.success) {
    if (reserveResult.reason === "quota_exceeded") {
      return {
        proceed: false,
        status: 429,
        body: {
          error: "quota_exceeded",
          message: "You have reached your monthly AI credit allowance.",
          availableCredits: reserveResult.available_credits ?? 0,
          requiredCredits: creditsRequired,
          periodEnd: reserveResult.period_end,
        },
      };
    }

    if (reserveResult.reason === "idempotency_conflict") {
      return {
        proceed: false,
        status: 409,
        body: {
          error: "idempotency_conflict",
          message: "This idempotency key was already used with a different request.",
        },
      };
    }

    if (reserveResult.reason === "request_in_progress") {
      return {
        proceed: false,
        status: 409,
        body: {
          error: "idempotent_in_progress",
          message: "This request is already in progress. Please wait before retrying.",
          requestId: reserveResult.request_id,
        },
      };
    }

    if (reserveResult.reason === "idempotency_replay_rejected") {
      return {
        proceed: false,
        status: 409,
        body: {
          error: "idempotency_replay_rejected",
          message: "Previous attempt with this key did not succeed. Start a new request with a new key.",
          requestId: reserveResult.request_id,
        },
      };
    }

    return {
      proceed: false,
      status: 400,
      body: {
        error: "reservation_rejected",
        message: "Unable to process quota request.",
      },
    };
  }

  if (reserveResult.idempotent === true) {
    if (reserveResult.status === "success") {
      return {
        proceed: false,
        status: 200,
        body: {
          success: true,
          idempotent: true,
          operation,
          requestId: reserveResult.request_id,
          message: "This request was already processed. Submit a new request if you need another result.",
        },
      };
    }

    if (reserveResult.status === "reserved") {
      return {
        proceed: false,
        status: 409,
        body: {
          error: "idempotent_in_progress",
          message: "This request is already in progress. Please wait before retrying.",
          requestId: reserveResult.request_id,
        },
      };
    }

    if (reserveResult.status === "refunded" || reserveResult.status === "failed") {
      return {
        proceed: false,
        status: 409,
        body: {
          error: "idempotency_replay_rejected",
          message: "Previous attempt with this key did not succeed. Start a new request with a new key.",
          requestId: reserveResult.request_id,
        },
      };
    }

    return {
      proceed: false,
      status: 503,
      body: {
        error: "reservation_unavailable",
        message: "Unable to verify prior request state safely.",
      },
    };
  }

  if (reserveResult.idempotent !== false) {
    return {
      proceed: false,
      status: 503,
      body: {
        error: "reservation_unavailable",
        message: "Unable to confirm a fresh credit reservation.",
      },
    };
  }

  return { proceed: true };
}
