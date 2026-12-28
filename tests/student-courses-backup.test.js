const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('courses are part of every backup and restore', () => {
  const backup = read('js/backup.js');
  assert.match(backup, /const KEYS = \[[^\]]*'mj_courses'[^\]]*\]/, 'the backup key list must carry mj_courses');
});

test('restoring an older backup converts its folders into courses', () => {
  const backup = read('js/backup.js');
  const restoreBody = backup.slice(backup.indexOf('function restoreFromJSON'));
  assert.ok(restoreBody.includes('Courses.migrateFromFolders'), 'restore must run the course migration');
  const callIdx = restoreBody.indexOf('Courses.migrateFromFolders');
  const refreshIdx = restoreBody.indexOf('refreshActiveSection(refreshSection)');
  assert.ok(callIdx > 0 && callIdx < refreshIdx, 'the migration must run before the section refreshes');
});

test('the app converts folders to courses once at boot', () => {
  const app = read('js/app.js');
  const initBody = app.slice(app.indexOf('async function init()'));
  assert.ok(initBody.includes('Courses.migrateFromFolders'), 'boot must run the folder-to-course migration');
  assert.ok(initBody.includes('Folders.getFolders'), 'the migration must be fed the real folder list');
});

test('the course module is loaded by the page and precached by the service worker', () => {
  assert.ok(read('index.html').includes('<script src="js/courses.js"></script>'), 'index.html must load courses.js');
  assert.ok(read('sw.js').includes("'./js/courses.js'"), 'sw.js must precache courses.js');
});
