const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// Helper to create an isolated browser-like environment for StarterContent tests
function createEnvironment() {
  const store = {};
  const localStorageMock = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
    removeItem(k) { delete store[k]; },
    clear() { Object.keys(store).forEach(k => delete store[k]); },
    key(i) { return Object.keys(store)[i] || null; },
    get length() { return Object.keys(store).length; }
  };

  const collections = {
    mj_braindump: [],
    mj_goals: [],
    mj_tasks: [],
    mj_habits: [],
    mj_journal: [],
    mj_events: [],
    mj_folders: []
  };

  let idCounter = 1;
  const storageMock = {
    getData(key) {
      return (collections[key] || []).slice();
    },
    setData(key, list) {
      collections[key] = (list || []).slice();
      localStorageMock.setItem(key, JSON.stringify(collections[key]));
      return collections[key];
    },
    setLocalData(key, list) {
      collections[key] = (list || []).slice();
      localStorageMock.setItem(key, JSON.stringify(collections[key]));
      return collections[key];
    },
    replaceLocal(key, list) {
      return this.setLocalData(key, list);
    },
    getItem(key, id) {
      const list = collections[key] || [];
      return list.find(item => item && item.id === id) || null;
    },
    updateItem(key, id, updates) {
      const list = collections[key] || [];
      const index = list.findIndex(i => i && i.id === id);
      if (index === -1) return null;
      const existing = list[index];
      const updatedItem = {
        ...existing,
        ...updates,
        updatedAt: new Date().toISOString()
      };
      if ((existing && (existing.isStarter || existing.is_starter)) || updatedItem.isStarter || updatedItem.is_starter) {
        delete updatedItem.isStarter;
        delete updatedItem.is_starter;
      }
      list[index] = updatedItem;
      this.setData(key, list);
      return updatedItem;
    },
    addItem(key, item) {
      const list = collections[key] || (collections[key] = []);
      const newItem = {
        ...item,
        id: item.id || ('id-' + idCounter++),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      list.push(newItem);
      this.setData(key, list);
      return newItem;
    },
    deleteItem(key, id) {
      const list = collections[key] || [];
      collections[key] = list.filter(item => item && item.id !== id);
      this.setData(key, collections[key]);
    },
    generateId() {
      return 'gen-' + idCounter++;
    },
    ready() {
      return Promise.resolve();
    },
    isReady() {
      return true;
    }
  };

  const documentMock = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    documentElement: { classList: { add() {}, remove() {} } }
  };

  const windowMock = {
    localStorage: localStorageMock,
    MJStorage: storageMock,
    I18n: null,
    Auth: null,
    SupabaseClient: null,
    document: documentMock,
    navigator: { onLine: true },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true
  };

  return { store, localStorageMock, collections, storageMock, documentMock, windowMock };
}

