const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
// Run from the source root with Playwright and a local Chromium executable.
const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
let playwright;
try { playwright = require.resolve('playwright'); } catch {}
const skip = !playwright || !fs.existsSync(executablePath) ? 'Requires Playwright and local Chromium' : false;

const read = path => fs.readFileSync(path, 'utf8');
const url = 'http://127.0.0.1:38261/';
const body = read('index.html').split('<script src="js/supabase-client.js"')[0]
  .split('<body')[1].replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
const modules = 'i18n storage theme auth settings settings/backup backup progress journal app boot';
const files = ['vendor/jszip.min.js', ...modules.split(' ').map(n => 'js/' + n + '.js')];
const html = '<!doctype html><meta charset=utf-8><body' + body +
  '<script>window.Search={init(){}}</script>' +
  files.map(f => '<script>' + read(f).replace(/<\/script/gi, '<\\/script') + '</script>').join('');

async function fixture(t) {
  const browser = await require(playwright).chromium.launch({
    executablePath,
    args: ['--disable-background-networking', '--disable-sync']
  });
  t.after(() => browser.close());
  const p = await browser.newPage({ offline: true, serviceWorkers: 'block',
    timezoneId: 'America/Los_Angeles', reducedMotion: 'reduce' });
  p.setDefaultTimeout(10000);
  await p.clock.setFixedTime(new Date('2026-01-02T05:00Z'));
  await p.route('**/*', r => r.request().url() === url && r.request().isNavigationRequest()
    ? r.fulfill({ contentType: 'text/html', body: html }) : r.abort());
  await p.addInitScript(() => {
    Object.defineProperty(navigator, 'storage', { value: undefined });
    if (sessionStorage.QA) return;
    sessionStorage.QA = localStorage.QA = 'QA-sentinel';
    localStorage.starterSeeded = 'true';
    localStorage.mj_onboarding_complete = '1';
    localStorage.mj_tasks = '[{"id":"QA-task","title":"QA-task"}]';
    localStorage.mj_habits = JSON.stringify([
      { id: 'QA-H', name: 'QA-walk', entries: { '2025-12-27': true, '2025-12-29': false,
        '2025-12-30': true, '2025-12-31': true, '2026-01-01': true } },
      { id: 'QA-E', name: 'QA-rest', entries: {} }
    ]);
    localStorage.mj_braindump = JSON.stringify([
      { id: 'QA-N', title: 'QA-"A", B', text: '<p>QA-مرحبا, "X"<br>QA-end</p>', pinned: true },
      { id: 'QA-C', title: 'QA-list', archived: true, type: 'checklist',
        items: [{ text: 'QA-one', completed: true }, { text: 'QA-two' }] },
      { id: 'QA-trash', trashed: true, text: 'QA-trash' }
    ]);
    localStorage.mj_braindump_bin = '[{"id":"QA-bin","text":"QA-bin"}]';
  });
  await p.goto(url);
  await p.evaluate(async () => {
    await MJStorage.ready();
    if (Auth.getUser() || window.SupabaseClient || localStorage.QA !== 'QA-sentinel') throw Error('fixture');
    window.click = id => document.getElementById(id).click();
    window.toasts = [];
    new MutationObserver(records => {
      for (const r of records) for (const n of r.addedNodes) toasts.push(n.textContent);
    }).observe(document.getElementById('toast-container'), { childList: true });
  });
  return p;
}

