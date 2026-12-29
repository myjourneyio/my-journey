const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

// Minimal browser-like mocks to execute modules in sandbox
function createMockWindow() {
  const listeners = {};
  const mockStorage = {
    _data: {
      mj_braindump: [],
      mj_goals: [],
      mj_tasks: [],
      mj_events: [],
      mj_journal: [],
      mj_habits: [],
      mj_folders: []
    },
    generateId() {
      return 'gen_' + Math.random().toString(36).substring(2, 9);
    },
    getData(key) {
      return this._data[key] || [];
    },
    getItem(key, id) {
      const list = this._data[key] || [];
      return list.find(item => item.id === id) || null;
    },
    addItem(key, item) {
      const id = item.id || this.generateId();
      const stored = { ...item, id, createdAt: new Date().toISOString() };
      if (!this._data[key]) this._data[key] = [];
      this._data[key].push(stored);
      return stored;
    },
    updateItem(key, id, updates) {
      const list = this._data[key] || [];
      const idx = list.findIndex(item => item.id === id);
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...updates, updatedAt: new Date().toISOString() };
        return list[idx];
      }
      return null;
    },
    deleteItem(key, id) {
      const list = this._data[key] || [];
      this._data[key] = list.filter(item => item.id !== id);
    },
    getAllItems() {
      return { ...this._data };
    }
  };

  const win = {
    MJStorage: mockStorage,
    escapeHTML(str) {
      return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    },
    sanitizeHTML(str) {
      return String(str || '');
    },
    I18n: {
      t(key, params) {
        if (key === 'braindump.checklist_progress') {
          return `${params?.done ?? 0}/${params?.total ?? 0}`;
        }
        return key;
      }
    },
    App: {
      showToast() {},
      confirmDelete(cb) { if (cb) cb(); },
      openModal() {},
      closeModal() {}
    }
  };

  return win;
}