test('seeds once on empty store and creates all required starter items', async () => {
  const env = createEnvironment();
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  // Load i18n
  delete require.cache[require.resolve('../js/i18n.js')];
  const I18n = require('../js/i18n.js');
  global.window.I18n = I18n;

  // Load starter content
  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');

  assert.strictEqual(StarterContent.isSeeded(), false);

  // Jan 31 at 23:59 in Los Angeles is already Feb 1 in UTC.
  const originalTZ = process.env.TZ;
  const RealDate = global.Date;
  const fixedNow = RealDate.parse('2025-02-01T07:59:00Z');
  let seeded;
  try {
    process.env.TZ = 'America/Los_Angeles';
    global.Date = class extends RealDate {
      constructor(...args) {
        super(...(args.length ? args : [fixedNow]));
      }
      static now() { return fixedNow; }
    };
    seeded = await StarterContent.init();
  } finally {
    global.Date = RealDate;
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  }
  assert.strictEqual(seeded, true, 'init() must return true on fresh empty store');
  assert.strictEqual(StarterContent.isSeeded(), true);
  assert.strictEqual(env.localStorageMock.getItem('starterSeeded'), 'true');

  // Verify notes (Brain Dump)
  const notes = env.storageMock.getData('mj_braindump');
  assert.strictEqual(notes.length, 3, 'Must seed 3 starter notes');
  assert.ok(notes.every(n => n.isStarter === true), 'Every starter note must have isStarter: true');
  assert.strictEqual(notes[0].title, 'Welcome to My Journey');
  assert.strictEqual(notes[1].title, 'How to use Brain Dump');
  assert.strictEqual(notes[2].title, 'Tips: folders, search and shortcuts');

  // Verify goal with 3 milestones (one done, two not done)
  const goals = env.storageMock.getData('mj_goals');
  assert.strictEqual(goals.length, 1, 'Must seed 1 goal');
  assert.strictEqual(goals[0].isStarter, true);
  assert.strictEqual(goals[0].title, 'Build a daily habit');
  assert.strictEqual(goals[0].milestones.length, 3, 'Goal must have 3 milestones');
  assert.strictEqual(goals[0].milestones[0].completed, true, 'First milestone must be done');
  assert.strictEqual(goals[0].milestones[1].completed, false, 'Second milestone must not be done');
  assert.strictEqual(goals[0].milestones[2].completed, false, 'Third milestone must not be done');

  // Verify tasks (4 tasks, one completed, categories i18n)
  const tasks = env.storageMock.getData('mj_tasks');
  assert.strictEqual(tasks.length, 4, 'Must seed 4 starter tasks');
  assert.ok(tasks.every(t => t.isStarter === true), 'Every starter task must have isStarter: true');
  const doneTasks = tasks.filter(t => t.status === 'done');
  const todoTasks = tasks.filter(t => t.status === 'todo');
  assert.strictEqual(doneTasks.length, 1, 'Exactly one task must be completed');
  assert.strictEqual(todoTasks.length, 3, 'Three tasks must be todo');
  assert.strictEqual(doneTasks[0].title, 'Mark this one done');
  assert.strictEqual(tasks[0].category, 'Personal');
  assert.strictEqual(tasks[1].category, 'Personal');
  assert.strictEqual(tasks[2].category, 'Personal');
  assert.strictEqual(tasks[3].category, 'Work');

  // Verify habits (2 habits)
  const habits = env.storageMock.getData('mj_habits');
  assert.strictEqual(habits.length, 2, 'Must seed 2 habits');
  assert.ok(habits.every(h => h.isStarter === true), 'Every starter habit must have isStarter: true');
  assert.strictEqual(habits[0].name, 'Drink water');
  assert.strictEqual(habits[1].name, 'Read 10 minutes');

  // Verify journal (1 entry)
  const journal = env.storageMock.getData('mj_journal');
  assert.strictEqual(journal.length, 1, 'Must seed 1 journal entry');
  assert.strictEqual(journal[0].isStarter, true);
  assert.strictEqual(journal[0].title, 'My first entry');

  // Verify calendar event tomorrow
  const events = env.storageMock.getData('mj_events');
  assert.strictEqual(events.length, 1, 'Must seed 1 event');
  assert.strictEqual(events[0].isStarter, true);
  assert.strictEqual(events[0].title, 'Plan my week');
  assert.strictEqual(events[0].date, '2025-02-01');

  // Verify banner state
  assert.strictEqual(StarterContent.hasStarterItems(), true);
  assert.strictEqual(StarterContent.shouldShowBanner(), true);
});

test('does not seed when data exists in any collection', async () => {
  const env = createEnvironment();
  // Existing user task
  env.collections.mj_tasks = [{ id: 'user-task-1', title: 'Existing Task', isStarter: false }];
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');

  const seeded = await StarterContent.init();
  assert.strictEqual(seeded, false, 'init() must return false when collections already contain data');
  assert.strictEqual(StarterContent.isSeeded(), true, 'Must mark starterSeeded so it never seeds later');
  assert.strictEqual(env.storageMock.getData('mj_tasks').length, 1, 'Existing data must not be overwritten');
  assert.strictEqual(env.storageMock.getData('mj_braindump').length, 0, 'No starter notes inserted');
  assert.strictEqual(env.storageMock.getData('mj_goals').length, 0, 'No starter goals inserted');
});

