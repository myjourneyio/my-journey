/**
 * An activation must not claim a credit allocation it never created.
 *
 * Source guard: the verify-play-purchase function runs on Deno and has no
 * behavioural harness here, so this checks the wiring rather than the runtime
 * behaviour. The referral grant's own behaviour is covered in tests/referrals.test.js.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = fs.readFileSync(
  path.join(__dirname, '..', 'supabase', 'functions', 'verify-play-purchase', 'index.ts'),
  'utf8'
);

test('verify-play-purchase reads the usage-period result before reporting credits', () => {
  assert.match(SOURCE, /const quotaResult = await supabaseAdmin\.rpc\("get_or_create_current_period"/,
    'the RPC result must be kept so its error can be read');
  assert.match(SOURCE, /const quotaConfirmed = !\(quotaResult && quotaResult\.error\)/);
  assert.match(SOURCE, /allocatedCredits: quotaConfirmed \? 100 : null/,
    'an unconfirmed period must not report 100 allocated credits');
  assert.doesNotMatch(SOURCE, /allocatedCredits: 100,/,
    'the old unconditional allocation must be gone');
});
