const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "..");
const helperUrl = pathToFileURL(path.join(root, "supabase", "functions", "_shared", "ai-idempotency.mjs")).href;

async function loadHelper() {
  return await import(helperUrl);
}

/**
 * Stateful in-memory simulator matching the PostgreSQL reserve_ai_credits and
 * finalize_ai_credits semantics from 20261205120000_ai_idempotency_replay.sql.
 */
function createGatewayHarness({ initialCredits = 10, initialLedger = [] } = {}) {
  const ledger = initialLedger.map((row) => ({ ...row }));
  let availableCredits = initialCredits;
  let reservedCredits = 0;
  let providerCalls = 0;
  let nowMs = Date.UTC(2026, 11, 5, 12, 0, 0);

  function reserveRpc({ p_user_id, p_credits, p_request_id, p_operation, p_model, p_idempotency_key, p_request_hash }) {
    const key = p_idempotency_key ? String(p_idempotency_key).trim() : null;
    const hash = p_request_hash ? String(p_request_hash).trim() : null;

    if (key) {
      if (!hash) {
        return { data: { success: false, idempotency_enforced: true, reason: "missing_request_hash" }, error: null };
      }

      const existing = ledger.find((r) => r.user_id === p_user_id && r.idempotency_key === key);
      if (existing) {
        const expMs = existing.idempotency_expires_at ?? (existing.created_at_ms + 24 * 60 * 60 * 1000);
        if (expMs <= nowMs) {
          existing.idempotency_key = null;
        } else {
          if (existing.request_hash !== hash) {
            return {
              data: {
                success: false,
                idempotent: true,
                idempotency_enforced: true,
                reason: "idempotency_conflict",
                request_id: existing.request_id,
                status: existing.status,
              },
              error: null,
            };
          }
          if (existing.status === "success") {
            return {
              data: {
                success: true,
                idempotent: true,
                idempotency_enforced: true,
                request_id: existing.request_id,
                status: "success",
                credits_deducted: existing.credits_deducted,
              },
              error: null,
            };
          }
          if (existing.status === "reserved") {
            return {
              data: {
                success: false,
                idempotent: true,
                idempotency_enforced: true,
                reason: "request_in_progress",
                request_id: existing.request_id,
                status: "reserved",
              },
              error: null,
            };
          }
          return {
            data: {
              success: false,
              idempotent: true,
              idempotency_enforced: true,
              reason: "idempotency_replay_rejected",
              request_id: existing.request_id,
              status: existing.status,
            },
            error: null,
          };
        }
      }
    }

    if (availableCredits < p_credits) {
      return {
        data: {
          success: false,
          idempotency_enforced: true,
          reason: "quota_exceeded",
          available_credits: availableCredits,
          required_credits: p_credits,
        },
        error: null,
      };
    }

    availableCredits -= p_credits;
    reservedCredits += p_credits;
    ledger.push({
      user_id: p_user_id,
      request_id: p_request_id,
      idempotency_key: key,
      request_hash: hash,
      idempotency_expires_at: key ? nowMs + 24 * 60 * 60 * 1000 : null,
      created_at_ms: nowMs,
      operation: p_operation,
      model: p_model,
      credits_deducted: p_credits,
      status: "reserved",
    });

    return {
      data: {
        success: true,
        idempotent: false,
        idempotency_enforced: true,
        request_id: p_request_id,
        reserved_credits: p_credits,
        available_credits: availableCredits,
      },
      error: null,
    };
  }

  function finalizeRpc(requestId, success) {
    const row = ledger.find((r) => r.request_id === requestId);
    if (!row || row.status !== "reserved") return;
    reservedCredits -= row.credits_deducted;
    if (success) {
      row.status = "success";
    } else {
      availableCredits += row.credits_deducted;
      row.status = "refunded";
    }
  }

  async function sendGatewayRequest({
    userId = "user-1",
    operation = "grammar",
    text = "Fix this sentence.",
    context = { wordingMode: "clearer", preserveStyle: true },
    idempotencyKey = "key-1",
    creditsRequired = 1,
    providerShouldFail = false,
  } = {}) {
    const { normalizeIdempotencyKey, computeAiRequestHash, evaluateReservationForGateway } = await loadHelper();

    const keyCheck = normalizeIdempotencyKey(idempotencyKey);
    if (!keyCheck.ok) {
      return { status: keyCheck.status, body: { error: keyCheck.error, message: keyCheck.message } };
    }

    const requestId = `req-${ledger.length + 1}-${Math.random().toString(16).slice(2, 6)}`;
    const requestHash = await computeAiRequestHash({ operation, text, context });

    const { data: reserveResult, error: reserveError } = reserveRpc({
      p_user_id: userId,
      p_credits: creditsRequired,
      p_request_id: requestId,
      p_operation: operation,
      p_model: "gpt-4o-mini",
      p_idempotency_key: keyCheck.key,
      p_request_hash: requestHash,
    });

    const decision = evaluateReservationForGateway({
      reserveResult,
      reserveError,
      operation,
      creditsRequired,
    });

    if (!decision.proceed) {
      return { status: decision.status, body: decision.body };
    }

    providerCalls += 1;
    if (providerShouldFail) {
      finalizeRpc(requestId, false);
      return { status: 502, body: { error: "provider_error" } };
    }

    finalizeRpc(requestId, true);
    return {
      status: 200,
      body: {
        success: true,
        operation,
        result: "Polished output.",
        creditsDeducted: creditsRequired,
        requestId,
      },
    };
  }

  return {
    sendGatewayRequest,
    ledger,
    getState: () => ({ availableCredits, reservedCredits, providerCalls }),
    advanceMs: (ms) => {
      nowMs += ms;
    },
  };
}

