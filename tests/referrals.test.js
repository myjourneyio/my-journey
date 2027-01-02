/**
 * Test Suite: Server-Side Referrals & Plus Credits
 * Validates:
 * 1. Supabase migration schema for referral_codes, referrals, and referral_credits tables,
 *    Row Level Security (RLS) policies, service_role permissions,
 *    rate-limit RPC permissions, and content-free guarantees.
 * 2. get_code: returns signed-in user's code, generating 8-char code if missing using globalThis.crypto.
 * 3. claim: new user submits code once; rejects self-referral, unknown codes,
 *    accounts older than 7 days, accounts that already claimed, rate limits, and 503 on RPC errors.
 * 4. check & reward: rewards pending referral >= 3 days old with 30 days Plus in referral_credits,
 *    caps at 180 referral days per user, keeps Play Billing isolated and untouched,
 *    grants Plus from credit alone, and never locks data on expiry.
 * 5. Privacy: never logs user content or referral codes beyond IDs. Zero emojis.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// Helper to create an in-memory mock Supabase client for testing
function createMockSupabase() {
  const db = {
    // Tests put a user id here to make that user's referral_credits write fail.
    failCreditWritesFor: new Set(),
    failUsagePeriodFor: new Set(),
    referral_codes: new Map(),
    referrals: new Map(),
    referral_credits: new Map(),
    user_entitlements: new Map(),
    ai_usage_periods: new Map(),
    auth_users: new Map(),
    claim_attempts: [],
    rpcCalls: [],
  };

  const client = {
    _db: db,
    from(tableName) {
      return {
        select(columns = '*', options = {}) {
          let rows = Array.from(db[tableName]?.values() || []);
          let filters = [];

          const query = {
            eq(col, val) {
              filters.push((r) => r[col] === val);
              return query;
            },
            or(conditionStr) {
              const parts = conditionStr.split(',');
              filters.push((r) => {
                return parts.some((part) => {
                  const [c, op, v] = part.split('.');
                  if (op === 'eq') return r[c] === v;
                  return false;
                });
              });
              return query;
            },
            async maybeSingle() {
              let filtered = rows.filter((r) => filters.every((f) => f(r)));
              return { data: filtered[0] || null, error: null };
            },
            async single() {
              let filtered = rows.filter((r) => filters.every((f) => f(r)));
              if (filtered.length === 0) return { data: null, error: { message: 'Not found' } };
              return { data: filtered[0], error: null };
            },
            then(resolve) {
              let filtered = rows.filter((r) => filters.every((f) => f(r)));
              if (options.count === 'exact') {
                return Promise.resolve({ data: filtered, count: filtered.length, error: null }).then(resolve);
              }
              return Promise.resolve({ data: filtered, error: null }).then(resolve);
            },
          };
          return query;
        },

        insert(record) {
          const rec = { id: record.id || `ref_${Math.random().toString(36).substring(2, 9)}`, ...record };
          const table = db[tableName];
          if (!table) db[tableName] = new Map();

          // Unique constraint checks
          if (tableName === 'referral_codes') {
            for (const existing of db.referral_codes.values()) {
              if (existing.code === rec.code) {
                return {
                  select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate code' } }) }),
                  then: (res) => Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate code' } }).then(res),
                };
              }
            }
            db.referral_codes.set(rec.user_id, rec);
          } else if (tableName === 'referrals') {
            for (const existing of db.referrals.values()) {
              if (existing.referred_id === rec.referred_id) {
                return {
                  select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'already referred' } }) }),
                  then: (res) => Promise.resolve({ data: null, error: { code: '23505', message: 'already referred' } }).then(res),
                };
              }
            }
            db.referrals.set(rec.id, rec);
          } else if (tableName === 'referral_credits') {
            db.referral_credits.set(rec.user_id, rec);
          }

          return {
            select(cols = '*') {
              return {
                single: async () => ({ data: rec, error: null }),
                maybeSingle: async () => ({ data: rec, error: null }),
              };
            },
            then(resolve) {
              return Promise.resolve({ data: rec, error: null }).then(resolve);
            },
          };
        },

        upsert(record) {
          if (tableName === 'referral_credits' && db.failCreditWritesFor && db.failCreditWritesFor.has(record.user_id)) {
            const failure = { data: null, error: { message: 'write failed' } };
            return {
              select: () => ({ single: async () => failure, maybeSingle: async () => failure }),
              then: (resolve) => Promise.resolve(failure).then(resolve)
            };
          }
          const table = db[tableName];
          if (!table) db[tableName] = new Map();
          const key = record.user_id || record.id;
          const existing = table.get(key) || {};
          const merged = { ...existing, ...record };
          table.set(key, merged);
          return {
            select() {
              return {
                single: async () => ({ data: merged, error: null }),
                maybeSingle: async () => ({ data: merged, error: null }),
              };
            },
            then(resolve) {
              return Promise.resolve({ data: merged, error: null }).then(resolve);
            },
          };
        },

        update(updates) {
          let filters = [];
          const query = {
            eq(col, val) {
              filters.push((r) => r[col] === val);
              return query;
            },
            select() {
              return {
                maybeSingle: async () => {
                  const table = db[tableName];
                  let matched = null;
                  if (table) {
                    for (const [k, row] of table.entries()) {
                      if (filters.every((f) => f(row))) {
                        const updated = { ...row, ...updates };
                        table.set(k, updated);
                        matched = updated;
                        break;
                      }
                    }
                  }
                  return { data: matched, error: null };
                },
              };
            },
            then(resolve) {
              const table = db[tableName];
              let updatedCount = 0;
              if (table) {
                for (const [k, row] of table.entries()) {
                  if (filters.every((f) => f(row))) {
                    table.set(k, { ...row, ...updates });
                    updatedCount++;
                  }
                }
              }
              return Promise.resolve({ data: null, count: updatedCount, error: null }).then(resolve);
            },
          };
          return query;
        },
      };
    },

    rpc(funcName, params) {
      db.rpcCalls.push({ funcName, params });
      if (funcName === 'check_referral_claim_rate_limit') {
        const userId = params.p_user_id;
        const attempts = db.claim_attempts.filter((a) => a.userId === userId);
        const limit = params.p_limit || 5;
        if (attempts.length >= limit) {
          return Promise.resolve({ data: { allowed: false, retry_after_seconds: 60 }, error: null });
        }
        db.claim_attempts.push({ userId, timestamp: Date.now() });
        return Promise.resolve({ data: { allowed: true, retry_after_seconds: 0, remaining: limit - (attempts.length + 1) }, error: null });
      }
      if (funcName === 'get_or_create_current_period') {
        if (db.failUsagePeriodFor && db.failUsagePeriodFor.has(params.p_user_id)) {
          return Promise.resolve({ data: null, error: { message: 'period init failed' } });
        }
        return Promise.resolve({ data: { success: true }, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },

    auth: {
      admin: {
        async getUserById(userId) {
          const u = db.auth_users.get(userId);
          if (u) return { data: { user: u }, error: null };
          return { data: null, error: { message: 'User not found' } };
        },
      },
    },
  };

  return client;
}

describe('Referrals & Plus Credits Test Suite', async () => {
  const {
    processGetCode,
    processClaim,
    processCheck,
    grantReferralCredit,
    computeServerEntitlement,
    generateReferralCode,
    isValidReferralCodeFormat,
    MAX_REFERRAL_DAYS,
    DAYS_PER_REWARD,
    SEVEN_DAYS_MS,
    THREE_DAYS_MS,
  } = await import('../supabase/functions/_shared/referral-core.mjs');

  // ---- 1. Database Migration Checks ----
  test('migration file exists with valid name and timestamp', () => {
    const dir = path.join(root, 'supabase', 'migrations');
    const files = fs.readdirSync(dir);
    const migration = files.find((f) => f.includes('referrals_schema.sql'));
    assert.ok(migration, 'Expected migration file matching *_referrals_schema.sql');
    assert.ok(/^2026\d{10}_referrals_schema\.sql$/.test(migration), 'Must follow standard timestamp format');
  });

  test('migration enforces schema, unique constraints, and cascade delete', () => {
    const dir = path.join(root, 'supabase', 'migrations');
    const files = fs.readdirSync(dir);
    const migration = files.find((f) => f.includes('referrals_schema.sql'));
    const sql = fs.readFileSync(path.join(dir, migration), 'utf8');

    // referral_codes table
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.referral_codes'), 'Must create referral_codes table');
    assert.ok(/user_id UUID PRIMARY KEY REFERENCES auth\.users\(id\) ON DELETE CASCADE/i.test(sql), 'referral_codes must reference auth.users on delete cascade');
    assert.ok(/code TEXT NOT NULL UNIQUE/i.test(sql), 'referral_codes must have unique code');
    assert.ok(/created_at TIMESTAMPTZ/i.test(sql), 'referral_codes must track created_at');

    // referrals table
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.referrals'), 'Must create referrals table');
    assert.ok(/referrer_id UUID NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/i.test(sql), 'referrals must reference referrer user');
    assert.ok(/referred_id UUID NOT NULL UNIQUE REFERENCES auth\.users\(id\) ON DELETE CASCADE/i.test(sql), 'referred_id must be UNIQUE to prevent multiple rewards');
    assert.ok(/status TEXT NOT NULL DEFAULT 'pending' CHECK \(status IN \('pending', 'rewarded'\)\)/i.test(sql), 'status must be pending or rewarded');
    assert.ok(/rewarded_at TIMESTAMPTZ/i.test(sql), 'referrals must have rewarded_at timestamp');

    // referral_credits table
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.referral_credits'), 'Must create referral_credits table');
    assert.ok(/user_id UUID PRIMARY KEY REFERENCES auth\.users\(id\) ON DELETE CASCADE/i.test(sql), 'referral_credits must reference auth.users on delete cascade');
    assert.ok(/credit_until TIMESTAMPTZ NOT NULL/i.test(sql), 'referral_credits must have credit_until timestamp');
    assert.ok(/total_days INT NOT NULL DEFAULT 0 CHECK \(total_days >= 0 AND total_days <= 180\)/i.test(sql), 'total_days must be capped at 180');

    // No content columns, names, or emails
    const forbiddenColumns = ['title', 'name', 'email', 'content', 'text', 'notes', 'description', 'subject'];
    for (const col of forbiddenColumns) {
      const reg = new RegExp(`\\b${col}\\s+(?:TEXT|VARCHAR|JSON)`, 'i');
      assert.ok(!reg.test(sql), `Migration must not contain user content or identifiable column: ${col}`);
    }

    // RLS enabled on all three tables
    assert.ok(/ALTER TABLE public\.referral_codes ENABLE ROW LEVEL SECURITY;/i.test(sql), 'RLS must be enabled on referral_codes');
    assert.ok(/ALTER TABLE public\.referrals ENABLE ROW LEVEL SECURITY;/i.test(sql), 'RLS must be enabled on referrals');
    assert.ok(/ALTER TABLE public\.referral_credits ENABLE ROW LEVEL SECURITY;/i.test(sql), 'RLS must be enabled on referral_credits');

    // Policy: Users can read only their own code
    assert.ok(/CREATE POLICY "Users can read own referral code"[\s\S]*?ON public\.referral_codes[\s\S]*?USING \(auth\.uid\(\) = user_id\);/i.test(sql),
      'Must have policy allowing users to read only their own referral code');

    // Policy: Referrers can read only referrals where they are referrer_id
    assert.ok(/CREATE POLICY "Referrers can read own referrals"[\s\S]*?ON public\.referrals[\s\S]*?USING \(auth\.uid\(\) = referrer_id\);/i.test(sql),
      'Must have policy allowing referrers to read only their own referrals');

    // Policy: Users can read own referral credits
    assert.ok(/CREATE POLICY "Users can read own referral credits"[\s\S]*?ON public\.referral_credits[\s\S]*?USING \(auth\.uid\(\) = user_id\);/i.test(sql),
      'Must have policy allowing users to read only their own referral credits');

    // Modification restricted to service_role on referral_credits
    assert.ok(/REVOKE ALL ON TABLE public\.referral_credits FROM anon,\s*authenticated;/i.test(sql), 'Must revoke client writes on referral_credits');
    assert.ok(/GRANT SELECT ON TABLE public\.referral_credits TO authenticated;/i.test(sql), 'Must grant select to authenticated on referral_credits');
    assert.ok(/GRANT ALL ON TABLE public\.referral_credits TO service_role;/i.test(sql), 'Must grant all to service_role on referral_credits');
  });

  test('migration revokes rate-limit function from public/anon/authenticated and grants to service_role', () => {
    const dir = path.join(root, 'supabase', 'migrations');
    const files = fs.readdirSync(dir);
    const migration = files.find((f) => f.includes('referrals_schema.sql'));
    const sql = fs.readFileSync(path.join(dir, migration), 'utf8');

    assert.ok(
      /REVOKE\s+EXECUTE\s+ON\s+FUNCTION\s+public\.check_referral_claim_rate_limit\s*\([^)]*\)\s*FROM\s+PUBLIC,\s*anon,\s*authenticated;/i.test(sql),
      'Must revoke rate-limit check execution from PUBLIC, anon, authenticated'
    );
    assert.ok(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.check_referral_claim_rate_limit\s*\([^)]*\)\s*TO\s+service_role;/i.test(sql),
      'Must grant rate-limit check execution to service_role'
    );
  });

  test('migration leaves user_entitlements store constraint untouched', () => {
    const dir = path.join(root, 'supabase', 'migrations');
    const files = fs.readdirSync(dir);
    const migration = files.find((f) => f.includes('referrals_schema.sql'));
    const sql = fs.readFileSync(path.join(dir, migration), 'utf8');

    assert.ok(
      !sql.includes('user_entitlements_store_check'),
      'Migration must not modify user_entitlements_store_check'
    );
  });

  test('migration period creation function checks both Play entitlement and referral_credits', () => {
    const dir = path.join(root, 'supabase', 'migrations');
    const files = fs.readdirSync(dir);
    const migration = files.find((f) => f.includes('referrals_schema.sql'));
    const sql = fs.readFileSync(path.join(dir, migration), 'utf8');

    assert.ok(sql.includes('SELECT credit_until INTO v_credit_until'), 'Must query credit_until from referral_credits');
    assert.ok(sql.includes('FROM public.referral_credits'), 'Must query referral_credits table');
    assert.ok(sql.includes('(v_credit_until IS NOT NULL AND v_credit_until > now())'), 'Must grant Plus quota when credit_until > now()');
  });

  // ---- 2. get_code Rules ----
  test('get_code returns existing code when present', async () => {
    const mock = createMockSupabase();
    const userId = 'user_existing_123';
    mock._db.referral_codes.set(userId, { user_id: userId, code: 'JOURNEY1', created_at: new Date().toISOString() });

    const result = await processGetCode({ supabaseAdmin: mock, userId });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.data.code, 'JOURNEY1');
  });

  test('get_code generates and persists an 8-character code when missing using globalThis.crypto', async () => {
    const mock = createMockSupabase();
    const userId = 'user_new_456';

    const result = await processGetCode({ supabaseAdmin: mock, userId });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(typeof result.data.code, 'string');
    assert.strictEqual(result.data.code.length, 8);
    assert.ok(isValidReferralCodeFormat(result.data.code), 'Code must match 8-char uppercase format');

    const stored = mock._db.referral_codes.get(userId);
    assert.ok(stored, 'Must store generated code in database');
    assert.strictEqual(stored.code, result.data.code);
  });

  test('generateReferralCode uses globalThis.crypto without require fallback', () => {
    const corePath = path.join(root, 'supabase', 'functions', '_shared', 'referral-core.mjs');
    const content = fs.readFileSync(corePath, 'utf8');

    assert.ok(!content.includes("require('crypto')"), 'Must not contain require("crypto")');
    assert.ok(!content.includes('require("crypto")'), 'Must not contain require("crypto")');
    assert.ok(content.includes('globalThis.crypto.getRandomValues'), 'Must use globalThis.crypto.getRandomValues');

    const code = generateReferralCode();
    assert.strictEqual(code.length, 8);
    assert.ok(isValidReferralCodeFormat(code));
  });

  // ---- 3. claim Rules ----
  test('claim creates pending referral for new valid account', async () => {
    const mock = createMockSupabase();
    const referrerId = 'referrer_111';
    const referredId = 'referred_222';
    const code = 'FRIEND01';

    mock._db.referral_codes.set(referrerId, { user_id: referrerId, code, created_at: new Date().toISOString() });

    const newAccountUser = {
      id: referredId,
      created_at: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString(), // 1 day old
    };

    const res = await processClaim({ supabaseAdmin: mock, user: newAccountUser, code });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.status, 'pending');

    const referral = Array.from(mock._db.referrals.values())[0];
    assert.ok(referral);
    assert.strictEqual(referral.referrer_id, referrerId);
    assert.strictEqual(referral.referred_id, referredId);
    assert.strictEqual(referral.status, 'pending');
  });

  test('claim rejects self-referral with 400', async () => {
    const mock = createMockSupabase();
    const userId = 'user_self_999';
    const code = 'MYSELF01';

    mock._db.referral_codes.set(userId, { user_id: userId, code, created_at: new Date().toISOString() });

    const user = { id: userId, created_at: new Date().toISOString() };
    const res = await processClaim({ supabaseAdmin: mock, user, code });

    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.error, 'self_referral');
  });

  test('claim rejects unknown referral code with 404', async () => {
    const mock = createMockSupabase();
    const user = { id: 'new_user_1', created_at: new Date().toISOString() };

    const res = await processClaim({ supabaseAdmin: mock, user, code: 'NONEXIST' });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.error, 'unknown_code');
  });

  test('claim rejects accounts older than 7 days with 400', async () => {
    const mock = createMockSupabase();
    const referrerId = 'ref_old_owner';
    const code = 'VALID001';
    mock._db.referral_codes.set(referrerId, { user_id: referrerId, code, created_at: new Date().toISOString() });

    // Account created 8 days ago
    const oldUser = {
      id: 'old_account_user',
      created_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    };

    const res = await processClaim({ supabaseAdmin: mock, user: oldUser, code });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.error, 'account_too_old');
  });

  test('claim rejects account that already claimed a code with 400', async () => {
    const mock = createMockSupabase();
    const referrer1 = 'ref_1';
    const referrer2 = 'ref_2';
    const newUserId = 'claimed_user';

    mock._db.referral_codes.set(referrer1, { user_id: referrer1, code: 'CODE0001', created_at: new Date().toISOString() });
    mock._db.referral_codes.set(referrer2, { user_id: referrer2, code: 'CODE0002', created_at: new Date().toISOString() });

    mock._db.referrals.set('ref_row_1', {
      id: 'ref_row_1',
      referrer_id: referrer1,
      referred_id: newUserId,
      status: 'pending',
      created_at: new Date().toISOString(),
    });

    const user = { id: newUserId, created_at: new Date().toISOString() };
    const res = await processClaim({ supabaseAdmin: mock, user, code: 'CODE0002' });

    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.error, 'already_claimed');
  });

  test('claim enforces rate limiting per user with 429 and retry_after', async () => {
    const mock = createMockSupabase();
    const referrerId = 'ref_target';
    const code = 'RATECODE';
    mock._db.referral_codes.set(referrerId, { user_id: referrerId, code, created_at: new Date().toISOString() });

    const spamUser = { id: 'spam_user', created_at: new Date().toISOString() };

    for (let i = 0; i < 5; i++) {
      mock._db.claim_attempts.push({ userId: spamUser.id, timestamp: Date.now() });
    }

    const res = await processClaim({ supabaseAdmin: mock, user: spamUser, code });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.error, 'rate_limited');
    assert.ok(res.retryAfter > 0);
  });

  test('claim returns 503 service_unavailable when rate-limit RPC errors', async () => {
    const mock = createMockSupabase();
    mock.rpc = async (funcName) => {
      if (funcName === 'check_referral_claim_rate_limit') {
        return { data: null, error: { message: 'Database connection failed' } };
      }
      return { data: null, error: null };
    };

    const user = { id: 'err_user', created_at: new Date().toISOString() };
    const res = await processClaim({ supabaseAdmin: mock, user, code: 'VALID888' });

    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 503);
    assert.strictEqual(res.error, 'service_unavailable');
  });

  // ---- 4. check & Reward Rules ----
  test('check leaves referral pending if referred account is less than 3 days old', async () => {
    const mock = createMockSupabase();
    const referrerId = 'referrer_A';
    const referredId = 'referred_B';

    mock._db.auth_users.set(referredId, {
      id: referredId,
      created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    });

    mock._db.referrals.set('ref_100', {
      id: 'ref_100',
      referrer_id: referrerId,
      referred_id: referredId,
      status: 'pending',
      created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const user = { id: referrerId };
    const res = await processCheck({ supabaseAdmin: mock, user, referralId: 'ref_100' });

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.rewarded.length, 0, 'Must not reward when account age < 3 days');

    const refInDb = mock._db.referrals.get('ref_100');
    assert.strictEqual(refInDb.status, 'pending', 'Status must remain pending');
  });

  test('check marks referral rewarded and grants 30 days in referral_credits (user_entitlements untouched)', async () => {
    const mock = createMockSupabase();
    const referrerId = 'referrer_C';
    const referredId = 'referred_D';

    mock._db.auth_users.set(referredId, {
      id: referredId,
      created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    });

    mock._db.referrals.set('ref_200', {
      id: 'ref_200',
      referrer_id: referrerId,
      referred_id: referredId,
      status: 'pending',
      created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const user = { id: referrerId };
    const res = await processCheck({ supabaseAdmin: mock, user, referralId: 'ref_200' });

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.rewarded.length, 1);

    const refInDb = mock._db.referrals.get('ref_200');
    assert.strictEqual(refInDb.status, 'rewarded');
    assert.ok(refInDb.rewarded_at);

    // Verify referral_credits updated for referrer
    const referrerCredit = mock._db.referral_credits.get(referrerId);
    assert.ok(referrerCredit);
    assert.strictEqual(referrerCredit.total_days, 30);
    assert.ok(new Date(referrerCredit.credit_until).getTime() > Date.now());

    // Verify referral_credits updated for referred user
    const referredCredit = mock._db.referral_credits.get(referredId);
    assert.ok(referredCredit);
    assert.strictEqual(referredCredit.total_days, 30);
    assert.ok(new Date(referredCredit.credit_until).getTime() > Date.now());

    // user_entitlements must NOT be touched or created
    assert.strictEqual(mock._db.user_entitlements.get(referrerId), undefined);
    assert.strictEqual(mock._db.user_entitlements.get(referredId), undefined);
  });

  test('a failed grant leaves the referral pending instead of burning the reward', async () => {
    const mock = createMockSupabase();
    const referrerId = 'referrer_E';
    const referredId = 'referred_F';

    mock._db.auth_users.set(referredId, {
      id: referredId,
      created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    });
    mock._db.referrals.set('ref_300', {
      id: 'ref_300',
      referrer_id: referrerId,
      referred_id: referredId,
      status: 'pending',
      created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    });
    mock._db.failCreditWritesFor.add(referredId);

    const res = await processCheck({ supabaseAdmin: mock, user: { id: referrerId }, referralId: 'ref_300' });

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.rewarded.length, 0, 'a failed grant is not a reward');
    assert.strictEqual(res.data.failed.length, 1);
    assert.strictEqual(res.data.failed[0].reason, 'credit_update_failed');
    assert.strictEqual(mock._db.referrals.get('ref_300').status, 'pending',
      'the referral must stay pending so the next check can pay it');
  });

  test('a referral where neither side can gain days is spent but not reported as a reward', async () => {
    const mock = createMockSupabase();
    const referrerId = 'referrer_G';
    const referredId = 'referred_H';
    const cappedUntil = new Date(Date.now() + 200 * 24 * 60 * 60 * 1000).toISOString();

    mock._db.auth_users.set(referredId, {
      id: referredId,
      created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    });
    mock._db.referral_credits.set(referrerId, { user_id: referrerId, credit_until: cappedUntil, total_days: 180 });
    mock._db.referral_credits.set(referredId, { user_id: referredId, credit_until: cappedUntil, total_days: 180 });
    mock._db.referrals.set('ref_400', {
      id: 'ref_400',
      referrer_id: referrerId,
      referred_id: referredId,
      status: 'pending',
      created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const res = await processCheck({ supabaseAdmin: mock, user: { id: referrerId }, referralId: 'ref_400' });

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.rewarded.length, 0, 'nobody gained days, so this is not a reward');
    assert.strictEqual(res.data.skipped.length, 1);
    assert.strictEqual(mock._db.referrals.get('ref_400').status, 'rewarded',
      'a capped referral is spent, not retried forever');
  });

  test('a grant still grants the days when the usage period could not be created', async () => {
    const mock = createMockSupabase();
    const userId = 'period_fail_user';
    mock._db.failUsagePeriodFor.add(userId);

    const result = await grantReferralCredit({ supabaseAdmin: mock, userId });

    assert.strictEqual(result.granted, true, 'the credit days are granted either way');
    assert.strictEqual(result.daysGranted, 30);
    assert.strictEqual(result.quotaConfirmed, false,
      'a period that was never created must not be reported as confirmed');
    assert.strictEqual(mock._db.referral_credits.get(userId).total_days, 30);
  });

  test('a successful grant reports the usage period as confirmed', async () => {
    const mock = createMockSupabase();
    const result = await grantReferralCredit({ supabaseAdmin: mock, userId: 'period_ok_user' });
    assert.strictEqual(result.granted, true);
    assert.strictEqual(result.quotaConfirmed, true);
  });

  test('Play subscriber gets credit in referral_credits and Play row is untouched', async () => {
    const mock = createMockSupabase();
    const playSubscriber = 'play_user_1';
    const futureExpiry = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();

    const originalPlayRow = {
      user_id: playSubscriber,
      plan: 'plus',
      status: 'active',
      store: 'google_play',
      product_id: 'plus_monthly',
      expires_at: futureExpiry,
      starts_at: new Date().toISOString(),
    };
    mock._db.user_entitlements.set(playSubscriber, { ...originalPlayRow });

    const creditResult = await grantReferralCredit({ supabaseAdmin: mock, userId: playSubscriber });
    assert.strictEqual(creditResult.granted, true);
    assert.strictEqual(creditResult.daysGranted, 30);

    // Play row in user_entitlements must remain completely untouched
    const playRowAfter = mock._db.user_entitlements.get(playSubscriber);
    assert.deepStrictEqual(playRowAfter, originalPlayRow, 'Play billing row in user_entitlements must not be modified');

    // Credit is stored strictly in referral_credits
    const refCredit = mock._db.referral_credits.get(playSubscriber);
    assert.ok(refCredit, 'Credit must be recorded in referral_credits');
    assert.strictEqual(refCredit.total_days, 30);
    assert.ok(new Date(refCredit.credit_until).getTime() > Date.now());
  });

  test('Plus is granted from credit alone when user has active referral_credits', async () => {
    const mock = createMockSupabase();
    const freeUserId = 'free_referral_user';

    // User has no Play billing row or free plan
    mock._db.user_entitlements.set(freeUserId, {
      user_id: freeUserId,
      plan: 'free',
      status: 'active',
      store: 'manual',
    });

    // Active credit in referral_credits (30 days from now)
    const futureDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    mock._db.referral_credits.set(freeUserId, {
      user_id: freeUserId,
      credit_until: futureDate,
      total_days: 30,
      updated_at: new Date().toISOString(),
    });

    const entitlement = await computeServerEntitlement({ supabaseAdmin: mock, userId: freeUserId });
    assert.strictEqual(entitlement.isPlus, true, 'User with active referral credit must be treated as Plus');
    assert.strictEqual(entitlement.plan, 'plus');
    assert.strictEqual(entitlement.isCreditActive, true);
    assert.strictEqual(entitlement.isPlayActive, false);
    assert.strictEqual(entitlement.expiresAt, futureDate);
  });

  test('grants are capped at 180 referral days per user in referral_credits', async () => {
    const mock = createMockSupabase();
    const powerReferrer = 'power_referrer_1';

    // Pre-populate referral_credits with 180 days already earned
    mock._db.referral_credits.set(powerReferrer, {
      user_id: powerReferrer,
      credit_until: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString(),
      total_days: 180,
      updated_at: new Date().toISOString(),
    });

    const newReferredId = 'referred_new_7';
    mock._db.auth_users.set(newReferredId, {
      id: newReferredId,
      created_at: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    });

    mock._db.referrals.set('ref_700', {
      id: 'ref_700',
      referrer_id: powerReferrer,
      referred_id: newReferredId,
      status: 'pending',
      created_at: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const user = { id: powerReferrer };
    const res = await processCheck({ supabaseAdmin: mock, user, referralId: 'ref_700' });

    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.rewarded.length, 1);

    const rewardDetails = res.data.rewarded[0];
    assert.strictEqual(rewardDetails.referrer_credit.granted, false, 'Power referrer must not receive additional days beyond 180');
    assert.strictEqual(rewardDetails.referrer_credit.reason, 'cap_reached');
    assert.strictEqual(rewardDetails.referrer_credit.daysGranted, 0);

    // But the new referred user still receives their 30 days
    assert.strictEqual(rewardDetails.referred_credit.granted, true);
    assert.strictEqual(rewardDetails.referred_credit.daysGranted, 30);

    const referrerCredit = mock._db.referral_credits.get(powerReferrer);
    assert.strictEqual(referrerCredit.total_days, 180, 'Referrer total_days must remain capped at 180');
  });

  test('referral credit expiry never locks core data or features', async () => {
    const mock = createMockSupabase();
    const expiredUserId = 'expired_referral_user';

    // Referral credit expired yesterday
    const pastDate = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();
    mock._db.referral_credits.set(expiredUserId, {
      user_id: expiredUserId,
      credit_until: pastDate,
      total_days: 30,
      updated_at: pastDate,
    });

    const entitlement = await computeServerEntitlement({ supabaseAdmin: mock, userId: expiredUserId });
    assert.strictEqual(entitlement.isPlus, false, 'Expired credit must not grant Plus');
    assert.strictEqual(entitlement.plan, 'free');
    assert.strictEqual(entitlement.isCreditActive, false);
  });

  // ---- 5. Privacy & Content Logging Checks ----
  test('Edge Function and core module never log user content or referral codes', () => {
    const fnPath = path.join(root, 'supabase', 'functions', 'referral', 'index.ts');
    const corePath = path.join(root, 'supabase', 'functions', '_shared', 'referral-core.mjs');

    const fnContent = fs.readFileSync(fnPath, 'utf8');
    const coreContent = fs.readFileSync(corePath, 'utf8');

    // Never log raw code string or request body in console
    assert.ok(!/console\.log\([^)]*\bcode\b[^)]*\)/i.test(fnContent), 'Must not console.log code in index.ts');
    assert.ok(!/console\.log\([^)]*\bbody\b[^)]*\)/i.test(fnContent), 'Must not console.log body in index.ts');
    assert.ok(!/console\.log\([^)]*\bcode\b[^)]*\)/i.test(coreContent), 'Must not console.log code in referral-core.mjs');

    // Emojis check
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
    assert.ok(!emojiRegex.test(fnContent), 'Edge function must contain zero emojis');
    assert.ok(!emojiRegex.test(coreContent), 'Core module must contain zero emojis');
  });
});
