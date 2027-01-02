/**
 * Dictation must use the language the app is showing.
 *
 * Recognition was initialised with a fixed en-US, so an Arabic user's speech went
 * to an English recognizer and came back unusable.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');

function load(locale) {
  let instance = null;
  class FakeRecognition {
    constructor() { this.lang = ''; instance = this; }
    start() {}
    stop() {}
  }
  const window = {
    SpeechRecognition: FakeRecognition,
    I18n: { getLocale: () => locale }
  };
  window.window = window;
  const sandbox = { window, console: { log() {}, warn() {}, error() {} }, Error, String };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'voice.js'), 'utf8'), sandbox);
  window.Voice.init();
  return { Voice: window.Voice, recognition: () => instance };
}

test('an Arabic interface dictates in Arabic', () => {
  const { Voice, recognition } = load('ar');
  Voice.start(() => {}, () => {});
  assert.equal(recognition().lang, 'ar');
});

test('an English interface keeps US English', () => {
  const { Voice, recognition } = load('en');
  Voice.start(() => {}, () => {});
  assert.equal(recognition().lang, 'en-US');
});

test('the language follows a change made after init', () => {
  let locale = 'en';
  let instance = null;
  class FakeRecognition {
    constructor() { this.lang = ''; instance = this; }
    start() {}
    stop() {}
  }
  const window = { SpeechRecognition: FakeRecognition, I18n: { getLocale: () => locale } };
  window.window = window;
  const sandbox = { window, console: { log() {}, warn() {}, error() {} }, Error, String };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'voice.js'), 'utf8'), sandbox);
  window.Voice.init();
  assert.equal(instance.lang, 'en-US');

  locale = 'ar';
  window.Voice.start(() => {}, () => {});
  assert.equal(instance.lang, 'ar', 'the recognizer is reconfigured on start');
});