test('does not reseed after flag set even if collections are empty', async () => {
  const env = createEnvironment();
  env.localStorageMock.setItem('starterSeeded', 'true');
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');

  const seeded = await StarterContent.init();
  assert.strictEqual(seeded, false, 'Must not seed if starterSeeded flag is already set');
  assert.strictEqual(env.storageMock.getData('mj_braindump').length, 0);
  assert.strictEqual(env.storageMock.getData('mj_goals').length, 0);
  assert.strictEqual(env.storageMock.getData('mj_tasks').length, 0);
});

test('init does not seed when a session exists before init', async () => {
  const env = createEnvironment();
  // Simulate active session in Auth
  env.windowMock.Auth = {
    getUser: () => ({ id: 'usr-123', email: 'test@example.com' })
  };
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');

  const seeded = await StarterContent.init();
  assert.strictEqual(seeded, false, 'Must not seed when a session exists before init');
  assert.strictEqual(StarterContent.isSeeded(), true, 'Must mark starterSeeded');
  assert.strictEqual(env.storageMock.getData('mj_braindump').length, 0);
  assert.strictEqual(env.storageMock.getData('mj_tasks').length, 0);
});

test('if Storage is missing or not ready, do NOT set starterSeeded', async () => {
  // Case A: Storage is missing
  const envA = createEnvironment();
  envA.windowMock.MJStorage = null;
  global.window = envA.windowMock;
  global.localStorage = envA.localStorageMock;
  global.document = envA.documentMock;
  global.navigator = envA.windowMock.navigator;

  delete require.cache[require.resolve('../js/starter-content.js')];
  let StarterContent = require('../js/starter-content.js');

  let seeded = await StarterContent.init();
  assert.strictEqual(seeded, false);
  assert.strictEqual(StarterContent.isSeeded(), false, 'starterSeeded must NOT be set when Storage is missing');

  // Case B: Storage is not ready
  const envB = createEnvironment();
  envB.storageMock.isReady = () => false;
  envB.storageMock.ready = () => Promise.reject(new Error('Storage init failed'));
  global.window = envB.windowMock;
  global.localStorage = envB.localStorageMock;
  global.document = envB.documentMock;
  global.navigator = envB.windowMock.navigator;

  delete require.cache[require.resolve('../js/starter-content.js')];
  StarterContent = require('../js/starter-content.js');

  seeded = await StarterContent.init();
  assert.strictEqual(seeded, false);
  assert.strictEqual(StarterContent.isSeeded(), false, 'starterSeeded must NOT be set when Storage is not ready');
});

test('a store with only events is not treated as empty', async () => {
  const env = createEnvironment();
  // Only events collection has an item; all other collections empty
  env.collections.mj_events = [
    { id: 'ev-1', title: 'Doctor Appointment', date: '2026-11-10', isStarter: false }
  ];
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');

  const seeded = await StarterContent.init();
  assert.strictEqual(seeded, false, 'Store with only events must not be treated as empty');
  assert.strictEqual(StarterContent.isSeeded(), true, 'starterSeeded marked to prevent later overwrite');
  assert.strictEqual(env.storageMock.getData('mj_braindump').length, 0, 'No starter notes inserted');
  assert.strictEqual(env.storageMock.getData('mj_tasks').length, 0, 'No starter tasks inserted');
  assert.strictEqual(env.storageMock.getData('mj_events').length, 1, 'Original event preserved');
});

