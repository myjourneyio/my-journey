const test = require('node:test');
const assert = require('node:assert/strict');

module.exports = setup => {
  function edited() {
    const h = setup('en', [{ id: 'a', type: 'checklist', text: '[ ] A',
      items: [{ id: 'i', text: 'A', completed: false }] }]);
    h.BrainDump.openThoughtModal('a');
    h.BrainDump.commitModalChecklist(h.modal, [{ id: 'i', text: 'A', completed: true }], { immediate: true });
    h.modal.dataset.dirty = 'true';
    assert.equal(h.store[0].items[0].completed, true);
    return h;
  }

  test("Conversion cannot roll back over synced text", () => {
    const h = edited();
    h.modal.dispatchEvent({ type: "click", target: h.document.getElementById("modal-convert-type-btn") });
    assert.equal(h.store[0].type, "note");
    h.store[0].text = "newer";
    h.discard();
    assert.equal(h.store[0].text, "newer");
    assert.equal(h.store[0].type, "note");
  });

  test('Rollback leaves independent metadata alone', () => {
    const h = edited();
    Object.assign(h.store[0], { pinned: true, tags: ['work'] });
    h.discard();
    assert.equal(h.store[0].items[0].completed, false);
    assert.equal(h.toasts.at(-1).message, 'Changes discarded');
    assert.equal(h.store[0].pinned, true);
    assert.deepEqual(h.store[0].tags, ['work']);
  });

  for (const change of [{ text: 'remote' }, { updatedAt: 'later' }, { binnedAt: 123 }, null]) {
    test('Discard skips changed or missing checklist ' + JSON.stringify(change), () => {
      const h = edited();
      if (change) Object.assign(h.store[0], change);
      else h.store.pop();
      h.window.MJStorage.updateItem = () => assert.fail('unexpected write');
      h.discard();
      const message = !change || change.binnedAt ? 'Note no longer available' : 'Saved version kept';
      assert.deepEqual(h.toasts.at(-1), { message, type: 'info' });
    });
  }

  test('A draft ID alone never authorizes deletion', () => {
    const h = setup('en', []);
    h.BrainDump.openNewThoughtModal('note');
    h.modal.dataset.id = h.window.MJStorage.addItem('mj_braindump', { text: 'synced' }).id;
    h.modal.dataset.dirty = 'true';
    h.discard();
    assert.equal(h.store[0].text, 'synced');
    assert.equal(h.toasts.at(-1).message, 'Saved version kept');
  });
};
