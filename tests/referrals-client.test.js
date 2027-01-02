/**
 * Test Suite: Client-Side Referrals UI & Lifecycle
 * Validates:
 * 1. Referral code validation (alphanumeric, sensible length 4..16).
 * 2. Pending code storage, retrieval, and clearing in localStorage.
 * 3. URL capture of ?ref=CODE, address bar parameter stripping, and offline safety.
 * 4. Claim on sign-in:
 *    - Success: clears pending code and displays friendly message.
 *    - Final rejections (self-referral, unknown code, account too old, already claimed):
 *      clears pending code and displays friendly message.
 *    - Network error or 503: retains pending code for retry on next sign-in.
 * 5. Reward check:
 *    - Calls check action when signed in.
 *    - Refreshes Entitlements only when credit was granted.
 * 6. Invite link generation, Copy, and navigator.share fallback.
 * 7. Privacy and Zero Emojis guarantees.
 */

const { describe, test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// Setup mock browser environment for Node test runner
function setupMockBrowser() {
  const store = {};
  const toasts = [];
  let currentUrl = 'https://app.mjourny.com/';
  let clipboardText = '';
  let shareCalled = null;

  global.localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; }
  };

  global.window = {
    localStorage: global.localStorage,
    location: {
      origin: 'https://app.mjourny.com',
      pathname: '/',
      search: '',
      hash: '',
      get href() {
        return `${this.origin}${this.pathname}${this.search}${this.hash}`;
      },
      set href(val) {
        const u = new URL(val);
        this.origin = u.origin;
        this.pathname = u.pathname;
        this.search = u.search;
        this.hash = u.hash;
      }
    },
    history: {
      replaceState: (_state, _title, newUrl) => {
        if (newUrl.startsWith('http')) {
          global.window.location.href = newUrl;
        } else {
          const parts = newUrl.split('?');
          global.window.location.pathname = parts[0];
          global.window.location.search = parts[1] ? `?${parts[1]}` : '';
        }
      }
    },
    navigator: {
      clipboard: {
        writeText: async (text) => {
          clipboardText = text;
        }
      },
      share: async (payload) => {
        shareCalled = payload;
      }
    },
    document: {
      title: 'My Journey',
      getElementById: (id) => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      createElement: () => ({ style: {}, select() {}, focus() {} }),
      body: { appendChild() {}, removeChild() {} }
    },
    App: {
      showToast: (msg, type) => {
        toasts.push({ msg, type });
      }
    },
    I18n: {
      t: (key) => key
    },
    Auth: {
      getUser: () => ({ id: 'usr_test_123' })
    },
    Entitlements: {
      refreshed: false,
      refresh: async function() {
        this.refreshed = true;
      }
    },
    Settings: {
      updated: false,
      updatePlanDisplay: function() {
        this.updated = true;
      }
    },
    SupabaseClient: {
      client: {
        auth: {
          getSession: async () => ({ data: { session: { access_token: 'mock_jwt_token' } } })
        }
      }
    },
    addEventListener: () => {},
    dispatchEvent: () => {}
  };

  global.document = global.window.document;
  global.navigator = global.window.navigator;

  return { store, toasts, getClipboard: () => clipboardText, getShare: () => shareCalled };
}

