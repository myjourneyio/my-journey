const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

const EXPECTED_VENDOR_FILES = [
  'quill.snow.css',
  'quill.min.js',
  'supabase.js',
  'purify.min.js',
  'lucide.min.js',
  'jszip.min.js',
  'FileSaver.min.js',
];

describe('Vendor CDN libraries offline support', () => {
  test('the semantic search library ships locally and exports pipeline', () => {
    const libPath = path.join(root, 'vendor', 'transformers.min.mjs');
    assert.ok(fs.existsSync(libPath), 'vendor/transformers.min.mjs must exist');
    const source = fs.readFileSync(libPath, 'utf8');
    assert.ok(source.length > 100000, 'the library is the real bundle, not a stub');
    assert.match(source, /as pipeline[,}]/, 'it exports pipeline, which ai-search.js uses');
    assert.match(source, /export\{/, 'and it is an ES module, because the app imports it dynamically');

    const search = fs.readFileSync(path.join(root, 'js', 'ai-search.js'), 'utf8');
    assert.ok(search.includes("import('../vendor/transformers.min.mjs')") ||
      search.includes("import('./vendor/transformers.min.mjs')"),
      'ai-search.js loads the local copy');
    assert.ok(!/cdn\.jsdelivr|unpkg\.com/.test(search), 'and never a CDN');
  });

  test('all vendor files exist in vendor/ and are non-empty', () => {
    const vendorDir = path.join(root, 'vendor');
    assert.ok(fs.existsSync(vendorDir), 'vendor/ directory must exist');

    for (const file of EXPECTED_VENDOR_FILES) {
      const fullPath = path.join(vendorDir, file);
      assert.ok(fs.existsSync(fullPath), `vendor/${file} must exist`);
      const stat = fs.statSync(fullPath);
      assert.ok(stat.size > 0, `vendor/${file} must not be empty`);
    }
  });

  test('index.html references vendor files and no third-party CDN script tags', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

    for (const file of EXPECTED_VENDOR_FILES) {
      assert.ok(html.includes(`vendor/${file}`), `index.html must reference vendor/${file}`);
    }

    // Verify unpinned or CDN script references are removed
    assert.ok(!html.includes('unpkg.com/lucide@latest'), 'Lucide must not use @latest CDN URL');
    assert.ok(!html.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js'), 'supabase-js must not use CDN URL');
    assert.ok(!html.includes('cdnjs.cloudflare.com/ajax/libs/dompurify'), 'DOMPurify must not use CDN URL');
    assert.ok(!html.includes('cdnjs.cloudflare.com/ajax/libs/jszip'), 'JSZip must not use CDN URL');
    assert.ok(!html.includes('cdnjs.cloudflare.com/ajax/libs/FileSaver.js'), 'FileSaver must not use CDN URL');
    assert.ok(!html.includes('cdn.quilljs.com/1.3.7/quill.min.js'), 'Quill script must not use CDN URL');
    assert.ok(!html.includes('cdn.quilljs.com/1.3.7/quill.snow.css'), 'Quill stylesheet must not use CDN URL');
  });

  test('sw.js ASSETS lists every vendor file for offline caching', () => {
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

    for (const file of EXPECTED_VENDOR_FILES) {
      const entry = `./vendor/${file}`;
      assert.ok(sw.includes(`'${entry}'`), `sw.js ASSETS must include '${entry}'`);
    }
  });

  test('scripts/build-mobile.cjs includes vendor directory in assetDirs', () => {
    const script = fs.readFileSync(path.join(root, 'scripts', 'build-mobile.cjs'), 'utf8');
    assert.match(script, /assetDirs\s*=\s*\[[^\]]*['"]vendor['"][^\]]*\]/, 'scripts/build-mobile.cjs must include vendor in assetDirs');
  });

  test('zero emojis across all vendor files', () => {
    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    const vendorDir = path.join(root, 'vendor');

    for (const file of EXPECTED_VENDOR_FILES) {
      const content = fs.readFileSync(path.join(vendorDir, file), 'utf8');
      assert.ok(!emojiRegex.test(content), `vendor/${file} must contain zero emojis`);
    }
  });
});
