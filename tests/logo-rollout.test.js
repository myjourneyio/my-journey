/**
 * Logo rollout test suite:
 * 1. manifest.json separates any & maskable icons, preserves theme_color #2A59FF and background_color #FAF8F5.
 * 2. Every manifest src exists on disk and PNG IHDR pixel sizes match their declared sizes.
 * 3. index.html, privacy.html, and privacy-ar.html link new favicons and apple-touch-icon while keeping theme-color #2A59FF.
 * 4. #mobile-logo-btn, .sidebar-header .logo-badge, About badge, and welcome logo use assets/logo.png cleanly.
 * 5. css/mobile.css keeps #mobile-menu-btn hidden and #mobile-logo-btn 44px; .logo-badge img stays 34px.
 * 6. sw.js CACHE_NAME is my-journey-v595, ASSETS includes all web icon files, push icon/badge use ./assets/icon-192.png.
 * 7. Android adaptive icon background is #012154, adaptive XML intact, all densities and splash sizes present.
 * 8. Zero emojis across all modified files and this test file.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function readPngSize(rel) {
  const buf = fs.readFileSync(path.join(root, rel));
  assert.equal(buf.slice(0, 8).toString('hex'), '89504e470d0a1a0a', `${rel} must be a valid PNG`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

test('1. manifest.json declares separate any and maskable icons and keeps theme/background colors', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.theme_color, '#2A59FF', 'manifest theme_color must stay #2A59FF');
  assert.equal(manifest.background_color, '#FAF8F5', 'manifest background_color must stay #FAF8F5');
  assert.ok(Array.isArray(manifest.icons), 'manifest icons must be an array');

  for (const icon of manifest.icons) {
    assert.notEqual(icon.purpose, 'any maskable', `${icon.src} must not combine any + maskable`);
  }

  const bySrc = new Map(manifest.icons.map(i => [i.src, i]));
  assert.equal(bySrc.get('assets/icon-192.png')?.purpose, 'any');
  assert.equal(bySrc.get('assets/icon-512.png')?.purpose, 'any');
  assert.equal(bySrc.get('assets/icon-192-maskable.png')?.purpose, 'maskable');
  assert.equal(bySrc.get('assets/icon-512-maskable.png')?.purpose, 'maskable');
});

test('2. Every manifest icon file exists on disk and PNG dimensions match declared sizes', () => {
  const manifest = JSON.parse(read('manifest.json'));
  for (const icon of manifest.icons) {
    const full = path.join(root, icon.src);
    assert.ok(fs.existsSync(full), `manifest icon missing on disk: ${icon.src}`);
    if (icon.type === 'image/png') {
      const m = String(icon.sizes).match(/^(\d+)x(\d+)$/);
      assert.ok(m, `expected WxH size for ${icon.src}, got ${icon.sizes}`);
      const dims = readPngSize(icon.src);
      assert.equal(dims.width, Number(m[1]), `${icon.src} width mismatch`);
      assert.equal(dims.height, Number(m[2]), `${icon.src} height mismatch`);
    }
  }
});

test('3. Document heads link new favicons and apple-touch-icon while keeping theme-color #2A59FF', () => {
  const html = read('index.html');
  assert.ok(html.includes('<meta name="theme-color" content="#2A59FF">'), 'theme-color meta must stay #2A59FF');
  assert.ok(html.includes('<link rel="icon" type="image/svg+xml" href="assets/favicon.svg">'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="32x32" href="assets/favicon-32.png">'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="16x16" href="assets/favicon-16.png">'));
  assert.ok(html.includes('<link rel="apple-touch-icon" href="assets/apple-touch-icon.png">'));
  assert.ok(html.includes('assets/og-image.png'), 'index.html should reference og-image.png');

  for (const pHtml of ['privacy.html', 'privacy-ar.html']) {
    const content = read(pHtml);
    assert.ok(content.includes('href="assets/favicon-32.png"'), `${pHtml} must include 32px png favicon`);
    assert.ok(content.includes('href="assets/favicon-16.png"'), `${pHtml} must include 16px png favicon`);
    assert.ok(content.includes('href="assets/apple-touch-icon.png"'), `${pHtml} must include apple-touch-icon`);
    assert.ok(content.includes('<img src="assets/logo.png"'), `${pHtml} brand mark must use assets/logo.png`);
    assert.ok(!content.includes('16.24 7.76'), `${pHtml} must not still contain inline compass polygon`);
  }
});

test('4. Header button, sidebar header, About card, and welcome screen use assets/logo.png', () => {
  const html = read('index.html');

  const headerSlice = html.slice(html.indexOf('id="mobile-header"'), html.indexOf('</header>'));
  assert.ok(/<button[^>]*id="mobile-logo-btn"[^>]*data-i18n-aria-label="nav\.open_menu"/.test(headerSlice));
  const btnEnd = headerSlice.indexOf('</button>', headerSlice.indexOf('id="mobile-logo-btn"'));
  const btnHtml = headerSlice.slice(headerSlice.indexOf('id="mobile-logo-btn"'), btnEnd);
  assert.ok(btnHtml.includes('<img src="assets/logo.png"'), '#mobile-logo-btn must render assets/logo.png');
  assert.ok(!btnHtml.includes('data-lucide="compass"'), '#mobile-logo-btn must not keep compass icon');

  const sidebarHeader = html.slice(html.indexOf('class="sidebar-header"'), html.indexOf('<nav class="sidebar-nav"'));
  assert.ok(sidebarHeader.includes('<span class="logo-badge"><img src="assets/logo.png"'), 'sidebar header must remain span.logo-badge with assets/logo.png');
  assert.ok(!sidebarHeader.includes('mobile-logo-btn'));

  const welcomeSlice = html.slice(html.indexOf('id="auth-step-welcome"'), html.indexOf('id="auth-step-login"'));
  assert.ok(welcomeSlice.includes('assets/logo.png'), 'welcome screen must display assets/logo.png');

  const aboutSlice = html.slice(html.indexOf('id="settings-pane-about"'), html.indexOf('id="btn-check-updates"'));
  assert.ok(aboutSlice.includes('assets/logo.png'), 'settings About card must use assets/logo.png');
  assert.ok(!aboutSlice.includes('data-lucide="compass"'), 'settings About card must not use compass icon');
});

test('5. CSS hides #mobile-menu-btn, enforces 44px on #mobile-logo-btn, and sizes .logo-badge img to 34px', () => {
  const mobile = read('css/mobile.css');
  const layout = read('css/layout.css');

  assert.ok(/#mobile-menu-btn\s*\{\s*display:\s*none\s*!important;/.test(mobile));
  const mobLogo = mobile.match(/#mobile-logo-btn\s*\{[^}]*\}/);
  assert.ok(mobLogo && mobLogo[0].includes('min-width: 44px') && mobLogo[0].includes('min-height: 44px'));

  const badgeImg = layout.match(/\.logo-badge img\s*\{[^}]*\}/);
  assert.ok(badgeImg && badgeImg[0].includes('width: 34px') && badgeImg[0].includes('height: 34px'));
});

test('6. sw.js CACHE_NAME is my-journey-v595, precaches web icon assets, and uses PNG push icons', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595';"), 'sw.js CACHE_NAME must be my-journey-v595');

  const requiredAssets = [
    "'./assets/favicon.svg'",
    "'./assets/favicon.png'",
    "'./assets/favicon-16.png'",
    "'./assets/favicon-32.png'",
    "'./assets/logo.png'",
    "'./assets/icon-192.png'",
    "'./assets/icon-512.png'",
    "'./assets/icon-192-maskable.png'",
    "'./assets/icon-512-maskable.png'",
    "'./assets/apple-touch-icon.png'",
    "'./assets/og-image.png'"
  ];
  for (const asset of requiredAssets) {
    assert.ok(sw.includes(asset), `sw.js ASSETS must include ${asset}`);
  }

  assert.ok(sw.includes("icon: './assets/icon-192.png'"), 'sw.js push icon must use ./assets/icon-192.png');
  assert.ok(sw.includes("badge: './assets/icon-192.png'"), 'sw.js push badge must use ./assets/icon-192.png');
});

test('7. Android adaptive icon background, XML links, densities, and splashes match expected structure', () => {
  const bgXml = read('android/app/src/main/res/values/ic_launcher_background.xml');
  assert.ok(bgXml.includes('#012154'), 'ic_launcher_background must be #012154');

  for (const xmlPath of [
    'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
    'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml'
  ]) {
    const xml = read(xmlPath);
    assert.ok(xml.includes('@color/ic_launcher_background'), `${xmlPath} must reference @color/ic_launcher_background`);
    assert.ok(xml.includes('@mipmap/ic_launcher_foreground'), `${xmlPath} must reference @mipmap/ic_launcher_foreground`);
  }

  const densitySizes = {
    'mdpi': [48, 108],
    'hdpi': [72, 162],
    'xhdpi': [96, 216],
    'xxhdpi': [144, 324],
    'xxxhdpi': [192, 432]
  };
  for (const [density, [launcherPx, fgPx]] of Object.entries(densitySizes)) {
    const base = `android/app/src/main/res/mipmap-${density}`;
    assert.deepEqual(readPngSize(`${base}/ic_launcher.png`), { width: launcherPx, height: launcherPx });
    assert.deepEqual(readPngSize(`${base}/ic_launcher_round.png`), { width: launcherPx, height: launcherPx });
    assert.deepEqual(readPngSize(`${base}/ic_launcher_foreground.png`), { width: fgPx, height: fgPx });
  }

  const splashSizes = {
    'drawable/splash.png': [480, 320],
    'drawable-land-mdpi/splash.png': [480, 320],
    'drawable-land-hdpi/splash.png': [800, 480],
    'drawable-land-xhdpi/splash.png': [1280, 720],
    'drawable-land-xxhdpi/splash.png': [1600, 960],
    'drawable-land-xxxhdpi/splash.png': [1920, 1280],
    'drawable-port-mdpi/splash.png': [320, 480],
    'drawable-port-hdpi/splash.png': [480, 800],
    'drawable-port-xhdpi/splash.png': [720, 1280],
    'drawable-port-xxhdpi/splash.png': [960, 1600],
    'drawable-port-xxxhdpi/splash.png': [1280, 1920]
  };
  for (const [rel, [w, h]] of Object.entries(splashSizes)) {
    assert.deepEqual(readPngSize(`android/app/src/main/res/${rel}`), { width: w, height: h }, `splash size mismatch: ${rel}`);
  }

  assert.ok(!fs.existsSync(path.join(root, 'ICONS-README.txt')), 'ICONS-README.txt must be deleted');
});

test('8. Zero emojis in touched files and this test file', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const touched = [
    'manifest.json',
    'index.html',
    'privacy.html',
    'privacy-ar.html',
    'css/layout.css',
    'css/components.css',
    'js/reminders.js',
    'sw.js',
    'android/app/src/main/res/values/ic_launcher_background.xml',
    'tests/logo-rollout.test.js'
  ];
  for (const rel of touched) {
    assert.ok(!emojiRe.test(read(rel)), `Emoji found in ${rel}`);
  }
});
