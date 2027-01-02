const test = require('node:test');
const fs = require('node:fs');
const assert = require('node:assert');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

function loadCourses(seed, ownerId) {
  const store = Object.assign({}, seed || {});
  global.localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; }
  };
  global.window = ownerId ? { Auth: { getUser() { return { id: ownerId }; } } } : {};
  delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'courses.js'))];
  require(path.join(__dirname, '..', 'js', 'courses.js'));
  return { Courses: global.window.Courses, store };
}

const OWNER = '7f2c1a44-1111-4c2d-9f00-2a1b3c4d5e6f';
const OTHER_OWNER = '9e8d7c66-2222-4b3a-8e11-3c2d4e5f6a7b';

test('a folder-derived course id is the same on every device, and differs per owner', () => {
  const a = loadCourses({}, OWNER).Courses;
  const b = loadCourses({}, OWNER).Courses;
  const idA = a.deterministicId(OWNER, 'Organic Chemistry');
  const idB = b.deterministicId(OWNER, 'Organic Chemistry');
  assert.strictEqual(idA, idB, 'the same owner and folder must give the same id on any device');
  assert.match(idA, /^crs_[0-9a-f]{16}$/, 'deterministic ids keep the crs_ prefix and a fixed width');
  assert.strictEqual(a.deterministicId(OWNER, '  organic   CHEMISTRY '), idA, 'case and spacing must not fork the id');
  assert.notStrictEqual(a.deterministicId(OTHER_OWNER, 'Organic Chemistry'), idA, 'two students with the same folder name must not collide');
  assert.strictEqual(a.deterministicId('', 'Organic Chemistry'), null, 'no owner means no shared id, so a local profile keeps a random one');
});

test('two devices that migrate the same folders converge on one course each', () => {
  const deviceA = loadCourses({}, OWNER);
  const deviceB = loadCourses({}, OWNER);
  deviceA.Courses.migrateFromFolders(['Ideas', 'Work']);
  deviceB.Courses.migrateFromFolders(['Ideas', 'Work']);

  const idsA = deviceA.Courses.getCourses({ includeArchived: true }).map(c => c.id).sort();
  const idsB = deviceB.Courses.getCourses({ includeArchived: true }).map(c => c.id).sort();
  assert.deepStrictEqual(idsA, idsB, 'both devices must end up with the same course ids');
  assert.strictEqual(idsA.length, 2, 'one course per folder, no duplicates');
});

test('profiles that already hold random ids for the same folder collapse to one course', () => {
  // Two devices migrated before the deterministic id existed: same folder name, different ids.
  const courses = [
    { id: 'crs_zzz999', name: 'Ideas', color: '#10B981', archived: false, createdAt: 1, updatedAt: 1 },
    { id: 'crs_aaa111', name: 'ideas', color: '#5B7FFF', archived: false, createdAt: 2, updatedAt: 2 }
  ];
  const notes = [
    { id: 'n1', folder: 'Ideas', courseId: 'crs_zzz999' },
    { id: 'n2', folder: 'Ideas', courseId: 'crs_aaa111' },
    { id: 'n3', folder: 'Ideas' }
  ];
  const { Courses, store } = loadCourses({ mj_courses: JSON.stringify(courses), mj_braindump: JSON.stringify(notes) }, OWNER);

  const result = Courses.migrateFromFolders(['Ideas']);
  assert.strictEqual(result.merged, 1, 'the duplicate must be collapsed');
  assert.strictEqual(result.mergedNotes, 1, 'the note on the losing course must be repointed');

  const visible = Courses.getCourses();
  assert.strictEqual(visible.length, 1, 'one course is visible after the merge');
  const survivor = visible[0];
  assert.strictEqual(survivor.id, 'crs_aaa111', 'the lowest id wins, so every device picks the same winner');

  const savedNotes = JSON.parse(store.mj_braindump);
  const onSurvivor = savedNotes.filter(n => n.courseId === survivor.id).map(n => n.id).sort();
  assert.deepStrictEqual(onSurvivor, ['n1', 'n2', 'n3'], 'both notes now belong to the surviving course, and the unfiled one joins it');
  assert.strictEqual(savedNotes.filter(n => n.id === 'n3')[0].courseId, survivor.id, 'the unmigrated note joins the survivor too');

  const archived = Courses.getCourses({ includeArchived: true }).filter(c => c.archived);
  assert.strictEqual(archived.length, 1, 'the loser is archived, not deleted, so no device has to trust a delete');
  assert.strictEqual(archived[0].id, 'crs_zzz999');

  const again = Courses.migrateFromFolders(['Ideas']);
  assert.strictEqual(again.merged, 0, 'a second boot must change nothing');
  assert.strictEqual(Courses.getCourses().length, 1);
});

test('two courses that share a name but not a term are left alone', () => {
  const courses = [
    { id: 'crs_one', name: 'Physics', term: 'fall', year: 2026, archived: false },
    { id: 'crs_two', name: 'Physics', term: 'spring', year: 2027, archived: false }
  ];
  const { Courses } = loadCourses({ mj_courses: JSON.stringify(courses) }, OWNER);
  const result = Courses.reconcileDuplicates();
  assert.strictEqual(result.merged, 0, 'same name in different semesters is two real courses');
  assert.strictEqual(Courses.getCourses().length, 2);
});

test('a merge keeps the fields the losing course was the only one to carry', () => {
  const courses = [
    { id: 'crs_a', name: 'Calculus', term: 'fall', year: 2026, archived: false },
    { id: 'crs_b', name: 'Calculus', code: 'MATH 101', term: 'fall', year: 2026, archived: false }
  ];
  const { Courses } = loadCourses({ mj_courses: JSON.stringify(courses) }, OWNER);
  Courses.reconcileDuplicates();
  const survivor = Courses.getCourse('crs_a');
  assert.strictEqual(survivor.code, 'MATH 101', 'a code only the duplicate carried must survive the merge');
  assert.strictEqual(survivor.term, 'fall');
  assert.strictEqual(survivor.year, 2026);
});

test('a course survives a round trip through the cloud timestamps', () => {
  // Postgres returns timestamptz as an ISO string; the store keeps epoch milliseconds.
  const isoRow = { id: 'crs_rt', name: 'Organic Chemistry', createdAt: '2026-12-29T09:00:00.000Z', updatedAt: '2026-12-29T09:30:00.000Z', archived: false };
  const { Courses } = loadCourses({ mj_courses: JSON.stringify([isoRow]) }, OWNER);
  const course = Courses.getCourse('crs_rt');
  assert.strictEqual(course.createdAt, Date.parse('2026-12-29T09:00:00.000Z'), 'an ISO created_at must become epoch ms, not today');
  assert.strictEqual(course.updatedAt, Date.parse('2026-12-29T09:30:00.000Z'));
});

test('the courses upload converts epoch timestamps for a timestamptz column', () => {
  const auth = read('js/auth.js');
  assert.match(auth, /if \(table === 'courses'\)/, 'toDbFormat needs a courses branch');
  assert.match(auth, /snakeObj\[key\] = new Date\(value\)\.toISOString\(\)/, 'epoch milliseconds must be sent as an ISO string');
});