test('"Remove samples" deletes only isStarter items', async () => {
  const env = createEnvironment();
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  delete require.cache[require.resolve('../js/i18n.js')];
  global.window.I18n = require('../js/i18n.js');

  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');

  await StarterContent.init();

  // Add real user items across collections
  env.storageMock.addItem('mj_braindump', { title: 'User Note 1', isStarter: false });
  env.storageMock.addItem('mj_tasks', { title: 'User Task 1', status: 'todo', isStarter: false });
  env.storageMock.addItem('mj_goals', { title: 'User Goal 1', milestones: [], isStarter: false });

  assert.strictEqual(env.storageMock.getData('mj_braindump').length, 4);
  assert.strictEqual(env.storageMock.getData('mj_tasks').length, 5);
  assert.strictEqual(env.storageMock.getData('mj_goals').length, 2);

  // Remove samples
  const removed = StarterContent.removeStarterContent();
  assert.ok(removed > 0, 'Should remove starter items');

  // Assert user items remain
  const remainingNotes = env.storageMock.getData('mj_braindump');
  assert.strictEqual(remainingNotes.length, 1);
  assert.strictEqual(remainingNotes[0].title, 'User Note 1');
  assert.strictEqual(remainingNotes[0].isStarter, false);

  const remainingTasks = env.storageMock.getData('mj_tasks');
  assert.strictEqual(remainingTasks.length, 1);
  assert.strictEqual(remainingTasks[0].title, 'User Task 1');

  const remainingGoals = env.storageMock.getData('mj_goals');
  assert.strictEqual(remainingGoals.length, 1);
  assert.strictEqual(remainingGoals[0].title, 'User Goal 1');

  // Assert collections with only starter items are now empty
  assert.strictEqual(env.storageMock.getData('mj_habits').length, 0);
  assert.strictEqual(env.storageMock.getData('mj_journal').length, 0);
  assert.strictEqual(env.storageMock.getData('mj_events').length, 0);

  // Assert banner is hidden
  assert.strictEqual(StarterContent.hasStarterItems(), false);
  assert.strictEqual(StarterContent.shouldShowBanner(), false);
});

test('isStarter items are never uploaded when signing into an account that already has cloud data', async () => {
  const env = createEnvironment();
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  // Initialize StarterContent
  delete require.cache[require.resolve('../js/i18n.js')];
  global.window.I18n = require('../js/i18n.js');
  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');
  global.window.StarterContent = StarterContent;
  await StarterContent.init();

  // Confirm local collections currently have starter items
  assert.ok(env.storageMock.getData('mj_tasks').some(t => t.isStarter === true));
  assert.ok(env.storageMock.getData('mj_braindump').some(b => b.isStarter === true));

  // Set up mock cloud with real cloud data (e.g. 1 existing user note in braindump)
  const cloudNotes = [
    {
      id: 'cloud-note-1',
      user_id: 'user-cloud-1',
      title: 'Cloud Work Note',
      text: 'Existing real cloud data',
      deleted: false,
      isStarter: false,
      created_at: new Date(Date.now() - 3600000).toISOString(),
      updated_at: new Date(Date.now() - 3600000).toISOString()
    }
  ];

  const upsertCalls = [];

  function mockFrom(table) {
    return {
      select() {
        return {
          eq(col, val) {
            if (table === 'braindump') {
              return Promise.resolve({ data: cloudNotes, error: null });
            }
            return Promise.resolve({ data: [], error: null });
          }
        };
      },
      update() {
        return {
          eq() { return { eq() { return Promise.resolve({ error: null }); } }; }
        };
      },
      upsert(rows) {
        upsertCalls.push({ table, rows });
        return Promise.resolve({ error: null });
      }
    };
  }

  env.windowMock.SupabaseClient = {
    client: {
      from: mockFrom,
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'user-cloud-1', email: 'cloud@example.com' } } }
        }),
        onAuthStateChange: () => {}
      }
    }
  };
  env.windowMock.App = { refreshActive() {}, navigate() {}, showToast() {} };

  delete require.cache[require.resolve('../js/auth.js')];
  require('../js/auth.js');
  const Auth = global.window.Auth;

  // Initialize auth with our mock session
  await Auth.init();

  // Run sync
  const res = await Auth.syncBidirectional();
  assert.strictEqual(res.success, true);

  // Assert local isStarter items were deleted
  for (const coll of ['mj_braindump', 'mj_tasks', 'mj_goals', 'mj_habits', 'mj_journal', 'mj_events']) {
    const items = env.storageMock.getData(coll);
    assert.strictEqual(
      items.filter(it => it.isStarter === true).length,
      0,
      `Local ${coll} must not contain any isStarter items after cloud sync`
    );
  }

  // Assert upsertCalls NEVER include isStarter items
  for (const call of upsertCalls) {
    for (const row of call.rows) {
      assert.notStrictEqual(row.isStarter, true, 'Upsert rows must never contain isStarter: true');
      assert.notStrictEqual(row.is_starter, true, 'Upsert rows must never contain is_starter: true');
    }
  }
});

