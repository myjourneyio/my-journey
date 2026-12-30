/**
 * My Journey — Entitlements & AI Quota Test Suite
 * Verifies Plan models, server-authoritative rules,
 * quota reservations, and non-blocking core feature guarantees.
 */

const assert = require('assert');
const { describe, test } = require('node:test');

// Mock browser global environment for Node.js test runner
global.window = {
  addEventListener: () => {},
  dispatchEvent: () => {},
  localStorage: {
    _store: {},
    getItem(k) { return this._store[k] || null; },
    setItem(k, v) { this._store[k] = String(v); },
    removeItem(k) { delete this._store[k]; }
  }
};
global.localStorage = global.window.localStorage;

// Load module under test
require('../js/entitlements.js');
const Entitlements = global.window.Entitlements;

let passed = 0;
let total = 0;

function it(name, fn) {
  total++;
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    process.exitCode = 1;
  }
}

console.log('--- Running Entitlements & Quotas Test Suite ---');

it('Signed-out users receive 0 AI credits and "Sign up to try this feature" while keeping core features free', () => {
  delete global.window.Auth;
  global.localStorage.removeItem('mj_user_entitlement');
  Entitlements.init();
  const credits = Entitlements.getCredits();
  assert.strictEqual(Entitlements.getPlan(), 'free');
  assert.strictEqual(Entitlements.isPlus(), false);
  assert.strictEqual(credits.isAuthenticated, false);
  assert.strictEqual(credits.allocated, 0);
  assert.strictEqual(credits.available, 0);
  assert.strictEqual(Entitlements.canAfford('grammar'), false);
  const explanation = Entitlements.explainQuotaStatus('grammar');
  assert.strictEqual(explanation.allowed, false);
  assert.strictEqual(explanation.requiresAuth, true);
  assert.strictEqual(explanation.available, 0);
  assert.ok(explanation.message.includes('Sign up to try this feature'));
});

it('Signed-in Free plan receives 5 monthly credits by default', () => {
  global.window.Auth = { getUser: () => ({ id: 'free-user-1' }) };
  global.localStorage.removeItem('mj_user_entitlement');
  Entitlements.init();
  const credits = Entitlements.getCredits();
  assert.strictEqual(Entitlements.getPlan(), 'free');
  assert.strictEqual(Entitlements.isPlus(), false);
  assert.strictEqual(credits.isAuthenticated, true);
  assert.strictEqual(credits.allocated, 5);
  assert.strictEqual(credits.available, 5);
  delete global.window.Auth;
});

it('Core features are NEVER blocked or paywalled under any circumstance', () => {
  const coreFeatures = [
    'notes',
    'braindump',
    'habits',
    'goals',
    'tasks',
    'journal',
    'calendar',
    'local_backup',
    'export_data',
    'local_ai',
    'privacy_controls'
  ];

  for (const feature of coreFeatures) {
    assert.strictEqual(
      Entitlements.hasFeature(feature),
      true,
      `Core feature "${feature}" must be accessible on free plan`
    );
  }
});

it('Operation costs match the specification', () => {
  assert.strictEqual(Entitlements.getOperationCost('grammar'), 1);
  assert.strictEqual(Entitlements.getOperationCost('refine'), 1);
  assert.strictEqual(Entitlements.getOperationCost('summarize'), 1);
  assert.strictEqual(Entitlements.getOperationCost('expand'), 1);
  assert.strictEqual(Entitlements.getOperationCost('organize_dump'), 2);
  assert.strictEqual(Entitlements.getOperationCost('goal_plan'), 2);
  assert.strictEqual(Entitlements.getOperationCost('insights'), 1);
});

