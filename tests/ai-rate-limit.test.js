/**
 * Test Suite: AI Gateway Burst Rate Limiting
 * Validates:
 * 1. Migration static checks: ai_rate_limit_events table, RLS, service_role grants,
 *    no content columns, atomic check_ai_rate_limit function with advisory locks.
 * 2. Edge Function checks: rate-limit RPC before reserve_ai_credits and OpenAI fetch,
 *    429 rate_limited + Retry-After on deny, 503 fail-closed on RPC error,
 *    CORS expose headers, privacy checks (no console.* logs note content or provider body).
 * 3. Client behavior: calm toast through i18n ai.rate_limited_toast, no BYOK fallback,
 *    no BYOK modal, i18n parity for en/ar with zero emojis.
 * 4. Service worker cache version assertion.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('AI Gateway Burst Rate Limiting', () => {

  // ---- 1. Database Migration Checks ----
  test('migration: table, RLS, permissions, no content columns, and atomic check function', () => {
    const migrationsDir = path.join(__dirname, '..', 'supabase', 'migrations');
    const files = fs.readdirSync(migrationsDir);
    const migrationFile = files.find(f => f.includes('ai_rate_limit'));
    assert.ok(migrationFile, 'Expected a migration file matching *_ai_rate_limit.sql');

    const sql = fs.readFileSync(path.join(migrationsDir, migrationFile), 'utf8');

    // Table creation
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.ai_rate_limit_events'),
      'Must create public.ai_rate_limit_events table');
    assert.ok(sql.includes('user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE'),
      'Must reference auth.users with cascade delete');
    assert.ok(sql.includes('created_at TIMESTAMPTZ NOT NULL DEFAULT now()'),
      'Must have created_at timestamp');
    assert.ok(sql.includes('idempotency_key TEXT'),
      'Must support idempotency_key for repeat deduplication');

    // No content columns
    const forbiddenColumns = ['title', 'text', 'content', 'description', 'notes', 'prompt', 'body', 'result'];
    for (const col of forbiddenColumns) {
      const colRegex = new RegExp(`\\b${col}\\s+(?:TEXT|VARCHAR|JSON|JSONB)`, 'i');
      assert.ok(!colRegex.test(sql), `Migration must not contain content column: ${col}`);
    }

    // Index on (user_id, created_at)
    assert.ok(sql.includes('idx_ai_rate_limit_events_user_created'),
      'Must create index on user_id and created_at');

    // RLS enabled
    assert.ok(sql.includes('ALTER TABLE public.ai_rate_limit_events ENABLE ROW LEVEL SECURITY;'),
      'Must enable Row Level Security on ai_rate_limit_events');

    // Revoke all from anon and authenticated, grant to service_role
    assert.ok(/REVOKE ALL ON TABLE public\.ai_rate_limit_events FROM anon,\s*authenticated;/i.test(sql),
      'Must revoke table access from anon and authenticated');
    assert.ok(/GRANT ALL ON TABLE public\.ai_rate_limit_events TO service_role;/i.test(sql),
      'Must grant table access to service_role');

    // check_ai_rate_limit function
    assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.check_ai_rate_limit'),
      'Must define check_ai_rate_limit function');
    assert.ok(sql.includes('SECURITY DEFINER'),
      'Function must be SECURITY DEFINER');
    assert.ok(sql.includes('SET search_path = public'),
      'Function must set search_path = public for security');

    // Atomic locking (advisory lock)
    assert.ok(sql.includes('pg_advisory_xact_lock'),
      'Function must use advisory transaction lock for atomic concurrency control');

    // 24-hour cleanup
    assert.ok(sql.includes("24 hours"),
      'Function must clean up events older than 24 hours');

    // Return columns in JSON
    assert.ok(sql.includes("'allowed'"), 'Return object must include allowed flag');
    assert.ok(sql.includes("'retry_after_seconds'"), 'Return object must include retry_after_seconds');
    assert.ok(sql.includes("'limit_per_minute'"), 'Return object must include limit_per_minute');
    assert.ok(sql.includes("'limit_per_hour'"), 'Return object must include limit_per_hour');

    // Function execution grants
    assert.ok(/REVOKE ALL ON FUNCTION public\.check_ai_rate_limit.*FROM.*anon/i.test(sql),
      'Must revoke function execute from anon/authenticated');
    assert.ok(/GRANT EXECUTE ON FUNCTION public\.check_ai_rate_limit.*TO service_role/i.test(sql),
      'Must grant function execute to service_role');
  });

  // ---- 2. Edge Function (index.ts) Checks ----
  test('index.ts: rate limit RPC call placement, headers, deny handling, fail-closed, and privacy', () => {
    const fnPath = path.join(__dirname, '..', 'supabase', 'functions', 'ai-gateway', 'index.ts');
    const code = fs.readFileSync(fnPath, 'utf8');

    // CORS headers expose Retry-After
    assert.ok(code.includes('"Access-Control-Expose-Headers": "Retry-After"'),
      'CORS_HEADERS must expose Retry-After');

    // Environment variables with defaults
    assert.ok(code.includes('AI_RATE_LIMIT_PER_MINUTE'), 'Must read AI_RATE_LIMIT_PER_MINUTE env var');
    assert.ok(code.includes('AI_RATE_LIMIT_PER_HOUR'), 'Must read AI_RATE_LIMIT_PER_HOUR env var');
    assert.ok(code.includes('"10"'), 'Default per minute limit must be 10');
    assert.ok(code.includes('"60"'), 'Default per hour limit must be 60');

    // RPC check_ai_rate_limit call
    assert.ok(code.includes('supabaseAdmin.rpc("check_ai_rate_limit"'),
      'Must call check_ai_rate_limit RPC');

    // Positioning check: rate limit must be before reserve_ai_credits and before fetch OpenAI
    const rateLimitIndex = code.indexOf('check_ai_rate_limit');
    const reserveIndex = code.indexOf('reserve_ai_credits');
    const openaiFetchIndex = code.indexOf('api.openai.com');
    const consentIndex = code.indexOf('cloud_consent_granted');

    assert.ok(rateLimitIndex > 0, 'check_ai_rate_limit must be present');
    assert.ok(consentIndex > rateLimitIndex, 'Rate limit check must be BEFORE consent check');
    assert.ok(reserveIndex > rateLimitIndex, 'Rate limit check must be BEFORE reserve_ai_credits');
    assert.ok(openaiFetchIndex > rateLimitIndex, 'Rate limit check must be BEFORE OpenAI fetch');

    // 429 rate_limited response on limit hit
    assert.ok(code.includes('error: "rate_limited"'),
      'Must return error "rate_limited" on deny');
    assert.ok(code.includes('"Retry-After": String(retryAfter)'),
      'Must set Retry-After header on 429');
    assert.ok(code.includes('retryAfterSeconds'),
      'Must include retryAfterSeconds in body');

    // 503 fail-closed on rate limit RPC error
    assert.ok(code.includes('error: "rate_limit_unavailable"'),
      'Must return 503 rate_limit_unavailable on RPC error');
    assert.ok(code.includes('503'), 'Must use HTTP 503 for unavailable rate limit');

    // Privacy checks: no logging of request text, context, or provider error body
    assert.ok(!code.includes('console.error(`AI provider HTTP error ${providerResponse.status}:`, errorBody)'),
      'Provider non-200 branch must not log raw provider error body');
    assert.ok(code.includes('console.error(`AI provider HTTP error ${providerResponse.status}`)'),
      'Provider non-200 branch should log only HTTP status code');

    // Ensure no console call logs .text, .content, or errorBody
    const consoleRegex = /console\.(?:log|error|warn|info)\(([^)]+)\)/g;
    let match;
    while ((match = consoleRegex.exec(code)) !== null) {
      const args = match[1];
      assert.ok(!args.includes('errorBody'), `console must not log errorBody: ${args}`);
      assert.ok(!args.includes('body.text'), `console must not log body.text: ${args}`);
      assert.ok(!args.includes('text'), `console must not log text variable: ${args}`);
      assert.ok(!args.includes('context'), `console must not log context variable: ${args}`);
    }
  });

  // ---- 3. Client Behavior (ai-provider.js) Checks ----
  test('client: handles rate_limited with calm toast and suppresses BYOK fallback', async () => {
    // Setup isolated test DOM and globals
    const toasts = [];
    const store = {};

    global.localStorage = {
      getItem(k) { return store[k] || null; },
      setItem(k, v) { store[k] = String(v); },
      removeItem(k) { delete store[k]; }
    };
    global.navigator = { onLine: true };
    global.document = {
      getElementById(id) {
        return {
          id,
          classList: { add() {}, remove() {}, contains() { return false; } },
          setAttribute() {},
          getAttribute() { return null; },
          addEventListener() {},
          focus() {}
        };
      },
      createElement() {
        return {
          classList: { add() {}, remove() {} },
          setAttribute() {},
          appendChild() {},
          addEventListener() {}
        };
      },
      body: { appendChild() {} }
    };
    global.window = {
      localStorage: global.localStorage,
      navigator: global.navigator,
      document: global.document,
      addEventListener() {},
      dispatchEvent() {},
      confirm() { return true; },
      App: {
        showToast(msg, type) {
          toasts.push({ msg, type });
        }
      }
    };

    // Load i18n
    delete require.cache[require.resolve('../js/i18n.js')];
    require('../js/i18n.js');

    // Load ai-provider
    delete require.cache[require.resolve('../js/ai-provider.js')];
    require('../js/ai-provider.js');

    const AIProvider = global.window.AIProvider;
    assert.ok(AIProvider, 'AIProvider must be loaded');

    // Configure user settings: Cloud mode with a BYOK key saved
    const settings = {
      mode: 'cloud',
      provider: 'openai',
      apiKey: 'sk-user-custom-byok-key',
      allowRemote: true,
      cloudConsentGranted: true
    };
    store['mj_ai_settings'] = JSON.stringify(settings);
    store['mj_ai_remote_consent'] = 'true';

    // Mock SupabaseClient to return a 429 rate_limited error
    let byokCalled = false;
    global.window.SupabaseClient = {
      client: {
        auth: {
          getSession: async () => ({
            data: { session: { access_token: 'fake-jwt-token', user: { id: 'test-user-id' } } }
          })
        },
        from: (table) => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { cloud_consent_granted: true, consent_version: '2.0' }
              })
            })
          })
        })
      }
    };

    // Mock fetch for Supabase edge function and BYOK endpoints
    let modalPrompted = false;
    AIProvider.setConfirmHandler((options) => {
      modalPrompted = true;
      return Promise.resolve(true);
    });

    global.fetch = async (url, opts) => {
      const urlStr = String(url);
      if (urlStr.includes('ai-gateway')) {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'Retry-After': '45' }),
          json: async () => ({
            error: 'rate_limited',
            message: 'Too many requests. Please wait a moment before trying again.',
            retryAfterSeconds: 45
          })
        };
      }
      if (urlStr.includes('api.openai.com')) {
        byokCalled = true;
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: 'BYOK response' } }]
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    // Dispatch request through cloud mode
    let caughtErr = null;
    try {
      await AIProvider.dispatchRequest('grammar', 'Test note text');
    } catch (err) {
      caughtErr = err;
    }

    assert.ok(caughtErr, 'Request must reject when rate-limited');
    assert.strictEqual(caughtErr.rateLimited, true, 'Error must have rateLimited flag');
    assert.strictEqual(caughtErr.retryAfterSeconds, 45, 'Error must include retryAfterSeconds');

    // Calm toast was shown with ai.rate_limited_toast copy
    assert.ok(toasts.some(t => t.msg === 'Too many requests. Try again in a moment.'),
      'Expected calm rate_limited toast to be shown');

    // BYOK fallback MUST NOT occur on rate limit
    assert.strictEqual(byokCalled, false, 'Must NOT fall back to BYOK on rate_limited');
    assert.strictEqual(modalPrompted, false, 'Must NOT show BYOK fallback modal on rate_limited');
  });

  // ---- 4. i18n Translation & Parity Checks ----
  test('i18n: key parity for ai.rate_limited_toast in EN and AR catalogs with zero emojis', () => {
    const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'en.json'), 'utf8'));
    const ar = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'ar.json'), 'utf8'));
    const i18nSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'i18n.js'), 'utf8');

    const key = 'ai.rate_limited_toast';
    const expectedEn = 'Too many requests. Try again in a moment.';
    const expectedAr = 'طلبات كثيرة جدًا. حاول مرة أخرى بعد قليل.';

    // Check locales files
    assert.strictEqual(en[key], expectedEn, 'EN locale must match expected copy exactly');
    assert.strictEqual(ar[key], expectedAr, 'AR locale must match expected copy exactly');

    // Check embedded catalogs in js/i18n.js
    assert.ok(i18nSrc.includes(`"${key}": "${expectedEn}"`), 'js/i18n.js EN catalog must include key');
    assert.ok(i18nSrc.includes(`"${key}": "${expectedAr}"`), 'js/i18n.js AR catalog must include key');

    // Parity check across entire files
    const enKeys = Object.keys(en);
    const arKeys = Object.keys(ar);
    assert.strictEqual(enKeys.length, arKeys.length, 'Key counts between EN and AR must match');

    // Zero emojis check in key value
    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    assert.ok(!emojiRegex.test(en[key]), 'EN toast must not contain emoji');
    assert.ok(!emojiRegex.test(ar[key]), 'AR toast must not contain emoji');
  });

  // ---- 5. Service Worker Cache Version Check ----
  test('service worker cache is bumped to my-journey-v597', () => {
    const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
    assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v597';"), 'sw.js must define CACHE_NAME as my-journey-v597');
  });

});
