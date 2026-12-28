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
  'settings.account_delete_failed'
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
  assert.match(auth, /clearLocalWorkspace\(\);/, 'deleteAccount must call clearLocalWorkspace');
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