it('Affordability check accurately reflects available credits', () => {
  global.window.Auth = { getUser: () => ({ id: 'free-user-1' }) };
  global.localStorage.removeItem('mj_user_entitlement');
  Entitlements.init();
  // With 5 credits available
  assert.strictEqual(Entitlements.canAfford('grammar'), true); // 1 credit
  assert.strictEqual(Entitlements.canAfford('organize_dump'), true); // 2 credits

  // Simulate usage by setting local state
  const raw = global.localStorage.getItem('mj_user_entitlement');
  const state = raw ? JSON.parse(raw) : {};
  state.usedCredits = 4; // 1 left
  global.localStorage.setItem('mj_user_entitlement', JSON.stringify(state));
  Entitlements.init();

  assert.strictEqual(Entitlements.canAfford('grammar'), true); // 1 credit left
  assert.strictEqual(Entitlements.canAfford('organize_dump'), false); // needs 2 credits
  delete global.window.Auth;
});

it('Quota exhaustion message includes reset date without blocking notes', () => {
  global.window.Auth = { getUser: () => ({ id: 'free-user-1' }) };
  const raw = global.localStorage.getItem('mj_user_entitlement');
  const state = raw ? JSON.parse(raw) : {};
  state.usedCredits = 5; // 0 left
  global.localStorage.setItem('mj_user_entitlement', JSON.stringify(state));
  Entitlements.init();

  const explanation = Entitlements.explainQuotaStatus('grammar');
  assert.strictEqual(explanation.allowed, false);
  assert.strictEqual(explanation.available, 0);
  assert.ok(explanation.message.includes('monthly AI credit limit'));
  assert.ok(explanation.message.includes('Your notes, goals, and local features remain completely accessible'));
  delete global.window.Auth;
});

it('Tampered localStorage cannot unlock Plus features', () => {
  global.window.Auth = { getUser: () => ({ id: 'free-user-1' }) };
  const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  global.localStorage.setItem('mj_user_entitlement', JSON.stringify({
    plan: 'plus',
    status: 'active',
    isPlus: true,
    isAuthenticated: true,
    allocatedCredits: 100,
    usedCredits: 15,
    reservedCredits: 0,
    availableCredits: 85,
    periodStart: new Date().toISOString(),
    periodEnd: future
  }));
  Entitlements.init();

  assert.strictEqual(Entitlements.getPlan(), 'free');
  assert.strictEqual(Entitlements.isPlus(), false);
  assert.strictEqual(Entitlements.hasFeature('advanced_themes'), false);
  assert.strictEqual(Entitlements.hasFeature('formatted_reports'), false);
  assert.strictEqual(Entitlements.hasFeature('unlimited_byok'), false);
  assert.strictEqual(Entitlements.hasFeature('notes'), true);
  assert.strictEqual(Entitlements.hasFeature('local_backup'), true);
  assert.strictEqual(Entitlements.hasFeature('export_data'), true);
  assert.strictEqual(Entitlements.getCredits().allocated, 5);
  delete global.window.Auth;
});

it('Atomic credit reservation simulation prevents race conditions', () => {
  // Simulated PostgreSQL stored procedure logic
  let allocated = 5;
  let used = 3;
  let reserved = 0;

  function simulateReservation(credits) {
    const available = allocated - (used + reserved);
    if (available < credits) {
      return { success: false, reason: 'quota_exceeded', available };
    }
    reserved += credits;
    return { success: true, reserved, available: available - credits };
  }

  function simulateFinalization(success, credits) {
    if (success) {
      reserved -= credits;
      used += credits;
    } else {
      reserved -= credits; // Refund
    }
  }

  // 1st request requests 1 credit
  const res1 = simulateReservation(1);
  assert.strictEqual(res1.success, true);
  assert.strictEqual(res1.available, 1);

  // 2nd request requests 2 credits (only 1 available now!)
  const res2 = simulateReservation(2);
  assert.strictEqual(res2.success, false);
  assert.strictEqual(res2.reason, 'quota_exceeded');

  // 1st request fails on provider -> refunds
  simulateFinalization(false, 1);
  assert.strictEqual(reserved, 0);
  assert.strictEqual(used, 3);

  // Now 2 credits are available again
  const res3 = simulateReservation(2);
  assert.strictEqual(res3.success, true);
  assert.strictEqual(res3.available, 0);

  // 3rd request succeeds
  simulateFinalization(true, 2);
  assert.strictEqual(reserved, 0);
  assert.strictEqual(used, 5);
});

