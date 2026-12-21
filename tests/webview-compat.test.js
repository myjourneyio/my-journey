'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');

function readRel(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function listJsFiles(dirRel) {
  const out = [];
  const base = path.join(ROOT, dirRel);
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.js')) {
        out.push(path.relative(ROOT, full).replace(/\\/g, '/'));
      }
    }
  }
  walk(base);
  return out.sort();
}

function collectAstIssues(node, issues) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) collectAstIssues(node[i], issues);
    return;
  }
  if (node.type === 'ChainExpression' || node.optional === true) {
    issues.push('optional-chaining');
  } else if ((node.type === 'LogicalExpression' || node.type === 'AssignmentExpression') && node.operator === '??') {
    issues.push('nullish-coalescing');
  } else if (node.type === 'AssignmentExpression' && (node.operator === '??=' || node.operator === '||=' || node.operator === '&&=')) {
    issues.push('logical-assignment-' + node.operator);
  } else if (node.type === 'PrivateIdentifier' || node.type === 'PropertyDefinition' || node.type === 'StaticBlock') {
    issues.push('class-fields-' + node.type);
  } else if (node.type === 'BigIntLiteral') {
    issues.push('bigint-literal');
  } else if (node.type === 'CatchClause' && node.param === null) {
    issues.push('optional-catch-binding');
  } else if (node.type === 'MetaProperty') {
    issues.push('meta-property');
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    const val = node[key];
    if (val && typeof val === 'object') collectAstIssues(val, issues);
  }
}

