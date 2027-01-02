const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const searchSource = fs.readFileSync(path.join(ROOT, 'js', 'search.js'), 'utf8');

test('search indexes course records before matching notes', () => {
  assert.match(searchSource, /courseById\[course\.id\] = course/, 'courses must be indexed by id for the note filter');
  const indexIdx = searchSource.indexOf('courseById[course.id] = course');
  const filterIdx = searchSource.indexOf('const noteMatches = braindump.filter');
  assert.ok(indexIdx > 0 && indexIdx < filterIdx, 'the course index must be built before notes are filtered');
});

test('a note matches on its course name and code', () => {
  assert.match(searchSource, /const courseText = keywordText\(course \? \[course\.name, course\.code\]/, 'course name and code must feed the match text');
  assert.match(searchSource, /courseText\.includes\(lowerQuery\)/, 'the note filter must test the course text');
});

test('a course note shows the course name instead of the folder', () => {
  assert.match(searchSource, /const noteCourse = item\.courseId/, 'the result row must resolve the course');
  assert.match(searchSource, /if \(noteCourse\) metaBadge/, 'the course badge must take precedence over the folder badge');
  assert.match(searchSource, /data-lucide="graduation-cap"/, 'the course badge needs its own icon');
});
