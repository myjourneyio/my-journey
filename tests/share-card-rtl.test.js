/**
 * An exported checklist card mirrors for right-to-left content.
 *
 * The canvas has no direction of its own: checkboxes were always drawn at the left
 * of their text, so an Arabic export put the box on the wrong side of the words.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const window = {
    addEventListener() {},
    getComputedStyle: () => ({ direction: 'ltr' }),
    I18n: { t: (k) => k, formatDate: () => 'date' },
    App: { showToast() {} },
    MJStorage: { getData: () => [], getItem: () => null }
  };
  window.window = window;
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, getContext: () => null, appendChild() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'ltr' }
  };
  const sandbox = {
    window,
    document,
    navigator: {},
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {} },
    setTimeout,
    clearTimeout,
    setInterval() {},
    clearInterval() {},
    Date,
    Math,
    JSON,
    Promise,
    Image: function () {},
    CustomEvent: function () {},
    Event: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'share.js'), 'utf8'), sandbox);
  return window.Share || window.ShareCard || window.ShareCards || window.MyJourneyShare;
}

function fakeCtx() {
  const calls = { fillText: [], strokeRect: [], measure: [] };
  return {
    calls,
    textAlign: 'left',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    measureText: (t) => { const w = String(t).length * 10; calls.measure.push({ t, w }); return { width: w }; },
    fillText: (t, x, y) => calls.fillText.push({ t, x, y }),
    strokeRect: (x, y, w, h) => calls.strokeRect.push({ x, y, w, h }),
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {}
  };
}

const blocks = [{ type: 'item', completed: false, lines: ['مرحبا'] }];

test('left-to-right keeps the box on the left', () => {
  const api = load();
  const ctx = fakeCtx();

  api.drawCardBlocks(ctx, blocks, 50, 100, 30, '#fff', { rtl: false, width: 300 });

  assert.equal(ctx.calls.strokeRect[0].x, 50, 'the box starts at the left edge');
  assert.ok(ctx.calls.fillText[0].x > 50, 'the text follows the box');
});

test('right-to-left puts the box on the right of the text', () => {
  const api = load();
  const ctx = fakeCtx();

  api.drawCardBlocks(ctx, blocks, 50, 100, 30, '#fff', { rtl: true, width: 300 });

  const boxX = ctx.calls.strokeRect[0].x;
  const textX = ctx.calls.fillText[0].x;
  assert.equal(boxX, 50 + 300 - 16, 'the box sits at the right edge of the content width');
  assert.ok(textX < boxX, 'the text is to the left of the box');
  assert.equal(ctx.calls.fillText[0].t, 'مرحبا');
});

test('Arabic content is detected as right-to-left', () => {
  const api = load();
  assert.equal(api.textLooksRtl('مرحبا بالعالم'), true);
  assert.equal(api.textLooksRtl('hello world'), false);
  assert.equal(api.textLooksRtl(''), false);
});
