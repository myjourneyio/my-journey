/**
 * The Ask My Notes conversation must not survive an account change.
 *
 * A keep-data sign-out does not reload the page, so the previous account's
 * questions and answers stayed in the chat, and an answer still in flight was
 * appended after the sign-out. Both are checked here.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeElement(id) {
  return {
    id,
    style: {},
    textContent: '',
    innerHTML: '',
    value: '',
    scrollTop: 0,
    scrollHeight: 0,
    children: [],
    classList: { add() {}, remove() {}, contains: () => true },
    setAttribute() {},
    getAttribute: () => null,
    hasAttribute: () => false,
    appendChild(child) { child._parent = this; this.children.push(child); return child; },
    removeChild(child) { this.children = this.children.filter((c) => c !== child); },
    replaceChildren(...kids) { kids.forEach((k) => { k._parent = this; }); this.children = kids; },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, handler) { (this._handlers = this._handlers || {})[type] = handler; },
    focus() {},
    remove() {
      if (this._parent) this._parent.children = this._parent.children.filter((c) => c !== this);
    }
  };
}

function setupEnv() {
  const elements = {};
  const windowHandlers = {};
  const queued = [];

  const document = {
    getElementById(id) {
      if (!elements[id]) elements[id] = makeElement(id);
      return elements[id];
    },
    createElement: (tag) => makeElement(tag),
    addEventListener() {},
    querySelector: () => null,
    activeElement: null,
    body: makeElement('body')
  };

  const window = {
    document,
    addEventListener(type, handler) { (windowHandlers[type] = windowHandlers[type] || []).push(handler); },
    removeEventListener() {},
    MJStorage: {
      getAllItems: () => ({ braindump: [{ id: 'n1', title: 'Plan', text: 'ship the app' }], journal: [] })
    },
    AIProvider: {
      dispatchRequest: () => {
        const next = queued.shift();
        return next ? next.promise : Promise.resolve('An answer');
      }
    },
    escapeHTML: (s) => String(s),
    I18n: { t: (k) => k }
  };
  window.window = window;

  const sandbox = {
    window,
    document,
    console: { log() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    String,
    Object,
    Array,
    Error
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'ai-notes.js'), 'utf8'), sandbox);

  return {
    AINotes: window.AINotes,
    chat: document.getElementById('ask-notes-chat'),
    form: document.getElementById('ask-notes-form'),
    input: document.getElementById('ask-notes-input'),
    fireAuthChanged() {
      (windowHandlers['myjourney:auth-changed'] || []).forEach((h) => h());
    },
    deferAnswer() {
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      queued.push({ promise, resolve });
      return { resolve };
    }
  };
}

function ask(env, question) {
  env.input.value = question;
  return env.form._handlers.submit({ preventDefault() {} });
}

test('the conversation is cleared when the account changes', async () => {
  const env = setupEnv();
  env.AINotes.init();

  await ask(env, 'What did I plan?');
  assert.equal(env.chat.children.length, 2, 'the question and the answer are shown');

  env.fireAuthChanged();
  assert.equal(env.chat.children.length, 0, 'the conversation is gone after the account change');
});

test('an answer that arrives after the account change is not shown', async () => {
  const env = setupEnv();
  env.AINotes.init();

  const deferred = env.deferAnswer();
  const pending = ask(env, 'Still there?');
  assert.equal(env.chat.children.length, 2, 'the question and the thinking bubble are shown');

  env.fireAuthChanged();
  deferred.resolve('This belongs to the previous account');
  await pending;

  assert.equal(env.chat.children.length, 0, 'the late answer is dropped');
});

test('a question asked after the account change still works', async () => {
  const env = setupEnv();
  env.AINotes.init();

  const deferred = env.deferAnswer();
  const pending = ask(env, 'First question');
  env.fireAuthChanged();
  deferred.resolve('old answer');
  await pending;

  await ask(env, 'Second question');
  assert.equal(env.chat.children.length, 2, 'the new conversation shows its own question and answer');
});