test('isStarter items never appear in any upload payload', async () => {
  const env = createEnvironment();
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  const insertCalls = [];
  const upsertCalls = [];
  const updateCalls = [];

  function mockTable(table) {
    return {
      select() {
        return {
          eq() {
            const result = Promise.resolve({ data: [], error: null });
            result.in = () => Promise.resolve({ data: [], error: null });
            return result;
          }
        };
      },
      insert(row) {
        insertCalls.push({ table, row });
        return Promise.resolve({ error: null });
      },
      upsert(rows) {
        upsertCalls.push({ table, rows });
        return Promise.resolve({ error: null });
      },
      update(updates) {
        return {
          eq(col1, val1) {
            return {
              eq(col2, val2) {
                updateCalls.push({ table, updates, val1, val2 });
                return Promise.resolve({ error: null });
              }
            };
          }
        };
      }
    };
  }

  env.windowMock.SupabaseClient = {
    client: {
      from: mockTable,
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'user-test-1', email: 'test@example.com' } } }
        }),
        onAuthStateChange: () => {}
      }
    }
  };
  env.windowMock.App = { refreshActive() {}, navigate() {}, showToast() {} };

  delete require.cache[require.resolve('../js/auth.js')];
  require('../js/auth.js');
  const Auth = global.window.Auth;
  await Auth.init();

  // Test 1: syncSetData with starter item only
  upsertCalls.length = 0;
  await Auth.syncSetData('mj_tasks', [{ id: 'starter-1', title: 'Starter Task', isStarter: true }]);
  assert.strictEqual(upsertCalls.length, 0, 'syncSetData with only starter items must not call upsert');

  // Test 2: syncSetData with mixed starter and real item
  upsertCalls.length = 0;
  await Auth.syncSetData('mj_tasks', [
    { id: 'starter-1', title: 'Starter Task', isStarter: true },
    { id: 'real-1', title: 'Real Task', isStarter: false }
  ]);
  assert.strictEqual(upsertCalls.length, 1);
  assert.strictEqual(upsertCalls[0].rows.length, 1);
  assert.strictEqual(upsertCalls[0].rows[0].id, 'real-1');
  assert.strictEqual(upsertCalls[0].rows[0].isStarter, undefined);

  // Test 3: syncAdd with starter item
  insertCalls.length = 0;
  Auth.syncAdd('mj_tasks', { id: 'starter-add', title: 'Starter Add', isStarter: true });
  assert.strictEqual(insertCalls.length, 0, 'syncAdd with starter item must not call insert');

  // Test 4: syncUpdate with starter item
  updateCalls.length = 0;
  Auth.syncUpdate('mj_tasks', 'starter-up', { id: 'starter-up', isStarter: true });
  assert.strictEqual(updateCalls.length, 0, 'syncUpdate with starter item must not call update');

  // Test 5: syncBidirectional with local starter items
  upsertCalls.length = 0;
  env.collections.mj_tasks = [
    { id: 'starter-1', title: 'Starter Task', isStarter: true },
    { id: 'real-1', title: 'Real Task', isStarter: false }
  ];
  await Auth.syncBidirectional();
  for (const call of upsertCalls) {
    for (const row of call.rows) {
      assert.notStrictEqual(row.isStarter, true, 'Upsert rows must never contain isStarter: true');
      assert.notStrictEqual(row.is_starter, true, 'Upsert rows must never contain is_starter: true');
      assert.notStrictEqual(row.id, 'starter-1', 'Starter item id must not be in upsert rows');
    }
  }

  // Test 6: offline queue filters out starter items
  const queueKey = 'mj_offline_queue';
  env.localStorageMock.removeItem(queueKey);
  delete require.cache[require.resolve('../js/auth.js')];
  require('../js/auth.js');
  env.windowMock.navigator = { onLine: false };
  global.navigator = env.windowMock.navigator;
  global.window.Auth.syncAdd('mj_tasks', { id: 'starter-off', title: 'Offline Starter', isStarter: true });
  const storedQueue = JSON.parse(env.localStorageMock.getItem(queueKey) || '[]');
  assert.strictEqual(storedQueue.filter(op => op.data && op.data.isStarter).length, 0, 'Starter items must never be added to offline queue');
});

