/**
 * AI text edits must be reviewed before they replace existing text.
 * Approval cannot be turned off from settings or from a stored confirmApply flag.
 */

const assert = require('assert');
const fs = require('fs');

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
  App: { showToast: () => {}, openModal: () => {}, closeModal: () => {} }
};
global.localStorage = global.window.localStorage;
global.navigator = global.window.navigator;

function createEl(id) {
  const listeners = {};
  const attrs = {};
  const node = {
    id,
    textContent: '',
    value: '',
    style: {},
    disabled: false,
    tabIndex: 0,
    innerHTML: '',
    classList: {
      _set: new Set(),
      add(name) { this._set.add(name); },
      remove(name) { this._set.delete(name); },
      contains(name) { return this._set.has(name); }
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    click() {
      (listeners.click || []).forEach(fn => fn({ target: node, preventDefault() {} }));
    },
    querySelector(sel) {
      if (sel === 'span') return node._span || null;
      return null;
    },
    querySelectorAll() { return []; },
    getAttribute(name) { return attrs[name] || null; },
    setAttribute(name, value) { attrs[name] = String(value); },
    removeAttribute(name) { delete attrs[name]; },
    focus() {}
  };
  return node;
}

const els = {};
function el(id) {
  const node = createEl(id);
  els[id] = node;
  return node;
}

el('modal-ai-writing-preview');
el('ai-preview-title');
el('ai-preview-subtitle');
el('ai-preview-original');
el('ai-preview-original-count');
el('ai-preview-refined-count');
el('ai-preview-original-count');
el('ai-preview-refined');
el('ai-preview-refined-count');
const applyBtn = el('btn-ai-preview-apply');
applyBtn._span = { textContent: '' };
el('btn-ai-preview-append');
el('btn-ai-preview-copy');

global.document = {
  getElementById(id) { return els[id] || null; },
  addEventListener() {},
  querySelectorAll() { return []; },
  activeElement: null,
  contains() { return true; },
  body: {}
};

global.window.App.openModal = (id) => {
  const modal = els[id];
  if (modal) modal.classList.add('active');
};
global.window.App.closeModal = (id) => {
  const modal = els[id];
  if (modal) modal.classList.remove('active');
  if (global.window.AIAssistant && global.window.AIAssistant.discardReview) {
    global.window.AIAssistant.discardReview();
  }
};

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

console.log('--- Running AI Review Approval Test Suite ---');

localStorage.setItem('mj_ai_settings', JSON.stringify({
  confirmApply: false,
  mode: 'local',
  apiKey: 'sk-device-only'
}));

require('../js/ai-provider.js');
require('../js/ai-assistant.js');

const AIProvider = global.window.AIProvider;
const AIAssistant = global.window.AIAssistant;

it('Stored confirmApply false cannot disable approval', () => {
  AIProvider.initUI();
  assert.strictEqual(AIProvider.getSettings().confirmApply, true);
  assert.strictEqual(AIProvider.getSettings().apiKey, 'sk-device-only');
});

it('Settings UI no longer offers an overwrite toggle', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.ok(!html.includes('ai-confirm-apply'), 'confirm checkbox removed');
  assert.ok(!html.includes('Review Before Applying'), 'overwrite toggle copy removed');
  assert.ok(html.includes('Review AI changes'), 'review dialog title is present');
  assert.ok(html.includes('id="btn-ai-review-discard"'), 'Discard button is present');
  assert.ok(html.includes('>Apply</span>'), 'Apply is the primary action');
  assert.ok(html.includes('id="ai-review-before-label" data-i18n="ai.writing_before">Before</span>'), 'before label is present');
  assert.ok(html.includes('id="ai-review-after-label"'), 'after label is present');
});

it('Quill assist does not replace text outside the review callback', () => {
  const source = fs.readFileSync('js/braindump.js', 'utf8');
  assert.ok(!source.includes('confirmApply'), 'confirmApply gate removed');
  assert.ok(!source.includes('confirm('), 'native confirm dialog removed');
  assert.ok(source.includes('reviewTextChange'), 'selection edits open review');
  const deleteAt = source.indexOf('deleteText');
  const applyAt = source.lastIndexOf('onApply', deleteAt);
  assert.ok(deleteAt > applyAt && applyAt !== -1, 'deleteText stays inside onApply');
});

