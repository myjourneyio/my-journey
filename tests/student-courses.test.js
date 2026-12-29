const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

function loadCourses(seed) {
  const store = Object.assign({}, seed || {});
  global.localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; }
  };
  global.window = {};
  delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'courses.js'))];
  require(path.join(__dirname, '..', 'js', 'courses.js'));
  return { Courses: global.window.Courses, store };
}

test('course ids are generated once and stay stable across reads', () => {
  const { Courses } = loadCourses();
  const created = Courses.createCourse({ name: 'Organic Chemistry', code: 'CHEM 201', term: 'fall', year: 2026 });
  assert.ok(created.id.startsWith('crs_'), 'course id must carry the crs_ prefix');
  const again = Courses.getCourses()[0];
  assert.strictEqual(again.id, created.id, 'id must not change between reads');
  assert.strictEqual(again.name, 'Organic Chemistry');
  assert.strictEqual(again.code, 'CHEM 201');
  assert.strictEqual(again.term, 'fall');
  assert.strictEqual(again.year, 2026);
  assert.strictEqual(again.archived, false);
});

test('rename keeps the id and duplicate names do not create a second course', () => {
  const { Courses } = loadCourses();
  const a = Courses.createCourse({ name: 'Physics' });
  const renamed = Courses.renameCourse(a.id, 'Physics II');
  assert.strictEqual(renamed.id, a.id);
  assert.strictEqual(renamed.name, 'Physics II');
  const dup = Courses.createCourse({ name: 'Physics II' });
  assert.strictEqual(dup.id, a.id, 'same name must reuse the existing course');
  assert.strictEqual(Courses.getCourses({ includeArchived: true }).length, 1);
});

test('semester normalizes to a known term and a sane year', () => {
  const { Courses } = loadCourses();
  const c = Courses.createCourse({ name: 'Stats', term: 'Winter', year: '1999' });
  assert.strictEqual(c.term, '', 'unknown term must not be stored');
  assert.strictEqual(c.year, null, 'out of range year must not be stored');
  const ok = Courses.createCourse({ name: 'Stats II', term: 'Spring', year: '2027' });
  assert.strictEqual(ok.term, 'spring');
  assert.strictEqual(ok.year, 2027);
});

test('folder migration creates one course per folder, assigns palette colours and is idempotent', () => {
  const notes = [
    { id: 'n1', folder: 'Ideas', title: 'first' },
    { id: 'n2', folder: 'Work', title: 'second' },
    { id: 'n3', folder: '', title: 'unfiled' },
    { id: 'n4', folder: 'Ideas', title: 'third' }
  ];
  const { Courses, store } = loadCourses({ mj_braindump: JSON.stringify(notes) });
  const first = Courses.migrateFromFolders(['Ideas', 'Work', 'Personal']);
  assert.strictEqual(first.created.length, 3);
  assert.strictEqual(first.relinked, 3, 'three notes carried a matching folder');
  const courses = Courses.getCourses();
  const colours = courses.map(c => c.color);
  assert.strictEqual(new Set(colours).size, 3, 'each new course gets its own palette colour');
  const saved = JSON.parse(store.mj_braindump);
  const ideas = courses.filter(c => c.name === 'Ideas')[0];
  assert.strictEqual(saved.filter(n => n.folder === 'Ideas').every(n => n.courseId === ideas.id), true);
  assert.strictEqual(saved.filter(n => n.id === 'n3')[0].courseId, undefined, 'unfiled note stays uncoursed');

  const second = Courses.migrateFromFolders(['Ideas', 'Work', 'Personal']);
  assert.strictEqual(second.created.length, 0, 'second run must not create duplicates');
  assert.strictEqual(Courses.getCourses({ includeArchived: true }).length, 3);
});

test('archive hides a course but keeps its notes, and delete reports the notes it orphans', () => {
  const { Courses } = loadCourses({ mj_braindump: JSON.stringify([{ id: 'n1', folder: 'Work' }]) });
  const m = Courses.migrateFromFolders(['Work']);
  const id = m.courses[0].id;
  Courses.archiveCourse(id);
  assert.strictEqual(Courses.getCourses().length, 0, 'archived course is hidden from the default list');
  assert.strictEqual(Courses.getCourses({ includeArchived: true }).length, 1);
  assert.strictEqual(Courses.notesForCourse(id).length, 1, 'archiving keeps the notes');
  Courses.unarchiveCourse(id);
  assert.strictEqual(Courses.getCourses().length, 1);
  const result = Courses.deleteCourse(id);
  assert.strictEqual(result.deleted, true);
  assert.deepStrictEqual(result.affectedNotes, ['n1']);
  assert.strictEqual(Courses.getCourses({ includeArchived: true }).length, 0);
});
