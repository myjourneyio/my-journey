/**
 * My Journey — Mobile Build Prep Script
 * Bundles the web assets into the www directory for native Android packaging.
 */
const fs = require('fs');
const path = require('path');

let esbuild;
try {
  esbuild = require('esbuild');
} catch (cause) {
  throw new Error('Mobile build requires esbuild to transpile JavaScript for Chrome 65. Run npm ci with dev dependencies.', { cause });
}

const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'www');

// Clean and recreate output directory
if (fs.existsSync(outDir)) {
  fs.rmSync(outDir, { recursive: true, force: true });
}
fs.mkdirSync(outDir, { recursive: true });

// Copy root static files
const rootFiles = ['index.html', 'manifest.json', 'sw.js', 'student_persona_data.json', 'privacy.html', 'privacy-ar.html', 'webview-unsupported.html'];
rootFiles.forEach(file => {
  const src = path.join(rootDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, file));
  }
});

// Copy asset directories
const assetDirs = ['css', 'js', 'assets', 'vendor', 'locales', 'fonts'];
assetDirs.forEach(dir => {
  const src = path.join(rootDir, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(outDir, dir), { recursive: true });
  }
});

function transpileDirForWebViewFloor(dirPath) {
  const es5BootstrapFiles = new Set(['webview-gate.js', 'compat-polyfills.js', 'webview-unsupported.js']);
  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.js') && !es5BootstrapFiles.has(entry.name)) {
        const src = fs.readFileSync(fullPath, 'utf8');
        const result = esbuild.transformSync(src, {
          target: 'chrome65',
          loader: 'js',
          legalComments: 'inline'
        });
        fs.writeFileSync(fullPath, result.code, 'utf8');
      }
    }
  }
  if (fs.existsSync(dirPath)) {
    walk(dirPath);
  }
}

transpileDirForWebViewFloor(path.join(outDir, 'js'));
transpileDirForWebViewFloor(path.join(outDir, 'vendor'));

console.log('Mobile web assets successfully packaged into www/');
