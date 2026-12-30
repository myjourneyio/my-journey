/**
 * Dictation must hand the editor only the words it just finalized.
 *
 * The recognizer reports cumulative results, and both editors insert whatever
 * string they are handed, so passing the whole transcript each time repeated
 * everything already dictated ("Buy milk" then "Buy milk Call Sam").
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadVoice(startImpl) {
  let instance = null;
  class FakeRecognition {
    constructor() {
      this.continuous = false;
      this.interimResults = false;
      this.lang = '';
      instance = this;
    }
    start() {
      if (startImpl) startImpl();
    }
    stop() {}
  }

  const window = { SpeechRecognition: FakeRecognition };
  window.window = window;
  const sandbox = {
    window,
    console: { log() {}, warn() {}, error() {} },
    Error,
    String
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'voice.js'), 'utf8'), sandbox);
  window.Voice.init();
  return { Voice: window.Voice, recognition: () => instance };
}

function resultEvent(resultIndex, results) {
  return { resultIndex, results };
}

test('each finalized phrase is handed over once, not the whole transcript', () => {
  const { Voice, recognition } = loadVoice();
  const seen = [];
  Voice.start((final, interim) => seen.push({ final, interim }), () => {});

  const rec = recognition();
  // First phrase finalized.
  rec.onresult(resultEvent(0, [{ isFinal: true, 0: { transcript: 'Buy milk ' } }]));
  // The recognizer then reports both results again, with a new finalized one.
  rec.onresult(resultEvent(1, [
    { isFinal: true, 0: { transcript: 'Buy milk ' } },
    { isFinal: true, 0: { transcript: 'Call Sam ' } }
  ]));
  // An interim result carries no finalized text.
  rec.onresult(resultEvent(2, [
    { isFinal: true, 0: { transcript: 'Buy milk ' } },
    { isFinal: true, 0: { transcript: 'Call Sam ' } },
    { isFinal: false, 0: { transcript: 'and then' } }
  ]));

  assert.deepEqual(seen.map((s) => s.final), ['Buy milk ', 'Call Sam ', ''], 'only new words each time');
  assert.equal(seen[2].interim, 'and then');
});

test('inserting what the editor is handed does not repeat earlier words', () => {
  const { Voice, recognition } = loadVoice();
  let editor = '';
  Voice.start((final, interim) => {
    if (final && !interim) editor += final;
  }, () => {});

  const rec = recognition();
  rec.onresult(resultEvent(0, [{ isFinal: true, 0: { transcript: 'Buy milk ' } }]));
  rec.onresult(resultEvent(1, [
    { isFinal: true, 0: { transcript: 'Buy milk ' } },
    { isFinal: true, 0: { transcript: 'Call Sam ' } }
  ]));

  assert.equal(editor, 'Buy milk Call Sam ');
});

test('onEnd still receives the whole transcript', () => {
  const { Voice, recognition } = loadVoice();
  let ended = null;
  Voice.start(() => {}, (final) => { ended = final; });

  const rec = recognition();
  rec.onresult(resultEvent(0, [{ isFinal: true, 0: { transcript: 'Hello ' } }]));
  rec.onresult(resultEvent(1, [
    { isFinal: true, 0: { transcript: 'Hello ' } },
    { isFinal: true, 0: { transcript: 'there ' } }
  ]));
  rec.onend();

  assert.equal(ended, 'Hello there ');
});

test('a recognizer that refuses to start does not leave the app recording', () => {
  const { Voice } = loadVoice(() => { throw new Error('not-allowed'); });
  let reported = null;
  Voice.start(() => {}, () => {}, (err) => { reported = err; });

  assert.equal(Voice.isRecording, false, 'recording is not claimed');
  assert.ok(reported && /not-allowed/.test(reported.message), 'the failure is reported');
});