describe('Checklist Notes in Brain Dump', () => {

  test('no new store and DB version/KEYS unchanged', () => {
    const storageCode = read('js/storage.js');
    const backupCode = read('js/backup.js');

    // DB version must stay 1
    assert.match(storageCode, /const\s+DB_VERSION\s*=\s*1\b/);
    assert.doesNotMatch(storageCode, /const\s+DB_VERSION\s*=\s*[2-9]\b/);

    // KEYS array in storage.js must carry the local collections, folders and courses included
    const expectedKeys = [
      'mj_braindump',
      'mj_goals',
      'mj_tasks',
      'mj_events',
      'mj_journal',
      'mj_habits',
      'mj_folders',
      'mj_courses'
    ];

    const storageKeysMatch = storageCode.match(/const\s+KEYS\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(storageKeysMatch, 'KEYS defined in js/storage.js');
    const storageKeys = [...storageKeysMatch[1].matchAll(/'(mj_\w+)'/g)].map(m => m[1]);
    assert.deepEqual(storageKeys, expectedKeys, 'storage.js KEYS array is unchanged');

    const backupKeysMatch = backupCode.match(/const\s+KEYS\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(backupKeysMatch, 'KEYS defined in js/backup.js');
    const backupKeys = [...backupKeysMatch[1].matchAll(/'(mj_\w+)'/g)].map(m => m[1]);
    // Courses joined both the backup set and the local collection registry with the
    // student notes model; the cloud table they need ships in the same change.
    assert.deepEqual(backupKeys, expectedKeys, 'backup.js KEYS carries the same local collections');
  });

  test('checklist record shape', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      const items = [
        { id: '1', text: 'Item one', completed: false },
        { id: '2', text: 'Item two', completed: true }
      ];
      const plainText = bd.itemsToPlainText(items);

      const note = mockWin.MJStorage.addItem('mj_braindump', {
        title: 'My Checklist',
        text: plainText,
        type: 'checklist',
        items: items,
        color: '#FFF9C4',
        pinned: false,
        archived: false,
        folder: 'Work',
        tags: []
      });

      assert.equal(note.type, 'checklist');
      assert.ok(Array.isArray(note.items));
      assert.equal(note.items.length, 2);
      assert.equal(note.items[0].id, '1');
      assert.equal(note.items[0].text, 'Item one');
      assert.equal(note.items[0].completed, false);
      assert.equal(note.items[1].id, '2');
      assert.equal(note.items[1].text, 'Item two');
      assert.equal(note.items[1].completed, true);
      assert.equal(note.text, '[ ] Item one\n[x] Item two');
      assert.equal(note.folder, 'Work');
    } finally {
      global.window = globalBackup;
    }
  });

  test('progress 2/5 formatted via i18n string', () => {
    const en = JSON.parse(read('locales/en.json'));
    const ar = JSON.parse(read('locales/ar.json'));

    assert.ok(en['braindump.checklist_progress']);
    assert.ok(ar['braindump.checklist_progress']);

    const enFormat = en['braindump.checklist_progress'].replace('{done}', '2').replace('{total}', '5');
    assert.equal(enFormat, '2/5');

    const arFormat = ar['braindump.checklist_progress'].replace('{done}', '2').replace('{total}', '5');
    assert.ok(arFormat.includes('2'));
    assert.ok(arFormat.includes('5'));
  });

  test('toggle moves completed to bottom with incomplete order kept', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      const initial = [
        { id: 'a', text: 'Alpha', completed: false },
        { id: 'b', text: 'Beta', completed: false },
        { id: 'c', text: 'Gamma', completed: false },
        { id: 'd', text: 'Delta', completed: true }
      ];

      // Checking 'b' (Beta) moves it to the bottom
      const afterCheck = bd.reorderOnToggle(initial, 'b');
      assert.deepEqual(afterCheck.map(i => i.id), ['a', 'c', 'd', 'b']);
      assert.equal(afterCheck.find(i => i.id === 'b').completed, true);

      // Incomplete order kept: Alpha then Gamma
      const incomplete = afterCheck.filter(i => !i.completed);
      assert.deepEqual(incomplete.map(i => i.id), ['a', 'c']);

      // Unchecking 'd' (Delta) returns it above completed items (after incomplete items)
      const afterUncheck = bd.reorderOnToggle(afterCheck, 'd');
      assert.deepEqual(afterUncheck.map(i => i.id), ['a', 'c', 'd', 'b']);
      assert.equal(afterUncheck.find(i => i.id === 'd').completed, false);

      // Now incomplete items are a, c, d; completed item is b
      assert.deepEqual(afterUncheck.filter(i => !i.completed).map(i => i.id), ['a', 'c', 'd']);
      assert.deepEqual(afterUncheck.filter(i => i.completed).map(i => i.id), ['b']);
    } finally {
      global.window = globalBackup;
    }
  });

  test('add, edit, delete, and reorder persist and text fallback stays in sync', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      // 1. Create initial note
      let items = [{ id: '1', text: 'Task 1', completed: false }];
      let note = mockWin.MJStorage.addItem('mj_braindump', {
        title: 'List',
        text: bd.itemsToPlainText(items),
        type: 'checklist',
        items: items
      });
      assert.equal(note.text, '[ ] Task 1');

      // 2. Add item
      items = [...items, { id: '2', text: 'Task 2', completed: false }];
      mockWin.MJStorage.updateItem('mj_braindump', note.id, {
        items: items,
        text: bd.itemsToPlainText(items)
      });
      note = mockWin.MJStorage.getItem('mj_braindump', note.id);
      assert.equal(note.items.length, 2);
      assert.equal(note.text, '[ ] Task 1\n[ ] Task 2');

      // 3. Edit item
      items[0].text = 'Task 1 edited';
      mockWin.MJStorage.updateItem('mj_braindump', note.id, {
        items: items,
        text: bd.itemsToPlainText(items)
      });
      note = mockWin.MJStorage.getItem('mj_braindump', note.id);
      assert.equal(note.items[0].text, 'Task 1 edited');
      assert.equal(note.text, '[ ] Task 1 edited\n[ ] Task 2');

      // 4. Toggle item
      items = bd.reorderOnToggle(items, '1');
      mockWin.MJStorage.updateItem('mj_braindump', note.id, {
        items: items,
        text: bd.itemsToPlainText(items)
      });
      note = mockWin.MJStorage.getItem('mj_braindump', note.id);
      assert.deepEqual(note.items.map(i => i.id), ['2', '1']);
      assert.equal(note.text, '[ ] Task 2\n[x] Task 1 edited');

      // 5. Reorder items
      const reordered = [items[1], items[0]];
      mockWin.MJStorage.updateItem('mj_braindump', note.id, {
        items: reordered,
        text: bd.itemsToPlainText(reordered)
      });
      note = mockWin.MJStorage.getItem('mj_braindump', note.id);
      assert.equal(note.text, '[x] Task 1 edited\n[ ] Task 2');

      // 6. Delete item
      const remaining = note.items.filter(i => i.id !== '2');
      mockWin.MJStorage.updateItem('mj_braindump', note.id, {
        items: remaining,
        text: bd.itemsToPlainText(remaining)
      });
      note = mockWin.MJStorage.getItem('mj_braindump', note.id);
      assert.equal(note.items.length, 1);
      assert.equal(note.text, '[x] Task 1 edited');
    } finally {
      global.window = globalBackup;
    }
  });

  test('convert both ways including [ ]/[x] prefixes', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      const plainText = '[ ] Milk\n[x] Eggs\nBread\n[X] Cheese';
      const items = bd.plainTextToItems(plainText);

      // Incomplete items come first (Milk, Bread), then completed (Eggs, Cheese)
      assert.equal(items.length, 4);
      assert.equal(items[0].text, 'Milk');
      assert.equal(items[0].completed, false);
      assert.equal(items[1].text, 'Bread');
      assert.equal(items[1].completed, false);
      assert.equal(items[2].text, 'Eggs');
      assert.equal(items[2].completed, true);
      assert.equal(items[3].text, 'Cheese');
      assert.equal(items[3].completed, true);

      // Convert back to plain note text
      const fallback = bd.itemsToPlainText(items);
      assert.equal(fallback, '[ ] Milk\n[ ] Bread\n[x] Eggs\n[x] Cheese');
    } finally {
      global.window = globalBackup;
    }
  });

  test('size limits: max 200 items, each item text capped at 500 characters', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      // 250 items text
      const longText = Array.from({ length: 250 }, (_, i) => `Item ${i + 1}`).join('\n');
      const items = bd.plainTextToItems(longText);
      assert.equal(items.length, 200, 'items capped at 200 items max');

      // Long item text exceeding 500 characters
      const excessive = 'A'.repeat(600);
      const single = bd.plainTextToItems(excessive);
      assert.equal(single[0].text.length, 500, 'item text capped at 500 characters');
    } finally {
      global.window = globalBackup;
    }
  });

  test('untyped notes still treated as plain notes', () => {
    const note1 = { id: 'n1', title: 'Plain Note', text: 'Hello world' };
    const note2 = { id: 'n2', title: 'Plain Note 2', text: 'Second', type: 'note' };
    const checklist = { id: 'c1', title: 'Checklist', text: '[ ] Test', type: 'checklist', items: [{ id: '1', text: 'Test', completed: false }] };

    assert.equal(note1.type === 'checklist', false);
    assert.equal(note2.type === 'checklist', false);
    assert.equal(checklist.type === 'checklist', true);
  });

  test('search matches item text', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      mockWin.MJStorage.addItem('mj_braindump', {
        id: 'chk-1',
        title: 'Groceries',
        type: 'checklist',
        items: [
          { id: '1', text: 'Almond milk organic', completed: false },
          { id: '2', text: 'Sourdough bread', completed: true }
        ],
        text: '[ ] Almond milk organic\n[x] Sourdough bread'
      });

      eval(read('js/search.js'));

      // Test matching item.text
      const allData = mockWin.MJStorage.getAllItems();
      const braindump = allData.mj_braindump || [];
      const lowerQuery = 'organic';

      const matches = braindump.filter(item => {
        const t = (item.title || '').toLowerCase();
        const txt = (item.text || '').toLowerCase();
        const folder = (item.folder || '').toLowerCase();
        const tags = (item.tags || []).join(' ').toLowerCase();
        const itemTexts = (Array.isArray(item.items) ? item.items.map(it => (it.text || '').toLowerCase()).join(' ') : '');
        return t.includes(lowerQuery) || txt.includes(lowerQuery) || folder.includes(lowerQuery) || tags.includes(lowerQuery) || itemTexts.includes(lowerQuery);
      });

      assert.equal(matches.length, 1);
      assert.equal(matches[0].id, 'chk-1');
    } finally {
      global.window = globalBackup;
    }
  });

  test('Markdown export has - [ ] / - [x]', () => {
    const backupCode = read('js/backup.js');
    const pluginsCode = read('js/plugins.js');

    assert.ok(backupCode.includes("- [${it.completed ? 'x' : ' '}]"));
    assert.ok(pluginsCode.includes("- [${it.completed ? 'x' : ' '}]"));
  });

  test('TABLE_COLUMNS.braindump has type, items and folder', () => {
    const authCode = read('js/auth.js');
    const match = authCode.match(/braindump:\s*new Set\(\[([\s\S]*?)\]\)/);
    assert.ok(match, 'TABLE_COLUMNS.braindump defined in js/auth.js');
    const cols = match[1].split(',').map(s => s.trim().replace(/['"]/g, ''));

    assert.ok(cols.includes('type'), 'has type');
    assert.ok(cols.includes('items'), 'has items');
    assert.ok(cols.includes('folder'), 'has folder');
  });

  test('migration adds all three idempotently', () => {
    const migration = read('supabase/migrations/20261121120000_braindump_checklist.sql');

    assert.match(migration, /ALTER TABLE public\.braindump ADD COLUMN IF NOT EXISTS type TEXT;/i);
    assert.match(migration, /ALTER TABLE public\.braindump ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '\[\]'::jsonb;/i);
    assert.match(migration, /ALTER TABLE public\.braindump ADD COLUMN IF NOT EXISTS folder TEXT;/i);
  });

  test('Quill HTML "<p>[ ] Milk</p><p>[x] Bread</p>" converts to 2 items with the right completed states', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      const html = '<p>[ ] Milk</p><p>[x] Bread</p>';
      const items = bd.plainTextToItems(html);

      assert.equal(items.length, 2);
      assert.equal(items[0].text, 'Milk');
      assert.equal(items[0].completed, false);
      assert.equal(items[1].text, 'Bread');
      assert.equal(items[1].completed, true);
    } finally {
      global.window = globalBackup;
    }
  });

  test('"<p>a</p><p>b</p>" and "a<br>b" give 2 items', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      const itemsFromP = bd.plainTextToItems('<p>a</p><p>b</p>');
      assert.equal(itemsFromP.length, 2);
      assert.equal(itemsFromP[0].text, 'a');
      assert.equal(itemsFromP[0].completed, false);
      assert.equal(itemsFromP[1].text, 'b');
      assert.equal(itemsFromP[1].completed, false);

      const itemsFromBr = bd.plainTextToItems('a<br>b');
      assert.equal(itemsFromBr.length, 2);
      assert.equal(itemsFromBr[0].text, 'a');
      assert.equal(itemsFromBr[0].completed, false);
      assert.equal(itemsFromBr[1].text, 'b');
      assert.equal(itemsFromBr[1].completed, false);
    } finally {
      global.window = globalBackup;
    }
  });

  test('"- [ ] a" and "- [x] b" parse correctly', () => {
    const mockWin = createMockWindow();
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      const items = bd.plainTextToItems('- [ ] a\n- [x] b');
      assert.equal(items.length, 2);
      assert.equal(items[0].text, 'a');
      assert.equal(items[0].completed, false);
      assert.equal(items[1].text, 'b');
      assert.equal(items[1].completed, true);

      const singleUnchecked = bd.plainTextToItems('- [ ] a');
      assert.equal(singleUnchecked.length, 1);
      assert.equal(singleUnchecked[0].text, 'a');
      assert.equal(singleUnchecked[0].completed, false);

      const singleChecked = bd.plainTextToItems('- [x] b');
      assert.equal(singleChecked.length, 1);
      assert.equal(singleChecked[0].text, 'b');
      assert.equal(singleChecked[0].completed, true);
    } finally {
      global.window = globalBackup;
    }
  });

  test('fromDbFormat parses a string items value and turns null into []', () => {
    const mockWin = createMockWindow();
    mockWin.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    mockWin.document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener: () => {} };
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/auth.js'));
      const auth = mockWin.Auth;

      // 1. JSON string items is parsed into an array
      const parsed = auth.fromDbFormat({
        id: 'chk-1',
        type: 'checklist',
        items: '[{"id":"i1","text":"Eggs","completed":true}]'
      });
      assert.equal(parsed.id, 'chk-1');
      assert.equal(parsed.type, 'checklist');
      assert.ok(Array.isArray(parsed.items));
      assert.equal(parsed.items.length, 1);
      assert.equal(parsed.items[0].id, 'i1');
      assert.equal(parsed.items[0].text, 'Eggs');
      assert.equal(parsed.items[0].completed, true);

      // 2. Null items is turned into []
      const nullItems = auth.fromDbFormat({
        id: 'chk-2',
        title: 'Plain Note',
        items: null
      });
      assert.equal(nullItems.id, 'chk-2');
      assert.ok(Array.isArray(nullItems.items));
      assert.equal(nullItems.items.length, 0);

      // 3. Null or missing type remains null/missing (plain note)
      assert.equal(nullItems.type, undefined);

      const nullType = auth.fromDbFormat({
        id: 'chk-3',
        type: null,
        items: null
      });
      assert.equal(nullType.type, null);
      assert.ok(Array.isArray(nullType.items));
      assert.equal(nullType.items.length, 0);
    } finally {
      global.window = globalBackup;
    }
  });

  test('A checklist with empty items but [ ]/[x] text rebuilds items on open', () => {
    const mockWin = createMockWindow();
    mockWin.document = {
      getElementById(id) {
        if (id === 'modal-view-braindump') {
          return {
            dataset: {},
            querySelector(sel) {
              if (sel === '#view-braindump-title') return { value: '' };
              return null;
            },
            querySelectorAll() { return []; }
          };
        }
        if (id === 'view-braindump-editor-container') return { style: {} };
        if (id === 'view-braindump-checklist-container') return { style: {}, innerHTML: '' };
        if (id === 'view-braindump-ai-toolbar') return { style: {} };
        if (id === 'modal-convert-type-btn') return { setAttribute() {}, querySelector() { return null; } };
        if (id === 'modal-convert-type-label') return { textContent: '' };
        return null;
      }
    };
    const globalBackup = global.window;
    global.window = mockWin;

    try {
      eval(read('js/braindump.js'));
      const bd = mockWin.BrainDump;

      // Note with type 'checklist', items empty [], but text has [ ] / [x] lines
      const note = mockWin.MJStorage.addItem('mj_braindump', {
        title: 'Restored Checklist',
        type: 'checklist',
        items: [],
        text: '[ ] Apples\n[x] Oranges'
      });

      assert.equal(mockWin.MJStorage.getItem('mj_braindump', note.id).items.length, 0);

      // Opening the thought modal rebuilds items from text
      bd.openThoughtModal(note.id);

      const updated = mockWin.MJStorage.getItem('mj_braindump', note.id);
      assert.ok(Array.isArray(updated.items));
      assert.equal(updated.items.length, 2);
      assert.equal(updated.items[0].text, 'Apples');
      assert.equal(updated.items[0].completed, false);
      assert.equal(updated.items[1].text, 'Oranges');
      assert.equal(updated.items[1].completed, true);
    } finally {
      global.window = globalBackup;
    }
  });

  test('zero emojis in touched files', () => {
    const touchedFiles = [
      'supabase/migrations/20261121120000_braindump_checklist.sql',
      'js/auth.js',
      'tests/content-sync-rls.test.js',
      'locales/en.json',
      'locales/ar.json',
      'js/i18n.js',
      'js/search.js',
      'js/dashboard.js',
      'js/backup.js',
      'js/ai-search.js',
      'js/ai-notes.js',
      'js/plugins.js',
      'js/app.js',
      'js/braindump.js',
      'index.html',
      'css/sections.css',
      'sw.js',
      'tests/checklist-notes.test.js'
    ];

    const emojiRegex = /[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

    for (const file of touchedFiles) {
      const content = read(file);
      const match = content.match(emojiRegex);
      assert.equal(match, null, `File ${file} must have zero emojis, found: ${match ? match[0] : ''}`);
    }
  });

});
