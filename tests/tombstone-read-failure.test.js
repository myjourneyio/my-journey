/**
 * An unreadable deleted-note record must stop the sync, not read as "nothing
 * was deleted".
 *
 * The old getTombstones caught every failure and returned an empty map. A sync
 * then treated a deleted note as a stale one and restored it from the cloud, so
 * a note the user deleted came back. This is the same rule as the backup fixes:
 * fail loudly, never lose or resurrect data silently.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const STORAGE_PATH = require.resolve("../js/storage.js");

function loadStorage(options = {}) {
  const store = Object.assign({}, options.store || {});
  global.window = {
    addEventListener() {},
    dispatchEvent() {},
    localStorage: {
      getItem(k) {
        if (options.throwOnGet) throw new Error("storage unavailable");
        return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
      },
      setItem(k, v) { store[k] = String(v); },
      removeItem(k) { delete store[k]; },
    },
  };
  global.localStorage = global.window.localStorage;
  global.document = { addEventListener() {}, getElementById: () => null };
  global.indexedDB = undefined;

  delete require.cache[STORAGE_PATH];
  require(STORAGE_PATH);
  return { MJStorage: global.window.MJStorage, store };
}

const DELETED_KEY = "mj_deleted_ids";

test("no record at all is an empty map, not a failure", () => {
  const { MJStorage } = loadStorage();
  assert.deepEqual(MJStorage.getTombstones(), {});
  assert.deepEqual(MJStorage.getTombstones("notes"), {});
});

test("a readable record still comes back", () => {
  const record = { notes: { a: 1, b: 2 }, tasks: { c: 3 } };
  const { MJStorage } = loadStorage({ store: { [DELETED_KEY]: JSON.stringify(record) } });
  assert.deepEqual(MJStorage.getTombstones("notes"), { a: 1, b: 2 });
  assert.deepEqual(MJStorage.getTombstones(), record);
});

test("a malformed record throws instead of reading as nothing deleted", () => {
  const { MJStorage } = loadStorage({ store: { [DELETED_KEY]: "{not json" } });
  assert.throws(() => MJStorage.getTombstones(), /tombstones_unreadable/);
});

test("a record that is not an object throws", () => {
  for (const value of ["[]", "\"text\"", "42", "null"]) {
    const { MJStorage } = loadStorage({ store: { [DELETED_KEY]: value } });
    assert.throws(() => MJStorage.getTombstones(), /tombstones_unreadable/, "value: " + value);
  }
});

test("storage that refuses to be read throws", () => {
  const { MJStorage } = loadStorage({ throwOnGet: true });
  assert.throws(() => MJStorage.getTombstones(), /tombstones_unreadable/);
});

test("the sync stops when the record cannot be read, instead of merging without it", () => {
  const auth = read("js/auth.js");
  const callIndex = auth.indexOf("window.MJStorage.getTombstones");
  assert.ok(callIndex > -1, "the sync reads the tombstone record");
  const before = auth.slice(Math.max(0, callIndex - 700), callIndex);
  assert.match(before, /try\s*\{/, "the read must be guarded");
  const after = auth.slice(callIndex, callIndex + 700);
  assert.match(after, /catch\s*\(/, "a failure must be caught");
  assert.match(after, /return\s*\{[^}]*success:\s*false/, "and must end the sync as a failure");
  assert.match(after, /tombstones_unreadable/, "with a reason the caller can recognise");
});

test("the one-time migration does not fail on an unreadable record", () => {
  const storage = read("js/storage.js");
  const migration = storage.slice(storage.indexOf("Migrate Tombstones & Meta"));
  assert.match(migration.slice(0, 600), /try\s*\{/, "the migration guards its own read");
  assert.match(migration.slice(0, 600), /catch\s*\(/, "and logs rather than aborting the migration");
});

test("the message is translated, not left in English", () => {
  const i18n = require(path.join(ROOT, "js", "i18n.js"));
  const en = i18n.locales.en["sync.tombstones_unreadable"];
  const ar = i18n.locales.ar["sync.tombstones_unreadable"];
  assert.ok(en && en.length > 20, "English text exists");
  assert.ok(ar && /[\u0600-\u06FF]/.test(ar), "Arabic text exists");
});

test("the tombstone guard runs before the replay, not after it", () => {
  const auth = read("js/auth.js");
  const sync = auth.slice(auth.indexOf("async function syncBidirectional"));
  const tombstoneAt = sync.indexOf("window.MJStorage.getTombstones");
  const replayAt = sync.indexOf("await processPendingOfflineQueue()");
  assert.ok(tombstoneAt > -1 && replayAt > -1, "both happen in the sync");
  assert.ok(
    tombstoneAt < replayAt,
    "an unreadable record must stop the sync before any queued write is sent"
  );
});
