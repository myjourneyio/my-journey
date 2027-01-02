/**
 * WCAG 2.1 AA checks for theme tokens and Quill toolbar names.
 * Reads css/variables.css, the default accent preset, and braindump labels.
 * Does not log note content.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function extractBlock(css, pattern) {
  const start = css.search(pattern);
  assert.ok(start >= 0, 'missing CSS block ' + pattern);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  throw new Error('unclosed CSS block');
}

function parseVars(block) {
  const vars = {};
  const re = /--([A-Za-z0-9-]+)\s*:\s*([^;]+);/g;
  let match;
  while ((match = re.exec(block))) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

function hexOf(value) {
  const match = String(value).match(/#([0-9a-fA-F]{3,8})/);
  assert.ok(match, 'expected hex in ' + value);
  let hex = match[1];
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return '#' + hex.slice(0, 6).toUpperCase();
}

function channel(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const h = hexOf(hex).slice(1);
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a, b) {
  const L1 = luminance(a);
  const L2 = luminance(b);
  const hi = Math.max(L1, L2);
  const lo = Math.min(L1, L2);
  return (hi + 0.05) / (lo + 0.05);
}

function hue(hex) {
  const h = hexOf(hex).slice(1);
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (!d) return 0;
  let deg;
  if (max === r) deg = ((g - b) / d) % 6;
  else if (max === g) deg = (b - r) / d + 2;
  else deg = (r - g) / d + 4;
  deg *= 60;
  return deg < 0 ? deg + 360 : deg;
}

function parseRgba(value) {
  const match = String(value).match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/);
  assert.ok(match, 'expected rgba in ' + value);
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: Number(match[4])
  };
}

function composite(fgHex, bgHex, alpha) {
  const fg = hexOf(fgHex).slice(1);
  const bg = hexOf(bgHex).slice(1);
  const mix = (i) => Math.round(
    parseInt(fg.slice(i, i + 2), 16) * alpha +
    parseInt(bg.slice(i, i + 2), 16) * (1 - alpha)
  );
  return '#' + [0, 2, 4].map((i) => mix(i).toString(16).padStart(2, '0')).join('');
}

const css = read('css/variables.css');
const light = parseVars(extractBlock(css, /:root\s*\{/));
const dark = Object.assign({}, light, parseVars(extractBlock(css, /\[data-theme="dark"\]\s*\{/)));
const BGS = ['bg-primary', 'bg-secondary', 'bg-tertiary'];

function assertMin(theme, fgName, bgName, min, label) {
  const ratio = contrast(theme[fgName], theme[bgName]);
  assert.ok(
    ratio >= min,
    label + ' ' + fgName + ' on ' + bgName + ' is ' + ratio.toFixed(2) + ':1'
  );
}

test('light body text and accent links clear 4.5:1 on every surface', () => {
  for (const fg of ['text-primary', 'text-secondary', 'text-tertiary', 'accent-primary']) {
    for (const bg of BGS) assertMin(light, fg, bg, 4.5, 'light');
  }
});

test('dark body text and link accent clear 4.5:1 without darkening link periwinkle', () => {
  assert.equal(hexOf(dark['accent-primary']), '#6B8AFF');
  for (const fg of ['text-primary', 'text-secondary', 'text-tertiary', 'accent-primary']) {
    for (const bg of BGS) assertMin(dark, fg, bg, 4.5, 'dark');
  }
});

test('white labels clear 4.5:1 on solid fills', () => {
  const lightFills = [
    'accent-primary', 'accent-hover', 'accent-active',
    'accent-solid', 'accent-solid-hover', 'accent-solid-active',
    'accent-secondary', 'accent-success', 'accent-warning', 'accent-danger',
    'accent-secondary-solid', 'accent-success-solid', 'accent-warning-solid', 'accent-danger-solid'
  ];
  for (const fill of lightFills) {
    const ratio = contrast('#FFFFFF', light[fill]);
    assert.ok(ratio >= 4.5, 'light white on ' + fill + ' is ' + ratio.toFixed(2) + ':1');
  }
  const darkFills = [
    'accent-solid', 'accent-solid-hover', 'accent-solid-active',
    'accent-secondary-solid', 'accent-success-solid', 'accent-warning-solid', 'accent-danger-solid'
  ];
  for (const fill of darkFills) {
    const ratio = contrast('#FFFFFF', dark[fill]);
    assert.ok(ratio >= 4.5, 'dark white on ' + fill + ' is ' + ratio.toFixed(2) + ':1');
  }
  assert.equal(hexOf(dark['accent-solid']), '#3D63F0');
});

test('icons and control borders meet 3:1', () => {
  for (const theme of [light, dark]) {
    for (const fg of ['text-secondary', 'text-tertiary', 'accent-primary']) {
      for (const bg of BGS) assertMin(theme, fg, bg, 3, 'icon');
    }
    for (const edge of ['border-strong', 'border-strong-hover']) {
      for (const bg of BGS) assertMin(theme, edge, bg, 3, 'border');
    }
  }
});

test('decorative divider borders stay the soft originals', () => {
  assert.equal(hexOf(light.border), '#E8E5E0');
  assert.equal(hexOf(light['border-hover']), '#D5D1CB');
  assert.equal(hexOf(dark.border), '#27272A');
  assert.equal(hexOf(dark['border-hover']), '#3F3F46');
});

test('specified token hexes and periwinkle hue', () => {
  assert.equal(hexOf(light['text-tertiary']), '#6E6B67');
  assert.equal(hexOf(light['accent-primary']), '#2A59FF');
  assert.equal(hexOf(light['accent-hover']), '#1F4AE6');
  assert.equal(hexOf(light['accent-active']), '#183DC9');
  assert.equal(hexOf(light['accent-secondary']), '#C62828');
  assert.equal(hexOf(light['accent-success']), '#0F7A4A');
  assert.equal(hexOf(light['accent-warning']), '#926200');
  assert.equal(hexOf(light['accent-danger']), '#C62828');
  assert.equal(hexOf(dark['text-tertiary']), '#7F8694');
  assert.equal(hexOf(dark['accent-secondary']), '#FF7B7B');
  assert.equal(hexOf(dark['accent-success']), '#34D399');
  assert.equal(hexOf(dark['accent-warning']), '#FBBF24');
  assert.equal(hexOf(dark['accent-danger']), '#F87171');
  assert.equal(hexOf(dark['accent-solid-hover']), '#3456D6');
  assert.equal(hexOf(dark['accent-solid-active']), '#2F4CC4');
  assert.equal(hexOf(light['bg-primary']), '#FAF8F5');
  for (const token of [light['accent-primary'], dark['accent-primary'], dark['accent-solid']]) {
    const deg = hue(token);
    assert.ok(deg > 220 && deg < 235, token + ' hue ' + deg.toFixed(1));
  }
  assert.match(css, /--font-body:\s*'Inter'/);
  assert.match(css, /--font-heading:\s*'Playfair Display'/);
});

test('priority text clears 4.5:1 in both themes', () => {
  for (const theme of [light, dark]) {
    for (const fg of ['priority-high', 'priority-medium', 'priority-low']) {
      for (const bg of BGS) assertMin(theme, fg, bg, 4.5, 'priority');
    }
  }
});

test('accent text on subtle washes clears 4.5:1 on paper and white', () => {
  for (const theme of [light, dark]) {
    const wash = parseRgba(theme['accent-subtle']);
    const fg = hexOf(theme['accent-primary']);
    for (const bgName of ['bg-primary', 'bg-secondary']) {
      const mixed = composite(fg, theme[bgName], wash.a);
      const ratio = contrast(fg, mixed);
      assert.ok(ratio >= 4.5, 'subtle on ' + bgName + ' is ' + ratio.toFixed(2) + ':1');
    }
  }
});

test('brain-dump pastel cards keep forced dark text at 4.5:1', () => {
  const cardBlock = extractBlock(css, /\.braindump-card:not\(\.braindump-list-item\)\s*\{/);
  const cardVars = parseVars(cardBlock);
  const inks = [hexOf(cardVars['text-primary']), hexOf(cardVars['text-secondary'])];
  assert.deepEqual(inks, ['#1A1A1A', '#444444']);
  for (const ink of inks) {
    for (const name of ['card-yellow', 'card-blue', 'card-green', 'card-pink', 'card-purple', 'card-orange']) {
      const ratio = contrast(ink, light[name]);
      assert.ok(ratio >= 4.5, ink + ' on ' + name + ' is ' + ratio.toFixed(2) + ':1');
    }
  }
});

test('filled controls use solid tokens and inputs use border-strong', () => {
  const components = read('css/components.css');
  const primary = components.match(/\.btn-primary\s*\{[^}]+\}/);
  assert.ok(primary, 'missing .btn-primary');
  assert.match(primary[0], /var\(--accent-solid,\s*var\(--accent-primary\)\)/);
  assert.match(primary[0], /var\(--accent-contrast\)/);
  const danger = components.match(/\.btn-danger\s*\{[^}]+\}/);
  assert.match(danger[0], /var\(--accent-secondary-solid/);
  const fields = components.match(/\.input,\s*\.textarea,\s*\.select\s*\{[^}]+\}/);
  assert.match(fields[0], /var\(--border-strong,\s*var\(--border\)\)/);
  const card = components.match(/\.card\s*\{[^}]+\}/);
  assert.match(card[0], /border:\s*1px solid var\(--border\)/);
  assert.doesNotMatch(card[0], /border-strong/);
});

test('default accent preset matches variables.css', () => {
  const settings = read('js/settings.js');
  const block = settings.match(/default:\s*\{[\s\S]*?ocean:\s*\{/);
  assert.ok(block, 'missing default preset');
  const lightBlock = block[0].match(/light:\s*\{([\s\S]*?)\n      \}/);
  const darkBlock = block[0].match(/dark:\s*\{([\s\S]*?)\n      \}/);
  assert.ok(lightBlock && darkBlock);
  function field(src, name) {
    const match = src.match(new RegExp(name + ":\\s*'([^']+)'"));
    assert.ok(match, 'missing preset ' + name);
    return match[1];
  }
  assert.equal(hexOf(field(lightBlock[1], 'primary')), hexOf(light['accent-primary']));
  assert.equal(hexOf(field(lightBlock[1], 'hover')), hexOf(light['accent-hover']));
  assert.equal(hexOf(field(lightBlock[1], 'active')), hexOf(light['accent-active']));
  assert.equal(hexOf(field(lightBlock[1], 'solid')), hexOf(light['accent-solid']));
  assert.equal(field(lightBlock[1], 'subtle'), light['accent-subtle']);
  assert.equal(hexOf(field(darkBlock[1], 'primary')), '#6B8AFF');
  assert.equal(hexOf(field(darkBlock[1], 'solid')), '#3D63F0');
  assert.equal(hexOf(field(darkBlock[1], 'solidHover')), hexOf(dark['accent-solid-hover']));
  assert.equal(hexOf(field(darkBlock[1], 'solidActive')), hexOf(dark['accent-solid-active']));
  assert.match(settings, /setProperty\('--accent-solid'/);
  assert.match(settings, /removeProperty\('--accent-solid'\)/);
});

test('Quill toolbar labels live in one map and name the color picker', () => {
  const src = read('js/braindump.js');
  const maps = src.match(/const QUILL_TOOLBAR_LABELS = \{[\s\S]*?\};/g);
  assert.ok(maps && maps.length === 1, 'label strings must live in one object');
  const labels = maps[0];
  const expected = [
    "bold: 'Bold'",
    "italic: 'Italic'",
    "underline: 'Underline'",
    "strike: 'Strikethrough'",
    "background: 'Background color'",
    "bullet: 'Bullet list'",
    "clean: 'Clear formatting'",
    "aiAssist: 'AI assist, improve selection'",
    "voiceDictate: 'Voice dictation'"
  ];
  for (const line of expected) assert.ok(labels.includes(line), 'missing ' + line);
  assert.equal((src.match(/labelQuillToolbar\(/g) || []).length, 3);
  assert.match(src, /\.ql-background > \.ql-picker-label/);
  assert.match(src, /setAttribute\('aria-label', labels\.background\)/);
  assert.match(src, /setAttribute\('aria-hidden', 'true'\)/);
});

test('service worker cache is v40 or newer', () => {
  const sw = read('sw.js');
  const match = sw.match(/CACHE_NAME = 'my-journey-v(\d+)'/);
  assert.ok(match, 'missing cache name');
  assert.ok(Number(match[1]) >= 40, 'cache ' + match[0]);
});
