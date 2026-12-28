const { test } = require('node:test');
const assert = require('node:assert/strict');
const read = f => require('node:fs').readFileSync(f, 'utf8');
const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
let playwright;
try { playwright = require.resolve('playwright'); } catch {}
const skip = !playwright || !require('node:fs').existsSync(executablePath) ? 'Requires local Chromium and Playwright' : false;
const url = 'http://127.0.0.1:38261/';
const body = read('index.html').split('<script src="js/supabase-client.js"')[0]
  .split('<body')[1].replace(/<script\b[^>]*>[\s\S]*?<\/script>|<img\b[^>]*>/g, '');
const css = ['vendor/quill.snow', 'css/variables', 'css/base', 'css/layout', 'css/components', 'css/sections', 'css/mobile']
  .map(n => read(n + '.css')).join('\n').replace(/url\([^)]*\)/g, 'none');
const modules = 'i18n storage folders theme auth settings search ai-notes dashboard braindump goals tasks calendar progress journal themed-select quick-parse quick-capture app mobile-nav boot';
const head = read('index.html').match(/<(?:meta name="theme-color"|link rel="canonical")[^>]+>/g).join('');
const html = '<!doctype html><meta charset=utf-8>' + head + '<style>' + css + '</style><body' + body +
  ['vendor/lucide.min', 'vendor/purify.min', 'vendor/quill.min', ...modules.split(' ').map(n => 'js/' + n)]
    .map(n => '<script>' + read(n + '.js').replace(/<\/script/gi, '<\\/script') + '</script>').join('');

async function fixture(browser, width, lang, onboarding, hasTouch = false) {
  const p = await browser.newPage({ hasTouch, offline: true, serviceWorkers: 'block', reducedMotion: 'reduce',
    locale: lang, viewport: { width, height: 844 } });
  p.setDefaultTimeout(15000);
  await p.route('**/*', r => r.request().url() === url && r.request().isNavigationRequest()
    ? r.fulfill({ contentType: 'text/html', body: html }) : r.abort());
  await p.addInitScript(({ lang, onboarding }) => {
    Object.defineProperty(navigator, 'storage', { value: undefined });
    localStorage.mj_locale = lang;
    if (onboarding) return;
    localStorage.starterSeeded = 'true';
    localStorage.mj_onboarding_complete = '1';
    localStorage.mj_tasks = '[{"id":"QA-T","title":"QA-task","status":"todo","priority":"medium"}]';
    localStorage.mj_goals = '[{"id":"QA-G","title":"QA-goal","status":"active","milestones":[]}]';
    localStorage.mj_folders = '["QA-folder"]';
    localStorage.mj_braindump = '[{"id":"QA-N","title":"QA-note","text":"<p>QA-body</p>","createdAt":"2026-01-01T00:00:00Z"}]';
    localStorage.mj_pre_restore_snapshot = '{"name":"QA-undo"}';
  }, { lang, onboarding });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.errors = errors;
  await p.goto(url);
  await p.evaluate(async () => {
    await MJStorage.ready();
    if (Auth.getUser() || window.SupabaseClient) throw Error('owner');
  });
  return p;
}

async function state(p) {
  return p.evaluate(() => {
    const keys = ['mj_tasks', 'mj_goals', 'mj_habits', 'mj_events', 'mj_journal', 'mj_braindump'];
    return [keys.map(k => [MJStorage.getData(k), localStorage.getItem(k)]),
      localStorage.mj_pre_restore_snapshot, window.writes];
  });
}

