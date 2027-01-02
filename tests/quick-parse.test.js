const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const QuickParse = require('../js/quick-parse.js');

const ROOT = path.resolve(__dirname, '..');
const NOW_FRI = new Date(2026, 10, 27, 12, 0, 0); // Fri 27 Nov 2026 (local)
const NOW_MON = new Date(2026, 10, 23, 12, 0, 0); // Mon 23 Nov 2026 (local)

test('QuickParse EN date tokens: today, tomorrow variants, day after tomorrow, weekdays, durations, month/numeric', () => {
  assert.deepEqual(
    (() => {
      const r = QuickParse.parse('Buy milk tomorrow', { now: NOW_FRI });
      return { title: r.title, dueDate: r.dueDate, priority: r.priority };
    })(),
    { title: 'Buy milk', dueDate: '2026-11-28', priority: '' }
  );

  for (const tok of ['today', 'tod', 'tonight']) {
    const r = QuickParse.parse(`Standup ${tok}`, { now: NOW_FRI });
    assert.equal(r.dueDate, '2026-11-27', `${tok} must resolve to today`);
    assert.equal(r.title, 'Standup');
  }

  for (const tok of ['tomorrow', 'tmr', 'tmrw', 'tom']) {
    const r = QuickParse.parse(`Ship build ${tok}`, { now: NOW_FRI });
    assert.equal(r.dueDate, '2026-11-28', `${tok} must resolve to tomorrow`);
    assert.equal(r.title, 'Ship build');
  }

  const dat = QuickParse.parse('Dentist day after tomorrow', { now: NOW_FRI });
  assert.equal(dat.dueDate, '2026-11-29');
  assert.equal(dat.title, 'Dentist');

  // Weekdays on Fri 27 Nov 2026 -> fri / this friday / next friday all point to Fri 4 Dec
  const callFri = QuickParse.parse('Call mom fri', { now: NOW_FRI });
  assert.equal(callFri.dueDate, '2026-12-04');
  assert.equal(callFri.title, 'Call mom');

  assert.equal(QuickParse.parse('Call mom this friday', { now: NOW_FRI }).dueDate, '2026-12-04');
  assert.equal(QuickParse.parse('Call mom next friday', { now: NOW_FRI }).dueDate, '2026-12-04');
  assert.equal(QuickParse.parse('Church sun', { now: NOW_FRI }).dueDate, '2026-11-29');
  assert.equal(QuickParse.parse('Sync mon', { now: NOW_FRI }).dueDate, '2026-11-30');
  assert.equal(QuickParse.parse('Hike sat', { now: NOW_FRI }).dueDate, '2026-11-28');

  // Weekdays on Mon 23 Nov 2026 -> fri/this friday gives Fri 27 Nov, next friday pushes out to Fri 4 Dec
  assert.equal(QuickParse.parse('Call mom fri', { now: NOW_MON }).dueDate, '2026-11-27');
  assert.equal(QuickParse.parse('Call mom this friday', { now: NOW_MON }).dueDate, '2026-11-27');
  assert.equal(QuickParse.parse('Call mom next friday', { now: NOW_MON }).dueDate, '2026-12-04');
  assert.equal(QuickParse.parse('Run every friday', { now: NOW_MON }).dueDate, '');

  // Relative phrases & durations
  const nextWeek = QuickParse.parse('Retro next week', { now: NOW_FRI });
  assert.equal(nextWeek.dueDate, '2026-12-04');
  assert.equal(nextWeek.title, 'Retro');

  const in3Days = QuickParse.parse('Pay rent in 3 days', { now: NOW_FRI });
  assert.equal(in3Days.dueDate, '2026-11-30');
  assert.equal(in3Days.title, 'Pay rent');

  assert.equal(QuickParse.parse('Sprint in 2 weeks', { now: NOW_FRI }).dueDate, '2026-12-11');
  assert.equal(QuickParse.parse('Audit in 1 month', { now: NOW_FRI }).dueDate, '2026-12-27');

  const nextMonth = QuickParse.parse('Tax review next month', { now: NOW_FRI });
  assert.equal(nextMonth.dueDate, '2026-12-27');
  assert.equal(nextMonth.title, 'Tax review');

  // Month-end clamping: Jan 31 -> Feb 28 (non-leap) and Feb 29 (leap)
  assert.equal(QuickParse.parse('Check next month', { now: new Date(2025, 0, 31, 12, 0, 0) }).dueDate, '2025-02-28');
  assert.equal(QuickParse.parse('Check next month', { now: new Date(2024, 0, 31, 12, 0, 0) }).dueDate, '2024-02-29');

  // Day-first & named month & ISO dates
  assert.equal(QuickParse.parse('Trip jan 27', { now: NOW_FRI }).dueDate, '2027-01-27');
  assert.equal(QuickParse.parse('Trip 27 jan', { now: NOW_FRI }).dueDate, '2027-01-27');
  assert.equal(QuickParse.parse('Trip 27/1', { now: NOW_FRI }).dueDate, '2027-01-27');
  assert.equal(QuickParse.parse('Trip jan 5', { now: NOW_FRI }).dueDate, '2027-01-05');
  assert.equal(QuickParse.parse('Release 2026-12-03', { now: NOW_FRI }).dueDate, '2026-12-03');
  assert.equal(QuickParse.parse('Release 2026-12-03', { now: NOW_FRI }).title, 'Release');
});