for (const mode of ['quota', 'request', 'abort', 'commit']) {
  test('Journal save ' + mode, { skip }, async t => {
    const p = await fixture(t);
    await p.evaluate(mode => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(row) {
        if (row.key !== 'mj_journal') return put.call(this, row);
        window.attempted = true;
        if (mode === 'quota') throw new DOMException('QA-quota', 'QuotaExceededError');
        // Duplicate the seeded collection key to trigger a real request error.
        if (mode === 'request') return this.add(row);
        const req = put.call(this, row);
        if (mode === 'abort') req.addEventListener('success', () => this.transaction.abort());
        return req;
      };
      App.navigate('journal');
    }, mode);
    await p.waitForSelector('#new-entry-btn', { state: 'attached' });
    await p.evaluate(() => click('new-entry-btn'));
    await p.fill('#journal-title', 'QA-title');
    await p.fill('#journal-content', 'QA-body');
    await p.evaluate(() => click('save-entry'));
    await p.waitForFunction(() => window.attempted && toasts.length);
    const result = await p.evaluate(async () => {
      const db = await new Promise(ok => { const r = indexedDB.open('MyJourneyDB'); r.onsuccess = () => ok(r.result); });
      const r = db.transaction('collections').objectStore('collections').get('mj_journal');
      const row = await new Promise(ok => { r.onsuccess = () => ok(r.result); });
      db.close();
      return [MJStorage.getData('mj_journal').length, JSON.parse(localStorage.mj_journal).length,
        row.data.length, toasts];
    });
    console.log(mode, result);
    // A rejected write is undone everywhere: cache, mirror and IndexedDB stay at 0.
    const failureToast = mode === 'quota'
      ? 'Storage is full. Free up space, then try again.'
      : 'Could not save. Try again.';
    assert.deepEqual(result, mode === 'commit' ? [1, 1, 1, ['Entry saved']] : [0, 0, 0, [failureToast]]);
    assert.equal(await p.evaluate(() => document.getElementById('storage-warning').hidden), mode === 'commit');
  });
}

