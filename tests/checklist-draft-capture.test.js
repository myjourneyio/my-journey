/**
 * Source-level guards for the checklist draft path.
 *
 * The draft used to be captured with the "new checklist items" flag, so edits to an
 * existing checklist were stored as an empty list, and the restore path reopened the
 * stored record without the draft's rows. Both paths live inside the module's
 * lifecycle listeners, which need a full DOM to exercise, so this file guards the
 * two decisions at the source level instead of claiming behavioural coverage.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'braindump.js'), 'utf8');

test('the lifecycle draft captures the checklist rows the editor shows', () => {
  assert.ok(
    source.includes('const items = type === \'checklist\' ? modalChecklistState(modal).items : null;'),
    'the draft must read the open checklist, not the new-items list'
  );
  assert.ok(
    !source.includes('getModalChecklistItems(modal, id, true) : null'),
    'capturing with the new-items flag loses edits to an existing checklist'
  );
});

test('restoring a draft for an existing checklist reopens it with the draft rows', () => {
  assert.ok(
    source.includes('openThoughtModal(draft.id, restoredItems ? { ...stored, items: restoredItems } : undefined);'),
    'the stored record must be opened with the draft rows'
  );
});
