const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function getJsFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  let files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files = files.concat(getJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(full);
    }
  }
  return files;
}

function parseServerOperations(indexTs) {
  const match = indexTs.match(/const\s+OPERATIONS:\s*Record<[\s\S]*?>\s*=\s*\{([\s\S]*?)\n\};/);
  assert.ok(match, 'index.ts must contain OPERATIONS table');
  const tableText = match[1];
  const ops = {};

  const lines = tableText.split('\n');
  for (const line of lines) {
    const lineMatch = line.match(/^\s*([a-z_]+)\s*:\s*\{\s*cost:\s*(\d+)\s*,\s*maxInputChars:\s*(\d+)\s*,\s*maxTokens:\s*(\d+)\s*,\s*json:\s*(null|"object"|"tags"|"tasks")\s*\}/);
    if (lineMatch) {
      const [, op, cost, maxInputChars, maxTokens, jsonRaw] = lineMatch;
      ops[op] = {
        cost: Number(cost),
        maxInputChars: Number(maxInputChars),
        maxTokens: Number(maxTokens),
        json: jsonRaw === 'null' ? null : jsonRaw.replace(/"/g, '')
      };
    }
  }
  return ops;
}

function parseEntitlementsCosts(entitlementsJs) {
  const match = entitlementsJs.match(/const\s+OPERATION_COSTS\s*=\s*\{([\s\S]*?)\n\s*\};/);
  assert.ok(match, 'entitlements.js must contain OPERATION_COSTS');
  const costs = {};
  const lines = match[1].split('\n');
  for (const line of lines) {
    const lineMatch = line.match(/^\s*([a-z_]+)\s*:\s*(\d+)/);
    if (lineMatch) {
      costs[lineMatch[1]] = Number(lineMatch[2]);
    }
  }
  return costs;
}

describe('AI Gateway Ops and Privacy Verification', () => {
  const indexTs = read('supabase/functions/ai-gateway/index.ts');
  const entitlementsJs = read('js/entitlements.js');
  const serverOperations = parseServerOperations(indexTs);
  const entitlementsCosts = parseEntitlementsCosts(entitlementsJs);

  test('1. Every client op is in server OPERATIONS table and has a case in buildTaskPrompt', () => {
    const clientOps = new Set();
    const jsFiles = getJsFiles(path.join(root, 'js'));

    for (const f of jsFiles) {
      const content = fs.readFileSync(f, 'utf8');
      const matches1 = content.matchAll(/dispatchRequest\('([a-z_]+)'/g);
      for (const m of matches1) clientOps.add(m[1]);
      const matches2 = content.matchAll(/callGateway\('([a-z_]+)'/g);
      for (const m of matches2) clientOps.add(m[1]);
    }

    assert.ok(clientOps.size > 0, 'Must have collected client ops from js/');

    for (const op of clientOps) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(serverOperations, op),
        `Client op "${op}" must be a key in server OPERATIONS table`
      );
      const casePattern = new RegExp(`case\\s+["']${op}["']\\s*:`);
      assert.match(
        indexTs,
        casePattern,
        `buildTaskPrompt in index.ts must contain case "${op}":`
      );
    }
  });

  test('2. Server costs and js/entitlements.js OPERATION_COSTS have identical keys and values', () => {
    const serverCosts = Object.fromEntries(
      Object.entries(serverOperations).map(([k, v]) => [k, v.cost])
    );
    assert.deepStrictEqual(
      serverCosts,
      entitlementsCosts,
      'Server costs and entitlements OPERATION_COSTS must match exactly'
    );
  });

  test('3. Every OPERATIONS entry has maxInputChars > 0 and maxTokens > 0; index.ts contains max_tokens and response_format', () => {
    for (const [op, cfg] of Object.entries(serverOperations)) {
      assert.ok(cfg.maxInputChars > 0, `op ${op} must have maxInputChars > 0`);
      assert.ok(cfg.maxTokens > 0, `op ${op} must have maxTokens > 0`);
    }
    assert.ok(indexTs.includes('max_tokens'), 'index.ts must configure max_tokens in provider payload');
    assert.ok(indexTs.includes('response_format'), 'index.ts must configure response_format in provider payload');
  });

  test('4. autotag json "tags", extract_tasks json "tasks", organize_dump and goal_plan json "object"; all others null', () => {
    assert.strictEqual(serverOperations['autotag']?.json, 'tags');
    assert.strictEqual(serverOperations['extract_tasks']?.json, 'tasks');
    assert.strictEqual(serverOperations['organize_dump']?.json, 'object');
    assert.strictEqual(serverOperations['goal_plan']?.json, 'object');

    for (const [op, cfg] of Object.entries(serverOperations)) {
      if (!['autotag', 'extract_tasks', 'organize_dump', 'goal_plan'].includes(op)) {
        assert.strictEqual(cfg.json, null, `op ${op} must have json: null`);
      }
    }
  });

  test('5. index.ts reads consent_version and compares to REQUIRED_CONSENT_VERSION = "2.0" with correct call order', () => {
    assert.ok(
      indexTs.includes('REQUIRED_CONSENT_VERSION = "2.0"'),
      'index.ts must define REQUIRED_CONSENT_VERSION = "2.0"'
    );
    assert.ok(
      indexTs.includes('consent_version'),
      'index.ts must read consent_version'
    );

    const posRateLimit = indexTs.indexOf('check_ai_rate_limit');
    const posConsent = indexTs.indexOf('cloud_consent_granted');
    const posReserve = indexTs.indexOf('reserve_ai_credits');
    const posOpenAi = indexTs.indexOf('api.openai.com');

    assert.ok(posRateLimit !== -1, 'Must call check_ai_rate_limit');
    assert.ok(posConsent !== -1, 'Must check cloud_consent_granted');
    assert.ok(posReserve !== -1, 'Must call reserve_ai_credits');
    assert.ok(posOpenAi !== -1, 'Must call api.openai.com');

    assert.ok(posRateLimit < posConsent, 'check_ai_rate_limit must precede cloud_consent_granted check');
    assert.ok(posConsent < posReserve, 'cloud_consent_granted check must precede reserve_ai_credits');
    assert.ok(posReserve < posOpenAi, 'reserve_ai_credits must precede api.openai.com call');
  });

  test('6. No console.* call in index.ts includes text, context, result, parsed or outputContent', () => {
    const consoleCalls = indexTs.match(/console\.[a-z]+\([^)]*\)/g) || [];
    assert.ok(consoleCalls.length > 0, 'Found console calls');

    for (const call of consoleCalls) {
      assert.doesNotMatch(call, /\btext\b/, 'console call must not log text');
      assert.doesNotMatch(call, /\bcontext\b/, 'console call must not log context');
      assert.doesNotMatch(call, /\bresult\b/, 'console call must not log result');
      assert.doesNotMatch(call, /\bparsed\b/, 'console call must not log parsed');
      assert.doesNotMatch(call, /\boutputContent\b/, 'console call must not log outputContent');
    }
  });

  test('7. index.ts still returns 401 unauthorized, 403 consent_required, 413 payload_too_large, 429 rate_limited and 502 invalid_provider_response', () => {
    assert.ok(indexTs.includes('"unauthorized"') && indexTs.includes('401'), 'Must return 401 unauthorized');
    assert.ok(indexTs.includes('"consent_required"') && indexTs.includes('403'), 'Must return 403 consent_required');
    assert.ok(indexTs.includes('"payload_too_large"') && indexTs.includes('413'), 'Must return 413 payload_too_large');
    assert.ok(indexTs.includes('"rate_limited"') && indexTs.includes('429'), 'Must return 429 rate_limited');
    assert.ok(indexTs.includes('"invalid_provider_response"') && indexTs.includes('502'), 'Must return 502 invalid_provider_response');
  });
});