describe('Referrals Client Module Test Suite', () => {
  let mockEnv;
  let Referrals;

  beforeEach(() => {
    mockEnv = setupMockBrowser();
    // Load or reload module
    delete require.cache[require.resolve('../js/referrals.js')];
    Referrals = require('../js/referrals.js');
    Referrals.resetState();
  });

  // ---- 1. Code Validation ----
  test('isValidReferralCode validates alphanumeric strings between 4 and 16 characters', () => {
    // Valid codes
    assert.strictEqual(Referrals.isValidReferralCode('JOURNEY1'), true);
    assert.strictEqual(Referrals.isValidReferralCode('ABCD'), true); // min 4
    assert.strictEqual(Referrals.isValidReferralCode('1234567890123456'), true); // max 16
    assert.strictEqual(Referrals.isValidReferralCode('lower123'), true);
    assert.strictEqual(Referrals.isValidReferralCode('  MIXED99  '), true); // trimmed

    // Invalid codes
    assert.strictEqual(Referrals.isValidReferralCode(''), false);
    assert.strictEqual(Referrals.isValidReferralCode('ABC'), false); // too short (< 4)
    assert.strictEqual(Referrals.isValidReferralCode('12345678901234567'), false); // too long (> 16)
    assert.strictEqual(Referrals.isValidReferralCode('CODE-123'), false); // special char -
    assert.strictEqual(Referrals.isValidReferralCode('CODE_123'), false); // special char _
    assert.strictEqual(Referrals.isValidReferralCode('CODE!123'), false); // punctuation
    assert.strictEqual(Referrals.isValidReferralCode('CODE 123'), false); // space inside
    assert.strictEqual(Referrals.isValidReferralCode(null), false);
    assert.strictEqual(Referrals.isValidReferralCode(undefined), false);
    assert.strictEqual(Referrals.isValidReferralCode(12345678), false);
  });

  // ---- 2. Pending Code Storage and Clearing ----
  test('pending referral code storage, retrieval, and clearing in localStorage', () => {
    assert.strictEqual(Referrals.getPendingCode(), null);

    // Set valid code
    Referrals.setPendingCode('friend01');
    assert.strictEqual(Referrals.getPendingCode(), 'FRIEND01', 'Must store normalized uppercase code');

    // Overwrite with another code
    Referrals.setPendingCode('NEWCODE9');
    assert.strictEqual(Referrals.getPendingCode(), 'NEWCODE9');

    // Clear code
    Referrals.clearPendingCode();
    assert.strictEqual(Referrals.getPendingCode(), null);

    // Setting empty string clears it
    Referrals.setPendingCode('TEMPCODE');
    Referrals.setPendingCode('');
    assert.strictEqual(Referrals.getPendingCode(), null);
  });

  // ---- 3. URL Invite Link Capture & Sanitization ----
  test('captureInviteCodeFromUrl extracts code, saves pending, and strips parameter from address bar', () => {
    global.window.location.search = '?ref=BONUS123';
    global.window.location.pathname = '/';

    const captured = Referrals.captureInviteCodeFromUrl();
    assert.strictEqual(captured, 'BONUS123');
    assert.strictEqual(Referrals.getPendingCode(), 'BONUS123');
    assert.strictEqual(global.window.location.search, '', 'Must strip ?ref= parameter from URL');
  });

  test('captureInviteCodeFromUrl preserves other query parameters', () => {
    global.window.location.search = '?utm_source=twitter&ref=SHARE999&tab=plan';

    const captured = Referrals.captureInviteCodeFromUrl();
    assert.strictEqual(captured, 'SHARE999');
    assert.strictEqual(Referrals.getPendingCode(), 'SHARE999');
    assert.strictEqual(global.window.location.search, '?utm_source=twitter&tab=plan');
  });

  test('captureInviteCodeFromUrl ignores invalid ref parameter', () => {
    global.window.location.search = '?ref=BAD-CODE!';

    const captured = Referrals.captureInviteCodeFromUrl();
    assert.strictEqual(captured, null);
    assert.strictEqual(Referrals.getPendingCode(), null);
  });

  // ---- 4. Invite Link Generation ----
  test('getInviteLink produces clean production URL with ?ref=CODE', () => {
    const link = Referrals.getInviteLink('MYCODE99', 'https://app.mjourny.com/');
    assert.strictEqual(link, 'https://app.mjourny.com/?ref=MYCODE99');
  });

  // ---- 5. Claim on Sign-In Rules ----
  test('claimPendingCode does nothing when no pending code exists', async () => {
    let fetchCalled = false;
    const mockFetch = async () => { fetchCalled = true; };

    const result = await Referrals.claimPendingCode('mock_token', mockFetch);
    assert.strictEqual(result.handled, false);
    assert.strictEqual(result.reason, 'no_pending_code');
    assert.strictEqual(fetchCalled, false);
  });

  test('claimPendingCode clears code and shows toast on HTTP 200 success', async () => {
    Referrals.setPendingCode('VALID123');

    const mockFetch = async (url, options) => {
      const body = JSON.parse(options.body);
      assert.strictEqual(body.action, 'claim');
      assert.strictEqual(body.code, 'VALID123');
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, status: 'pending', referral_id: 'ref_001' })
      };
    };

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, true);
    assert.strictEqual(res.success, true);
    assert.strictEqual(Referrals.getPendingCode(), null, 'Pending code must be cleared on success');
    assert.ok(mockEnv.toasts.some((t) => t.type === 'success'));
  });

  test('claimPendingCode clears code on final rejection: self-referral (400)', async () => {
    Referrals.setPendingCode('MYSELF01');

    const mockFetch = async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: 'self_referral', message: 'Cannot claim own code' })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, true);
    assert.strictEqual(res.cleared, true);
    assert.strictEqual(res.error, 'self_referral');
    assert.strictEqual(Referrals.getPendingCode(), null, 'Must clear code on self-referral');
    assert.ok(mockEnv.toasts.length > 0);
  });

  test('claimPendingCode clears code on final rejection: unknown_code (404)', async () => {
    Referrals.setPendingCode('UNKNOWN9');

    const mockFetch = async () => ({
      ok: false,
      status: 404,
      json: async () => ({ error: 'unknown_code', message: 'Code not found' })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, true);
    assert.strictEqual(res.cleared, true);
    assert.strictEqual(res.error, 'unknown_code');
    assert.strictEqual(Referrals.getPendingCode(), null, 'Must clear code on unknown code rejection');
  });

  test('claimPendingCode clears code on final rejection: account_too_old (400)', async () => {
    Referrals.setPendingCode('VALID999');

    const mockFetch = async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: 'account_too_old', message: 'Account older than 7 days' })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, true);
    assert.strictEqual(res.cleared, true);
    assert.strictEqual(res.error, 'account_too_old');
    assert.strictEqual(Referrals.getPendingCode(), null, 'Must clear code when account is too old');
  });

  test('claimPendingCode clears code on final rejection: already_claimed (400)', async () => {
    Referrals.setPendingCode('CODE9999');

    const mockFetch = async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: 'already_claimed', message: 'Already claimed' })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, true);
    assert.strictEqual(res.cleared, true);
    assert.strictEqual(res.error, 'already_claimed');
    assert.strictEqual(Referrals.getPendingCode(), null, 'Must clear code when already claimed');
  });

  test('claimPendingCode KEEPS code for retry on network failure', async () => {
    Referrals.setPendingCode('RETRY001');

    const mockFetch = async () => {
      throw new TypeError('Failed to fetch');
    };

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, false);
    assert.strictEqual(res.retry, true);
    assert.strictEqual(res.reason, 'network_error');
    assert.strictEqual(Referrals.getPendingCode(), 'RETRY001', 'Must KEEP pending code on network failure');
  });

  test('claimPendingCode KEEPS code for retry on HTTP 503 service unavailable', async () => {
    Referrals.setPendingCode('RETRY503');

    const mockFetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'service_unavailable', message: 'Rate limit service unavailable' })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, false);
    assert.strictEqual(res.retry, true);
    assert.strictEqual(res.status, 503);
    assert.strictEqual(Referrals.getPendingCode(), 'RETRY503', 'Must KEEP pending code on 503');
  });

  test('claimPendingCode KEEPS code for retry on HTTP 401 unauthorized and does not show toast', async () => {
    Referrals.setPendingCode('RETRY401');

    const mockFetch = async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'unauthorized', message: 'Invalid or expired token' })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, false);
    assert.strictEqual(res.retry, true);
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.error, 'unauthorized');
    assert.strictEqual(Referrals.getPendingCode(), 'RETRY401', 'Must KEEP pending code on HTTP 401');
    assert.strictEqual(mockEnv.toasts.length, 0, 'Must NOT show final-rejection toast on HTTP 401');
  });

  test('claimPendingCode KEEPS code for retry on HTTP 429 rate_limited', async () => {
    Referrals.setPendingCode('RETRY429');

    const mockFetch = async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: 'rate_limited', message: 'Too many claim attempts', retry_after: 60 })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, false);
    assert.strictEqual(res.retry, true);
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.error, 'rate_limited');
    assert.strictEqual(Referrals.getPendingCode(), 'RETRY429', 'Must KEEP pending code on HTTP 429');
    assert.strictEqual(mockEnv.toasts.length, 0, 'Must NOT show final-rejection toast on HTTP 429');
  });

  test('claimPendingCode clears code on final rejection: invalid_code (400)', async () => {
    Referrals.setPendingCode('INVALID0');

    const mockFetch = async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: 'invalid_code', message: 'Invalid referral code format' })
    });

    const res = await Referrals.claimPendingCode('token_abc', mockFetch);
    assert.strictEqual(res.handled, true);
    assert.strictEqual(res.cleared, true);
    assert.strictEqual(res.error, 'invalid_code');
    assert.strictEqual(Referrals.getPendingCode(), null, 'Must clear code on invalid_code rejection');
  });

  // ---- 6. Reward Check & Entitlements Refresh ----
  test('checkRewards calls check and refreshes Entitlements only when credit was granted', async () => {
    // 1. With no rewards
    let checkCalled = false;
    let mockFetch = async (url, options) => {
      checkCalled = true;
      const body = JSON.parse(options.body);
      assert.strictEqual(body.action, 'check');
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, checked: 1, rewarded: [] })
      };
    };

    global.window.Entitlements.refreshed = false;
    let res = await Referrals.checkRewards('mock_token', mockFetch);
    assert.strictEqual(res.checked, true);
    assert.strictEqual(res.creditGranted, false);
    assert.strictEqual(global.window.Entitlements.refreshed, false, 'Must not refresh when no rewards granted');

    // 2. With rewards granted
    mockFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        checked: 1,
        rewarded: [{ referral_id: 'ref_123', referrer_credit: { granted: true } }]
      })
    });

    res = await Referrals.checkRewards('mock_token', mockFetch);
    assert.strictEqual(res.checked, true);
    assert.strictEqual(res.creditGranted, true);
    assert.strictEqual(global.window.Entitlements.refreshed, true, 'Must refresh entitlements when rewards granted');
    assert.strictEqual(global.window.Settings.updated, true, 'Must update plan display when rewards granted');
  });

  // ---- 7. Share and Copy Functionality ----
  test('shareInviteLink uses navigator.share and falls back to clipboard copy', async () => {
    Referrals.setUserReferralCode('SHARECODE');

    // 1. When navigator.share succeeds
    await Referrals.shareInviteLink();
    const shareData = mockEnv.getShare();
    assert.ok(shareData);
    assert.ok(shareData.url.includes('ref=SHARECODE'));

    // 2. When navigator.share is unavailable, falls back to clipboard
    delete global.window.navigator.share;
    await Referrals.shareInviteLink();
    assert.ok(mockEnv.getClipboard().includes('ref=SHARECODE'));
  });

  test('a refused fallback copy says so instead of claiming the link is ready', async () => {
    Referrals.setUserReferralCode('COPYFAIL');
    const clipboard = global.window.navigator.clipboard;
    delete global.window.navigator.clipboard;
    global.window.document.execCommand = () => false;
    mockEnv.toasts.length = 0;
    try {
      await Referrals.copyInviteLink();
    } finally {
      global.window.navigator.clipboard = clipboard;
      delete global.window.document.execCommand;
    }
    const messages = mockEnv.toasts.map((toast) => toast.msg);
    assert.ok(messages.includes('settings.invite_copy_failed_toast'), 'a refused copy must be reported');
    assert.ok(!messages.includes('settings.invite_copied_toast'), 'a refused copy must not claim success');
    assert.equal(mockEnv.toasts.find((toast) => toast.msg === 'settings.invite_copy_failed_toast').type, 'error');
  });

  test('a fallback copy the browser accepted still confirms success', async () => {
    Referrals.setUserReferralCode('COPYOK');
    const clipboard = global.window.navigator.clipboard;
    delete global.window.navigator.clipboard;
    global.window.document.execCommand = () => true;
    mockEnv.toasts.length = 0;
    try {
      await Referrals.copyInviteLink();
    } finally {
      global.window.navigator.clipboard = clipboard;
      delete global.window.document.execCommand;
    }
    const messages = mockEnv.toasts.map((toast) => toast.msg);
    assert.ok(messages.includes('settings.invite_copied_toast'));
    assert.ok(!messages.includes('settings.invite_copy_failed_toast'));
  });

  // ---- 8. Privacy & Zero Emojis Audits ----
  test('Referrals module contains zero emojis and never logs user data or codes', () => {
    const filePath = path.join(root, 'js', 'referrals.js');
    const content = fs.readFileSync(filePath, 'utf8');

    // Strict emoji check
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
    assert.ok(!emojiRegex.test(content), 'js/referrals.js must contain zero emojis');

    // Never console.log code, userId, token, or request body
    assert.ok(!/console\.log\([^)]*\bcode\b[^)]*\)/i.test(content), 'Must not log code');
    assert.ok(!/console\.log\([^)]*\btoken\b[^)]*\)/i.test(content), 'Must not log token');
    assert.ok(!/console\.log\([^)]*\buser\b[^)]*\)/i.test(content), 'Must not log user');
  });
});