test('Reset rolls back on failure and clears only app data on success', { skip }, async t => {
  const p = await fixture(t);
  await p.evaluate(async () => {
    await MJStorage.saveSnapshot('QA-snapshot');
    history.replaceState(history.state, '', '#journal');
    click('settings-btn');
    click('settings-tab-backup');
    const clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = function() {
      if (this.name === 'settings') throw new Error('QA-clear');
      return clear.call(this);
    };
    window.repair = () => { IDBObjectStore.prototype.clear = clear; };
  });
  async function state() {
    return p.evaluate(async () => {
      const request = r => new Promise((ok, no) => {
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      const db = await request(indexedDB.open('MyJourneyDB'));
      const names = ['collections', 'snapshots', 'settings', 'meta'];
      const tx = db.transaction(names);
      const rows = await Promise.all(names.map(n => request(tx.objectStore(n).getAll())));
      db.close();
      return [rows, localStorage.mj_tasks, MJStorage.getData('mj_tasks'), localStorage.QA];
    });
  }
  const full = await state();
  assert.equal(full[0][0].find(r => r.key === 'mj_tasks').data[0].id, 'QA-task');
  assert.equal(full[0][1][0].name, 'QA-snapshot');
  assert.equal(JSON.parse(full[1])[0].id, 'QA-task');
  assert.equal(full[2][0].id, 'QA-task');
  p.on('dialog', d => d.accept('RESET'));
  await p.evaluate(() => click('btn-wipe-workspace'));
  await p.waitForFunction(() => toasts.length);
  assert.deepEqual(await p.evaluate(() => toasts), ['Local reset could not be completed.']);
  assert.deepEqual(await state(), full);
  assert.deepEqual(await p.evaluate(() => [location.hash, localStorage.starterSeeded]), ['#journal', 'true']);
  const reload = p.waitForEvent('load');
  await p.evaluate(() => { repair(); click('btn-wipe-workspace'); });
  await p.waitForFunction(() => toasts.includes('Workspace reset. Reloading app...'));
  assert.deepEqual(await state(), [[[], [], [], []], undefined, [], 'QA-sentinel']);
  await reload;
  assert.deepEqual(await p.evaluate(() => [location.hash, localStorage.getItem('starterSeeded')]), ['', null]);
  await p.evaluate(() => MJStorage.ready());
  const [rows, mirror, cache, sentinel] = await state();
  assert.equal(rows[0].some(r => r.data.some(x => x.id === 'QA-task')), false);
  assert.deepEqual([JSON.parse(mirror || '[]'), cache, sentinel], [[], [], 'QA-sentinel']);
});

test('CSV downloads and encrypted confirmation', { skip }, async t => {
  const p = await fixture(t);
  const downloads = [];
  p.on('download', d => downloads.push(d));
  async function download(id) {
    const [d] = await Promise.all([p.waitForEvent('download'), p.evaluate(id => click(id), id)]);
    return fs.readFileSync(await d.path());
  }
  await p.evaluate(() => {
    click('settings-btn');
    click('settings-tab-backup');
    if (!MJStorage.getData('mj_braindump_bin').some(x => x.id === 'QA-bin')) throw Error('bin');
  });
  const csv = await download('btn-export-habits-csv');
  assert.equal(csv.toString(), '\uFEFFid,name,color,currentStreak,totalCompletions,completedDates,createdAt' +
    '\r\nQA-H,QA-walk,,3,4,2025-12-27; 2025-12-30; 2025-12-31; 2026-01-01,\r\nQA-E,QA-rest,,0,0,,');
  const zip = await download('btn-export-all-csv-zip');
  const [habits, notes] = await p.evaluate(async data => {
    const z = await JSZip.loadAsync(data, { base64: true });
    return Promise.all(['Habits.csv', 'Notes.csv'].map(async n => Array.from(await z.file(n).async('uint8array'))));
  }, zip.toString('base64'));
  assert.deepEqual(Buffer.from(habits), csv);
  assert.equal(Buffer.from(notes).toString(), '\uFEFFid,title,folder,pinned,archived,tags,createdAt,content' +
    '\r\nQA-N,"QA-""A"", B",,true,false,,,"QA-مرحبا, ""X""\nQA-end"' +
    '\r\nQA-C,QA-list,,false,true,,,"- [x] QA-one\n- [ ] QA-two"');
  await p.evaluate(() => {
    toasts.length = 0;
    click('btn-export-encrypted');
    window.errors = 0;
    new MutationObserver(ms => errors += ms.length)
      .observe(document.querySelector('#enc-export-error'), { childList: true });
    document.querySelector('#enc-backup-password').value = 'QA-example';
    document.querySelector('#enc-backup-confirm').value = 'QA-mismatch';
    click('btn-confirm-export-encrypted');
  });
  assert.deepEqual(await p.evaluate(() => [errors, toasts]), [1, []]);
  assert.equal(downloads.length, 2);
  await p.evaluate(() => { document.querySelector('#enc-backup-confirm').value = 'QA-example'; });
  await download('btn-confirm-export-encrypted');
  await p.waitForTimeout(1200);
  assert.equal(downloads.length, 3);
  assert.match(downloads[2].suggestedFilename(), /\.mjenc$/);
  assert.deepEqual(await p.evaluate(() => toasts), ['Encrypted backup (.mjenc) downloaded successfully']);
});

test('A rejected write is rolled back and never confirmed', { skip }, async t => {
  const p = await fixture(t);
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(row) {
      const r = put.call(this, row);
      if (row.key === window.failKey) r.addEventListener('success', () => this.transaction.abort());
      return r;
    };
  });
  for (const key of ['mj_tasks', 'mj_goals', 'mj_habits', 'mj_journal', 'mj_events', 'mj_braindump']) {
    // A rejected add leaves nothing behind, in the cache or in the list.
    await p.evaluate(key => {
      toasts.length = 0;
      window.failKey = key;
      window.qaId = MJStorage.addItem(key, { title: 'QA-row', name: 'QA-row' }).id;
      App.showToast('QA-success', 'success');
    }, key);
    await p.waitForFunction(() => toasts.includes('Could not save. Try again.'));
    assert.deepEqual(await p.evaluate(() => toasts), ['Could not save. Try again.']);
    assert.equal(await p.evaluate(k => MJStorage.getData(k).some(row => row.id === qaId), key), false,
      key + ' kept a row whose write was rejected');

    // Store a row for real, then fail an update and a delete on it.
    await p.evaluate(async key => {
      window.failKey = null;
      window.qaId = MJStorage.addItem(key, { title: 'QA-row', name: 'QA-row' }).id;
      window.qaStored = await MJStorage.pendingWrite();
    }, key);
    assert.equal(await p.evaluate(() => window.qaStored), true, key + ' setup write failed');

    await p.evaluate(key => {
      toasts.length = 0;
      window.failKey = key;
      MJStorage.updateItem(key, qaId, { title: 'QA-edit' });
      App.showToast('QA-success', 'success');
    }, key);
    await p.waitForFunction(() => toasts.includes('Could not save. Try again.'));
    assert.deepEqual(await p.evaluate(() => toasts), ['Could not save. Try again.']);
    assert.equal(await p.evaluate(k => MJStorage.getItem(k, qaId).title, key), 'QA-row',
      key + ' kept the rejected edit');

    await p.evaluate(key => {
      toasts.length = 0;
      window.failKey = key;
      MJStorage.deleteItem(key, qaId);
      App.showToast('QA-deleted', 'info');
    }, key);
    await p.waitForFunction(() => toasts.includes('Could not save. Try again.'));
    assert.equal(await p.evaluate(k => Boolean(MJStorage.getItem(k, qaId)), key), true,
      key + ' lost a row whose delete was rejected');

    await p.evaluate(async key => {
      window.failKey = null;
      MJStorage.deleteItem(key, qaId);
      window.qaCleaned = await MJStorage.pendingWrite();
    }, key);
    assert.equal(await p.evaluate(() => window.qaCleaned), true, key + ' cleanup write failed');
  }
  for (const key of ['tombstones', 'mj_braindump_bin']) {
    await p.evaluate(key => {
      toasts.length = 0;
      window.failKey = key;
      if (key === 'tombstones') MJStorage.deleteItem('mj_tasks', 'QA-task');
      else MJStorage.moveToBin('mj_braindump', 'QA-N');
      App.showToast('QA-moved', 'info');
    }, key);
    const error = key === 'tombstones' ? 'Could not save. Try again.' : 'Could not move note to Bin';
    await p.waitForFunction(msg => toasts.includes(msg), error);
    assert.deepEqual(await p.evaluate(() => toasts), [error]);
  }
  // A rejected bin move puts the note back instead of losing it between the two lists.
  assert.equal(await p.evaluate(() => MJStorage.getData('mj_braindump').some(row => row.id === 'QA-N')), true);
  assert.equal(await p.evaluate(() => MJStorage.getData('mj_braindump_bin').some(row => row.id === 'QA-N')), false);
});

