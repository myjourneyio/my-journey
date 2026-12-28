const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const executablePath = process.env.CHROMIUM_PATH || '/usr/bin/chromium';
let chromium;
try { chromium = require('playwright').chromium; } catch {}

test('Settings respect saved choices, independent commits and implicit defaults', {
  skip: !chromium || !fs.existsSync(executablePath)
}, async t => {
  const browser = await chromium.launch({ executablePath, args: ['--disable-background-networking', '--disable-sync'] });
  t.after(() => browser.close());
  const p = await browser.newPage({ offline: true, serviceWorkers: 'block', locale: 'en' });
  const origin = 'http://127.0.0.1:38262';
  await p.route('**/*', route => {
    const u = new URL(route.request().url());
    const path = u.pathname.slice(1) || 'index.html';
    if (u.origin !== origin || !/^(index\.html|(js|css|vendor)\/[\w./-]+\.(js|css))$/.test(path) ||
        path.includes('supabase') || !fs.existsSync(path)) return route.abort();
    return route.fulfill({ path });
  });
  await p.addInitScript(() => {
    Object.defineProperty(navigator, 'storage', { value: undefined });
    localStorage.mj_onboarding_complete = '1';
    localStorage.starterSeeded = 'true';
    localStorage.mj_permissions_sheet_seen = '1';
    window.id = k => document.getElementById(k);
    window.change = (k, value) => {
      id(k).value = value;
      id(k).dispatchEvent(new Event('change', { bubbles: true }));
    };
  });
  await p.goto(origin);
  await p.evaluate(() => MJStorage.ready());
  assert.equal(await p.evaluate(() => localStorage.getItem('mj_accessibility_settings')), null);
  assert.deepEqual(await p.evaluate(() => {
    id('settings-btn').click();
    document.querySelector('.theme-choice-card[data-theme-choice=dark]').click();
    change('setting-language', 'ar');
    const theme = document.querySelector('.theme-choice-card.active').dataset.themeChoice;
    id('security-pin-toggle').click();
    id('save-settings-btn').click();
    return [theme, localStorage.mj_locale, localStorage.getItem('mj_security_settings')];
  }), ['dark', 'ar', null]);
  await p.evaluate(() => {
    id('security-privacy-blur').click();
    change('ui-font-size', '20px');
    id('security-pin-input').value = '3728';
    id('btn-save-pin').click();
  });
  await p.waitForFunction(() => JSON.parse(localStorage.mj_security_settings || '{}').pinEnabled);
  assert.deepEqual(await p.evaluate(() => [
    JSON.parse(localStorage.mj_security_settings).privacyBlur, localStorage.getItem('mj_ui_settings')
  ]), [false, null]);
  assert.deepEqual(await p.evaluate(() => {
    id('security-pin-toggle').click();
    change('ai-wording-mode', 'grammar_only');
    id('ai-preserve-style').click();
    id('ai-allow-remote').click();
    id('btn-revoke-ai-consent').click();
    const revoked = [id('ai-allow-remote').checked, JSON.parse(localStorage.mj_ai_settings).allowRemote];
    id('btn-clear-ai-keys').click();
    change('notif-daily-time', '');
    id('access-auto-detect-dir').click();
    id('save-settings-btn').click();
    return revoked;
  }), [false, false]);
  await p.reload();
  await p.evaluate(() => MJStorage.ready());
  assert.deepEqual(await p.evaluate(() => {
    id('settings-btn').click();
    const sample = document.createElement('div');
    sample.className = 'braindump-card';
    sample.innerHTML = '<span dir="auto">QA-note</span>';
    document.body.appendChild(sample);
    const direction = () => getComputedStyle(sample.firstChild).direction;
    const before = direction();
    id('access-auto-detect-dir').click();
    return [before, direction(), id('ai-wording-mode').value, id('ai-preserve-style').checked,
      JSON.parse(localStorage.mj_notification_settings).dailyReminderTime, id('notif-daily-time').value];
  }), ['rtl', 'ltr', 'grammar_only', false, '20:00', '20:00']);
});
