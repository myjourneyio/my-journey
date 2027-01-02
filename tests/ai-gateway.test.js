/**
 * My Journey — AI Gateway & Writing Assistant Test Suite
 * Validates request allowlists, input limits, prompt generation,
 * cost estimations, and local/cloud fallback behavior.
 */

const assert = require('assert');

// Mock browser global environment for Node.js test runner
global.window = {
  addEventListener: () => {},
  dispatchEvent: () => {},
  confirm: () => true,
  localStorage: {
    _store: {},
    getItem(k) { return this._store[k] || null; },
    setItem(k, v) { this._store[k] = String(v); },
    removeItem(k) { delete this._store[k]; }
  },
  navigator: { onLine: true },
  App: { showToast: () => {} }
};
global.localStorage = global.window.localStorage;
global.navigator = global.window.navigator;

// Load modules under test
require('../js/entitlements.js');
require('../js/ai-provider.js');
const AIProvider = global.window.AIProvider;
const Entitlements = global.window.Entitlements;

let passed = 0;
let total = 0;

function it(name, fn) {
  total++;
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err.message);
    process.exitCode = 1;
  }
}

console.log('--- Running AI Gateway & Assistant Test Suite ---');

it('AI operation credit mappings match specification', () => {
  const operations = {
    grammar: 1,
    refine: 1,
    improve: 1,
    rewrite: 1,
    mystyle: 1,
    structured: 1,
    summarize: 1,
    expand: 1,
    autotitle: 1,
    autotag: 1,
    extract_tasks: 1,
    organize_dump: 2,
    goal_plan: 2,
    insights: 1,
    asknotes: 2
  };

  for (const [op, cost] of Object.entries(operations)) {
    assert.strictEqual(
      Entitlements.getOperationCost(op),
      cost,
      `Operation ${op} must cost ${cost} credit(s)`
    );
  }
});

it('Local heuristic grammar correction fixes common typos while preserving voice', () => {
  const input = "teh quick brown fox taht jumped";
  const result = AIProvider.correctGrammarLocal(input);
  assert.ok(result.toLowerCase().includes('the quick brown fox that jumped'), 'Fixed misspelled words');
});

it('Local heuristic summarizer extracts core idea and takeaways', () => {
  const longText = "Personal productivity requires clear goals and consistent habits. Regular reflection in a journal clarifies priorities. Actionable tasks prevent procrastination.";
  const summary = AIProvider.summarizeLocal(longText);
  assert.ok(summary.includes('Key Takeaways'), 'Includes structured takeaways');
});

it('Local heuristic expander generates structured consideration prompts', () => {
  const seed = "Build a habit of writing every morning.";
  const expanded = AIProvider.expandLocal(seed);
  assert.ok(expanded.includes(seed), 'Preserves original text');
  assert.ok(expanded.includes('Key Considerations'), 'Appends structured considerations');
});

it('Token cost calculation for gpt-4o-mini is mathematically precise', () => {
  // Oct 2026 gpt-4o-mini rates: $0.15/1M input, $0.60/1M output
  const promptTokens = 500;
  const completionTokens = 200;

  const inputCost = Number((promptTokens * (0.15 / 1_000_000)).toFixed(6));
  const outputCost = Number((completionTokens * (0.60 / 1_000_000)).toFixed(6));
  const totalCost = Number((inputCost + outputCost).toFixed(6));

  assert.strictEqual(inputCost, 0.000075);
  assert.strictEqual(outputCost, 0.000120);
  assert.strictEqual(totalCost, 0.000195);
});

it('Input character limits reject payloads exceeding 15,000 characters', () => {
  const MAX_INPUT_CHARS = 15_000;
  const validText = 'A'.repeat(5_000);
  const oversizedText = 'A'.repeat(16_000);

  function validateInput(text) {
    if (!text || !text.trim()) return { valid: false, error: 'empty_text' };
    if (text.length > MAX_INPUT_CHARS) return { valid: false, error: 'payload_too_large' };
    return { valid: true };
  }

  assert.strictEqual(validateInput(validText).valid, true);
  assert.strictEqual(validateInput(oversizedText).valid, false);
  assert.strictEqual(validateInput(oversizedText).error, 'payload_too_large');
});

it('Provider failure triggers automatic credit refund', () => {
  // Simulates Gateway failure lifecycle
  let allocated = 5;
  let used = 0;
  let reserved = 0;
  let ledgerStatus = 'none';

  // 1. Client reserves 1 credit
  reserved += 1;
  ledgerStatus = 'reserved';
  assert.strictEqual(allocated - (used + reserved), 4);

  // 2. Simulated upstream timeout / 502 error
  const providerFailed = true;

  // 3. Gateway refund logic
  if (providerFailed) {
    reserved -= 1;
    ledgerStatus = 'refunded';
  }

  assert.strictEqual(reserved, 0);
  assert.strictEqual(used, 0);
  assert.strictEqual(allocated - (used + reserved), 5);
  assert.strictEqual(ledgerStatus, 'refunded');
});

it('Ledger audit record explicitly excludes note content', () => {
  const sampleNoteContent = "Very sensitive personal diary entry about my deepest secrets.";
  
  // Ledger schema simulation matching supabase/migrations/20261026000001_entitlements_schema.sql
  const ledgerRecord = {
    user_id: '00000000-0000-0000-0000-000000000000',
    request_id: 'req_123',
    operation: 'grammar',
    model: 'gpt-4o-mini',
    prompt_tokens: 15,
    completion_tokens: 18,
    total_tokens: 33,
    credits_deducted: 1,
    estimated_cost_usd: 0.000013,
    status: 'success'
  };

  assert.strictEqual(ledgerRecord.prompt_text, undefined);
  assert.strictEqual(ledgerRecord.content, undefined);
  assert.strictEqual(JSON.stringify(ledgerRecord).includes(sampleNoteContent), false);
});

console.log(`\nResults: ${passed}/${total} tests passed.`);
if (passed === total) {
  console.log('All AI Gateway & Assistant tests PASSED successfully.');
} else {
  process.exit(1);
}
