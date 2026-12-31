/**
 * The goal editor closes only once the write has landed.
 *
 * The save path discarded the editor and re-rendered immediately, so a write the
 * storage layer then rejected left the user with a success path they had already
 * left behind and no editor to retry from.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

function load(pendingFactory) {
  const window = {
    addEventListener() {},
    MJStorage: {
      getData: () => [],
      getItem: () => null,
      updateItem: () => null,
      pendingWrite: pendingFactory
    },
    I18n: { t: (k) => k },
    App: { showToast() {} }
  };
  window.window = window;
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, setAttribute() {} }),
    body: { appendChild() {} },
    documentElement: { getAttribute: () => 'ltr' }
  };
  const sandbox = {
    window,
    document,
    navigator: { onLine: true },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout,
    clearTimeout,
    setInterval() {},
    clearInterval() {},
    Date,
    Math,
    JSON,
    Promise,
    CustomEvent: function () {},
    Event: function () {}
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'goals.js'), 'utf8'), sandbox);
  return window.Goals;
}

test('the follow-up waits for a write that is still in flight', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const Goals = load(() => pending);
  let ran = false;

  Goals.finishAfterWrite(() => { ran = true; });
  assert.equal(ran, false, 'nothing happens before the write resolves');

  resolve(true);
  await pending;
  await Promise.resolve();
  assert.equal(ran, true, 'the editor closes once the write lands');
});

test('a rejected write keeps the editor open', async () => {
  let resolve;
  const pending = new Promise((res) => { resolve = res; });
  const Goals = load(() => pending);
  let ran = false;

  Goals.finishAfterWrite(() => { ran = true; });
  resolve(false);
  await pending;
  await Promise.resolve();

  assert.equal(ran, false, 'the editor is left in place so the user can retry');
});

test('with no write in flight the follow-up runs straight away', () => {
  const Goals = load(() => null);
  let ran = false;

  Goals.finishAfterWrite(() => { ran = true; });

  assert.equal(ran, true);
});
