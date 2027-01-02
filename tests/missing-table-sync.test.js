/**
 * One table the server does not have yet must not fail the whole sync.
 *
 * The client syncs seven collections. When the courses table had not been
 * created, its fetch returned PGRST205, the run was marked failed, and every
 * other collection reported "Sync Retry Needed" with it.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const auth = fs.readFileSync(path.join(__dirname, "..", "js", "auth.js"), "utf8");

test("a missing table is recognised as its own case", () => {
  const start = auth.indexOf("function isMissingTableError(error)");
  assert.ok(start > -1, "the helper exists");
  const body = auth.slice(start, start + 500).split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
  assert.match(body, /PGRST205/, "PostgREST's missing-table code");
  assert.match(body, /could not find the table/i, "and the narrow message form");
  assert.ok(!/does not exist/i.test(body), "a missing column must not be swallowed");
});

test("a missing table is skipped without failing the run", () => {
  const start = auth.indexOf("if (isMissingTableError(fetchErr))");
  assert.ok(start > -1, "the fetch error branch checks for it");
  const branch = auth.slice(start, start + 500);
  const skippedBranch = branch.slice(0, branch.indexOf("continue;") + "continue;".length);
  assert.match(skippedBranch, /skippedTables\.push/, "the table is recorded");
  assert.match(skippedBranch, /continue;/, "and skipped");
  assert.ok(!/failed = true/.test(skippedBranch), "without marking the run failed");
});

test("the run reports which collections were skipped", () => {
  assert.match(auth, /skippedTables: skippedTables\.slice\(\)/, "the result carries them");
});

test("any other fetch error still fails the run", () => {
  const start = auth.indexOf("if (isMissingTableError(fetchErr))");
  const after = auth.slice(start, start + 900);
  assert.match(after, /failed = true;/, "a real error still fails the sync");
  assert.match(after, /Error fetching cloud data/, "and is logged");
});