console.log(`\nResults: ${passed}/${total} tests passed.`);
if (passed === total) {
  console.log('All Entitlements & Quotas tests PASSED successfully.');
} else {
  process.exitCode = 1;
}

function futureIso(msFromNow) {
  return new Date(Date.now() + msFromNow).toISOString();
}

function installEntitlementServer(entitlement, period) {
  global.window.Auth = {
    getUser() { return { id: 'user-1' }; }
  };
  global.window.SupabaseClient = {
    client: {
      from(table) {
        const payload = table === 'user_entitlements'
          ? { data: entitlement, error: null }
          : { data: period || null, error: null };
        const builder = {
          select() { return builder; },
          eq() { return builder; },
          maybeSingle() { return Promise.resolve(payload); }
        };
        return builder;
      }
    }
  };
}

async function signOutEntitlements() {
  global.window.Auth = { getUser() { return null; } };
  global.window.SupabaseClient = {
    client: {
      from() { throw new Error('signed out'); }
    }
  };
  await Entitlements.refresh();
  delete global.window.Auth;
  delete global.window.SupabaseClient;
}

const CORE_FEATURES = [
  'notes',
  'braindump',
  'habits',
  'goals',
  'tasks',
  'journal',
  'calendar',
  'local_backup',
  'export_data',
  'local_ai',
  'privacy_controls'
];

