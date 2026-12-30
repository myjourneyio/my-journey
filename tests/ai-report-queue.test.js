/**
 * A report the developer cannot act on is not a report.
 *
 * Google Play requires in-app reporting of AI output. That means the output has
 * to travel with the report, and a report that did not reach the server must not
 * be presented as sent. These tests cover the queue, the excerpt, and the fact
 * that only the service role can write the table.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const AI_PATH = require.resolve("../js/ai-assistant.js");
const QUEUE_KEY = "mj_ai_reports";

function loadAssistant(options = {}) {
  const toasts = [];
  const fetchCalls = [];
  const store = Object.assign({}, options.store || {});

  global.window = {
    addEventListener() {},
    dispatchEvent() {},
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    App: {
      showToast(message, level) { toasts.push({ message, level }); },
      openModal() {},
      closeModal() {},
    },
    SupabaseClient: {
      client: {
        auth: {
          getSession: async () => ({
            data: { session: options.session === undefined ? { access_token: "tok" } : options.session },
          }),
        },
      },
    },
    I18n: {
      t: (key, fallback) => (options.translations && options.translations[key]) || fallback || key,
    },
  };
  global.localStorage = global.window.localStorage;
  global.document = { getElementById: () => null };

  global.fetch = async (url, init) => {
    fetchCalls.push({ url, body: JSON.parse(init.body) });
    const ok = typeof options.fetchOk === "function" ? options.fetchOk(fetchCalls.length) : options.fetchOk !== false;
    return { ok, status: ok ? 200 : 500, json: async () => ({}) };
  };

  delete require.cache[AI_PATH];
  require(AI_PATH);
  return { AIAssistant: global.window.AIAssistant, toasts, fetchCalls, store };
}

test("the reported output travels with the report", async () => {
  const { AIAssistant, fetchCalls, store, toasts } = loadAssistant();
  const sent = await AIAssistant.submitAiReport({
    reason: "offensive",
    note: "it insulted me",
    excerpt: "some generated text",
  });

  assert.equal(sent, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].body.excerpt, "some generated text");
  assert.equal(fetchCalls[0].body.reason, "offensive");
  assert.equal(store[QUEUE_KEY], undefined, "a sent report is not left on the device");
  assert.equal(toasts[0].level, "success");
});

test("the excerpt is bounded", async () => {
  const { AIAssistant, fetchCalls } = loadAssistant();
  await AIAssistant.submitAiReport({ reason: "other", note: "", excerpt: "x".repeat(9000) });
  assert.equal(fetchCalls[0].body.excerpt.length, 4000);
});

test("a report that did not reach the server is queued and not called sent", async () => {
  const { AIAssistant, store, toasts } = loadAssistant({ fetchOk: false });
  const sent = await AIAssistant.submitAiReport({ reason: "harmful", note: "", excerpt: "text" });

  assert.equal(sent, false);
  assert.equal(toasts[0].level, "info", "an unsent report must not use the success style");
  assert.match(toasts[0].message, /not sent yet/i);
  const queue = JSON.parse(store[QUEUE_KEY]);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].reason, "harmful");
});

test("a signed-out user does not get a false success either", async () => {
  const { AIAssistant, store, toasts, fetchCalls } = loadAssistant({ session: null });
  const sent = await AIAssistant.submitAiReport({ reason: "other", note: "", excerpt: "text" });

  assert.equal(sent, false);
  assert.equal(fetchCalls.length, 0, "nothing is sent without a session");
  assert.equal(JSON.parse(store[QUEUE_KEY]).length, 1);
  assert.equal(toasts[0].level, "info");
});

test("the queue is retried on the next launch and cleared when it lands", async () => {
  const seeded = JSON.stringify([{ reason: "offensive", note: "n", excerpt: "e", provider: "openai", operation: "writing" }]);
  const { AIAssistant, store, fetchCalls } = loadAssistant({ store: { [QUEUE_KEY]: seeded } });

  const sentCount = await AIAssistant.flushAiReportQueue();

  assert.equal(sentCount, 1);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].body.excerpt, "e");
  assert.equal(store[QUEUE_KEY], undefined, "an empty queue is removed rather than left as []");
});

test("a failed retry keeps the report for the next attempt", async () => {
  const seeded = JSON.stringify([{ reason: "offensive", note: "", excerpt: "e" }]);
  const { AIAssistant, store } = loadAssistant({ store: { [QUEUE_KEY]: seeded }, fetchOk: false });

  assert.equal(await AIAssistant.flushAiReportQueue(), 0);
  assert.equal(JSON.parse(store[QUEUE_KEY]).length, 1);
});

test("only the service role can write reports", () => {
  const migration = read("supabase/migrations/20261229180000_ai_response_reports.sql");
  assert.ok(!/grant insert[^;]*to authenticated/i.test(migration), "clients must not insert reports directly");
  assert.ok(!/for insert to authenticated/i.test(migration), "no insert policy for authenticated");
  assert.match(migration, /revoke all on public\.ai_response_reports from anon, authenticated/i);
  assert.match(migration, /reviewed_at/, "a report needs a reviewed state");
});

test("signing out drops a queued report", () => {
  const auth = read("js/auth.js");
  const start = auth.indexOf("async function clearLocalWorkspace()");
  assert.ok(start > -1);
  const block = auth.slice(start, start + 900);
  assert.match(block, /removeItem\('mj_ai_reports'\)/, "a report belongs to the account that filed it");
});