describe('A01 Android WebView compatibility floor and startup fix', () => {
  test('ES5 bootstrap scripts parse under strict ecmaVersion 5 and all js/vendor scripts target WebView 66 grammar', () => {
    const es5Files = [
      'js/early-theme.js',
      'js/webview-gate.js',
      'js/compat-polyfills.js',
      'js/webview-unsupported.js'
    ];
    for (const rel of es5Files) {
      assert.doesNotThrow(() => {
        acorn.parse(readRel(rel), { ecmaVersion: 5, sourceType: 'script' });
      }, `${rel} must parse cleanly under ES5`);
    }

    for (const rel of listJsFiles('vendor')) {
      assert.doesNotThrow(() => {
        acorn.parse(readRel(rel), { ecmaVersion: 2018, sourceType: 'script' });
      }, `${rel} must parse cleanly under ES2018 (Chrome 65/66 safe)`);
    }

    for (const rel of listJsFiles('js')) {
      const ast = acorn.parse(readRel(rel), { ecmaVersion: 2020, sourceType: 'script' });
      const issues = [];
      collectAstIssues(ast, issues);
      assert.deepEqual(issues, [], `${rel} must not contain post-WebView-66 syntax (${issues.join(', ')})`);
    }
  });

  test('WebView floor is configured independently of minSdkVersion in Capacitor, MainActivity, index.html, sw.js, and build-mobile.cjs', () => {
    const capCfg = JSON.parse(readRel('capacitor.config.json'));
    assert.equal(capCfg.android && capCfg.android.minWebViewVersion, 66);
    assert.equal(capCfg.server && capCfg.server.errorPath, 'webview-unsupported.html');

    const varsGradle = readRel('android/variables.gradle');
    assert.match(varsGradle, /minSdkVersion\s*=\s*24/);

    const java = readRel('android/app/src/main/java/com/myjourney/app/MainActivity.java');
    assert.match(java, /MIN_SUPPORTED_WEBVIEW_VERSION\s*=\s*66/);
    assert.match(java, /enforceWebViewFloor\s*\(/);
    assert.match(java, /resolveWebViewPackageInfo\s*\(/);

    const html = readRel('index.html');
    const gateIdx = html.indexOf('<script src="js/webview-gate.js"></script>');
    const polyIdx = html.indexOf('<script src="js/compat-polyfills.js"></script>');
    const supaIdx = html.indexOf('<script src="vendor/supabase.js"></script>');
    const authIdx = html.indexOf('<script src="js/auth.js"></script>');
    assert.ok(gateIdx !== -1 && polyIdx !== -1 && gateIdx < polyIdx && polyIdx < supaIdx && supaIdx < authIdx);

    const buildScript = readRel('scripts/build-mobile.cjs');
    assert.ok(buildScript.includes("'webview-unsupported.html'"));
    assert.ok(buildScript.includes('chrome65'));

    const sw = readRel('sw.js');
    assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v596';"));
    assert.ok(sw.includes("'./webview-unsupported.html'"));
    assert.ok(sw.includes("'./js/webview-gate.js'"));
    assert.ok(sw.includes("'./js/compat-polyfills.js'"));
    assert.ok(sw.includes("'./js/webview-unsupported.js'"));
  });

  test('mobile build fails before touching www when esbuild cannot load', () => {
    const failure = new Error('esbuild unavailable');
    const context = {
      __dirname: path.join(ROOT, 'scripts'),
      require(name) {
        if (name === 'esbuild') throw failure;
        if (name === 'fs') return {};
        if (name === 'path') return path;
        assert.fail('Unexpected module: ' + name);
      }
    };
    assert.throws(() => vm.runInNewContext(readRel('scripts/build-mobile.cjs'), context), {
      message: /mobile build requires esbuild/i,
      cause: failure
    });
  });

  test('webview-gate blocks WebView below 66 before app scripts, allows WebView 66+ and current browsers', () => {
    const gateSrc = readRel('js/webview-gate.js');

    function evalUa(ua, href = 'https://localhost/index.html') {
      const redirects = [];
      const win = {
        localStorage: { getItem() { return null; } },
        location: {
          href,
          replace(url) { redirects.push(url); }
        },
        navigator: { userAgent: ua }
      };
      win.window = win;
      const sandbox = {
        window: win,
        document: {},
        navigator: win.navigator,
        Promise,
        parseInt,
        isNaN
      };
      vm.createContext(sandbox);
      vm.runInContext(gateSrc, sandbox);
      return { res: sandbox.window.MJWebViewGate.run({ userAgent: ua, location: win.location }), redirects };
    }

    const oldWv55 = evalUa('Mozilla/5.0 (Linux; Android 7.1.1; Pixel Build/N) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/55.0.2883.91 Mobile Safari/537.36');
    assert.equal(oldWv55.res.supported, false);
    assert.equal(oldWv55.res.major, 55);
    assert.deepEqual(oldWv55.redirects, ['webview-unsupported.html?wv=55', 'webview-unsupported.html?wv=55']);

    const wv65 = evalUa('Mozilla/5.0 (Linux; Android 8.1) AppleWebKit/537.36 Chrome/65.0.3325.109 Mobile Safari/537.36');
    assert.equal(wv65.res.supported, false);
    assert.deepEqual(wv65.redirects, ['webview-unsupported.html?wv=65', 'webview-unsupported.html?wv=65']);

    const wv66 = evalUa('Mozilla/5.0 (Linux; Android 9; Android SDK built for x86) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/66.0.3359.158 Mobile Safari/537.36');
    assert.equal(wv66.res.supported, true);
    assert.equal(wv66.res.major, 66);
    assert.deepEqual(wv66.redirects, []);

    const modernWv = evalUa('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36');
    assert.equal(modernWv.res.supported, true);
    assert.deepEqual(modernWv.redirects, []);

    const safariUa = evalUa('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1');
    assert.equal(safariUa.res.supported, true);
    assert.deepEqual(safariUa.redirects, []);
  });

  test('webview-unsupported page provides update steps, offline fallback guidance, and EN/AR switching without network or inline scripts', () => {
    const html = readRel('webview-unsupported.html');
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, 'webview-unsupported.html must avoid inline scripts for CSP');
    assert.ok(html.includes('market://details?id=com.google.android.webview'));

    const elements = {};
    for (const id of [
      'wv-lang-toggle', 'wv-brand', 'wv-title', 'wv-lead', 'wv-version-info',
      'wv-step-1', 'wv-step-2', 'wv-step-3', 'wv-update-link', 'wv-retry-btn',
      'wv-alt-title', 'wv-alt-body'
    ]) {
      elements[id] = {
        id,
        textContent: '',
        listeners: {},
        addEventListener(type, fn) { this.listeners[type] = fn; }
      };
    }

    const attrs = {};
    const doc = {
      documentElement: { setAttribute(k, v) { attrs[k] = String(v); } },
      getElementById(id) { return elements[id] || null; }
    };
    const sandbox = {
      window: {
        location: { search: '?wv=55', replace() {} },
        navigator: { language: 'en-US' },
        localStorage: { getItem() { return null; } }
      },
      document: doc,
      navigator: { language: 'en-US' },
      localStorage: { getItem() { return null; } }
    };
    sandbox.window.window = sandbox.window;
    vm.createContext(sandbox);
    vm.runInContext(readRel('js/webview-unsupported.js'), sandbox);

    assert.equal(attrs.lang, 'en');
    assert.equal(attrs.dir, 'ltr');
    assert.ok(elements['wv-version-info'].textContent.includes('55'));
    assert.ok(elements['wv-alt-body'].textContent.length > 20);

    elements['wv-lang-toggle'].listeners.click();
    assert.equal(attrs.lang, 'ar');
    assert.equal(attrs.dir, 'rtl');
    assert.match(elements['wv-title'].textContent, /[\u0600-\u06FF]/);
  });

  test('compat-polyfills covers Chrome-66 missing APIs, transpiled vendor bundles load cleanly, and offline onboarding Get started advances without errors', async () => {
    const sandbox = vm.createContext({
      window: null,
      self: null,
      setTimeout: setTimeout,
      clearTimeout: clearTimeout,
      CustomEvent: function CustomEvent(type, init) {
        this.type = type;
        this.detail = init && init.detail;
      },
      crypto: {
        getRandomValues(arr) {
          for (let i = 0; i < arr.length; i++) arr[i] = (i * 17 + 5) & 0xff;
          return arr;
        }
      },
      console: console,
      document: {
        documentElement: { setAttribute() {}, getAttribute() { return 'ltr'; }, dataset: {}, classList: { add() {}, remove() {}, contains() { return false; } }, style: { setProperty() {} } },
        body: { dataset: {}, classList: { add() {}, remove() {}, contains() { return false; } } },
        getElementById() { return null; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        addEventListener() {},
        removeEventListener() {}
      },
      localStorage: {
        _map: new Map(),
        getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
        setItem(k, v) { this._map.set(k, String(v)); },
        removeItem(k) { this._map.delete(k); }
      },
      navigator: { onLine: false, language: 'en-US', userAgent: 'Chrome/66.0.3359.158' }
    });
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.window.localStorage = sandbox.localStorage;
    sandbox.window.document = sandbox.document;
    sandbox.window.navigator = sandbox.navigator;
    sandbox.window.location = { href: 'https://localhost/index.html', hash: '', search: '', pathname: '/index.html', replace() {} };
    sandbox.window.addEventListener = function () {};
    sandbox.window.dispatchEvent = function () {};
    sandbox.window.matchMedia = function () { return { matches: false, addEventListener() {} }; };

    // Explicitly strip post-66 globals/methods inside this isolated Chromium-66 VM realm
    vm.runInContext('delete globalThis; Object.fromEntries = undefined; Object.hasOwn = undefined; Array.prototype.flat = undefined; Array.prototype.flatMap = undefined; Array.prototype.at = undefined; String.prototype.at = undefined; String.prototype.replaceAll = undefined; String.prototype.trimStart = undefined; String.prototype.trimEnd = undefined; Promise.allSettled = undefined; queueMicrotask = undefined;', sandbox);
    assert.equal(vm.runInContext('typeof globalThis', sandbox), 'undefined');

    vm.runInContext(readRel('js/compat-polyfills.js'), sandbox);
    assert.equal(vm.runInContext('typeof globalThis', sandbox), 'object');
    assert.equal(vm.runInContext('typeof Object.fromEntries', sandbox), 'function');
    assert.deepEqual({ ...vm.runInContext('Object.fromEntries([["a", 1], ["b", 2]])', sandbox) }, { a: 1, b: 2 });
    assert.equal(vm.runInContext('Object.hasOwn({ x: 1 }, "x")', sandbox), true);
    assert.deepEqual(Array.from(vm.runInContext('[1,[2,[3]]].flat(2)', sandbox)), [1, 2, 3]);
    assert.equal(vm.runInContext('"a-b-c".replaceAll("-", "_")', sandbox), 'a_b_c');
    assert.match(sandbox.crypto.randomUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const settled = await vm.runInContext('Promise.allSettled([Promise.resolve("ok"), Promise.reject(new Error("fail"))])', sandbox);
    assert.equal(settled[0].status, 'fulfilled');
    assert.equal(settled[1].status, 'rejected');

    // Transpiled vendor/supabase.js and vendor/lucide.min.js parse & execute in this Chromium-66 sandbox
    vm.runInContext(readRel('vendor/purify.min.js'), sandbox);
    vm.runInContext(readRel('vendor/supabase.js'), sandbox);
    vm.runInContext(readRel('vendor/lucide.min.js'), sandbox);
    assert.equal(typeof sandbox.window.supabase.createClient, 'function');
    assert.equal(typeof sandbox.window.lucide.createIcons, 'function');

    // Run core app startup + offline onboarding "Get started" flow in the same Chromium-66 sandbox
    const makeEl = (extra) => ({
      hidden: false,
      style: {},
      dataset: {},
      attrs: {},
      listeners: {},
      classList: { add() {}, remove() {}, contains() { return false; } },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      focus() {},
      ...extra
    });
    const authScreen = makeEl({ hidden: true });
    const steps = {
      'auth-step-welcome': makeEl({ hidden: false }),
      'auth-step-login': makeEl({ hidden: true }),
      'auth-step-signup': makeEl({ hidden: true }),
      'auth-step-name': makeEl({ hidden: true }),
      'auth-step-focus': makeEl({ hidden: true }),
      'auth-step-theme': makeEl({ hidden: true })
    };
    const btnGetStarted = makeEl();
    const onbInput = makeEl({ value: '' });
    sandbox.document.getElementById = function (id) {
      if (id === 'auth-screen') return authScreen;
      if (steps[id]) return steps[id];
      if (id === 'onboard-get-started') return btnGetStarted;
      if (id === 'onboard-name') return onbInput;
      return null;
    };
    sandbox.document.querySelectorAll = function (sel) {
      if (sel === '.auth-step') return Object.values(steps);
      return [];
    };

    vm.runInContext(readRel('js/i18n.js'), sandbox);
    vm.runInContext(readRel('js/storage.js'), sandbox);
    vm.runInContext(readRel('js/theme.js'), sandbox);
    vm.runInContext(readRel('js/auth.js'), sandbox);
    vm.runInContext(readRel('js/app.js'), sandbox);
    vm.runInContext(readRel('js/mobile-nav.js'), sandbox);

    sandbox.window.I18n.init();
    sandbox.window.Theme.init();
    await sandbox.window.Auth.init();

    assert.equal(steps['auth-step-welcome'].hidden, false);
    assert.equal(typeof authScreen.listeners.click, 'function');
    let defaultPrevented = false;
    authScreen.listeners.click({
      target: {
        closest(sel) {
          return sel === '#onboard-get-started' ? btnGetStarted : null;
        }
      },
      preventDefault() {
        defaultPrevented = true;
      }
    });
    assert.equal(defaultPrevented, true);
    assert.equal(steps['auth-step-welcome'].hidden, true);
    assert.equal(steps['auth-step-name'].hidden, false);
    assert.equal(steps['auth-step-name'].style.display, 'block');
  });

  test('new A01 files contain zero emojis and no post-Chrome-66 css inset without fallback on screens', () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const rel of [
      'capacitor.config.json',
      'webview-unsupported.html',
      'js/webview-gate.js',
      'js/compat-polyfills.js',
      'js/webview-unsupported.js',
      'scripts/build-mobile.cjs',
      'android/app/src/main/java/com/myjourney/app/MainActivity.java',
      'tests/webview-compat.test.js'
    ]) {
      assert.equal(emojiRe.test(readRel(rel)), false, `${rel} must contain zero emojis`);
    }

    const compCss = readRel('css/components.css');
    assert.match(compCss, /\.auth-screen\s*\{[^}]*top:\s*0;[^}]*inset:\s*0;/s);
  });
});
