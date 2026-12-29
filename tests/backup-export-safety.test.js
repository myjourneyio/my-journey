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
