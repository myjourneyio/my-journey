const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const KEYS = [
  'settings.account_delete_btn',
  'settings.account_delete_explanation',
  'settings.account_delete_confirm',
  'settings.account_delete_done',
  'settings.account_delete_failed',
  'settings.account_delete_reauth_prompt',
  'settings.account_delete_reauth_failed',
  'settings.account_delete_cleanup_failed',
  'settings.account_delete_confirm_title',
  'settings.account_delete_confirm_body',
  'settings.account_delete_password_label',
  'settings.account_delete_password_placeholder',
  'settings.account_delete_subscription_warning',
  'settings.account_delete_manage_subscription'
];

test('Settings offers a clearly labelled delete-account action with a confirmation', () => {
  const html = read('index.html');
  assert.ok(html.includes('id="btn-delete-account"'), 'index.html must render the delete-account button');
  assert.ok(html.includes('data-i18n="settings.account_delete_btn"'), 'the button label must be translatable');
  assert.ok(html.includes('data-i18n="settings.account_delete_explanation"'), 'the consequence must be spelled out beside the button');
  const settings = read('js/settings/account.js');
  assert.match(settings, /getElementById\('btn-delete-account'\)/, 'the handler must bind the delete-account button');
  assert.match(settings, /window\.confirm\(/, 'deleting an account must ask for confirmation first');
  assert.match(settings, /Auth\.deleteAccount/, 'the handler must call Auth.deleteAccount');
});

test('the client deletes the login account through the delete-account function and clears the device', () => {
  const auth = read('js/auth.js');
  assert.match(auth, /const ACCOUNT_DELETE_URL = 'https:\/\/[^']+\/functions\/v1\/delete-account';/, 'the function URL must be the delete-account edge function');
  assert.match(auth, /async function deleteAccount\(\)/, 'Auth must expose deleteAccount');
  assert.match(auth, /deleteAccount,/, 'deleteAccount must be exported from the module');
  assert.match(auth, /function clearLocalWorkspace\(\)/, 'device data must be cleared after deletion');
  assert.match(auth, /await clearLocalWorkspace\(\)/, 'deleteAccount must call clearLocalWorkspace');
  assert.ok(auth.includes("'mj_braindump'"), 'the local clear must cover the notes store');
});

test('the edge function identifies the caller and deletes their rows and login account', () => {
  const fn = read('supabase/functions/delete-account/index.ts');
  assert.match(fn, /caller\.auth\.getUser\(token\)/, 'the caller must be identified from their own token');
  assert.match(fn, /admin\.auth\.admin\.deleteUser\(uid\)/, 'the login account itself must be deleted');
  assert.match(fn, /\.delete\(\)\.eq\("user_id", uid\)/, 'account-linked rows must be deleted by user id');
  assert.ok(!/console\.(log|error)\([^)]*content/i.test(fn), 'the function must never log content');
});

test('a public deletion page exists and is linked from both privacy pages', () => {
  const page = read('delete-account.html');
  assert.ok(page.includes('Delete account'), 'the page must name the in-app route');
  assert.ok(page.includes('mailto:'), 'the page must offer an email route');
  assert.ok(page.includes('Google Play'), 'the page must warn that an active subscription is not cancelled');
  assert.ok(page.includes('dir="rtl"'), 'the page must carry the Arabic section');
  assert.ok(read('privacy.html').includes('delete-account.html'), 'the English privacy page must link the deletion page');
  assert.ok(read('privacy-ar.html').includes('delete-account.html'), 'the Arabic privacy page must link the deletion page');
});

test('every new deletion string exists in English, Arabic and both embedded dictionaries', () => {
  const en = JSON.parse(read('locales/en.json'));
  const ar = JSON.parse(read('locales/ar.json'));
  const I18n = require(path.join(ROOT, 'js', 'i18n.js'));
  for (const key of KEYS) {
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), 'missing in en.json: ' + key);
    assert.ok(Object.prototype.hasOwnProperty.call(ar, key), 'missing in ar.json: ' + key);
    assert.ok(Object.prototype.hasOwnProperty.call(I18n.locales.en, key), 'missing in the embedded EN table: ' + key);
    assert.ok(Object.prototype.hasOwnProperty.call(I18n.locales.ar, key), 'missing in the embedded AR table: ' + key);
    assert.match(ar[key], /[\u0600-\u06FF]/, 'Arabic value must be Arabic: ' + key);
  }
});

