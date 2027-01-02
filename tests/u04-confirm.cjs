const test = require('node:test');
const assert = require('node:assert/strict');

module.exports = setup => {
  test('Keep editing preserves draft and rapid taps cannot discard twice', () => {
    const h = setup('ar', []);
    h.BrainDump.openNewThoughtModal('note');
    h.window.modalQuillInstance.simulateUserInput('Draft');
    h.BrainDump.discardCurrentModal();
    assert.ok(h.moreBtn.focused);
    h.confirm.onclick({ detail: 2 });
    assert.ok(h.dialog.classList.contains('active'));
    h.window.App.closeModal(h.dialog.id);
    assert.equal(h.modal.dataset.dirty, 'true');
    assert.equal(h.getClosedCount(), 0);
    h.discard();
    h.confirm.onclick({ detail: 0 });
    assert.equal(h.getClosedCount(), 1);
    assert.equal(h.store.length, 0);
  });

  test('Clean close needs no confirmation', () => {
    const h = setup('en', []);
    h.BrainDump.openNewThoughtModal('note');
    h.BrainDump.discardCurrentModal();
    assert.equal(h.dialog.classList.contains('active'), false);
    assert.equal(h.getClosedCount(), 1);
  });
};