for (const lang of ['en', 'ar']) for (const width of [1280, 390]) {
  test('Keyboard focus ' + lang + ' ' + width, { skip }, async t => {
    const browser = await require(playwright).chromium.launch({ executablePath,
      args: ['--disable-background-networking', '--disable-sync'] });
    t.after(() => browser.close());
    const failures = [];
    async function check(p, label, selector) {
      const result = await p.evaluate(s => {
        const el = document.activeElement;
        return el.matches(s) ? null : el.tagName + '#' + el.id + '.' + el.className;
      }, selector);
      if (result) failures.push([label, result]);
    }

    const o = await fixture(browser, width, lang, true);
    async function focused(control) {
      await control.waitFor({ state: 'visible' });
      await o.waitForFunction(el => document.activeElement === el, await control.elementHandle());
    }
    for (const [step, initial, next] of [['welcome', 'onboard-get-started', 'get-started'],
      ['name', 'onboard-name', 'name-skip'], ['focus', 'focus-tasks', 'focus-skip'],
      ['theme', 'theme-system', null]]) {
      const root = '#auth-step-' + step;
      await o.locator(root).waitFor({ state: 'visible' });
      // Let focusStep finish before moving focus, especially on the System theme.
      await focused(o.locator(root + ' #' + initial));
      const controls = o.locator(root + ' :is(button:enabled, input:enabled, a[href]):visible');
      const first = controls.first();
      const last = controls.last();
      await first.focus();
      await focused(first);
      await o.keyboard.press('Shift+Tab');
      await focused(last);
      await check(o, step + ' reverse', '#' + await last.getAttribute('id'));
      await o.keyboard.press('Tab');
      await focused(first);
      await check(o, step + ' forward', '#' + await first.getAttribute('id'));
      await o.keyboard.press('Escape');
      await check(o, step + ' Escape', root + ' *');
      if (next) await o.click('#onboard-' + next);
    }
    assert.deepEqual(o.errors, []);
    await o.close();

    const p = await fixture(browser, width, lang, false);
    const mobile = width === 390;
    const nav = s => p.evaluate(s => App.navigate(s), s);
    await p.waitForFunction(() => history.state && history.state.section === 'dashboard');
    assert.equal(await p.getAttribute('html', 'dir'), lang === 'en' ? 'ltr' : 'rtl');
    await p.evaluate(() => {
      window.writes = [];
      for (const method of ['put', 'add', 'clear', 'delete']) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function(...args) {
          writes.push([this.name, method]);
          return original.apply(this, args);
        };
      }
    });
    const before = await state(p);
    await nav('tasks');
    if (!mobile) {
      await p.click('#add-task-btn');
      await p.waitForSelector('#qc-inline-task-title:focus');
      await p.dispatchEvent('#qc-inline-task-title', 'keydown', { key: 'Escape', isComposing: true });
      await check(p, 'IME Escape', '#qc-inline-task-title');
      await p.keyboard.press('Escape');
      await check(p, 'inline Escape', '#add-task-btn');
      assert.equal(await p.locator('.quick-capture-inline.is-expanded').count(), 0);
    } else {
      assert.equal(await p.locator('#qc-inline-task-title').isVisible(), false);
      await p.focus('#mobile-fab');
      await p.keyboard.press('Enter');
      await p.waitForSelector('#quick-capture-sheet.active .qc-title-input:focus');
      await p.keyboard.press('Escape');
      await p.waitForSelector('#quick-capture-sheet.active', { state: 'detached' });
      await p.waitForTimeout(300);
      await check(p, 'sheet Escape', '#mobile-fab');
    }
    await nav('dashboard');
    const journal = mobile ? '#mobile-fab' : '#new-entry-btn';
    for (const [section, button, field, blank] of [
      ['tasks', '.task-item .edit-btn', '#task-desc'],
      ['goals', '.goal-card .edit-btn', '#goal-pitfalls'],
      ['calendar', mobile ? '#calendar-mobile-add' : '#add-event-btn', '#ev-notes'],
      ['progress', '[data-empty-action="add-habit"]', '#habit-name'],
      ['journal', '[data-empty-action="new-entry"]', '#journal-content', true],
      ['journal', journal, '#journal-title', true],
      ['journal', journal, '#journal-content']
    ]) {
      await nav(section);
      await p.locator(button).first().click();
      await p.focus(field);
      const value = ' QA-' + lang + '-' + section + ' ';
      if (!blank) await p.fill(field, value);
      await p.goBack();
      await p.waitForSelector('#section-dashboard.active');
      await p.goForward();
      await p.waitForSelector('#section-' + section + '.active');
      await p.waitForTimeout(150);
      if (blank) assert.equal(await p.locator(field).count(), 0);
      else assert.equal(await p.inputValue(field), value);
      await check(p, blank ? button : field, blank ? button : field);
      await nav('dashboard');
    }

    await nav('braindump');
    const card = '.braindump-card[data-id="QA-N"] .braindump-card-open';
    async function traversal(root) {
      const editor = p.locator(root + ' .ql-editor');
      for (const key of ['Tab', 'Shift+Tab']) {
        await editor.focus();
        const start = await editor.innerHTML();
        const style = await editor.evaluate(n => getComputedStyle(n).outlineStyle);
        if (style !== 'solid') failures.push([root, style]);
        await p.keyboard.press(key);
        if (await editor.evaluate(n => n === document.activeElement)) failures.push([root, key, 'trapped']);
        await check(p, root + key, root === '#thought-input'
          ? '.braindump-keep-composer :is(button, input, [tabindex])'
          : '#modal-view-braindump :is(button, input, [tabindex])');
        if (await editor.innerHTML() !== start) failures.push([root, key, 'changed text']);
      }
    }
    if (!mobile) {
      await p.click('#keep-bar-trigger');
      await traversal('#thought-input');
      await p.focus('#thought-input .ql-editor');
      await p.keyboard.press('Escape');
      await check(p, 'collapsed', '#keep-bar-trigger');
    }
    await p.click(card);
    await p.waitForTimeout(300);
    await traversal('#view-braindump-editor');
    await p.focus('#view-braindump-title');
    assert.equal(await p.locator('#view-braindump-title').evaluate(el => getComputedStyle(el).outlineWidth), '2px');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    await check(p, 'card', card);
    await p.focus(card);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    // Exercise a card rebuild with no net edit.
    await p.fill('#view-braindump-title', 'QA-temporary');
    await p.fill('#view-braindump-title', 'QA-note');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(350);
    await check(p, 'rebuilt card', card);
    console.log(lang, width, failures);
    assert.deepEqual(p.errors, []);
    assert.deepEqual(await state(p), before);
    assert.deepEqual(failures, []);
  });
}

