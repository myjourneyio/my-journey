/**
 * Counted phrases need the right Arabic form: one is يوم واحد, two are يومان,
 * three to ten are أيام, and eleven or more is يومًا. The interface used to build
 * these strings from one template, so "2 أيام" and "11 أيام" both went out wrong.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const I18n = require(path.join(ROOT, 'js', 'i18n.js'));

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

test('Arabic counted phrases use the singular, dual, paucal and plural forms', () => {
  I18n.setLocale('ar');
  try {
    assert.equal(I18n.tCount('goals.days_left', 1, { days: 1 }), 'متبقي يوم واحد');
    assert.equal(I18n.tCount('goals.days_left', 2, { days: 2 }), 'متبقي يومان');
    assert.equal(I18n.tCount('goals.days_left', 3, { days: 3 }), 'متبقي 3 أيام');
    assert.equal(I18n.tCount('goals.days_left', 10, { days: 10 }), 'متبقي 10 أيام');
    assert.equal(I18n.tCount('goals.days_left', 11, { days: 11 }), 'متبقي 11 يومًا');
    assert.equal(I18n.tCount('goals.days_left', 30, { days: 30 }), 'متبقي 30 يومًا');

    assert.equal(I18n.tCount('progress.streak_count', 1, { count: 1 }), 'سلسلة إنجاز يوم واحد');
    assert.equal(I18n.tCount('progress.streak_count', 2, { count: 2 }), 'سلسلة إنجاز يومين');
    assert.equal(I18n.tCount('progress.streak_count', 5, { count: 5 }), 'سلسلة إنجاز 5 أيام');
    assert.equal(I18n.tCount('progress.streak_count', 12, { count: 12 }), 'سلسلة إنجاز 12 يومًا');

    assert.equal(I18n.tCount('braindump.ticked_items_count', 1, { count: 1 }), '+ عنصر واحد مكتمل');
    assert.equal(I18n.tCount('braindump.ticked_items_count', 2, { count: 2 }), '+ عنصران مكتملان');
    assert.equal(I18n.tCount('braindump.ticked_items_count', 4, { count: 4 }), '+ 4 عناصر مكتملة');
    assert.equal(I18n.tCount('braindump.ticked_items_count', 15, { count: 15 }), '+ 15 عنصرًا مكتملًا');
  } finally {
    I18n.setLocale('en');
  }
});

test('English counted phrases split only one from the rest', () => {
  I18n.setLocale('en');
  assert.equal(I18n.tCount('goals.days_left', 1, { days: 1 }), '1 day left');
  assert.equal(I18n.tCount('goals.days_left', 2, { days: 2 }), '2 days left');
  assert.equal(I18n.tCount('goals.days_left', 11, { days: 11 }), '11 days left');
  assert.equal(I18n.tCount('progress.streak_count', 1, { count: 1 }), '1-day streak');
  assert.equal(I18n.tCount('progress.streak_count', 4, { count: 4 }), '4-day streak');
  assert.equal(I18n.tCount('braindump.ticked_items_count', 1, { count: 1 }), '+ 1 ticked item');
  assert.equal(I18n.tCount('braindump.ticked_items_count', 3, { count: 3 }), '+ 3 ticked items');
});

test('every counted form exists in both locale files and the embedded dictionaries', () => {
  const en = readJson('locales/en.json');
  const ar = readJson('locales/ar.json');
  const families = ['goals.days_left', 'progress.streak_count', 'braindump.ticked_items_count'];
  const forms = ['_single', '_two', '_few', '_many'];

  for (const family of families) {
    for (const form of forms) {
      const key = family + form;
      assert.ok(Object.prototype.hasOwnProperty.call(en, key), `locales/en.json is missing ${key}`);
      assert.ok(Object.prototype.hasOwnProperty.call(ar, key), `locales/ar.json is missing ${key}`);
      assert.ok(Object.prototype.hasOwnProperty.call(I18n.locales.en, key), `js/i18n.js EN is missing ${key}`);
      assert.ok(Object.prototype.hasOwnProperty.call(I18n.locales.ar, key), `js/i18n.js AR is missing ${key}`);
    }
    // The Arabic dual and plural must not read like the paucal, or the count is wrong.
    assert.notEqual(ar[family + '_two'], ar[family + '_few'], `${family}_two must not repeat the paucal`);
    assert.notEqual(ar[family + '_many'], ar[family + '_few'], `${family}_many must not repeat the paucal`);
  }

  assert.equal(ar['quick_capture.remove_milestone_numbered'], 'إزالة المحطة {number}');
  assert.equal(ar['goals.milestone_numbered'], 'المحطة {number}');
  assert.equal(en['quick_capture.remove_milestone_numbered'], 'Remove milestone {number}');
  assert.equal(en['goals.milestone_numbered'], 'Milestone {number}');
});

// Source guard: the three counted strings are rendered deep inside module closures, so
// these assertions check that the call sites route through the count helper at all. The
// form selection itself is covered by the tCount tests above.
test('goal deadlines, habit streaks and checklist summaries route through the count helper', () => {
  const goals = fs.readFileSync(path.join(ROOT, 'js', 'goals.js'), 'utf8');
  const progress = fs.readFileSync(path.join(ROOT, 'js', 'progress.js'), 'utf8');
  const braindump = fs.readFileSync(path.join(ROOT, 'js', 'braindump.js'), 'utf8');

  assert.match(goals, /tCount\('goals\.days_left', days, \{ days \}/);
  assert.doesNotMatch(goals, /t\('goals\.days_left', \{ days \}\)/);
  assert.match(progress, /tCount\('progress\.streak_count', streak, \{ count: streak \}/);
  assert.match(braindump, /tCount\('braindump\.ticked_items_count', tickedCount, \{ count: tickedCount \}/);
});