test('A missing declared section or aborted restore preserves the workspace and Undo', { skip }, async t => {
  const p = await fixture(t);
  const payload = await p.evaluate(() => {
    localStorage.mj_pre_restore_snapshot = '{"keys":{"mj_tasks":[{"id":"QA-prior"}]}}';
    const file = Backup.getBackupData();
    file.data.mj_braindump = file.mj_braindump = [{ id: 'QA-replacement' }];
    return file;
  });
  const inspect = file => p.setInputFiles('#import-file', {
    name: 'QA.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file))
  });
  const state = () => p.evaluate(async () => {
    const db = await new Promise(ok => {
      const req = indexedDB.open('MyJourneyDB');
      req.onsuccess = () => ok(req.result);
    });
    const rows = await new Promise(ok => {
      const req = db.transaction('collections').objectStore('collections').getAll();
      req.onsuccess = () => ok(req.result);
    });
    db.close();
    return [rows, await MJStorage.listSnapshots(), { ...localStorage }, Backup.getBackupData().data];
  });
  const before = await state();
  const incomplete = JSON.parse(JSON.stringify(payload));
  delete incomplete.data.mj_tasks;
  await inspect(incomplete);
  await p.waitForFunction(() => toasts.length);
  assert.deepEqual(await p.evaluate(() => toasts), ['Invalid file format']);
  assert.equal(await p.locator('#modal-restore-inspect.active').count(), 0);
  assert.deepEqual(await state(), before);

  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(row) {
      if (row.key === 'mj_events' && window.fault === 'quota') {
        throw new DOMException('QA-quota', 'QuotaExceededError');
      }
      const req = put.call(this, row);
      if (row.key === 'mj_braindump_bin' && window.fault === 'abort') {
        req.onsuccess = () => this.transaction.abort();
      }
      return req;
    };
  });
  for (const fault of ['quota', 'abort', 'success']) {
    await inspect(payload);
    await p.waitForSelector('#modal-restore-inspect.active', { state: 'attached' });
    assert.deepEqual(await state(), before);
    await p.evaluate(f => {
      window.fault = f;
      toasts.length = 0;
      if (f !== 'abort') document.querySelector('[name="restore-mode"][value="overwrite"]').checked = true;
      click('btn-confirm-restore');
    }, fault);
    await p.waitForFunction(() => toasts.length);
    if (fault !== 'success') {
      assert.deepEqual(await p.evaluate(() => toasts), ['Failed to import data']);
      assert.deepEqual(await state(), before);
    }
  }
  const [rows, snapshots, mirror, live] = await state();
  assert.equal(snapshots.length, 1);
  assert.deepEqual(snapshots[0].data, before[3]);
  assert.deepEqual(JSON.parse(mirror.mj_pre_restore_snapshot).keys.mj_braindump, before[3].mj_braindump);
  assert.equal(live.mj_braindump[0].id, 'QA-replacement');
  assert.deepEqual(rows.find(row => row.key === 'mj_braindump').data, live.mj_braindump);
});

