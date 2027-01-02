const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function loadBrainDump() {
  const window = {};
  const sandbox = { window, console, setTimeout, clearTimeout, Date, Math, JSON };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('js/braindump.js'), sandbox, { filename: 'js/braindump.js' });
  return window.BrainDump;
}

test('the course filter keeps only notes of the chosen course', () => {
  const BrainDump = loadBrainDump();
  const notes = [
    { id: 'n1', courseId: 'crs_a' },
    { id: 'n2', courseId: 'crs_b' },
    { id: 'n3' },
    { id: 'n4', courseId: '' }
  ];
  const onlyA = BrainDump.filterNotesByCourse(notes, 'crs_a');
  assert.strictEqual(onlyA.length, 1, 'only the matching course survives');
  assert.strictEqual(onlyA[0].id, 'n1');
  assert.strictEqual(BrainDump.filterNotesByCourse(notes, null).length, 4, 'no course selected shows every note');
  assert.strictEqual(BrainDump.filterNotesByCourse(notes, 'crs_missing').length, 0, 'an unknown course matches nothing');
  assert.strictEqual(BrainDump.filterNotesByCourse(null, 'crs_a').length, 0, 'a missing list is not an error');
});

test('selecting a course is tracked as list state next to the folder', () => {
  const BrainDump = loadBrainDump();
  assert.strictEqual(BrainDump.getCourse(), null, 'the list starts on all courses');
  BrainDump.selectCourse('crs_b');
  assert.strictEqual(BrainDump.getCourse(), 'crs_b');
  BrainDump.selectCourse(null);
  assert.strictEqual(BrainDump.getCourse(), null);
});

