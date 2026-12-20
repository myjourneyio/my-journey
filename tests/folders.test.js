const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../js/folders.js'), 'utf8');
const key = 'mj_folders';
function harness(value) {
  const data = new Map(value === undefined ? [] : [[key, value]]);
  let writes = 0;
  const notes = [{ folder: 'Work' }, { folder: 'Other' }];
  const window = { MJStorage: { getData: () => notes, setData() {} } };
  vm.runInNewContext(source, { window, console: { warn() {}, error() {} }, localStorage: {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => { writes++; data.set(k, v); }
  } });
  return { folders: window.Folders, notes, raw: () => data.get(key), writes: () => writes };
}

test('Folder defaults still seed absent, malformed or non-array storage', () => {
  for (const v of [undefined, '{bad', '{}']) {
    const h = harness(v);
    assert.deepEqual(Array.from(h.folders.getFolders()), ['Ideas', 'Work', 'Personal']);
    assert.equal(h.writes(), 1);
  }
});

test('Deleting the last folder keeps the empty list and moves only its own notes to General', () => {
  const h = harness('["Work"]');
  h.folders.deleteFolder('Work');
  assert.equal(h.raw(), '[]');
  assert.deepEqual(Array.from(h.folders.getFolders()), []);
  assert.equal(h.writes(), 1);
  assert.deepEqual(h.notes.map(n => n.folder), ['', 'Other']);
  const reloaded = harness(h.raw());
  assert.deepEqual(Array.from(reloaded.folders.getFolders()), []);
  assert.equal(reloaded.writes(), 0);
  reloaded.folders.addFolder('New');
  assert.equal(reloaded.raw(), '["New"]');
});