test('Dashboard follows local midnight and CSV dates match Calendar days', { skip }, async t => {
  const p = await fixture(t);
  for (const module of ['calendar', 'dashboard', 'reminders']) {
    await p.addScriptTag({ content: read('js/' + module + '.js') });
  }
  // The fixture uses America/Los_Angeles. UTC has already reached January 1.
  await p.clock.setFixedTime(new Date('2025-01-01T07:59:00Z'));
  const stamp = '2025-01-01T07:35:00Z';
  await p.evaluate(date => {
    MJStorage.setData('mj_journal', [{ id: 'QA-J', date }]);
    MJStorage.setData('mj_events', [{ id: 'QA-E', date }, { id: 'QA-L', date: '2024-02-29' }]);
    Dashboard.render();
    Reminders.init();
  }, stamp);
  const heading = p.locator('#section-dashboard .section-header');
  assert.match(await heading.innerText(), /Good evening[\s\S]*December 31, 2024/);
  await p.clock.setFixedTime(new Date('2025-01-01T08:00:00Z'));
  await p.evaluate(() => Reminders.checkAllReminders());
  assert.match(await heading.innerText(), /Good morning[\s\S]*January 1, 2025/);
  await p.clock.setFixedTime(new Date('2025-01-02T08:00:00Z'));
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.match(await heading.innerText(), /January 2, 2025/);

  async function download(method) {
    const [file] = await Promise.all([p.waitForEvent('download'), p.evaluate(m => Backup[m](), method)]);
    return fs.readFileSync(await file.path());
  }
  const zip = await require('../vendor/jszip.min.js').loadAsync(await download('exportAllCSVZip'));
  for (const [method, name, id] of [['exportJournalCSV', 'Journal.csv', 'QA-J'],
    ['exportCalendarCSV', 'Calendar_Events.csv', 'QA-E']]) {
    for (const csv of [(await download(method)).toString(), await zip.file(name).async('string')]) {
      const [header, ...rows] = csv.trim().split('\r\n').map(line => line.split(','));
      const day = key => rows.find(row => row[0] === key)[header.indexOf('date')];
      assert.equal(day(id), '2024-12-31');
      if (id === 'QA-E') assert.equal(day('QA-L'), '2024-02-29');
    }
  }
  assert.deepEqual(await p.evaluate(() => ['mj_events', 'mj_journal'].map(k => MJStorage.getData(k)[0].date)), [stamp, stamp]);
});
