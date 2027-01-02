const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Goal progress counters keep only the newest update for each card', () => {
  let change;
  let now = 0;
  let reducedMotion = false;
  const frames = [];
  const container = { addEventListener(type, listener) { if (type === 'change') change = listener; } };
  const items = Object.fromEntries(['a', 'b'].map(id => [id, {
    id, status: 'active', milestones: [{ id: 'one', completed: false }, { id: 'two', completed: false }]
  }]));
  const window = { App: { prefersReducedMotion: () => reducedMotion }, MJStorage: {
    getItem(key, id) { return items[id]; },
    updateItem(key, id, updates) { Object.assign(items[id], updates); }
  } };
  const document = { getElementById(id) { return id === 'section-goals' ? container : null; } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/goals.js'), 'utf8'), {
    window, document, performance: { now: () => now }, requestAnimationFrame(fn) { frames.push(fn); }
  });
  window.Goals.init();

  function card(id) {
    const percent = { textContent: '0%' };
    const bar = { value: '0', setAttribute(name, value) { this.value = String(value); } };
    const node = { dataset: { id }, querySelector(selector) {
      return { '.goal-percent-text': percent, '.progress-bar': bar }[selector] || null;
    } };
    return {
      inspect: () => [percent.textContent, bar.value],
      toggle(milestone, checked) {
        change({ target: { classList: { contains: name => name === 'ms-checkbox' },
          dataset: { id: milestone }, checked, closest: selector => selector === '.goal-card' ? node : null } });
      }
    };
  }
  function frameAt(time) {
    now = time;
    frames.splice(0).forEach(fn => fn(time));
  }

  const first = card('a');
  const other = card('b');
  first.toggle('one', true);
  other.toggle('one', true);
  first.toggle('one', false);
  frameAt(700);
  assert.deepEqual(first.inspect(), ['0%', '0']);
  assert.deepEqual(other.inspect(), ['50%', '50']);
  assert.equal(items.a.milestones[0].completed, false);

  first.toggle('one', true);
  frameAt(850);
  assert.notEqual(first.inspect()[0], '50%');
  first.toggle('two', true);
  frameAt(1400);
  assert.notEqual(first.inspect()[0], '50%', 'superseded frame cannot write the previous target');
  frameAt(1600);
  assert.deepEqual(first.inspect(), ['100%', '100']);
  assert.equal(items.a.status, 'completed');
  assert.equal(frames.length, 0);

  reducedMotion = true;
  first.toggle('one', false);
  assert.deepEqual(first.inspect(), ['50%', '50'], 'reduced motion skips the numeric animation immediately');
  assert.equal(frames.length, 0, 'reduced motion does not schedule a frame');

  reducedMotion = false;
  first.toggle('two', false);
  frameAt(1690);
  assert.notEqual(first.inspect()[0], '0%');
  reducedMotion = true;
  frameAt(1710);
  assert.deepEqual(first.inspect(), ['0%', '0'], 'enabling reduce while moving settles at the target');
  assert.equal(frames.length, 0);
});