test('QuickParse EN priorities, false positives, ignore ranges, last-win, and single-token preservation', () => {
  const repP1 = QuickParse.parse('Report p1', { now: NOW_FRI });
  assert.equal(repP1.title, 'Report');
  assert.equal(repP1.priority, 'high');

  const taskLow = QuickParse.parse('Cleanup !low', { now: NOW_FRI });
  assert.equal(taskLow.title, 'Cleanup');
  assert.equal(taskLow.priority, 'low');

  assert.equal(QuickParse.parse('Triage !high', { now: NOW_FRI }).priority, 'high');
  assert.equal(QuickParse.parse('Triage !medium', { now: NOW_FRI }).priority, 'medium');
  assert.equal(QuickParse.parse('Triage p2', { now: NOW_FRI }).priority, 'medium');
  assert.equal(QuickParse.parse('Triage p3', { now: NOW_FRI }).priority, 'low');

  // False positives must NOT trigger matches
  const mayCall = QuickParse.parse('may I call', { now: NOW_FRI });
  assert.equal(mayCall.dueDate, '');
  assert.equal(mayCall.priority, '');
  assert.equal(mayCall.matches.length, 0);
  assert.equal(mayCall.title, 'may I call');

  const monthly = QuickParse.parse('Create monthly report', { now: NOW_FRI });
  assert.equal(monthly.dueDate, '');
  assert.equal(monthly.priority, '');
  assert.deepEqual(monthly.matches, []);
  assert.equal(monthly.title, 'Create monthly report');

  // Ignore range keeps token in title while keeping remaining tokens active
  const textWithIgnore = 'Buy milk tomorrow p1';
  const tomStart = textWithIgnore.indexOf('tomorrow');
  const tomEnd = tomStart + 'tomorrow'.length;
  const ignored = QuickParse.parse(textWithIgnore, {
    now: NOW_FRI,
    ignore: [[tomStart, tomEnd]]
  });
  assert.equal(ignored.dueDate, '');
  assert.equal(ignored.priority, 'high');
  assert.equal(ignored.title, 'Buy milk tomorrow');

  const ignoredObj = QuickParse.parse(textWithIgnore, {
    now: NOW_FRI,
    ignore: [{ start: tomStart, end: tomEnd }]
  });
  assert.equal(ignoredObj.dueDate, '');
  assert.equal(ignoredObj.title, 'Buy milk tomorrow');

  // Last-win for two dates / two priorities
  const twoDates = QuickParse.parse('Meet today or tomorrow', { now: NOW_FRI });
  assert.equal(twoDates.dueDate, '2026-11-28');
  assert.equal(twoDates.matches.filter((m) => m.type === 'date').length, 1);

  const twoPrios = QuickParse.parse('Review !low p1', { now: NOW_FRI });
  assert.equal(twoPrios.priority, 'high');
  assert.equal(twoPrios.matches.filter((m) => m.type === 'priority').length, 1);

  // Token-only input preserves original text as title with empty parsed fields
  const tomOnly = QuickParse.parse('tomorrow', { now: NOW_FRI });
  assert.equal(tomOnly.title, 'tomorrow');
  assert.equal(tomOnly.dueDate, '');
  assert.equal(tomOnly.priority, '');
  assert.deepEqual(tomOnly.matches, []);

  assert.deepEqual(QuickParse.parse('   ', { now: NOW_FRI }), {
    title: '',
    dueDate: '',
    priority: '',
    matches: []
  });
  assert.deepEqual(QuickParse.parse(null, { now: NOW_FRI }), {
    title: '',
    dueDate: '',
    priority: '',
    matches: []
  });
});