test('the notes list renders a course strip that composes with the folder strip', () => {
  const src = read('js/braindump.js');
  assert.match(src, /let currentCourse = null/, 'the list keeps its own course selection');
  assert.match(src, /data-course-id="\$\{window\.escapeHTML\(c\.id\)\}"/, 'each course pill carries its id');
  assert.match(src, /data-all-courses/, 'the strip needs an all-courses pill');
  assert.ok(src.includes('filterNotesByCourse(filtered, currentCourse)'), 'the course filter runs on the already folder-filtered list');
  const folderIdx = src.indexOf("if (currentFolder !== null) {");
  const courseIdx = src.indexOf('filterNotesByCourse(filtered, currentCourse)');
  assert.ok(folderIdx > 0 && folderIdx < courseIdx, 'folder first, then course, so the two filters compose');
  assert.match(src, /if \(currentCourse !== null && !courses\.some/, 'a deleted or archived course must not strand the filter');
});

test('a note card shows its course chip instead of the folder tag', () => {
  const src = read('js/braindump.js');
  assert.match(src, /const courseChip = courseChipHtml\(courseById\(thought\.courseId\)\)/, 'the card resolves its course record');
  assert.match(src, /data-lucide="graduation-cap"/, 'the course chip has its own icon');
  const listUse = src.indexOf('${courseChip || (folderLabel');
  assert.ok(listUse > 0, 'the course chip takes precedence over the folder tag on a card');
  const gridUse = src.indexOf('${courseChip || (folderLabel', listUse + 1);
  assert.ok(gridUse > listUse, 'both the list row and the grid card show the chip');
});

test('the note editor offers a course picker and saves the choice', () => {
  const html = read('index.html');
  assert.ok(html.includes('id="view-braindump-course"'), 'the note editor must carry a course picker');
  const src = read('js/braindump.js');
  assert.match(src, /populateCourseSelect\(document\.getElementById\('view-braindump-course'\), item\.courseId \|\| ''\)/, 'editing a note preselects its course');
  assert.match(src, /let preselectedCourse = currentCourse \|\| '';/, 'a new note starts from the active course filter');
  assert.match(src, /populateCourseSelect\(document\.getElementById\('view-braindump-course'\), preselectedCourse\)/, 'a new note inherits the active course filter or linked folder course');
  assert.match(src, /const courseId = courseEl \? \(courseEl\.value \|\| ''\) : '';/, 'saving reads the picker');
  assert.match(src, /mergeEditor\(modal, currentItem, title, folder, color, courseId\)/, 'an edit writes the course through the merge path');
  assert.match(src, /saveModalChecklist\(id, title, folder, color, \{ silent, courseId \}\)/, 'a checklist save writes the course too');
  assert.match(src, /courseId: item\.courseId \|\| ''/, 'the merge comparison includes the course');
});

test('a task can be linked to a course and shows the chip', () => {
  const src = read('js/tasks.js');
  assert.ok(src.includes('id="task-course"'), 'the task form needs a course picker');
  assert.match(src, /courseSelectOptions\(task\.courseId\)/, 'the picker preselects the task course');
  assert.match(src, /updates\.courseId = courseId/, 'editing a task can change its course');
  assert.match(src, /addItem\('mj_tasks', \{ title, description, category, dueDate, priority, courseId,/, 'a new task stores its course');
  assert.match(src, /\$\{courseChipHtml\(taskItem\)\}/, 'the task card renders the course chip');
  assert.match(src, /edit\.controls = \[titleInput, descInput, catInput, dueInput, priority, courseInput\]/, 'the course picker joins the tracked form controls');
});

test('the course UI strings exist in both languages in all four places', () => {
  const keys = ['courses.all_courses', 'courses.filter_label', 'courses.no_course', 'courses.select_course'];
  const en = JSON.parse(read('locales/en.json'));
  const ar = JSON.parse(read('locales/ar.json'));
  const I18n = require(path.join(ROOT, 'js', 'i18n.js'));
  for (const key of keys) {
    assert.strictEqual(typeof en[key], 'string', `locales/en.json is missing ${key}`);
    assert.strictEqual(typeof ar[key], 'string', `locales/ar.json is missing ${key}`);
    assert.strictEqual(typeof I18n.locales.en[key], 'string', `js/i18n.js EN is missing ${key}`);
    assert.strictEqual(typeof I18n.locales.ar[key], 'string', `js/i18n.js AR is missing ${key}`);
  }
});

test('the course strip and chip are styled for both themes and RTL', () => {
  const css = read('css/sections.css');
  assert.ok(css.includes('.course-tab-pill'), 'course pills need styles');
  assert.ok(css.includes('.course-tab-pill.active'), 'the active course pill needs a distinct state');
  assert.ok(css.includes('.course-chip'), 'the course chip needs styles');
  assert.ok(css.includes('.note-course-select'), 'the editor course picker needs styles');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right/.test(css.slice(css.indexOf('.course-bar-container'), css.indexOf('.note-course-select') + 200)), 'course styles must use logical properties for RTL');
});

test('the quick capture task sheet can assign a course at creation time', () => {
  const src = read('js/quick-capture.js');
  assert.ok(src.includes("class=\"qc-course-select\""), 'the quick capture chips row needs a course select');
  assert.match(src, /courseSelect: q\('\.qc-course-select'\)/, 'the select must be collected with the other refs');
  assert.match(src, /courseId: \(ctx\.refs && ctx\.refs\.courseSelect\)/, 'the created task must carry the chosen course');
  assert.match(src, /if \(ctx\.refs\.courseSelect\) ctx\.refs\.courseSelect\.value = ''/, 'the course clears after a task is saved');
  assert.match(src, /const courseGroupHtml = courseOptions\.length \?/, 'no courses means no course chip');
});

test('course sync wiring is present but must not ship before its table exists', () => {
  const auth = read('js/auth.js');
  const storage = read('js/storage.js');
  assert.match(auth, /mj_courses: 'courses'/, 'KEY_TO_TABLE must carry mj_courses');
  assert.match(auth, /courses: new Set\(\['id', 'user_id', 'created_at', 'updated_at', 'deleted', 'name', 'code', 'term', 'year', 'color', 'archived'\]\)/, 'the sync payload needs a column allowlist for courses');
  assert.match(auth, /const SAVED_ITEM_KEYS = \[[^\]]*'mj_courses'[^\]]*\]/, 'a user whose only data is courses is not a new user');
  assert.match(storage, /const KEYS = \[[^\]]*'mj_courses'[^\]]*\]/, 'courses belong in the local collection registry');
  assert.ok(fs.existsSync(path.join(ROOT, 'supabase/migrations/20261229000000_courses_content_sync.sql')), 'the courses table migration must be committed with this wiring');
});