test('on sign-in, empty cloud account keeps samples local without uploading', async () => {
  const env = createEnvironment();
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  delete require.cache[require.resolve('../js/i18n.js')];
  global.window.I18n = require('../js/i18n.js');
  delete require.cache[require.resolve('../js/starter-content.js')];
  const StarterContent = require('../js/starter-content.js');
  global.window.StarterContent = StarterContent;
  await StarterContent.init();

  assert.strictEqual(StarterContent.hasStarterItems(), true);
  const initialTaskCount = env.storageMock.getData('mj_tasks').length;
  assert.ok(initialTaskCount > 0);

  const upsertCalls = [];
  function mockFrom(table) {
    return {
      select() {
        return {
          eq() {
            return Promise.resolve({ data: [], error: null });
          }
        };
      },
      update() {
        return { eq() { return { eq() { return Promise.resolve({ error: null }); } }; } };
      },
      upsert(rows) {
        upsertCalls.push({ table, rows });
        return Promise.resolve({ error: null });
      }
    };
  }

  env.windowMock.SupabaseClient = {
    client: {
      from: mockFrom,
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'empty-user', email: 'empty@example.com' } } }
        }),
        onAuthStateChange: () => {}
      }
    }
  };
  env.windowMock.App = { refreshActive() {}, navigate() {}, showToast() {}, init: async () => {} };

  delete require.cache[require.resolve('../js/auth.js')];
  require('../js/auth.js');
  const Auth = global.window.Auth;

  await Auth.init();
  const res = await Auth.syncBidirectional();
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.cloudHasRealData, false);

  assert.strictEqual(StarterContent.hasStarterItems(), true);
  const afterTasks = env.storageMock.getData('mj_tasks');
  assert.strictEqual(afterTasks.length, initialTaskCount);
  assert.ok(afterTasks.every(t => t.isStarter === true));

  assert.strictEqual(upsertCalls.length, 0, 'No rows should be upserted to empty cloud');
});

test('editing a starter item clears isStarter', async () => {
  const env = createEnvironment();
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  delete require.cache[require.resolve('../js/storage.js')];
  require('../js/storage.js');
  const Storage = global.window.MJStorage;
  await Storage.ready();

  const starter = Storage.addItem('mj_tasks', {
    title: 'Starter Task',
    isStarter: true,
    status: 'todo'
  });
  assert.strictEqual(starter.isStarter, true);
  assert.strictEqual(Storage.getItem('mj_tasks', starter.id).isStarter, true);

  const updated = Storage.updateItem('mj_tasks', starter.id, {
    title: 'Edited Task Title',
    status: 'done'
  });

  assert.strictEqual(updated.title, 'Edited Task Title');
  assert.strictEqual(updated.status, 'done');
  assert.strictEqual(updated.isStarter, undefined, 'isStarter flag must be removed on edit');
  assert.strictEqual(updated.is_starter, undefined);

  const fromStorage = Storage.getItem('mj_tasks', starter.id);
  assert.strictEqual(fromStorage.title, 'Edited Task Title');
  assert.strictEqual(fromStorage.isStarter, undefined, 'Stored item must have isStarter cleared');
});

