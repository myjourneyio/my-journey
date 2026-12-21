const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

describe('Modals focus trapping and Ask My Notes keyboard handling', () => {
  test('js/app.js traps Tab focus inside whichever modal is on top', () => {
    const appSource = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

    // Must not restrict Tab focus trap to specific modal IDs
    assert.doesNotMatch(
      appSource,
      /topModal\.id\s*!==\s*['"]modal-ai-writing-preview['"]\s*&&\s*topModal\.id\s*!==\s*['"]modal-settings-unsaved['"]/,
      'Tab focus trapping must not be restricted to AI preview and unsaved modals'
    );

    // Must identify the top modal via topActiveModal and get its focusable elements
    assert.match(appSource, /function\s+trapModalFocus/, 'Must declare trapModalFocus');
    assert.match(appSource, /topActiveModal\(\)/, 'Must call topActiveModal');
    assert.match(appSource, /getFocusableElements\(container\)/, 'Must query focusable elements inside the active overlay');
  });

  test('js/app.js trapModalFocus cycles Tab between first and last focusable elements', () => {
    const appSource = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');

    // Extract trapModalFocus function and run in sandbox
    const fnStart = appSource.indexOf('function trapModalFocus(e)');
    assert.ok(fnStart !== -1, 'trapModalFocus function must exist');
    const fnEnd = appSource.indexOf('function trapReviewFocus', fnStart);
    assert.ok(fnEnd > fnStart, 'trapReviewFocus must follow trapModalFocus');
    const fnCode = appSource.slice(fnStart, fnEnd);

    // Mock elements
    let focusedEl = null;
    const makeEl = (id, tabIndex = 0) => ({
      id,
      tabIndex,
      disabled: false,
      getAttribute: (attr) => (attr === 'aria-hidden' ? 'false' : null),
      hasAttribute: () => false,
      setAttribute: () => {},
      focus() { focusedEl = this; }
    });

    const elFirst = makeEl('first-btn');
    const elMiddle = makeEl('middle-input');
    const elLast = makeEl('last-btn');
    const mockModal = {
      id: 'modal-plugins',
      contains: (el) => [elFirst, elMiddle, elLast].includes(el),
      hasAttribute: () => false,
      setAttribute: () => {},
      focus() { focusedEl = this; }
    };

    const getFocusableElements = () => [elFirst, elMiddle, elLast];
    let topModal = mockModal;
    const topActiveModal = () => topModal;

    // Create execution scope
    const fn = new Function(
      'topActiveModal',
      'getFocusableElements',
      'document',
      `return ${fnCode}`
    )(topActiveModal, getFocusableElements, {
      get activeElement() { return focusedEl; }
    });

    // 1. Tab on last element wraps to first
    let defaultPrevented = false;
    focusedEl = elLast;
    fn({ key: 'Tab', shiftKey: false, preventDefault: () => { defaultPrevented = true; } });
    assert.equal(defaultPrevented, true, 'Tab on last element must prevent default');
    assert.equal(focusedEl, elFirst, 'Tab on last element must focus first element');

    // 2. Shift+Tab on first element wraps to last
    defaultPrevented = false;
    focusedEl = elFirst;
    fn({ key: 'Tab', shiftKey: true, preventDefault: () => { defaultPrevented = true; } });
    assert.equal(defaultPrevented, true, 'Shift+Tab on first element must prevent default');
    assert.equal(focusedEl, elLast, 'Shift+Tab on first element must focus last element');

    // 3. Tab when focus is outside the modal pulls focus to first
    defaultPrevented = false;
    focusedEl = makeEl('outside-el');
    fn({ key: 'Tab', shiftKey: false, preventDefault: () => { defaultPrevented = true; } });
    assert.equal(defaultPrevented, true);
    assert.equal(focusedEl, elFirst, 'Outside focus must be pulled to first modal element');

    // 4. Shift+Tab when focus is outside pulls focus to last
    defaultPrevented = false;
    focusedEl = makeEl('outside-el-2');
    fn({ key: 'Tab', shiftKey: true, preventDefault: () => { defaultPrevented = true; } });
    assert.equal(defaultPrevented, true);
    assert.equal(focusedEl, elLast, 'Outside focus on Shift+Tab must be pulled to last element');
  });

  test('Search traps Tab only when active and topmost, without overriding another modal', () => {
    const source = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
    const code = source.slice(source.indexOf('function trapModalFocus(e)'), source.indexOf('function trapReviewFocus'));
    let current;
    let open = true;
    let modal = null;
    const stop = (id) => ({ id, focus() { current = this; } });
    const group = (first, last) => ({ first, last, contains: (el) => el === first || el === last });
    const search = Object.assign(group(stop('input'), stop('last-search-control')), {
      classList: { contains: (name) => name === 'active' && open }
    });
    const layers = [{ id: 'search' }];
    const doc = {
      get activeElement() { return current; },
      getElementById: (id) => id === 'search-overlay' ? search : null
    };
    const trap = new Function('topActiveModal', 'getFocusableElements', 'document', 'layers', `return ${code}`)(
      () => modal, (el) => [el.first, el.last], doc, layers
    );
    const tab = (shiftKey, active) => {
      current = active;
      let prevented = false;
      trap({ shiftKey, preventDefault() { prevented = true; } });
      return [current, prevented];
    };
    assert.deepEqual(tab(false, search.last), [search.first, true]);
    assert.deepEqual(tab(true, search.first), [search.last, true]);
    open = false;
    assert.deepEqual(tab(false, search.last), [search.last, false]);
    open = true;
    layers.push({ id: 'other' });
    assert.deepEqual(tab(false, search.last), [search.last, false]);
    layers.pop();
    modal = group(stop('note-first'), stop('note-last'));
    assert.deepEqual(tab(false, modal.last), [modal.first, true]);
    assert.deepEqual(tab(true, search.first), [modal.last, true]);
  });

  test('Ask My Notes dialog in js/ai-notes.js closes on Escape and traps Tab focus', () => {
    const aiNotesSource = fs.readFileSync(path.join(root, 'js', 'ai-notes.js'), 'utf8');

    // Must handle Escape key
    assert.match(aiNotesSource, /e\.key\s*===\s*['"]Escape['"]/, 'ai-notes.js must handle Escape');
    assert.match(aiNotesSource, /closeDialog\(\)/, 'ai-notes.js must call closeDialog on Escape');

    // Must trap focus inside modal
    assert.match(aiNotesSource, /function\s+trapFocus/, 'ai-notes.js must define focus trap');
    assert.match(aiNotesSource, /trapFocus\(e\)/, 'ai-notes.js must invoke trapFocus on Tab key');

    // Must restore focus to fab on close
    assert.match(aiNotesSource, /fab\.focus\(\)/, 'ai-notes.js must restore focus to fab on close');
  });
});

describe('Google Play Billing Webhook real renewal expiry and fail-closed security', () => {
  test('play-billing-webhook refreshes state from Play v2 core without verifyWithGooglePlay or addMs', () => {
    const webhookSource = fs.readFileSync(
      path.join(root, 'supabase', 'functions', 'play-billing-webhook', 'index.ts'),
      'utf8'
    );
    const coreSource = fs.readFileSync(
      path.join(root, 'supabase', 'functions', '_shared', 'play-webhook-core.mjs'),
      'utf8'
    );

    assert.match(webhookSource, /resolveWebhookPlayEntitlement/, 'Must call resolveWebhookPlayEntitlement');
    assert.match(webhookSource, /applyPlayEntitlementUpdate/, 'Must apply Play entitlement update');
    assert.doesNotMatch(webhookSource, /verifyWithGooglePlay/, 'Webhook must not use v1 verifyWithGooglePlay');
    assert.doesNotMatch(coreSource, /:acknowledge/, 'Webhook helper must stay read-only and never call :acknowledge');
    assert.match(coreSource, /purchases\/subscriptionsv2\/tokens\//, 'Must query Play purchases.subscriptionsv2.get');
    assert.doesNotMatch(
      webhookSource,
      /expires_at\s*=\s*new Date\(Date\.now\(\)\s*\+\s*addMs\)\.toISOString\(\)/,
      'Must not compute renewal expiry as now plus addMs'
    );
  });

  test('play-billing-webhook does not log user content, user IDs, or tokens', () => {
    const webhookSource = fs.readFileSync(
      path.join(root, 'supabase', 'functions', 'play-billing-webhook', 'index.ts'),
      'utf8'
    );
    const coreSource = fs.readFileSync(
      path.join(root, 'supabase', 'functions', '_shared', 'play-webhook-core.mjs'),
      'utf8'
    );

    for (const src of [webhookSource, coreSource]) {
      assert.doesNotMatch(src, /console\.(?:log|warn|error|info)\(.*userId/, 'Must never log userId');
      assert.doesNotMatch(src, /console\.(?:log|warn|error|info)\(.*user_id/, 'Must never log user_id');
      assert.doesNotMatch(src, /console\.(?:log|warn|error|info)\(.*purchaseToken/, 'Must never log purchaseToken');
    }
  });

  test('verifyPlaySubscriptionRenewal fails closed with 503 when service account secret is missing', async () => {
    const { verifyPlaySubscriptionRenewal } = await import(
      '../supabase/functions/_shared/billing-security.mjs'
    );

    // Missing secret in production fails closed
    const resMissing = await verifyPlaySubscriptionRenewal({
      sandboxEnv: undefined,
      serviceAccountJson: undefined,
      purchaseToken: 'prod_token_abc',
      productId: 'plus_monthly',
    });

    assert.equal(resMissing.ok, false);
    assert.equal(resMissing.status, 503);
    assert.equal(resMissing.error, 'play_verification_unavailable');

    // Empty secret fails closed
    const resEmpty = await verifyPlaySubscriptionRenewal({
      sandboxEnv: 'false',
      serviceAccountJson: '   ',
      purchaseToken: 'prod_token_abc',
      productId: 'plus_annual',
    });

    assert.equal(resEmpty.ok, false);
    assert.equal(resEmpty.status, 503);
    assert.equal(resEmpty.error, 'play_verification_unavailable');
  });

  test('verifyPlaySubscriptionRenewal uses real Google Play expiryTimeMillis', async () => {
    const { verifyPlaySubscriptionRenewal } = await import(
      '../supabase/functions/_shared/billing-security.mjs'
    );

    const validSecret = JSON.stringify({
      client_email: 'service@example.iam.gserviceaccount.com',
      private_key: 'dummy',
    });

    const futureExpiry = Date.now() + 365 * 24 * 60 * 60 * 1000;
    const expectedExpiryMillis = String(futureExpiry);
    const expectedIso = new Date(futureExpiry).toISOString();
    let apiCalled = false;

    const res = await verifyPlaySubscriptionRenewal({
      sandboxEnv: 'false',
      serviceAccountJson: validSecret,
      purchaseToken: 'real_google_play_token',
      productId: 'plus_annual',
      packageName: 'com.myjourney.app',
      verifyWithGooglePlay: async (params) => {
        apiCalled = true;
        assert.equal(params.productId, 'plus_annual');
        assert.equal(params.purchaseToken, 'real_google_play_token');
        return {
          orderId: 'GPA.1111-2222-3333',
          startTimeMillis: '1763000000000',
          expiryTimeMillis: expectedExpiryMillis,
          autoRenewing: true,
          acknowledged: true,
        };
      },
    });

    assert.equal(apiCalled, true, 'Must call Google Play API to verify renewal');
    assert.equal(res.ok, true);
    assert.equal(res.expiryTimeMillis, expectedExpiryMillis);
    assert.equal(res.expiresAt, expectedIso);
  });

  test('verifyPlaySubscriptionRenewal rejects with 402 if Google Play rejects the token', async () => {
    const { verifyPlaySubscriptionRenewal } = await import(
      '../supabase/functions/_shared/billing-security.mjs'
    );

    const validSecret = JSON.stringify({
      client_email: 'service@example.iam.gserviceaccount.com',
      private_key: 'dummy',
    });

    const res = await verifyPlaySubscriptionRenewal({
      sandboxEnv: 'false',
      serviceAccountJson: validSecret,
      purchaseToken: 'bad_token',
      productId: 'plus_monthly',
      verifyWithGooglePlay: async () => {
        throw new Error('google_play_verification_failed');
      },
    });

    assert.equal(res.ok, false);
    assert.equal(res.status, 402);
    assert.equal(res.error, 'verification_failed');
  });

  test('verifyPlaySubscriptionRenewal allows sandbox only when sandboxEnv is true and token is test', async () => {
    const { verifyPlaySubscriptionRenewal } = await import(
      '../supabase/functions/_shared/billing-security.mjs'
    );

    let warned = false;
    const res = await verifyPlaySubscriptionRenewal({
      sandboxEnv: 'true',
      serviceAccountJson: null,
      purchaseToken: 'token_sandbox_test_123',
      productId: 'plus_monthly',
      onSandboxWarn: () => { warned = true; },
    });

    assert.equal(res.ok, true);
    assert.equal(warned, true);
    assert.ok(res.expiresAt);

    // SandboxEnv not exactly "true" fails closed
    const resInvalid = await verifyPlaySubscriptionRenewal({
      sandboxEnv: '1',
      serviceAccountJson: null,
      purchaseToken: 'token_sandbox_test_123',
    });
    assert.equal(resInvalid.ok, false);
    assert.equal(resInvalid.status, 503);
  });
});

describe('Service Worker precache assets and cache bump', () => {
  const EXPECTED_BANNERS = [
    './assets/banners/cozycats.jpg',
    './assets/banners/monomoon.jpg',
    './assets/banners/paperplanes.jpg',
    './assets/banners/sakura.jpg',
    './assets/banners/sunflower.jpg',
    './assets/banners/twilight.jpg',
  ];

  test('sw.js defines CACHE_NAME as my-journey-v596', () => {
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    assert.match(sw, /const\s+CACHE_NAME\s*=\s*['"]my-journey-v596['"]/, 'sw.js must define CACHE_NAME as my-journey-v596');
  });

  test('sw.js ASSETS includes js/supabase-client.js, manifest.json and all share card banner images', () => {
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

    assert.ok(sw.includes("'./manifest.json'"), 'sw.js must include manifest.json');
    assert.ok(sw.includes("'./js/supabase-client.js'"), 'sw.js must include js/supabase-client.js');

    for (const banner of EXPECTED_BANNERS) {
      assert.ok(sw.includes(`'${banner}'`), `sw.js ASSETS must include ${banner}`);
    }
  });

  test('all banner images, supabase client, and manifest exist on disk and are non-empty', () => {
    assert.ok(fs.existsSync(path.join(root, 'manifest.json')), 'manifest.json must exist');
    assert.ok(fs.statSync(path.join(root, 'manifest.json')).size > 0);

    assert.ok(fs.existsSync(path.join(root, 'js', 'supabase-client.js')), 'js/supabase-client.js must exist');
    assert.ok(fs.statSync(path.join(root, 'js', 'supabase-client.js')).size > 0);

    for (const banner of EXPECTED_BANNERS) {
      const relPath = banner.replace(/^\.\//, '');
      const fullPath = path.join(root, relPath);
      assert.ok(fs.existsSync(fullPath), `${relPath} must exist`);
      assert.ok(fs.statSync(fullPath).size > 0, `${relPath} must not be empty`);
    }
  });
});

describe('Zero emojis across all modified and new files', () => {
  const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  const filesToCheck = [
    'js/app.js',
    'js/ai-notes.js',
    'sw.js',
    'supabase/functions/play-billing-webhook/index.ts',
    'supabase/functions/_shared/play-webhook-core.mjs',
    'supabase/functions/_shared/billing-security.mjs',
    'tests/modals-renewal-precache.test.js',
  ];

  for (const rel of filesToCheck) {
    test(`zero emojis in ${rel}`, () => {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      assert.equal(emojiRegex.test(content), false, `${rel} must contain zero emojis`);
    });
  }
});
