/**
 * Test Suite: Privacy Policy Pages & Settings Integration
 * Validates:
 * 1. privacy.html and privacy-ar.html exist at the repository root.
 * 2. Both files are included in sw.js ASSETS precache list.
 * 3. Both files define Effective Date as 12 November 2026 / 12 نوفمبر 2026.
 * 4. Both files list the official contact email sharafhazem123@gmail.com.
 * 5. Both files accurately reflect app architecture:
 *    - Core features work fully offline via IndexedDB
 *    - Optional account (Supabase) for sync and Plus
 *    - Opt-in cloud AI with zero prompt logging
 *    - Google Play Billing with zero card details received
 *    - Referral codes and account pairs without user content
 *    - Zero ads, zero tracking scripts, zero data selling
 *    - Data export and deletion processes
 * 6. Zero emojis across both HTML files and localization keys.
 * 7. Zero prices or currency amounts anywhere in the policy text.
 * 8. Settings About section in index.html includes the Privacy Policy link.
 * 9. Key parity for privacy policy strings between locales/en.json and locales/ar.json.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1FA00}-\u{1FAFF}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}]/u;

describe('Privacy Policy Pages & Settings Integration', () => {
  const enPath = path.join(root, 'privacy.html');
  const arPath = path.join(root, 'privacy-ar.html');
  const swPath = path.join(root, 'sw.js');
  const htmlPath = path.join(root, 'index.html');
  const enLocalePath = path.join(root, 'locales', 'en.json');
  const arLocalePath = path.join(root, 'locales', 'ar.json');

  test('privacy.html and privacy-ar.html exist at the repository root', () => {
    assert.ok(fs.existsSync(enPath), 'privacy.html must exist at root');
    assert.ok(fs.existsSync(arPath), 'privacy-ar.html must exist at root');
  });

  test('sw.js precaches both privacy.html and privacy-ar.html', () => {
    const sw = fs.readFileSync(swPath, 'utf8');
    assert.ok(sw.includes("'./privacy.html'"), 'sw.js ASSETS must include ./privacy.html');
    assert.ok(sw.includes("'./privacy-ar.html'"), 'sw.js ASSETS must include ./privacy-ar.html');
  });

  test('effective date is set to 21 November 2026 in both policies', () => {
    const en = fs.readFileSync(enPath, 'utf8');
    const ar = fs.readFileSync(arPath, 'utf8');

    assert.ok(en.includes('Effective Date: 21 November 2026'), 'privacy.html must specify Effective Date: 21 November 2026');
    assert.ok(ar.includes('21 نوفمبر 2026'), 'privacy-ar.html must specify effective date 21 نوفمبر 2026');
    assert.ok(!en.includes('TODO'), 'privacy.html must not contain TODO');
    assert.ok(!ar.includes('TODO'), 'privacy-ar.html must not contain TODO');
  });

  test('official contact email is present in both policies', () => {
    const en = fs.readFileSync(enPath, 'utf8');
    const ar = fs.readFileSync(arPath, 'utf8');

    assert.ok(en.includes('sharafhazem123@gmail.com'), 'privacy.html must include contact email');
    assert.ok(ar.includes('sharafhazem123@gmail.com'), 'privacy-ar.html must include contact email');
  });

  test('policies accurately describe offline-first, sync, AI, billing, hosting, referrals, and deletion', () => {
    const en = fs.readFileSync(enPath, 'utf8');
    const ar = fs.readFileSync(arPath, 'utf8');

    // Offline & IndexedDB
    assert.ok(en.includes('local-first'), 'Must state local-first');
    assert.ok(en.includes('IndexedDB'), 'Must mention IndexedDB');
    assert.ok(en.includes('offline'), 'Must mention offline capability');

    // Optional account, automatic sync & accurate cloud data list
    assert.ok(en.includes('Supabase'), 'Must mention Supabase');
    assert.ok(en.includes('automatically when you sign in'), 'Must note sync begins automatically on sign-in');
    assert.ok(en.includes('calendar events'), 'Must list calendar events');
    assert.ok(en.includes('not synced as their own cloud table'), 'Must clarify folders are not synced as their own cloud table');
    assert.ok(en.includes('Row Level Security') || en.includes('RLS'), 'Must mention RLS');
    assert.ok(!ar.includes('البيانات التالية فقط'), 'Arabic policy must not say only the listed items are stored');

    // Cloud AI & third-party provider disclosure
    assert.ok(en.includes('Local Only by Default'), 'Must state Local Only by Default');
    assert.ok(!en.includes('Cloud Mode by Default'), 'Must not state Cloud Mode by Default');
    assert.ok(!ar.includes('الوضع السحابي افتراضيا'), 'Arabic must not state Cloud mode by default');
    assert.ok(en.includes('Ask My Notes'), 'Must include Ask My Notes');
    assert.ok(en.includes('up to 5'), 'Must include up to 5');
    assert.ok(en.includes('Cloud mode'), 'Must disclose Cloud mode option');
    assert.ok(en.includes('Local Only'), 'Must disclose Local Only option');
    assert.ok(en.includes('OpenAI') && en.includes('Groq') && en.includes('Anthropic'), 'Must disclose third-party BYOK providers');
    assert.ok(en.includes('own respective privacy policies'), 'Must disclose third-party provider privacy policies');
    assert.ok(en.includes('does not log'), 'Must state prompts/notes are not logged');
    assert.ok(en.includes('token counts') && en.includes('latency'), 'Must disclose ledger fields');

    // Google Play Billing (SHA-256 hash, not anonymous)
    assert.ok(en.includes('Google Play Billing'), 'Must mention Google Play Billing');
    assert.ok(en.includes('SHA-256 hash'), 'Must state SHA-256 hash of purchase token');
    assert.ok(!en.includes('anonymous'), 'Must not describe purchase token as anonymous');
    assert.ok(!ar.includes('مجهول الهوية'), 'Arabic must not describe purchase token as anonymous');

    // Hosting & Zero CDNs
    assert.ok(en.includes('Vercel'), 'Must disclose Vercel hosting');
    assert.ok(!en.includes('Google Fonts') && !en.includes('jsDelivr') && !en.includes('cdnjs') && !en.includes('unpkg'), 'Must not reference third-party CDNs');
    assert.ok(!ar.includes('Google Fonts') && !ar.includes('jsDelivr') && !ar.includes('cdnjs') && !ar.includes('unpkg'), 'Arabic must not reference third-party CDNs');
    assert.ok(!en.includes('fonts.googleapis.com'), 'Standalone privacy.html must not load Google Fonts');
    assert.ok(!ar.includes('fonts.googleapis.com'), 'Standalone privacy-ar.html must not load Google Fonts');

    // Referrals
    assert.ok(en.includes('referral'), 'Must mention referral program');

    // No ads / no tracking
    assert.ok(en.includes('No Advertisements'), 'Must state no ads');
    assert.ok(en.includes('No Third-Party Tracking'), 'Must state no third-party tracking');

    // Exports & Deletion
    assert.ok(en.includes('Delete Cloud Data'), 'Must mention in-app Delete Cloud Data option');
    assert.ok(!en.includes('cascading delete'), 'Must not claim in-app wipe is a cascading account delete');
    assert.ok(en.includes('Full account deletion'), 'Must describe full account deletion via email');
  });

  test('zero emojis exist in privacy HTML files', () => {
    const en = fs.readFileSync(enPath, 'utf8');
    const ar = fs.readFileSync(arPath, 'utf8');

    assert.ok(!emojiRegex.test(en), 'privacy.html must contain zero emojis');
    assert.ok(!emojiRegex.test(ar), 'privacy-ar.html must contain zero emojis');
  });

  test('zero prices exist in privacy HTML files', () => {
    const en = fs.readFileSync(enPath, 'utf8');
    const ar = fs.readFileSync(arPath, 'utf8');

    assert.strictEqual(en.match(/\b(price|pricing|cost|costs|fee|fees|dollar|dollars)\b/gi), null, 'privacy.html must contain no prices');
    assert.strictEqual(ar.match(/\b(price|pricing|cost|costs|fee|fees|dollar|dollars)\b/gi), null, 'privacy-ar.html must contain no prices');
    assert.ok(!en.includes('$'), 'privacy.html must contain no dollar signs');
    assert.ok(!ar.includes('$'), 'privacy-ar.html must contain no dollar signs');
  });

  test('Settings About section contains Privacy Policy link and localization keys', () => {
    const html = fs.readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes('href="privacy.html"'), 'index.html must include link to privacy.html');
    assert.ok(html.includes('id="btn-privacy-policy"'), 'index.html must have btn-privacy-policy');
    assert.ok(html.includes('data-i18n="settings.about_privacy_policy_link"'), 'index.html must reference i18n key');

    const enLocale = JSON.parse(fs.readFileSync(enLocalePath, 'utf8'));
    const arLocale = JSON.parse(fs.readFileSync(arLocalePath, 'utf8'));

    assert.ok(enLocale['settings.about_privacy_policy_link'], 'en.json must have settings.about_privacy_policy_link');
    assert.ok(arLocale['settings.about_privacy_policy_link'], 'ar.json must have settings.about_privacy_policy_link');
    assert.ok(!emojiRegex.test(enLocale['settings.about_privacy_policy_link']), 'en locale key must not contain emoji');
    assert.ok(!emojiRegex.test(arLocale['settings.about_privacy_policy_link']), 'ar locale key must not contain emoji');
  });

  test('proper text direction attributes are set', () => {
    const en = fs.readFileSync(enPath, 'utf8');
    const ar = fs.readFileSync(arPath, 'utf8');

    assert.ok(en.includes('dir="ltr"'), 'privacy.html must define dir="ltr"');
    assert.ok(ar.includes('dir="rtl"'), 'privacy-ar.html must define dir="rtl"');
  });

  test('scripts/build-mobile.cjs includes privacy pages and locales in build copy list', () => {
    const buildScriptPath = path.join(root, 'scripts', 'build-mobile.cjs');
    assert.ok(fs.existsSync(buildScriptPath), 'scripts/build-mobile.cjs must exist');
    const content = fs.readFileSync(buildScriptPath, 'utf8');

    assert.ok(content.includes("'privacy.html'"), 'build copy list must include privacy.html');
    assert.ok(content.includes("'privacy-ar.html'"), 'build copy list must include privacy-ar.html');
    assert.ok(content.includes("'locales'"), 'build copy list must include locales');
  });
});