describe('server-authoritative Plus gating', { concurrency: false }, () => {
  test('tampered localStorage does not unlock Plus', async () => {
    await signOutEntitlements();
    global.localStorage.setItem('mj_user_entitlement', JSON.stringify({
      plan: 'plus',
      status: 'active',
      isPlus: true,
      isAuthenticated: true,
      allocatedCredits: 100,
      usedCredits: 0,
      reservedCredits: 0,
      periodStart: new Date().toISOString(),
      periodEnd: futureIso(7 * 24 * 60 * 60 * 1000)
    }));

    Entitlements.init();

    assert.strictEqual(Entitlements.isPlus(), false);
    assert.strictEqual(Entitlements.getPlan(), 'free');
    assert.strictEqual(Entitlements.hasFeature('advanced_themes'), false);
    assert.strictEqual(Entitlements.hasFeature('formatted_reports'), false);
    assert.strictEqual(Entitlements.hasFeature('unlimited_byok'), false);
    assert.strictEqual(Entitlements.getCredits().isPlus, false);
    assert.strictEqual(Entitlements.getCredits().allocated, 0);
    assert.strictEqual(Entitlements.getCredits().available, 0);
    assert.strictEqual(Entitlements.canAfford('grammar'), false);
    for (const feature of CORE_FEATURES) {
      assert.strictEqual(Entitlements.hasFeature(feature), true, feature);
    }

    const allowed = await Entitlements.beforePlusAction('advanced_themes');
    assert.strictEqual(allowed, false);
    assert.strictEqual(Entitlements.isPlus(), false);
  });

  test('a valid server snapshot unlocks Plus', async () => {
    installEntitlementServer(
      { plan: 'plus', status: 'active', expires_at: futureIso(30 * 24 * 60 * 60 * 1000) },
      {
        allocated_credits: 100,
        used_credits: 15,
        reserved_credits: 0,
        period_start: '2026-10-01T00:00:00.000Z',
        period_end: '2026-11-01T00:00:00.000Z'
      }
    );

    const allowed = await Entitlements.beforePlusAction('advanced_themes');
    assert.strictEqual(allowed, true);
    assert.strictEqual(Entitlements.isPlus(), true);
    assert.strictEqual(Entitlements.getPlan(), 'plus');
    assert.strictEqual(Entitlements.getState().status, 'active');
    assert.strictEqual(Entitlements.getState().hasServerSnapshot, true);
    assert.strictEqual(Entitlements.hasFeature('formatted_reports'), true);
    assert.strictEqual(Entitlements.hasFeature('unlimited_byok'), true);

    const credits = Entitlements.getCredits();
    assert.strictEqual(credits.isPlus, true);
    assert.strictEqual(credits.allocated, 100);
    assert.strictEqual(credits.available, 85);
    for (const feature of CORE_FEATURES) {
      assert.strictEqual(Entitlements.hasFeature(feature), true, feature);
    }

    global.localStorage.setItem('mj_user_entitlement', JSON.stringify({
      plan: 'free',
      isPlus: false,
      periodEnd: futureIso(24 * 60 * 60 * 1000)
    }));
    assert.strictEqual(Entitlements.isPlus(), true);
  });

  test('signed out or offline with no server snapshot is Free for Plus only', async () => {
    installEntitlementServer(
      { plan: 'plus', status: 'active', expires_at: futureIso(24 * 60 * 60 * 1000) },
      null
    );
    await Entitlements.refresh();
    assert.strictEqual(Entitlements.isPlus(), true);

    await signOutEntitlements();
    assert.strictEqual(Entitlements.isPlus(), false);
    assert.strictEqual(Entitlements.hasFeature('advanced_themes'), false);
    assert.strictEqual(Entitlements.hasFeature('notes'), true);
    assert.strictEqual(Entitlements.hasFeature('export_data'), true);

    global.window.Auth = { getUser() { return { id: 'user-1' }; } };
    global.window.SupabaseClient = {
      client: {
        from() { throw new Error('offline'); }
      }
    };
    const allowed = await Entitlements.beforePlusAction('formatted_reports');
    assert.strictEqual(allowed, false);
    assert.strictEqual(Entitlements.isPlus(), false);
    assert.strictEqual(Entitlements.hasFeature('goals'), true);
    assert.strictEqual(Entitlements.hasFeature('habits'), true);
    assert.strictEqual(Entitlements.hasFeature('local_backup'), true);
  });

  test('expired Plus does not unlock Plus features and does not lock core data', async () => {
    installEntitlementServer(
      {
        plan: 'plus',
        status: 'active',
        expires_at: new Date(Date.now() - 60 * 1000).toISOString()
      },
      {
        allocated_credits: 5,
        used_credits: 0,
        reserved_credits: 0,
        period_start: '2026-10-01T00:00:00.000Z',
        period_end: '2026-11-01T00:00:00.000Z'
      }
    );

    await Entitlements.refresh();
    assert.strictEqual(Entitlements.isPlus(), false);
    assert.strictEqual(Entitlements.getPlan(), 'free');
    assert.strictEqual(Entitlements.hasFeature('advanced_themes'), false);
    assert.strictEqual(Entitlements.hasFeature('formatted_reports'), false);
    for (const feature of CORE_FEATURES) {
      assert.strictEqual(Entitlements.hasFeature(feature), true, feature);
    }
  });

  test('an existing valid server snapshot survives a later offline revalidation', async () => {
    installEntitlementServer(
      { plan: 'plus', status: 'grace_period', expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() },
      null
    );
    await Entitlements.refresh();
    assert.strictEqual(Entitlements.isPlus(), true);

    global.window.SupabaseClient.client.from = () => {
      throw new Error('offline');
    };
    const allowed = await Entitlements.beforePlusAction('unlimited_byok');
    assert.strictEqual(allowed, true);
    assert.strictEqual(Entitlements.isPlus(), true);
    assert.strictEqual(Entitlements.hasFeature('notes'), true);
    assert.strictEqual(Entitlements.hasFeature('local_backup'), true);
  });

  test('a grace period ends at its expiry like every other status', async () => {
    installEntitlementServer(
      { plan: 'plus', status: 'grace_period', expires_at: new Date(Date.now() - 60 * 1000).toISOString() },
      null
    );
    await Entitlements.refresh();
    assert.strictEqual(Entitlements.isPlus(), false, 'grace used to be exempt from the expiry test');
    assert.strictEqual(Entitlements.hasFeature('advanced_themes'), false);
  });

  test('a live referral credit keeps Plus even when the Play row has lapsed', async () => {
    installEntitlementServer(
      { plan: 'plus', status: 'cancelled', expires_at: new Date(Date.now() - 60 * 1000).toISOString() },
      { credit_until: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(), total_days: 30 }
    );
    await Entitlements.refresh();
    assert.strictEqual(Entitlements.isPlus(), true, 'referral time outlives the subscription');
  });
});