describe("AI gateway idempotency replay protection", () => {
  test("1. Replay after status=success with same key & body returns 200 idempotent without calling provider or charging again", async () => {
    const h = createGatewayHarness({ initialCredits: 10 });

    const first = await h.sendGatewayRequest({ idempotencyKey: "k-success", text: "Hello wrld" });
    assert.equal(first.status, 200);
    assert.equal(first.body.result, "Polished output.");
    assert.deepEqual(h.getState(), { availableCredits: 9, reservedCredits: 0, providerCalls: 1 });

    const second = await h.sendGatewayRequest({ idempotencyKey: "k-success", text: "Hello wrld" });
    assert.equal(second.status, 200);
    assert.equal(second.body.idempotent, true);
    assert.equal(second.body.result, undefined);
    assert.equal(second.body.requestId, first.body.requestId);
    assert.deepEqual(h.getState(), { availableCredits: 9, reservedCredits: 0, providerCalls: 1 });
  });

  test("2. Replay while status=reserved returns 409 idempotent_in_progress without calling provider or double-charging", async () => {
    const { computeAiRequestHash } = await loadHelper();
    const requestHash = await computeAiRequestHash({
      operation: "grammar",
      text: "Same text",
      context: { preserveStyle: true, wordingMode: "clearer" },
    });

    const h = createGatewayHarness({
      initialCredits: 9,
      initialLedger: [
        {
          user_id: "user-1",
          request_id: "req-inflight",
          idempotency_key: "k-reserved",
          request_hash: requestHash,
          created_at_ms: Date.UTC(2026, 11, 5, 12, 0, 0),
          credits_deducted: 1,
          status: "reserved",
        },
      ],
    });

    // Context property order intentionally reversed to confirm canonical hashing matches
    const replay = await h.sendGatewayRequest({
      idempotencyKey: "k-reserved",
      text: "Same text",
      context: { wordingMode: "clearer", preserveStyle: true },
    });

    assert.equal(replay.status, 409);
    assert.equal(replay.body.error, "idempotent_in_progress");
    assert.deepEqual(h.getState(), { availableCredits: 9, reservedCredits: 0, providerCalls: 0 });
  });

  test("3. Replay after status=refunded (or failed) rejects replay and never triggers a free provider call", async () => {
    const h = createGatewayHarness({ initialCredits: 10 });

    const failedFirst = await h.sendGatewayRequest({
      idempotencyKey: "k-refunded",
      text: "Try this",
      providerShouldFail: true,
    });
    assert.equal(failedFirst.status, 502);
    assert.deepEqual(h.getState(), { availableCredits: 10, reservedCredits: 0, providerCalls: 1 });

    const replayAfterRefund = await h.sendGatewayRequest({
      idempotencyKey: "k-refunded",
      text: "Try this",
      providerShouldFail: false,
    });
    assert.equal(replayAfterRefund.status, 409);
    assert.equal(replayAfterRefund.body.error, "idempotency_replay_rejected");
    assert.deepEqual(h.getState(), { availableCredits: 10, reservedCredits: 0, providerCalls: 1 });
  });

  test("4. Reusing same idempotency key with different body or operation is rejected with 409", async () => {
    const h = createGatewayHarness({ initialCredits: 10 });

    const first = await h.sendGatewayRequest({
      idempotencyKey: "k-bound",
      operation: "grammar",
      text: "Short text A",
    });
    assert.equal(first.status, 200);

    const diffText = await h.sendGatewayRequest({
      idempotencyKey: "k-bound",
      operation: "grammar",
      text: "Completely different prompt B",
    });
    assert.equal(diffText.status, 409);
    assert.equal(diffText.body.error, "idempotency_conflict");

    const diffOp = await h.sendGatewayRequest({
      idempotencyKey: "k-bound",
      operation: "summarize",
      text: "Short text A",
    });
    assert.equal(diffOp.status, 409);
    assert.equal(diffOp.body.error, "idempotency_conflict");
    assert.deepEqual(h.getState(), { availableCredits: 9, reservedCredits: 0, providerCalls: 1 });
  });

  test("Expired idempotency keys after 24h behave as fresh charged requests", async () => {
    const h = createGatewayHarness({ initialCredits: 10 });

    const first = await h.sendGatewayRequest({ idempotencyKey: "k-expire", text: "Hello" });
    assert.equal(first.status, 200);
    assert.deepEqual(h.getState(), { availableCredits: 9, reservedCredits: 0, providerCalls: 1 });

    // Advance clock past 24h TTL
    h.advanceMs(25 * 60 * 60 * 1000);

    const freshAfterExpiry = await h.sendGatewayRequest({ idempotencyKey: "k-expire", text: "Hello" });
    assert.equal(freshAfterExpiry.status, 200);
    assert.equal(freshAfterExpiry.body.result, "Polished output.");
    assert.deepEqual(h.getState(), { availableCredits: 8, reservedCredits: 0, providerCalls: 2 });
  });

  test("5. Migration file exists with manual-apply guard, unique index, expiry, and gateway fails closed when un-migrated", async () => {
    const { evaluateReservationForGateway } = await loadHelper();

    const migrationPath = path.join(root, "supabase", "migrations", "20261205120000_ai_idempotency_replay.sql");
    assert.ok(fs.existsSync(migrationPath), "New idempotency migration must exist");
    const sql = fs.readFileSync(migrationPath, "utf8");

    assert.match(sql, /NOT APPLIED AUTOMATICALLY/i);
    assert.match(sql, /applied manually by the owner/i);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS request_hash/i);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS idempotency_expires_at/i);
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS[\s\S]*?\(user_id,\s*idempotency_key\)\s*WHERE idempotency_key IS NOT NULL/i);
    assert.match(sql, /interval\s+'24 hours'/i);
    assert.match(sql, /DROP FUNCTION IF EXISTS public\.reserve_ai_credits/i);
    assert.match(sql, /SECURITY DEFINER[\s\S]*?SET search_path = public/i);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.reserve_ai_credits[\s\S]*?TO service_role/i);
    assert.doesNotMatch(sql, /\$\d+|\d+\.\d{2}\s*(?:USD|EUR)/i, "Migration must not hardcode prices");

    // Gateway fails closed with 503 if DB schema is missing (e.g. PGRST202 signature mismatch)
    const missingFnDecision = evaluateReservationForGateway({
      reserveResult: null,
      reserveError: { code: "PGRST202", message: "Could not find function" },
      operation: "grammar",
      creditsRequired: 1,
    });
    assert.equal(missingFnDecision.proceed, false);
    assert.equal(missingFnDecision.status, 503);

    // Gateway fails closed with 503 if RPC returns legacy payload lacking idempotency_enforced
    const unmigratedRpcDecision = evaluateReservationForGateway({
      reserveResult: { success: true, idempotent: true, status: "reserved", request_id: "old" },
      reserveError: null,
      operation: "grammar",
      creditsRequired: 1,
    });
    assert.equal(unmigratedRpcDecision.proceed, false);
    assert.equal(unmigratedRpcDecision.status, 503);

    // Gateway rejects non-success legacy/bypassed idempotent states even if flagged
    const refundedBypass = evaluateReservationForGateway({
      reserveResult: { success: true, idempotent: true, idempotency_enforced: true, status: "refunded", request_id: "old" },
      reserveError: null,
      operation: "grammar",
      creditsRequired: 1,
    });
    assert.equal(refundedBypass.proceed, false);
    assert.equal(refundedBypass.status, 409);

    const gatewaySrc = fs.readFileSync(path.join(root, "supabase", "functions", "ai-gateway", "index.ts"), "utf8");
    const posEvaluate = gatewaySrc.indexOf("evaluateReservationForGateway");
    const posOpenAi = gatewaySrc.indexOf("api.openai.com");
    assert.ok(posEvaluate !== -1 && posEvaluate < posOpenAi, "Gateway must evaluate reservation guard before calling OpenAI");
  });

  test("Client handles idempotent replay without result by showing info message and suppressing BYOK fallback", async () => {
    const toasts = [];
    const store = {
      mj_ai_settings: JSON.stringify({
        mode: "cloud",
        provider: "openai",
        apiKey: "sk-test-byok-should-not-run",
        allowRemote: true,
        cloudConsentGranted: true,
      }),
      mj_ai_remote_consent: "true",
    };

    global.localStorage = {
      getItem: (k) => store[k] || null,
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    };
    global.navigator = { onLine: true };
    global.document = {
      getElementById: () => ({
        classList: { add() {}, remove() {}, contains() { return false; } },
        setAttribute() {},
        getAttribute: () => null,
        addEventListener() {},
        focus() {},
      }),
      createElement: () => ({
        classList: { add() {}, remove() {} },
        setAttribute() {},
        appendChild() {},
        addEventListener() {},
      }),
      body: { appendChild() {} },
    };
    global.window = {
      localStorage: global.localStorage,
      navigator: global.navigator,
      document: global.document,
      addEventListener() {},
      dispatchEvent() {},
      confirm: () => true,
      App: {
        showToast: (msg, type) => { toasts.push({ msg, type }); },
      },
      SupabaseClient: {
        client: {
          auth: {
            getSession: async () => ({
              data: { session: { access_token: "jwt-1", user: { id: "user-1" } } },
            }),
          },
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { cloud_consent_granted: true, consent_version: "2.0" },
                }),
              }),
            }),
          }),
        },
      },
    };

    delete require.cache[require.resolve("../js/i18n.js")];
    require("../js/i18n.js");
    delete require.cache[require.resolve("../js/ai-provider.js")];
    require("../js/ai-provider.js");

    const AIProvider = global.window.AIProvider;
    let byokCalled = false;

    global.fetch = async (url) => {
      if (String(url).includes("ai-gateway")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            idempotent: true,
            requestId: "req-prior",
          }),
        };
      }
      if (String(url).includes("api.openai.com")) {
        byokCalled = true;
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    let caught = null;
    try {
      await AIProvider.dispatchRequest("grammar", "Hello world");
    } catch (err) {
      caught = err;
    }

    assert.ok(caught, "Idempotent replay without stored result must reject instead of returning undefined");
    assert.equal(caught.idempotentReplay, true);
    assert.equal(byokCalled, false, "Idempotent replay must never fall back to BYOK");
    assert.ok(
      toasts.some((t) => t.type === "info" && t.msg === AIProvider.getIdempotentReplayMessage()),
      "Client must display calm idempotent replay toast"
    );
  });

  test("6. Zero emojis, 4-catalog i18n parity, and no user content logged", () => {
    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

    const filesToCheck = [
      "supabase/migrations/20261205120000_ai_idempotency_replay.sql",
      "supabase/functions/_shared/ai-idempotency.mjs",
      "supabase/functions/ai-gateway/index.ts",
      "js/ai-provider.js",
      "js/ai-assistant.js",
      "tests/ai-idempotency-replay.test.js",
    ];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(root, rel), "utf8");
      assert.equal(emojiRegex.test(content), false, `${rel} must contain zero emojis`);
    }

    const helperSrc = fs.readFileSync(path.join(root, "supabase/functions/_shared/ai-idempotency.mjs"), "utf8");
    assert.doesNotMatch(helperSrc, /console\.(?:log|warn|error|info)/, "ai-idempotency helper must not log user input");

    const en = JSON.parse(fs.readFileSync(path.join(root, "locales", "en.json"), "utf8"));
    const ar = JSON.parse(fs.readFileSync(path.join(root, "locales", "ar.json"), "utf8"));
    const i18nSrc = fs.readFileSync(path.join(root, "js", "i18n.js"), "utf8");
    const key = "ai.idempotent_replay_toast";
    assert.ok(en[key] && !emojiRegex.test(en[key]));
    assert.ok(ar[key] && !emojiRegex.test(ar[key]));
    assert.ok(i18nSrc.includes(`"${key}": "${en[key]}"`));
    assert.ok(i18nSrc.includes(`"${key}": "${ar[key]}"`));
  });
});
