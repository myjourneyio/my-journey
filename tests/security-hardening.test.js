/**
 * Security Hardening Test Suite — My Journey
 * Validates:
 * 1. window.Storage is never assigned; window.MJStorage is used across frontend modules.
 * 2. AndroidManifest.xml disables backup with allowBackup="false".
 * 3. vercel.json enforces strict CSP (no 'unsafe-inline' in script-src) and required security headers.
 * 4. index.html and privacy pages contain zero inline event handlers and zero inline scripts with code.
 * 5. Full SIL Open Font License 1.1 text in fonts/ with intact copyright notices.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

describe('Security Hardening', () => {
  test('No code assigns window.Storage, and window.MJStorage is used instead', () => {
    function getJsFiles(dir) {
      let results = [];
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results = results.concat(getJsFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
          results.push(fullPath);
        }
      }
      return results;
    }

    const jsFiles = getJsFiles(path.join(ROOT, 'js'));

    for (const filePath of jsFiles) {
      const code = fs.readFileSync(filePath, 'utf8');
      const rel = path.relative(ROOT, filePath);

      assert.ok(
        !code.includes('window.Storage =') && !code.includes('window.Storage='),
        `${rel} must not assign window.Storage`
      );
      assert.ok(
        !code.includes('window?.Storage =') && !code.includes('window?.Storage='),
        `${rel} must not assign window?.Storage`
      );
      assert.ok(
        !code.includes('window.Storage.') && !code.includes('window.Storage?'),
        `${rel} must not call methods on window.Storage (use window.MJStorage)`
      );
    }

    const storageSrc = fs.readFileSync(path.join(ROOT, 'js', 'storage.js'), 'utf8');
    assert.ok(
      storageSrc.includes('window.MJStorage = (function() {'),
      'js/storage.js must export to window.MJStorage'
    );

    const callersToCheck = ['js/app.js', 'js/auth.js', 'js/tasks.js', 'js/dashboard.js', 'js/braindump.js'];
    for (const caller of callersToCheck) {
      const src = fs.readFileSync(path.join(ROOT, caller), 'utf8');
      assert.ok(src.includes('window.MJStorage'), `${caller} must reference window.MJStorage`);
    }
  });

  test('AndroidManifest has allowBackup="false"', () => {
    const manifestPath = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
    const manifest = fs.readFileSync(manifestPath, 'utf8');

    assert.ok(
      manifest.includes('android:allowBackup="false"'),
      'AndroidManifest.xml must set android:allowBackup="false"'
    );
    assert.ok(
      !manifest.includes('android:allowBackup="true"'),
      'AndroidManifest.xml must not set android:allowBackup="true"'
    );
  });

  test('vercel.json has the CSP and the other three headers, and script-src has no unsafe-inline', () => {
    const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    assert.ok(Array.isArray(vercelConfig.headers), 'vercel.json must define headers array');

    const routeRule = vercelConfig.headers.find(h => h.source === '/(.*)' || h.source === '/.*');
    assert.ok(routeRule, 'vercel.json must have a catch-all route header rule');

    const headerMap = {};
    for (const h of routeRule.headers) {
      headerMap[h.key.toLowerCase()] = h.value;
    }

    // 1. Content-Security-Policy
    const csp = headerMap['content-security-policy'];
    assert.ok(csp, 'Content-Security-Policy header must be present');
    assert.ok(csp.includes("default-src 'self'"), "CSP must include default-src 'self'");
    assert.ok(csp.includes("script-src 'self'"), "CSP must include script-src 'self'");

    // Check script-src specifically does not have unsafe-inline
    const scriptSrcMatch = csp.match(/script-src\s+([^;]+)/);
    assert.ok(scriptSrcMatch, 'CSP must define script-src directive');
    assert.ok(
      !scriptSrcMatch[1].includes("'unsafe-inline'"),
      "CSP script-src must NOT contain 'unsafe-inline'"
    );

    assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"), 'CSP must include style-src');
    assert.ok(csp.includes("font-src 'self'"), 'CSP must include font-src');
    assert.ok(csp.includes("img-src 'self' data: blob:"), 'CSP must include img-src');
    assert.ok(csp.includes("https://nikgaqbtuahtncbujgsn.supabase.co"), 'CSP connect-src must include supabase url');
    assert.ok(csp.includes("wss://nikgaqbtuahtncbujgsn.supabase.co"), 'CSP connect-src must include supabase wss');
    assert.ok(csp.includes("frame-ancestors 'none'"), "CSP must include frame-ancestors 'none'");

    // 2. X-Content-Type-Options
    assert.strictEqual(headerMap['x-content-type-options'], 'nosniff');

    // 3. Referrer-Policy
    assert.strictEqual(headerMap['referrer-policy'], 'strict-origin-when-cross-origin');

    // 4. Permissions-Policy
    const permPolicy = headerMap['permissions-policy'];
    assert.strictEqual(permPolicy, 'camera=(), microphone=(self), geolocation=(self)');
    assert.ok(permPolicy.includes('microphone=(self)'), 'microphone must be allowed for self in Permissions-Policy');
    assert.ok(permPolicy.includes('geolocation=(self)'), 'geolocation must be allowed for self in Permissions-Policy');
    assert.ok(permPolicy.includes('camera=()'), 'camera must be disabled in Permissions-Policy');
  });

  test('index.html has no inline event handler attributes and no inline script with code', () => {
    const htmlFiles = [
      path.join(ROOT, 'index.html'),
      path.join(ROOT, 'privacy.html'),
      path.join(ROOT, 'privacy-ar.html')
    ];

    const inlineEventHandlerRegex = /\son[a-zA-Z]+\s*=/i;
    const inlineScriptRegex = /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;

    for (const htmlFile of htmlFiles) {
      const content = fs.readFileSync(htmlFile, 'utf8');
      const basename = path.basename(htmlFile);

      assert.ok(
        !inlineEventHandlerRegex.test(content),
        `${basename} must not contain inline event handler attributes (e.g. onclick=)`
      );

      let match;
      while ((match = inlineScriptRegex.exec(content)) !== null) {
        const scriptBody = match[1].trim();
        assert.strictEqual(
          scriptBody,
          '',
          `${basename} must not contain inline scripts with executable code: "${scriptBody.slice(0, 50)}..."`
        );
      }
    }
  });

  test('Each OFL file contains the full license text', () => {
    const oflFiles = [
      {
        path: path.join(ROOT, 'fonts', 'OFL-Inter.txt'),
        copyright: 'Copyright (c) 2016-2024 The Inter Project Authors'
      },
      {
        path: path.join(ROOT, 'fonts', 'OFL-JetBrainsMono.txt'),
        copyright: 'Copyright (c) 2020 JetBrains s.r.o.'
      },
      {
        path: path.join(ROOT, 'fonts', 'OFL-Lora.txt'),
        copyright: 'Copyright (c) 2011-2013 Cyreal'
      },
      {
        path: path.join(ROOT, 'fonts', 'OFL-PlayfairDisplay.txt'),
        copyright: 'Copyright (c) 2010-2012 Claus Eggers Sorensen'
      }
    ];

    const requiredSections = [
      'SIL OPEN FONT LICENSE',
      'Version 1.1',
      'PREAMBLE',
      'DEFINITIONS',
      'PERMISSION & CONDITIONS',
      'TERMINATION',
      'DISCLAIMER'
    ];

    for (const item of oflFiles) {
      assert.ok(fs.existsSync(item.path), `${path.basename(item.path)} must exist`);
      const content = fs.readFileSync(item.path, 'utf8');

      assert.ok(content.length > 3000, `${path.basename(item.path)} must be the full license (> 3000 chars)`);
      assert.ok(content.includes(item.copyright), `${path.basename(item.path)} must retain its copyright notice`);

      for (const section of requiredSections) {
        assert.ok(content.includes(section), `${path.basename(item.path)} must contain ${section}`);
      }
    }
  });
});