test('Overlay focus, page metadata and literal AI tags', { skip }, async t => {
  const browser = await require(playwright).chromium.launch({ executablePath,
    args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());
  for (const lang of ['en', 'ar']) for (const width of [1280, 390]) {
    const mobile = width === 390;
    const p = await fixture(browser, width, lang, false, mobile);
    await p.waitForSelector('#section-dashboard.active .card');
    const focused = selector => p.waitForSelector(selector + ':focus');
    assert.equal(await p.locator('link[rel=canonical]').getAttribute('href'), 'https://app.mjourny.com/');
    for (const section of ['dashboard', 'tasks', 'calendar', 'dashboard']) {
      await p.evaluate(s => App.navigate(s), section);
      assert.equal(await p.locator('meta[name=theme-color]').getAttribute('content'), '#2A59FF');
    }

    const ask = mobile ? '#mobile-ask-notes-btn' : '#ask-notes-fab';
    await p.click(ask);
    await focused(mobile ? '#ask-notes-title' : '#ask-notes-input');
    if (mobile) {
      await p.keyboard.press('Shift+Tab');
      await focused('#ask-notes-form button');
      await p.keyboard.press('Tab');
      await focused('#close-ask-notes');
    }
    await p.keyboard.press('Escape');
    await focused(ask);

    if (mobile) {
      const item = '#mobile-create-menu.active [data-action=';
      await p.click('#mobile-fab');
      await focused(item + 'note]');
      await p.keyboard.press('Shift+Tab');
      await focused(item + 'habit]');
      await p.keyboard.press('Tab');
      await focused(item + 'note]');
      await p.click('#mobile-create-scrim', { position: { x: 5, y: 5 } });
      await focused('#mobile-fab');
    } else {
      await p.click('#search-btn');
      await focused('#search-input');
      await p.click('#search-overlay', { position: { x: 5, y: 5 } });
      await focused('#search-btn');
    }

    const tag = 'QA-<b>literal</b> & "tag"';
    await p.evaluate(value => {
      window.escapeHTML = undefined;
      AINotes.previewMetadata({ collection: 'mj_journal', id: 'QA-J', tags: [value] });
    }, tag);
    const chip = p.locator('.ai-metadata-tag-chip');
    assert.equal(await chip.textContent(), '#' + tag);
    assert.equal(await chip.locator('b').count(), 0);
    assert.deepEqual(p.errors, []);
    await p.close();
  }
});

test('Two signed-out tabs preserve concurrent notes and reject stale edits after changes or reset', { skip }, async t => {
  const browser = await require(playwright).chromium.launch({ executablePath,
    args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await ctx.route('**/*', r => r.request().url() === url && r.request().isNavigationRequest()
    ? r.fulfill({ contentType: 'text/html', body: html }) : r.abort());
  await ctx.addInitScript(() => Object.defineProperty(navigator, 'storage', { value: undefined }));
  const a = await ctx.newPage(), b = await ctx.newPage();
  await a.addInitScript(() => Object.assign(localStorage, { starterSeeded: 'true', mj_onboarding_complete: '1',
    mj_braindump: '[{"id":"QA-N","title":"QA-note","text":"QA-body"}]' }));
  for (const p of [a, b]) {
    await p.goto(url);
    await p.evaluate(async () => { await MJStorage.ready(); App.navigate('braindump'); });
    await p.waitForSelector('#section-braindump .braindump-card[data-id="QA-N"]');
  }
  const add = (p, title) => p.evaluate(title => {
    MJStorage.addItem('mj_braindump', { title, text: 'QA-body' });
    return MJStorage.pendingWrite();
  }, title);
  const card = (p, title) => p.locator('#section-braindump .braindump-card').filter({ hasText: title }).first();
  await add(a, 'QA-first');
  await card(b, 'QA-first').waitFor();
  await add(b, 'QA-second');
  await card(a, 'QA-second').waitFor();
  for (const p of [a, b]) await p.evaluate(() => BrainDump.openThoughtModal('QA-N'));
  await a.fill('#view-braindump-title', 'QA-current');
  await a.evaluate(() => BrainDump.commitModalIfDirty());
  await card(b, 'QA-current').waitFor({ state: 'attached' });
  await b.fill('#view-braindump-title', 'QA-stale');
  assert.equal(await b.evaluate(() => BrainDump.commitModalIfDirty().blocked), true);
  assert.match(await b.textContent('#note-save-status'), /Conflicting edits/);
  // Force the race where the second writer has not received the invalidation yet.
  await a.evaluate(() => {
    const send = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function(key) {
      if (key !== 'mj_braindump') return send.call(this, key);
      BroadcastChannel.prototype.postMessage = send;
      window.release = () => send.call(this, key);
    };
    MJStorage.updateItem('mj_braindump', 'QA-N', { title: 'QA-winner' });
    return MJStorage.pendingWrite();
  });
  assert.equal(await b.evaluate(() => {
    MJStorage.updateItem('mj_braindump', 'QA-N', { title: 'QA-late' });
    return MJStorage.pendingWrite();
  }), false);
  await a.evaluate(() => release());
  await card(b, 'QA-winner').waitFor({ state: 'attached' });
  await a.evaluate(() => MJStorage.moveToBin('mj_braindump', 'QA-N'));
  await card(b, 'QA-winner').waitFor({ state: 'detached' });
  assert.deepEqual(await Promise.all([add(a, 'QA-left'), add(b, 'QA-right')]), [true, true]);
  const check = async (p, expected) => {
    await p.waitForFunction(names => JSON.stringify(MJStorage.getData('mj_braindump').map(r => r.title).sort())
      === JSON.stringify(names), expected);
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.mj_braindump).map(r => r.title).sort()), expected);
  };
  for (const p of [a, b]) await check(p, ['QA-first', 'QA-left', 'QA-right', 'QA-second']);
  await a.evaluate(() => MJStorage.resetLocalData());
  await b.waitForFunction(() => !MJStorage.getData('mj_braindump').length);
  assert.equal(await b.evaluate(() => BrainDump.commitModalIfDirty().blocked), true);
  await add(b, 'QA-after');
  await check(a, ['QA-after']);
});

test('Settings swatches and switches show keyboard focus in both directions', { skip }, async t => {
  const browser = await require(playwright).chromium.launch({ executablePath,
    args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());
  for (const lang of ['en', 'ar']) for (const width of [1280, 390]) {
    const p = await fixture(browser, width, lang, false);
    await p.waitForSelector('#section-dashboard.active .card');
    await p.evaluate(() => document.getElementById('settings-btn').click());
    await p.waitForSelector('#modal-settings.active .settings-nav-item.active');
    await p.click('[data-settings-tab="notes"]');
    const swatches = p.locator('#notes-default-color-swatches button');
    await swatches.last().focus();
    for (const [key, target] of [['Tab', p.locator('#notes-show-preview')], ['Shift+Tab', swatches.last()]]) {
      await p.keyboard.press(key);
      assert.ok(await target.evaluate(el => {
        const style = getComputedStyle(el);
        return el === document.activeElement && el.offsetWidth && el.offsetHeight &&
          style.opacity === '1' && style.outlineStyle === 'solid' && style.outlineWidth === '2px';
      }), lang + width + ' ' + key);
    }
    await p.close();
  }
});
