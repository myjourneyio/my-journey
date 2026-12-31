/**
 * Purging the temporary cache must not leave the app unable to open offline.
 *
 * The purge deletes every Cache Storage entry, which includes the service worker's
 * app shell. The worker is asked to re-cache the shell, and the success message waits
 * for its answer.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'js', 'settings', 'backup.js'), 'utf8');

function load({ workerReply, withWorker = true }) {
  const toasts = [];
  const messages = [];
  const cacheKeys = ['my-journey-v608'];
  const deleted = [];

  const controller = {
    postMessage(message, ports) {
      messages.push(message);
      const port = Array.isArray(ports) ? ports[0] : null;
      if (port && workerReply !== null) {
        setTimeout(() => port.postMessage({ ok: workerReply }), 0);
      }
    }
  };

  const window = {
    addEventListener() {},
    dispatchEvent() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: withWorker ? { serviceWorker: { controller } } : { serviceWorker: null },
    App: { showToast: (message, type) => toasts.push({ message, type }) },
    Settings: {},
    I18n: { t: (key) => key },
    confirm: () => false,
    caches: {
      keys: async () => cacheKeys.slice(),
      delete: async (key) => { deleted.push(key); return true; }
    },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({ style: {}, addEventListener() {}, appendChild() {} }),
      body: { appendChild() {} },
      documentElement: { setAttribute() {} }
    }
  };
  window.window = window;
  const sandbox = {
    window,
    document: window.document,
    navigator: window.navigator,
    localStorage: window.localStorage,
    caches: window.caches,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    setInterval() {},
    clearInterval() {},
    Date,
    Math,
    JSON,
    Promise,
    MessageChannel,
    CustomEvent: function () {},
    Event: function () {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) })
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: 'js/settings/backup.js' });
  // The module publishes itself on window.Settings.backup.
  const Backup = window.Settings && window.Settings.backup;
  return { Backup, toasts, messages, deleted };
}

test('the purge asks the worker to re-cache the shell and waits for its answer', async () => {
  const { Backup, toasts, messages, deleted } = load({ workerReply: true });
  await Backup.clearAppCache();

  assert.ok(deleted.includes('my-journey-v608'), 'the purge still clears the caches');
  assert.deepEqual(messages.map((m) => m.type), ['recache-shell'],
    'the worker must be asked to put the shell back');
  const last = toasts[toasts.length - 1];
  assert.equal(last.type, 'success');
  assert.equal(last.message, 'Temporary cache purged successfully');
});

test('a purge the worker could not re-prime is reported as a failure', async () => {
  const { Backup, toasts } = load({ workerReply: false });
  await Backup.clearAppCache();

  const last = toasts[toasts.length - 1];
  assert.equal(last.type, 'error', 'the shell is gone, so this is not a clean purge');
  assert.equal(last.message, 'Failed to clear cache');
});

test('with no worker there is nothing to re-prime and the purge still succeeds', async () => {
  const { Backup, toasts } = load({ withWorker: false });
  await Backup.clearAppCache();
  const last = toasts[toasts.length - 1];
  assert.equal(last.type, 'success');
});