test('init is awaited before dashboard render', async () => {
  const env = createEnvironment();
  global.window = env.windowMock;
  global.localStorage = env.localStorageMock;
  global.document = env.documentMock;
  global.navigator = env.windowMock.navigator;

  const executionLog = [];

  global.window.StarterContent = {
    init: async () => {
      executionLog.push('StarterContent.init:start');
      await new Promise(r => setTimeout(r, 10));
      executionLog.push('StarterContent.init:end');
      return true;
    }
  };

  global.window.Dashboard = {
    init: () => {
      executionLog.push('Dashboard.init');
    },
    render: () => {
      executionLog.push('Dashboard.render');
    }
  };

  global.window.BrainDump = { init: () => executionLog.push('BrainDump.init'), render: () => {} };
  global.window.Goals = { init: () => executionLog.push('Goals.init'), render: () => {} };
  global.window.Tasks = { init: () => executionLog.push('Tasks.init'), render: () => {} };
  global.window.Calendar = { init: () => executionLog.push('Calendar.init'), render: () => {} };
  global.window.Progress = { init: () => executionLog.push('Progress.init'), render: () => {} };
  global.window.Journal = { init: () => executionLog.push('Journal.init'), render: () => {} };
  global.window.Search = { init: () => executionLog.push('Search.init') };
  global.window.AIProvider = { initUI: () => {} };
  global.window.Backup = { init: () => {} };
  global.window.Reminders = { init: () => {}, updateRemindersBadge: () => {} };

  delete require.cache[require.resolve('../js/app.js')];
  require('../js/app.js');
  const App = global.window.App;

  await App.init();

  assert.deepStrictEqual(executionLog.slice(0, 3), [
    'StarterContent.init:start',
    'StarterContent.init:end',
    'Dashboard.init'
  ], 'StarterContent.init must complete before Dashboard.init is called');

  assert.ok(executionLog.includes('Dashboard.render'), 'Must render dashboard after init');
  const starterEndIndex = executionLog.indexOf('StarterContent.init:end');
  const renderIndex = executionLog.indexOf('Dashboard.render');
  assert.ok(starterEndIndex < renderIndex, 'StarterContent.init must complete before rendering dashboard');
});

test('no getSession call in starter-content.js', () => {
  const content = fs.readFileSync(path.join(root, 'js', 'starter-content.js'), 'utf8');
  assert.strictEqual(
    content.includes('getSession'),
    false,
    'starter-content.js must not contain any getSession calls'
  );
  assert.strictEqual(
    content.includes('auth.getSession'),
    false,
    'starter-content.js must not call auth.getSession'
  );
});

test('EN and AR keys exist for all starter items and contain zero emojis', () => {
  const enPath = path.join(root, 'locales', 'en.json');
  const arPath = path.join(root, 'locales', 'ar.json');
  const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
  const ar = JSON.parse(fs.readFileSync(arPath, 'utf8'));

  const starterKeys = [
    'starter.banner_title',
    'starter.banner_desc',
    'starter.remove_samples_btn',
    'starter.samples_removed',
    'starter.note_welcome_title',
    'starter.note_welcome_body',
    'starter.note_braindump_title',
    'starter.note_braindump_body',
    'starter.note_tips_title',
    'starter.note_tips_body',
    'starter.goal_title',
    'starter.goal_desc',
    'starter.goal_category',
    'starter.goal_pitfalls',
    'starter.goal_milestone_1',
    'starter.goal_milestone_2',
    'starter.goal_milestone_3',
    'starter.task_1_title',
    'starter.task_1_desc',
    'starter.task_2_title',
    'starter.task_2_desc',
    'starter.task_3_title',
    'starter.task_3_desc',
    'starter.task_4_title',
    'starter.task_4_desc',
    'starter.task_category_personal',
    'starter.task_category_work',
    'starter.habit_water_name',
    'starter.habit_read_name',
    'starter.journal_title',
    'starter.journal_content',
    'starter.event_title',
    'starter.event_notes'
  ];

  const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

  starterKeys.forEach(k => {
    assert.ok(typeof en[k] === 'string' && en[k].length > 0, 'EN must have key: ' + k);
    assert.ok(typeof ar[k] === 'string' && ar[k].length > 0, 'AR must have key: ' + k);
    assert.ok(!emojiRegex.test(en[k]), 'EN key must have zero emojis: ' + k);
    assert.ok(!emojiRegex.test(ar[k]), 'AR key must have zero emojis: ' + k);
  });
});

test('index.html loads starter-content.js and sw.js precaches it with bumped CACHE_NAME', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

  assert.ok(html.includes('<script src="js/starter-content.js"></script>'), 'index.html must include script tag');
  assert.ok(sw.includes("'./js/starter-content.js'"), 'sw.js ASSETS must include ./js/starter-content.js');
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595';"), 'sw.js CACHE_NAME must be my-journey-v595');
});
