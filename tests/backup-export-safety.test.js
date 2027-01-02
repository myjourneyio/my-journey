const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const backup = fs.readFileSync(path.join(ROOT, 'js', 'backup.js'), 'utf8');

test('an unreadable workspace fails the backup instead of exporting empty collections', () => {
  assert.match(backup, /if \(!window\.MJStorage \|\| typeof window\.MJStorage\.getData !== 'function'\)/, 'a missing storage layer must stop the export');
  assert.match(backup, /if \(!Array\.isArray\(value\)\)/, 'a non-array read must stop the export');
  assert.match(backup, /backup\.storage_unavailable/, 'the user must be told why');
  const getBackupData = backup.slice(backup.indexOf('function getBackupData'), backup.indexOf('function exportJSON'));
  assert.ok(!/getData\(key\)\) \|\| \[\]/.test(getBackupData), 'the silent empty-array fallback must be gone');
});

test('the JSON export reports a failed backup instead of downloading one', () => {
  const exportJson = backup.slice(backup.indexOf('function exportJSON'), backup.indexOf('async function exportEncrypted'));
  assert.match(exportJson, /try \{[\s\S]*getBackupData\(\)[\s\S]*\} catch/, 'the export must catch the failure');
  assert.match(exportJson, /return false;/, 'and must not report success');
});

test('a new encrypted backup needs a longer password, old files still open', () => {
  assert.match(backup, /password\.length < 8/, 'new backups must require 8 characters');
  const decrypt = backup.slice(backup.indexOf('async function decryptBackup'));
  assert.ok(!/password\.length < 8/.test(decrypt.slice(0, 900)), 'decryption must not reject a shorter legacy password');
  assert.ok(!/password\.length < 6/.test(decrypt.slice(0, 900)), 'and must not impose the old floor either');
});

test('a restore with no safety copy is refused instead of destroying the only copy', () => {
  assert.match(backup, /const snapshotOk = createSafetySnapshot\(!!committed\);/, 'the snapshot result must be checked');
  assert.match(backup, /if \(!snapshotOk && mode === 'overwrite'\)/, 'only an overwrite is blocked, a merge still works');
  assert.match(backup, /backup\.snapshot_failed/, 'the user must be told why nothing happened');
  const snapshot = backup.slice(backup.indexOf('function createSafetySnapshot'), backup.indexOf('function getSafetySnapshot'));
  assert.ok(!/getData\(key\)\) \|\| \[\]/.test(snapshot), 'a snapshot must never record empty collections for an unreadable store');
  assert.match(snapshot, /if \(!Array\.isArray\(value\)\) return false;/, 'an unreadable collection must fail the snapshot');
});

test('a refused restore never reports success', () => {
  assert.match(backup, /if \(res === false\) \{/, 'the caller must check the refusal');
  const idx = backup.indexOf('if (res === false) {');
  const toast = backup.indexOf('backup.restored_success', idx);
  assert.ok(toast > idx, 'the success toast must sit after the refusal check');
});

test('a settings value cannot carry a credential into a backup', () => {
  assert.match(backup, /const SECRET_FIELD = \/\(api_\?key/, 'secret-looking field names must be recognised');
  assert.match(backup, /function stripSecretsDeep\(value\)/, 'the filter must be recursive');
  assert.match(backup, /collected\[sKey\] = stripSecretsFromSetting\(val\);/, 'every exported setting must pass through it');
});

test('settings are prepared before any of them is written', () => {
  const apply = backup.slice(backup.indexOf('function applyAllowedSettings'), backup.indexOf('// ----------------------------------------------------\n  // Utility Helpers'));
  assert.match(apply, /const prepared = \{\};/, 'values must be prepared first');
  const preparedIdx = apply.indexOf('const prepared');
  const writeIdx = apply.indexOf('localStorage.setItem(sKey, prepared[sKey])');
  assert.ok(preparedIdx > 0 && writeIdx > preparedIdx, 'no write may happen before preparation');
  assert.match(apply, /catch \(err\) \{\s*\/\/ A quota failure skips this key only/, 'a failed write must not abort the rest');
});
