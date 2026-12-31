/**
 * Settings hover titles are translated, not left in English.
 *
 * Accent colours, note colours, the view choices, the test buttons and the two
 * destructive account controls carried literal English titles with no data-i18n-title,
 * so Arabic users got English explanations, including on the delete controls.
 *
 * The Arabic copy in this file's key list is drafted and awaits the user's approval.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const en = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'en.json'), 'utf8'));
const ar = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'ar.json'), 'utf8'));
const i18nSource = fs.readFileSync(path.join(root, 'js', 'i18n.js'), 'utf8');

const KEYS = [
  'settings.accent_title_indigo',
  'settings.accent_title_terracotta',
  'settings.accent_title_emerald',
  'settings.accent_title_ocean',
  'settings.accent_title_violet',
  'settings.accent_title_rose',
  'settings.accent_title_amber',
  'settings.notes_view_grid_title',
  'settings.notes_view_list_title',
  'settings.note_color_butter_title',
  'settings.note_color_sky_title',
  'settings.note_color_mint_title',
  'settings.note_color_pink_title',
  'settings.note_color_lavender_title',
  'settings.note_color_orange_title',
  'settings.notif_test_title',
  'settings.notif_test_sound_title',
  'settings.backup_delete_cloud_title',
  'settings.account_delete_title'
];

test('every settings title has a translation key on the control', () => {
  KEYS.forEach((key) => {
    assert.ok(html.includes(`data-i18n-title="${key}"`), `index.html must wire ${key}`);
  });
});

test('the new keys exist in both locale files', () => {
  KEYS.forEach((key) => {
    assert.ok(typeof en[key] === 'string' && en[key].trim(), `missing en: ${key}`);
    assert.ok(typeof ar[key] === 'string' && ar[key].trim(), `missing ar: ${key}`);
  });
});

test('the new keys exist in both embedded dictionaries', () => {
  KEYS.forEach((key) => {
    const occurrences = i18nSource.split(`"${key}"`).length - 1;
    assert.equal(occurrences, 2, `${key} must be in the EN and AR dictionaries`);
  });
});

test('the Arabic titles are Arabic text', () => {
  KEYS.forEach((key) => {
    assert.ok(/[\u0600-\u06FF]/.test(ar[key]), `ar["${key}"] should be Arabic: ${ar[key]}`);
  });
});

test('the two destructive account controls are covered', () => {
  assert.ok(html.includes('title="Delete cloud copy only" data-i18n-title="settings.backup_delete_cloud_title"'));
  assert.ok(html.includes('title="Delete your account" data-i18n-title="settings.account_delete_title"'));
});
