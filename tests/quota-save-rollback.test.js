/**
 * A save that the browser refuses (QuotaExceededError) must not look like it worked.
 * Covers the C41 report: no phantom task, the typed text is kept, storage-specific copy,
 * and a warning that stays until a later write lands. Runs against the real app.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
let playwright;
try { playwright = require.resolve('playwright'); } catch {}
const skip = !playwright || !fs.existsSync(executablePath) ? 'Requires Playwright and local Chromium' : false;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff'
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end('');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const TITLE = 'QA quota probe: buy lab notebook';
const EN_TOAST = 'Storage is full. Free up space, then try again.';
const EN_BANNER = 'Storage is full. Changes are not being saved. Free up space on this device, then try again.';
const AR_TOAST = 'مساحة التخزين ممتلئة. حرّر مساحة ثم حاول مجددًا.';

async function boot(t, viewport, lang = 'en') {
  const server = await serve();
  const browser = await require(playwright).chromium.launch({ executablePath });
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.addInitScript((language) => {
    localStorage.mj_onboarding_complete = '1';
    localStorage.mj_onboarding_done = '1';
    localStorage.starterSeeded = 'true';
    localStorage.mj_permissions_sheet_seen = '1';
    localStorage.mj_language = language;
    // The same DOMException the browser raises when the origin has no room left.
    window.__quotaFull = false;
    const fail = () => { throw new DOMException('QA-quota', 'QuotaExceededError'); };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row) {
      if (window.__quotaFull && row && typeof row.key === 'string' && row.key.indexOf('mj_') === 0) fail();
      return put.call(this, row);
    };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (window.__quotaFull && typeof key === 'string' && key.indexOf('mj_') === 0) fail();
      return setItem.call(this, key, value);
    };
  }, lang);
  await page.goto(`http://127.0.0.1:${server.address().port}/#tasks`);
  await page.waitForSelector('#section-tasks.active');
  await page.evaluate(() => {
    window.toasts = [];
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) window.toasts.push(node.textContent);
    }).observe(document.getElementById('toast-container'), { childList: true });
  });
  return page;
}

async function open(t, viewport, lang = 'en') {
  const page = await boot(t, viewport, lang);
  await page.evaluate(() => window.MJStorage.setData('mj_tasks', []));
  const mobile = viewport.width < 700;
  if (mobile) await page.evaluate(() => window.QuickCapture.open({ kind: 'task', source: 'tasks' }));
  else await page.click('#add-task-btn');
  return {
    page,
    input: mobile ? '#qc-sheet-title' : '.quick-capture-inline[data-qc-kind="task"] .qc-title-input',
    addBtn: mobile ? '#qc-sheet-add' : '.quick-capture-inline[data-qc-kind="task"] .qc-add-btn'
  };
}

function readState(page, input) {
  return page.evaluate((selector) => ({
    toasts: (window.toasts || []).slice(),
    input: document.querySelector(selector) ? document.querySelector(selector).value : null,
    titles: Array.from(document.querySelectorAll('[data-task-title]')).map((node) => node.textContent),
    stored: window.MJStorage.getData('mj_tasks').length,
    banner: (() => {
      const banner = document.getElementById('storage-warning');
      return { hidden: banner.hidden, text: banner.textContent };
    })()
  }), input);
}

for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
  test('A refused save keeps the text and leaves no phantom task (' + label + ')', { skip }, async (t) => {
    const { page, input, addBtn } = await open(t, viewport);
    await page.fill(input, TITLE);
    await page.evaluate(() => { window.__quotaFull = true; });
    await page.click(addBtn);
    await page.waitForFunction(() => window.toasts.length > 0);

    const failed = await readState(page, input);
    assert.deepEqual(failed.toasts, [EN_TOAST]);
    assert.equal(failed.input, TITLE, 'the composer must keep what was typed');
    assert.deepEqual(failed.titles, [], 'a task that was not stored must not appear in the list');
    assert.equal(failed.stored, 0, 'the rejected task must not stay in the cache');
    assert.equal(failed.banner.hidden, false);
    assert.equal(failed.banner.text, EN_BANNER);

    // The toast fades; the warning stays while writes keep failing.
    await page.waitForTimeout(4200);
    const faded = await readState(page, input);
    assert.equal(faded.banner.hidden, false, 'the warning must outlive the toast');
    assert.equal(faded.input, TITLE);

    // Retry once there is room: the retry saves, and the warning goes away.
    await page.evaluate(() => { window.__quotaFull = false; window.toasts.length = 0; });
    await page.click(addBtn);
    await page.waitForFunction(() => window.toasts.length > 0);
    const retried = await readState(page, input);
    assert.deepEqual(retried.titles, [TITLE]);
    assert.equal(retried.stored, 1);
    assert.equal(retried.banner.hidden, true);
    assert.equal(retried.input, '');

    await page.reload();
    await page.waitForSelector('#section-tasks.active');
    await page.waitForFunction(() => document.querySelectorAll('[data-task-title]').length === 1);
    const reloaded = await readState(page, input);
    assert.deepEqual(reloaded.titles, [TITLE], 'the retried save survives a reload');
    assert.equal(reloaded.banner.hidden, true);
  });
}

test('A refused journal save keeps the entry in the editor', { skip }, async (t) => {
  const page = await boot(t, { width: 1280, height: 900 });
  await page.evaluate(() => window.App.navigate('journal'));
  await page.waitForSelector('#new-entry-btn', { state: 'attached' });
  await page.click('#new-entry-btn');
  await page.fill('#journal-title', 'QA journal title');
  await page.fill('#journal-content', 'QA journal body');
  await page.evaluate(() => { window.__quotaFull = true; window.toasts.length = 0; });
  await page.click('#save-entry');
  await page.waitForFunction(() => window.toasts.length > 0);
  await page.waitForTimeout(300);

  const failed = await page.evaluate(() => {
    const field = (selector) => {
      const node = document.querySelector(selector);
      return node ? node.value : null;
    };
    return {
      toasts: window.toasts.slice(),
      title: field('#journal-title'),
      content: field('#journal-content'),
      entries: document.querySelectorAll('.journal-entry').length,
      stored: window.MJStorage.getData('mj_journal').length,
      bannerHidden: document.getElementById('storage-warning').hidden
    };
  });
  assert.deepEqual(failed.toasts, [EN_TOAST]);
  assert.equal(failed.title, 'QA journal title', 'the editor must keep the typed title');
  assert.equal(failed.content, 'QA journal body', 'the editor must keep the typed body');
  assert.equal(failed.entries, 0, 'an entry that was not stored must not appear in the list');
  assert.equal(failed.stored, 0);
  assert.equal(failed.bannerHidden, false);

  // Retry once there is room: the same editor saves and the entry survives a reload.
  await page.evaluate(() => { window.__quotaFull = false; window.toasts.length = 0; });
  await page.click('#save-entry');
  await page.waitForFunction(() => document.querySelectorAll('.journal-entry').length === 1);
  const saved = await page.evaluate(() => ({
    stored: window.MJStorage.getData('mj_journal').length,
    bannerHidden: document.getElementById('storage-warning').hidden
  }));
  assert.equal(saved.stored, 1);
  assert.equal(saved.bannerHidden, true);

  await page.reload();
  await page.evaluate(() => window.App.navigate('journal'));
  await page.waitForFunction(() => document.querySelectorAll('.journal-entry').length === 1);
  assert.equal(await page.evaluate(() => window.MJStorage.getData('mj_journal').length), 1);
});

test('The storage copy is Arabic when the app is in Arabic', { skip }, async (t) => {
  const { page, input, addBtn } = await open(t, { width: 390, height: 844 }, 'ar');
  await page.fill(input, TITLE);
  await page.evaluate(() => { window.__quotaFull = true; });
  await page.click(addBtn);
  await page.waitForFunction(() => window.toasts.length > 0);
  const failed = await readState(page, input);
  assert.deepEqual(failed.toasts, [AR_TOAST]);
  assert.equal(failed.input, TITLE);
  assert.deepEqual(failed.titles, []);
  assert.match(failed.banner.text, /^مساحة التخزين ممتلئة/);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('dir')), 'rtl');
});