test('QuickParse AR tokens, mixed EN/AR, kind=goal priority skip, and tashkeel/tatweel original offsets', () => {
  const arMilk = QuickParse.parse('اشتري حليب بكرة', { now: NOW_FRI });
  assert.equal(arMilk.title, 'اشتري حليب');
  assert.equal(arMilk.dueDate, '2026-11-28');

  const arTanween = QuickParse.parse('موعد الطبيب غداً', { now: NOW_FRI });
  assert.equal(arTanween.title, 'موعد الطبيب');
  assert.equal(arTanween.dueDate, '2026-11-28');

  assert.equal(QuickParse.parse('سفر بعد غد', { now: NOW_FRI }).dueDate, '2026-11-29');
  assert.equal(QuickParse.parse('سفر بعد بكرة', { now: NOW_FRI }).dueDate, '2026-11-29');
  assert.equal(QuickParse.parse('اجتماع يوم الأحد', { now: NOW_FRI }).dueDate, '2026-11-29');
  assert.equal(QuickParse.parse('اجتماع يوم الأحد', { now: NOW_FRI }).title, 'اجتماع');

  assert.equal(QuickParse.parse('تقييم الجمعة القادمة', { now: NOW_MON }).dueDate, '2026-12-04');
  assert.equal(QuickParse.parse('تقييم الجمعة الجاية', { now: NOW_MON }).dueDate, '2026-12-04');
  assert.equal(QuickParse.parse('متابعة بعد يومين', { now: NOW_FRI }).dueDate, '2026-11-29');
  assert.equal(QuickParse.parse('متابعة بعد ٣ أيام', { now: NOW_FRI }).dueDate, '2026-11-30');
  assert.equal(QuickParse.parse('تسليم خلال أسبوعين', { now: NOW_FRI }).dueDate, '2026-12-11');
  assert.equal(QuickParse.parse('مراجعة الأسبوع القادم', { now: NOW_FRI }).dueDate, '2026-12-04');
  assert.equal(QuickParse.parse('مراجعة الشهر القادم', { now: NOW_FRI }).dueDate, '2026-12-27');

  assert.equal(QuickParse.parse('سفر ٢٧/١', { now: NOW_FRI }).dueDate, '2027-01-27');
  assert.equal(QuickParse.parse('موعد 5 كانون الثاني', { now: NOW_FRI }).dueDate, '2027-01-05');
  assert.equal(QuickParse.parse('موعد 5 يناير', { now: NOW_FRI }).dueDate, '2027-01-05');

  const arP1 = QuickParse.parse('تقرير p1', { now: NOW_FRI });
  assert.equal(arP1.title, 'تقرير');
  assert.equal(arP1.priority, 'high');

  const arUrgent = QuickParse.parse('إرسال الملف !عاجل', { now: NOW_FRI });
  assert.equal(arUrgent.title, 'إرسال الملف');
  assert.equal(arUrgent.priority, 'high');

  assert.equal(QuickParse.parse('متابعة !مهم', { now: NOW_FRI }).priority, 'high');
  assert.equal(QuickParse.parse('متابعة !عادي', { now: NOW_FRI }).priority, 'medium');

  // Bare Arabic priority adjectives without ! must NOT match
  const bareImportant = QuickParse.parse('مهم جدا', { now: NOW_FRI });
  assert.equal(bareImportant.priority, '');
  assert.equal(bareImportant.matches.length, 0);
  assert.equal(bareImportant.title, 'مهم جدا');

  // Mixed EN + AR
  const mixed = QuickParse.parse('meeting الأحد p2', { now: NOW_FRI });
  assert.equal(mixed.title, 'meeting');
  assert.equal(mixed.dueDate, '2026-11-29');
  assert.equal(mixed.priority, 'medium');

  // kind: 'goal' skips priority tokens completely
  const goal = QuickParse.parse('Launch product p1 !high tomorrow', {
    now: NOW_FRI,
    kind: 'goal'
  });
  assert.equal(goal.title, 'Launch product p1 !high');
  assert.equal(goal.dueDate, '2026-11-28');
  assert.equal(goal.priority, '');
  assert.equal(goal.matches.every((m) => m.type === 'date'), true);

  // Offsets must index into ORIGINAL string even with tashkeel and tatweel
  const tashkeelText = 'قراءةُ الكِتَابِ غَــداً !عاجِــل';
  const tashkeelRes = QuickParse.parse(tashkeelText, { now: NOW_FRI });
  assert.equal(tashkeelRes.dueDate, '2026-11-28');
  assert.equal(tashkeelRes.priority, 'high');
  assert.equal(tashkeelRes.title, 'قراءةُ الكِتَابِ');
  assert.equal(tashkeelRes.matches.length, 2);
  for (const m of tashkeelRes.matches) {
    assert.equal(tashkeelText.slice(m.start, m.end), m.text);
  }
  const dateMatch = tashkeelRes.matches.find((m) => m.type === 'date');
  const keepTashkeelDate = QuickParse.parse(tashkeelText, {
    now: NOW_FRI,
    ignore: [[dateMatch.start, dateMatch.end]]
  });
  assert.equal(keepTashkeelDate.dueDate, '');
  assert.equal(keepTashkeelDate.title, 'قراءةُ الكِتَابِ غَــداً');
});