it('Grammar, refine, summarize, expand, and goal plans use the review dialog', () => {
  const assistant = fs.readFileSync('js/ai-assistant.js', 'utf8');
  const goals = fs.readFileSync('js/goals.js', 'utf8').replace(/\r\n/g, '\n');
  assert.ok(assistant.includes("writingStatusText('ai.writing_preview_title_local', 'Review local text fixes')"));
  assert.ok(assistant.includes("writingStatusText('ai.writing_preview_title', 'Review AI changes')"));
  assert.ok(assistant.includes('reviewTextChange'));
  assert.ok(goals.includes('reviewTextChange'), 'goal plan writes go through review');
  assert.match(goals, /onApply\(\)\s*\{\s*if \(commitGoalPlan\(\) === false\) return false;/, 'goal review Apply invokes the guarded commit and rejects stale writes');
  assert.match(goals, /const commitGoalPlan = \(\) => \{\s*if \(!isCurrentGoalForm\(ctx\)\) return false;/, 'the commit checks goal ownership before changing the form or creating tasks');
  assert.ok(goals.includes('Could not open review. The goal was not changed.'));
});

it('Review dialog does not apply until Apply, and Discard leaves text alone', () => {
  AIAssistant.init();
  let applied = null;
  const opened = AIAssistant.reviewTextChange({
    before: 'teh note',
    after: 'the note',
    onApply(text) { applied = text; }
  });
  assert.strictEqual(opened, true);
  assert.strictEqual(els['ai-preview-title'].textContent, 'Review local text fixes');
  assert.strictEqual(els['ai-preview-subtitle'].getAttribute('data-i18n'), 'ai.writing_preview_subtitle');
  assert.strictEqual(els['ai-preview-original'].textContent, 'teh note');
  assert.strictEqual(els['ai-preview-refined'].value, 'the note');
  assert.strictEqual(els['ai-preview-original-count'].textContent, 'Words: 2, chars: 8');
  assert.strictEqual(els['ai-preview-refined-count'].textContent, 'Words: 2, chars: 8');
  assert.strictEqual(els['modal-ai-writing-preview'].classList.contains('active'), true);
  assert.strictEqual(applied, null);

  global.window.App.closeModal('modal-ai-writing-preview');
  applyBtn.click();
  assert.strictEqual(applied, null, 'Discard must not apply');

  AIAssistant.reviewTextChange({
    before: 'teh note',
    after: 'the note',
    subtitle: 'Caller-specific subtitle',
    onApply(text) { applied = text; }
  });
  assert.strictEqual(els['ai-preview-subtitle'].getAttribute('data-i18n'), null);
  assert.strictEqual(els['ai-preview-subtitle'].textContent, 'Caller-specific subtitle');
  applyBtn.click();
  assert.strictEqual(applied, 'the note');
  assert.strictEqual(els['modal-ai-writing-preview'].classList.contains('active'), false);
});

it('A rejected Apply closes the review without a success toast', () => {
  const toasts = [];
  const originalToast = global.window.App.showToast;
  global.window.App.showToast = (message) => toasts.push(message);
  try {
    let attempts = 0;
    AIAssistant.reviewTextChange({
      before: 'old text',
      after: 'new text',
      onApply() { attempts++; return false; }
    });
    applyBtn.click();
    applyBtn.click();
    assert.strictEqual(attempts, 1);
    assert.strictEqual(els['modal-ai-writing-preview'].classList.contains('active'), false);
    assert.deepStrictEqual(toasts, []);
  } finally {
    global.window.App.showToast = originalToast;
  }
});

it('Identical text is not written back', () => {
  let applied = false;
  const opened = AIAssistant.reviewTextChange({
    before: 'same',
    after: 'same',
    onApply() { applied = true; }
  });
  assert.strictEqual(opened, false);
  assert.strictEqual(applied, false);
});

it('New migration turns confirmApply on without editing the original migration', () => {
  const original = fs.readFileSync('supabase/migrations/20261026000001_entitlements_schema.sql', 'utf8');
  const next = fs.readFileSync('supabase/migrations/20261027000001_confirm_apply_default_true.sql', 'utf8');
  assert.ok(original.includes('"confirmApply":false'), 'original migration is unchanged');
  assert.ok(next.includes('UPDATE public.user_ai_settings'));
  assert.ok(next.includes("'{confirmApply}'"));
  assert.ok(next.includes("'true'::jsonb"));
  assert.ok(next.includes('"confirmApply":true'));
  assert.ok(next.includes('SET DEFAULT'));
});

it('Service worker cache version was bumped for the changed assets', () => {
  const sw = fs.readFileSync('sw.js', 'utf8');
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v608'"));
});

it('Review dialog traps focus and restores it when closed', () => {
  const app = fs.readFileSync('js/app.js', 'utf8');
  assert.ok(app.includes('function trapReviewFocus'));
  assert.ok(app.includes('topActiveModal'));
  assert.ok(app.includes('focusStack'));
  assert.ok(app.includes('data-initial-focus'));
});

it('Managed gateway payload does not include the BYOK api key', () => {
  const source = fs.readFileSync('js/ai-provider.js', 'utf8');
  const gatewayStart = source.indexOf('async function callGateway');
  const gatewayEnd = source.indexOf('async function callOpenAICompatible');
  const gateway = source.slice(gatewayStart, gatewayEnd);
  const fetchStart = gateway.indexOf('const res = await fetch(gatewayUrl');
  const fetchEnd = gateway.indexOf('const data = await res.json');
  const fetchBlock = gateway.slice(fetchStart, fetchEnd);
  assert.ok(gatewayStart !== -1 && fetchStart !== -1 && fetchEnd > fetchStart);
  assert.ok(!fetchBlock.includes('apiKey'), 'gateway request must not send the BYOK key');
  assert.ok(fetchBlock.includes('session.access_token'));
  const consentStart = source.indexOf('async function ensureCloudConsent');
  const consent = source.slice(consentStart, gatewayStart);
  assert.ok(!consent.includes('apiKey'), 'consent upsert must not store the BYOK key');
});

console.log(`\nAI Review Test Results: ${passed}/${total} passed.`);
if (passed !== total) process.exitCode = 1;
