const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

describe('Offline Assets and Zero-CDN Verification', () => {
  test('index.html, CSS files, and privacy pages contain no Google Fonts references', () => {
    const filesToCheck = [
      path.join(root, 'index.html'),
      path.join(root, 'privacy.html'),
      path.join(root, 'privacy-ar.html'),
      ...fs.readdirSync(path.join(root, 'css'))
        .filter(f => f.endsWith('.css'))
        .map(f => path.join(root, 'css', f))
    ];

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(
        !content.includes('fonts.googleapis.com'),
        `${path.relative(root, filePath)} must not include fonts.googleapis.com`
      );
      assert.ok(
        !content.includes('fonts.gstatic.com'),
        `${path.relative(root, filePath)} must not include fonts.gstatic.com`
      );
    }
  });

  test('js/ files and sw.js contain no unpkg, jsdelivr, or cdnjs URLs', () => {
    function getJsFiles(dir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files = [];
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...getJsFiles(fullPath));
        } else if (entry.name.endsWith('.js')) {
          files.push(fullPath);
        }
      }
      return files;
    }

    const jsFiles = [
      path.join(root, 'sw.js'),
      ...getJsFiles(path.join(root, 'js'))
    ];

    for (const filePath of jsFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(
        !content.includes('unpkg.com') && !content.includes('unpkg'),
        `${path.relative(root, filePath)} must not contain unpkg URLs`
      );
      assert.ok(
        !content.includes('cdn.jsdelivr.net') && !content.includes('jsdelivr'),
        `${path.relative(root, filePath)} must not contain jsdelivr URLs`
      );
      assert.ok(
        !content.includes('cdnjs.cloudflare.com') && !content.includes('cdnjs'),
        `${path.relative(root, filePath)} must not contain cdnjs URLs`
      );
    }
  });

  test('every font file referenced in css/fonts.css exists on disk and is in sw.js ASSETS precache list', () => {
    const fontsCssPath = path.join(root, 'css', 'fonts.css');
    assert.ok(fs.existsSync(fontsCssPath), 'css/fonts.css must exist');
    const fontsCss = fs.readFileSync(fontsCssPath, 'utf8');

    const swPath = path.join(root, 'sw.js');
    const swContent = fs.readFileSync(swPath, 'utf8');

    // Extract all url(...) matches from fonts.css
    const urlMatches = [...fontsCss.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)];
    assert.ok(urlMatches.length > 0, 'css/fonts.css must reference font files');

    for (const match of urlMatches) {
      const relativeUrl = match[1];
      const fontDiskPath = path.resolve(path.join(root, 'css'), relativeUrl);
      assert.ok(
        fs.existsSync(fontDiskPath),
        `Font file at ${relativeUrl} (resolved: ${fontDiskPath}) must exist on disk`
      );

      // Convert path to sw.js ASSETS style: ./fonts/<filename>
      const fontFilename = path.basename(fontDiskPath);
      const swExpectedAsset = `./fonts/${fontFilename}`;
      assert.ok(
        swContent.includes(`'${swExpectedAsset}'`),
        `sw.js ASSETS must include ${swExpectedAsset}`
      );
    }

    // Also assert css/fonts.css is in sw.js ASSETS
    assert.ok(swContent.includes("'./css/fonts.css'"), 'sw.js ASSETS must include ./css/fonts.css');
  });

  test('index.html links css/fonts.css and does not link external fonts', () => {
    const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('href="css/fonts.css"'), 'index.html must link css/fonts.css');
  });

  test('fonts folder contains license files for self-hosted fonts', () => {
    const fontsDir = path.join(root, 'fonts');
    const fontFiles = fs.readdirSync(fontsDir);
    const licenseFiles = fontFiles.filter(f => f.toLowerCase().includes('license') || f.toLowerCase().includes('ofl'));
    assert.ok(licenseFiles.length > 0, 'fonts folder must include font license files');
  });

  test('build-mobile.cjs copies fonts directory into mobile bundle', () => {
    const buildScript = fs.readFileSync(path.join(root, 'scripts', 'build-mobile.cjs'), 'utf8');
    assert.ok(buildScript.includes("'fonts'"), 'scripts/build-mobile.cjs must include fonts in assetDirs');
  });
});