test('QuickParse month/year boundaries and DST non-drift without toISOString', () => {
  // Dec 31 -> tomorrow crosses into next year
  const dec31 = new Date(2026, 11, 31, 12, 0, 0);
  assert.equal(QuickParse.parse('Celebrate tomorrow', { now: dec31 }).dueDate, '2027-01-01');
  assert.equal(QuickParse.parse('Sprint in 3 days', { now: new Date(2026, 11, 30, 12, 0, 0) }).dueDate, '2027-01-02');

  // Month-end boundary
  const oct31 = new Date(2026, 9, 31, 12, 0, 0);
  assert.equal(QuickParse.parse('Rent tomorrow', { now: oct31 }).dueDate, '2026-11-01');

  // Leap year Feb 29
  assert.equal(QuickParse.parse('Leap 29 feb', { now: NOW_FRI }).dueDate, '2028-02-29');

  // Across US/EU DST spring-forward and fall-back dates using local Y/M/D arithmetic
  assert.equal(QuickParse.parse('Deploy in 3 days', { now: new Date(2026, 2, 7, 12, 0, 0) }).dueDate, '2026-03-10');
  assert.equal(QuickParse.parse('Deploy in 3 days', { now: new Date(2026, 9, 31, 12, 0, 0) }).dueDate, '2026-11-03');
  assert.equal(QuickParse.parse('Early tomorrow', { now: new Date(2026, 10, 1, 0, 5, 0) }).dueDate, '2026-11-02');

  const src = fs.readFileSync(path.join(ROOT, 'js', 'quick-parse.js'), 'utf8');
  assert.equal(src.includes('toISOString'), false, 'js/quick-parse.js must not use toISOString()');
});

