/**
 * Courses must appear for a device that upgrades with folders already on it.
 *
 * The bug: App.init ran Courses.migrateFromFolders before MJStorage.ready(), so on the
 * first boot after the upgrade the folder list came from the localStorage mirror. When
 * that mirror was missing (a failed mirror write) the migration saw no folders, created
 * no courses, and never ran again in that session - the course row stayed invisible.
 *
 * These tests cover the ordering in source and both upgrade variants in a real browser,
 * plus a folder created after boot.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
let playwright;
try { playwright = require.resolve('playwright'); } catch {}
const skip = !playwright || !fs.existsSync(executablePath) ? 'Requires Playwright and local Chromium' : false;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff'
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = path.join(ROOT, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(''); return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const FOLDERS = ['Organic Chemistry', 'English Literature'];
const NOTES = [
  { id: 'QA-mig-note-1', title: 'QA-mig-note-1', content: 'alkanes', folder: 'Organic Chemistry', color: 'yellow', createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-20T08:00:00.000Z' },
  { id: 'QA-mig-note-2', title: 'QA-mig-note-2', content: 'essay plan', folder: 'English Literature', color: 'blue', createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-20T08:00:00.000Z' }
];

async function upgradedContext(t) {
  const server = await serve();
  const browser = await require(playwright).chromium.launch({ executablePath, args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); server.close(); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.mj_onboarding_complete = '1';
    localStorage.mj_onboarding_done = '1';
    localStorage.starterSeeded = 'true';
    localStorage.mj_permissions_sheet_seen = '1';
    localStorage.mj_language = 'en';
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.goto(`${origin}/#dashboard`);
  await page.waitForFunction(() => window.MJStorage && typeof window.MJStorage.setData === 'function');
  await page.evaluate(async ({ folders, notes }) => {
    await window.MJStorage.ready();
    window.MJStorage.setData('mj_folders', folders);
    window.MJStorage.setData('mj_braindump', notes);
    window.MJStorage.setData('mj_courses', []);
  }, { folders: FOLDERS, notes: NOTES });
  await page.waitForTimeout(400);
  return { page, origin };
}

async function reloadWith(page, origin, mutate) {
  await page.evaluate(mutate);
  await page.reload();
  await page.waitForSelector('#section-dashboard.active');
  await page.evaluate(() => window.MJStorage.ready());
  await page.waitForTimeout(900);
  return page.evaluate(() => ({
    folders: window.MJStorage.getData('mj_folders'),
    courses: (window.MJStorage.getData('mj_courses') || []).map((c) => c.name),
    courseIds: (window.MJStorage.getData('mj_braindump') || []).map((n) => ({ id: n.id, courseId: n.courseId || '' })),
    pills: document.querySelectorAll('.course-tab-pill').length
  }));
}

test('boot waits for storage hydration before converting folders into courses', () => {
  const src = read('js/app.js');
  const ready = src.indexOf('await window.MJStorage.ready()');
  const migrate = src.indexOf('window.Courses.migrateFromFolders(folders)');
  assert.ok(ready > 0, 'App.init must await MJStorage.ready()');
  assert.ok(migrate > 0, 'App.init still converts folders');
  assert.ok(ready < migrate, 'the await must come before the conversion');
});

test('a folder added after boot gets a course without a reload', () => {
  const src = read('js/folders.js');
  const save = src.indexOf('saveFolders(folders);\n    // A folder added after boot');
  assert.ok(save > 0, 'addFolder saves the folder');
  assert.match(src.slice(save, save + 400), /migrateFromFolders\(folders\)/, 'addFolder converts the new folder');
});

test('upgrading with no folder mirror still creates the courses (missing mirror)', { skip }, async (t) => {
  const { page, origin } = await upgradedContext(t);
  const before = await page.evaluate(() => (window.MJStorage.getData('mj_courses') || []).length);
  assert.equal(before, 0, 'the upgrade starts with no course records');
  const after = await reloadWith(page, origin, () => { localStorage.removeItem('mj_folders'); });
  assert.deepEqual(after.folders, FOLDERS, 'the folders themselves are untouched');
  assert.deepEqual(after.courses, FOLDERS, 'one course per folder, in order');
  assert.equal(after.courseIds.find((n) => n.id === 'QA-mig-note-1').courseId.slice(0, 4), 'crs_', 'the note adopts its course');
  await page.evaluate(() => window.App.navigate('braindump'));
  await page.waitForSelector('.course-tab-pill');
  const pills = await page.evaluate(() => document.querySelectorAll('.course-tab-pill').length);
  assert.equal(pills, 3, 'the course strip renders on the first load after the upgrade');
});

test('upgrading with a stale empty mirror does not invent default courses', { skip }, async (t) => {
  const { page, origin } = await upgradedContext(t);
  const after = await reloadWith(page, origin, () => { localStorage.setItem('mj_folders', '[]'); });
  assert.deepEqual(after.courses, FOLDERS, 'the real folders become the courses');
  assert.ok(!after.courses.includes('Ideas') && !after.courses.includes('Work') && !after.courses.includes('Personal'), 'no phantom defaults');
  assert.equal(after.courseIds.find((n) => n.id === 'QA-mig-note-2').courseId.slice(0, 4), 'crs_', 'the second note adopts its course');
});

test('a folder created at runtime creates its course', { skip }, async (t) => {
  const { page, origin } = await upgradedContext(t);
  await page.evaluate(() => { localStorage.removeItem('mj_folders'); });
  await page.reload();
  await page.waitForSelector('#section-dashboard.active');
  await page.evaluate(() => window.MJStorage.ready());
  await page.waitForTimeout(600);
  await page.evaluate(() => { window.Folders.addFolder('Runtime Course'); });
  await page.waitForTimeout(400);
  const courses = await page.evaluate(() => (window.MJStorage.getData('mj_courses') || []).map((c) => c.name));
  assert.ok(courses.includes('Runtime Course'), 'the new folder is a course immediately');
  assert.ok(courses.includes('Organic Chemistry'), 'the migrated courses are still there');
});