test('deletion is authorised by the password, checked on both sides', () => {
  const fn = read('supabase/functions/delete-account/index.ts');
  assert.match(fn, /signInWithPassword\(\{ email, password \}\)/, 'the function must check the password itself');
  assert.match(fn, /password_required/, 'a call without a password must be refused');
  assert.match(fn, /invalid_password/, 'a wrong password must be refused');
  assert.ok(!/MAX_TOKEN_AGE_SECONDS/.test(fn), 'token age must no longer be the authorisation');
  assert.ok(!/console\.(log|error)\([^)]*password/i.test(fn), 'the password must never be logged');
  const auth = read('js/auth.js');
  assert.match(auth, /function askDeletionPassword\(\)/, 'the client must ask for the password in its own dialog');
  assert.match(auth, /type="password"|account-delete-password/, 'the password field must be masked');
  assert.ok(!/window\.prompt/.test(auth), 'a plain prompt must not collect the password');
  assert.match(auth, /body: JSON\.stringify\(\{ password: freshAuth\.password \}\)/, 'the password must be sent to the function');
});

test('the password dialog is a masked field, not a browser prompt', () => {
  const html = read('index.html');
  assert.match(html, /id="modal-account-delete-confirm"/, 'a confirmation dialog must exist');
  assert.match(html, /<input type="password" id="account-delete-password"/, 'the field must be a password input');
  assert.match(html, /id="btn-account-delete-cancel"/, 'the dialog must be cancellable');
});

test('a failed login-account deletion is reported, never reported as success', () => {
  const fn = read('supabase/functions/delete-account/index.ts');
  assert.match(fn, /data_delete_failed/, 'a failed row purge must be its own error');
  const guard = fn.indexOf('if (failed.length > 0)');
  const authDelete = fn.indexOf('auth.admin.deleteUser');
  assert.ok(guard > 0 && guard < authDelete, 'the purge must be checked before the login account is deleted');
});

test('AI output can be reported from the preview, in both languages', () => {
  const html = read('index.html');
  assert.ok(html.includes('id="btn-ai-report"'), 'the AI preview must offer a report control');
  const ai = read('js/ai-assistant.js');
  assert.match(ai, /getElementById\('btn-ai-report'\)/, 'the report control must be wired up');
  assert.match(ai, /mj_ai_reports/, 'a report must be recorded on the device');
  assert.match(ai, /mailto:sharafhazem123@gmail\.com/, 'a report must be able to reach the developer');
  const en = JSON.parse(read('locales/en.json'));
  const ar = JSON.parse(read('locales/ar.json'));
  for (const key of ['ai.report_response', 'ai.report_saved', 'ai.report_failed']) {
    assert.ok(en[key], 'missing in en.json: ' + key);
    assert.ok(ar[key], 'missing in ar.json: ' + key);
  }
});

test('a failed device cleanup is reported as such, not as a clean delete', () => {
  const auth = read('js/auth.js');
  assert.match(auth, /const cleaned = await clearLocalWorkspace\(\);/, 'the wipe result must be captured');
  assert.match(auth, /cleaned === false/, 'a failed wipe must take its own path');
  assert.match(auth, /settings\.account_delete_cleanup_failed/, 'and must tell the user plainly');
  assert.ok(!/const token = freshToken;\s*if \(!token\)/.test(auth), 'the unreachable token check must be gone');
});

test('the delete dialog and the web page say the Play subscription is separate', () => {
  const html = read('index.html');
  const page = read('delete-account.html');
  const i18n = read('js/i18n.js');

  assert.ok(
    html.includes('data-i18n="settings.account_delete_subscription_warning"'),
    'the delete dialog must warn that deleting the account does not cancel the Play subscription'
  );
  assert.match(
    i18n,
    /"settings\.account_delete_subscription_warning": "Deleting your account does not cancel your Google Play subscription/,
    'the English warning must be present'
  );
  assert.match(
    i18n,
    /"settings\.account_delete_subscription_warning": "حذف حسابك لا يلغي اشتراكك في Google Play/,
    'the Arabic warning must be present'
  );
  assert.ok(
    html.includes('https://play.google.com/store/account/subscriptions'),
    'the dialog must link to Play subscription management'
  );
  assert.ok(
    page.includes('https://play.google.com/store/account/subscriptions'),
    'the public deletion page must link to Play subscription management'
  );
  assert.match(page, /does not cancel your Google Play subscription/, 'the English page must say it');
  assert.match(page, /لا يلغي اشتراكك في Google Play/, 'the Arabic page must say it');
});

test('the delete-account function never returns raw database error text', () => {
  const fn = read('supabase/functions/delete-account/index.ts');
  assert.ok(
    !/return json\(\{[^}]*failed\s*\}/.test(fn),
    'the failure response must not echo the raw failed[] messages'
  );
  assert.match(fn, /failedTables:/, 'table names are enough for support');
  assert.match(fn, /dataRemoved: true/, 'a failed login delete must say the data is already gone');
  assert.match(fn, /dataRemoved: false/, 'a failed data purge must say nothing was removed');
});