test('QuickParse clock times stay in the title; اليوم and بكرة still set the date', () => {
  const at5 = QuickParse.parse('Call dentist at 5pm', { now: NOW_FRI });
  assert.equal(at5.title, 'Call dentist at 5pm');
  assert.equal(at5.dueDate, '');
  assert.equal(at5.priority, '');
  assert.deepEqual(at5.matches, []);

  const spaced = QuickParse.parse('Call dentist at 5 pm', { now: NOW_FRI });
  assert.equal(spaced.title, 'Call dentist at 5 pm');
  assert.equal(spaced.dueDate, '');

  const halfHour = QuickParse.parse('standup 5:30pm tomorrow', { now: NOW_FRI });
  assert.equal(halfHour.title, 'standup 5:30pm');
  assert.equal(halfHour.dueDate, '2026-11-28');
  assert.equal(halfHour.priority, '');

  const friAt5 = QuickParse.parse('Call mom fri at 5pm', { now: NOW_FRI });
  assert.equal(friAt5.title, 'Call mom at 5pm');
  assert.equal(friAt5.dueDate, '2026-12-04');

  const nextWeekAt5 = QuickParse.parse('Retro next week at 5pm !high', { now: NOW_FRI });
  assert.equal(nextWeekAt5.title, 'Retro at 5pm');
  assert.equal(nextWeekAt5.dueDate, '2026-12-04');
  assert.equal(nextWeekAt5.priority, 'high');

  const dinner = QuickParse.parse('dinner at 7pm p1', { now: NOW_FRI });
  assert.equal(dinner.title, 'dinner at 7pm');
  assert.equal(dinner.dueDate, '');
  assert.equal(dinner.priority, 'high');

  const onlyTime = QuickParse.parse('5pm', { now: NOW_FRI });
  assert.equal(onlyTime.title, '5pm');
  assert.equal(onlyTime.dueDate, '');
  assert.equal(onlyTime.priority, '');

  const arEvening = QuickParse.parse('موعد 5 مساءً', { now: NOW_FRI });
  assert.equal(arEvening.title, 'موعد 5 مساءً');
  assert.equal(arEvening.dueDate, '');
  assert.equal(arEvening.priority, '');

  const arToday = QuickParse.parse('اشتري حليب اليوم', { now: NOW_FRI });
  assert.equal(arToday.title, 'اشتري حليب');
  assert.equal(arToday.dueDate, '2026-11-27');

  const arTodayTime = QuickParse.parse('اجتماع اليوم الساعة 5', { now: NOW_FRI });
  assert.equal(arTodayTime.title, 'اجتماع الساعة 5');
  assert.equal(arTodayTime.dueDate, '2026-11-27');

  const arTodayPri = QuickParse.parse('تقرير اليوم !عاجل', { now: NOW_FRI });
  assert.equal(arTodayPri.title, 'تقرير');
  assert.equal(arTodayPri.dueDate, '2026-11-27');
  assert.equal(arTodayPri.priority, 'high');

  const arTomorrow = QuickParse.parse('اتصل بكرة', { now: NOW_FRI });
  assert.equal(arTomorrow.title, 'اتصل');
  assert.equal(arTomorrow.dueDate, '2026-11-28');

  const junk = QuickParse.parse('not a real date xyzzy', { now: NOW_FRI });
  assert.equal(junk.title, 'not a real date xyzzy');
  assert.equal(junk.dueDate, '');
  assert.equal(junk.priority, '');
  assert.deepEqual(junk.matches, []);
});
