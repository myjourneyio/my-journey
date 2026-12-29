const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const backup = fs.readFileSync(path.join(ROOT, 'js', 'backup.js'), 'utf8');
const storage = fs.readFileSync(path.join(ROOT, 'js', 'storage.js'), 'utf8');

test('AI settings travel in the encrypted backup only, never in the plaintext JSON', () => {
  assert.match(backup, /PRIVATE_SETTINGS_KEYS = Object\.freeze\(\['mj_ai_settings'\]\)/, 'AI settings are the private-but-not-secret set');
  assert.match(backup, /const privateSettings = collectPrivateSettings\(\);/, 'the encrypted export must collect them');
  assert.match(backup, /backupObj\.privateSettings = privateSettings;/, 'they must be carried in the encrypted payload');
  // getBackupData is what exportJSON writes; it must not learn about them.
  const getBackupData = backup.slice(backup.indexOf('function getBackupData'), backup.indexOf('function exportJSON'));
  assert.ok(!getBackupData.includes('privateSettings'), 'the plaintext JSON must not carry private settings');
  assert.ok(!getBackupData.includes('mj_ai_settings'), 'the plaintext JSON must not carry AI settings');
});

test('no secret ever enters a backup, encrypted or not', () => {
  assert.match(backup, /const SECRET_FIELD = \/\(api_\?key/, 'secret-looking fields must be filtered');
  assert.match(backup, /function stripSecrets\(value\)/, 'filtering must be recursive');
  assert.match(backup, /const cleaned = stripSecrets\(JSON\.parse\(raw\)\)/, 'AI settings must be stripped on the way out');
  assert.match(backup, /const cleaned = stripSecrets\(value\)/, 'and stripped again on the way back in');
});

test('the PIN lock is never restored from a backup', () => {
  assert.ok(!/PRIVATE_SETTINGS_KEYS[^\n]*mj_security_settings/.test(backup), 'the PIN lock must not ride in a backup');
  assert.ok(!/PRIVATE_SETTINGS_KEYS[^\n]*mj_pin_/.test(backup), 'PIN salts must not ride in a backup');
  assert.match(storage, /'mj_security_settings'/, 'the storage denylist must still name the PIN settings');
});

test('private settings are applied only from a genuinely decrypted payload', () => {
  assert.match(backup, /decryptedData\.__fromEncrypted = true/, 'decryption must mark the payload');
  assert.match(backup, /if \(!container \|\| container\.__fromEncrypted !== true\) return \{\};/, 'a hand-edited JSON must not be able to inject them');
  assert.match(backup, /applyPrivateSettings\(parsedObj\);/, 'restore must apply them');
});
