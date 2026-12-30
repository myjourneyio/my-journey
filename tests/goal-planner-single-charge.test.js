/**
 * Tapping "generate plan" twice must not send two chargeable AI requests.
 * The first answer would be thrown away and both would cost credits.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function boot() {
  let calls = 0;
  let release = null;
  const window = {
    App: { showToast() {}, prefersReducedMotion: () => false },
    MJStorage: { getItem: () => null, updateItem() {}, getData: () => [], setData() {} },
    AIProvider: {
      planGoal: () => {
        calls++;
        return new Promise((resolve) => { release = () => resolve('{"milestones":[{"text":"Step one"}]}'); });
      },
      planGoalLocal: () => ({ goalTitle: 'x', milestones: [{ text: 'Local step' }] }),
      safeParseJSON: (text, fallback) => { try { return JSON.parse(text); } catch (e) { return fallback; } }
    }
  };
  const document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'goals.js'), 'utf8'), { window, document });
  return { Goals: window.Goals, calls: () => calls, release: () => release && release() };
}

const context = {
  getValues: () => ({ title: 'Learn Arabic', description: '', category: '', deadline: '' }),
  isCurrentGoalForm: () => true
};

test('a second tap while the first plan request is running is ignored', async () => {
  const { Goals, calls, release } = boot();

  const first = Goals.launchGoalPlanner(context);
  const second = Goals.launchGoalPlanner(context);

  assert.equal(calls(), 1, 'only one chargeable request was sent');

  release();
  await Promise.all([first, second]);
});

test('after the first settles a new tap is allowed again', async () => {
  const { Goals, calls, release } = boot();

  const first = Goals.launchGoalPlanner(context);
  release();
  await first;

  const second = Goals.launchGoalPlanner(context);
  assert.equal(calls(), 2, 'the guard is released once the request settles');
  release();
  await second;
});
