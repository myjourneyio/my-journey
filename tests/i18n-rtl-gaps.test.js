/**
 * Tests for i18n key parity, genuine Arabic translations, RTL logical CSS,
 * accessible PIN lock input, and offline privacy policies.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const emojiRegex = /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]|[\u{1F1E6}-\u{1F1FF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{1F900}-\u{1F9FF}]|[\u{1FA70}-\u{1FAFF}]/u;

describe('Arabic translation and RTL gaps verification', () => {
  const enJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
  const arJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'ar.json'), 'utf8'));
  const I18n = require(path.join(ROOT, 'js', 'i18n.js'));

  test('Journal date identifies the entry in EN and AR, not a task deadline', () => {
    const key = 'journal.entry_date_aria';
    const labels = { en: 'Journal entry date', ar: 'تاريخ التدوينة' };
    for (const [locale, catalog] of [['en', enJson], ['ar', arJson]]) {
      I18n.setLocale(locale);
      assert.equal(catalog[key], labels[locale]);
      assert.equal(I18n.t(key), labels[locale]);
      assert.notEqual(catalog[key], catalog['tasks.due_date']);
    }
    const journal = fs.readFileSync(path.join(ROOT, 'js', 'journal.js'), 'utf8');
    assert.match(journal, /id="journal-date"[^>]*aria-label="\$\{window\.escapeHTML\(t\('journal\.entry_date_aria', 'Journal entry date'\)\)\}"/);
  });

  test('Key parity across all 4 dictionary locations with zero emojis', () => {
    const enKeys = Object.keys(enJson).sort();
    const arKeys = Object.keys(arJson).sort();

    assert.strictEqual(enKeys.length, arKeys.length, 'en.json and ar.json must have the same key count');
    assert.deepStrictEqual(enKeys, arKeys, 'en.json and ar.json must have identical keys');

    // Check embedded dictionaries in I18n
    I18n.setLocale('en');
    for (const key of enKeys) {
      assert.strictEqual(I18n.t(key), enJson[key], `Embedded EN must match en.json for ${key}`);
      assert.ok(!emojiRegex.test(enJson[key]), `EN key ${key} must not contain emojis`);
    }

    I18n.setLocale('ar');
    for (const key of arKeys) {
      assert.strictEqual(I18n.t(key), arJson[key], `Embedded AR must match ar.json for ${key}`);
      assert.ok(!emojiRegex.test(arJson[key]), `AR key ${key} must not contain emojis`);
    }

    // Required key categories from specification
    const requiredPrefixes = [
      'lock.',
      'paywall.',
      'backup.',
      'ai_notes.',
      'plugins.',
      'calendar.',
      'nav.',
      'search.',
      'ai.'
    ];

    for (const prefix of requiredPrefixes) {
      const matching = enKeys.filter(k => k.startsWith(prefix));
      assert.ok(matching.length > 0, `Must have keys starting with ${prefix}`);
    }
  });

  test('Arabic translations are genuine Arabic and not identical to English (except brand names)', () => {
    const allowedIdentical = new Set([
      'settings.lang_en',
      'settings.lang_ar',
      'settings.privacy_layer2_badge',
      'settings.ai_provider_openai',
      'settings.ai_provider_anthropic',
      'lock.title',
      'lock.pin_placeholder'
    ]);

    const arabicCharRegex = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

    for (const key of Object.keys(enJson)) {
      const enVal = enJson[key];
      const arVal = arJson[key];

      if (allowedIdentical.has(key)) {
        continue;
      }

      assert.notStrictEqual(
        arVal.trim().toLowerCase(),
        enVal.trim().toLowerCase(),
        `Arabic value for "${key}" must not be an untranslated English copy`
      );

      // Verify that the Arabic translation actually contains Arabic characters
      assert.ok(
        arabicCharRegex.test(arVal),
        `Arabic translation for "${key}" should contain Arabic characters, got "${arVal}"`
      );
    }
  });

  test('PIN lock input has accessible label or aria-label', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

    // Input existence
    assert.ok(html.includes('id="unlock-pin-input"'), 'unlock-pin-input must exist in index.html');

    // Check label element
    const hasLabel = html.includes('for="unlock-pin-input"');
    // Check aria-label attribute on the input
    const hasAria = html.includes('id="unlock-pin-input"') && (
      html.includes('aria-label="4-digit PIN"') || html.includes('data-i18n-aria="lock.pin_label"')
    );

    assert.ok(hasLabel || hasAria, 'PIN input must have an accessible label element or aria-label');
  });

  test('RTL logical CSS properties in components.css, sections.css, and layout.css', () => {
    const componentsCss = fs.readFileSync(path.join(ROOT, 'css', 'components.css'), 'utf8');
    const sectionsCss = fs.readFileSync(path.join(ROOT, 'css', 'sections.css'), 'utf8');
    const layoutCss = fs.readFileSync(path.join(ROOT, 'css', 'layout.css'), 'utf8');

    // Ask My Notes FAB and modal inset-inline-end
    assert.ok(componentsCss.includes('inset-inline-end: 2rem;'), 'Ask Notes FAB must use inset-inline-end');
    assert.ok(componentsCss.includes('.settings-toggle-info') && componentsCss.includes('padding-inline-end: 1rem;'), 'settings-toggle-info must use padding-inline-end');
    assert.ok(componentsCss.includes('margin-inline-start: auto;'), 'modal-settings-actions must use margin-inline-start');
    assert.ok(componentsCss.includes('border-inline-end: 1px solid var(--border);'), 'settings-nav or sidebar must use border-inline-end');

    // Sections logical CSS
    assert.ok(sectionsCss.includes('border-inline-start-width: 5px'), 'braindump card in list view must use border-inline-start-width');
    assert.ok(sectionsCss.includes('translateX(-3px)'), 'RTL braindump card hover must translate -3px in RTL');

    // Layout sidebar border
    assert.ok(layoutCss.includes('border-inline-end: 1px solid var(--border);'), 'Sidebar in layout.css must use border-inline-end');
  });

  test('Privacy policies disclose local bundling without external CDNs', () => {
    const privacyEn = fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8');
    const privacyAr = fs.readFileSync(path.join(ROOT, 'privacy-ar.html'), 'utf8');

    const blockedCdns = [
      'fonts.googleapis.com',
      'fonts.gstatic.com',
      'cdnjs.cloudflare.com',
      'cdn.jsdelivr.net',
      'unpkg.com'
    ];

    for (const cdn of blockedCdns) {
      assert.ok(!privacyEn.includes(cdn), `privacy.html must not link to CDN ${cdn}`);
      assert.ok(!privacyAr.includes(cdn), `privacy-ar.html must not link to CDN ${cdn}`);
    }

    assert.ok(!privacyEn.includes('Google Fonts'), 'privacy.html should not state fonts are loaded from Google Fonts');
    assert.ok(!privacyAr.includes('Google Fonts'), 'privacy-ar.html should not state fonts are loaded from Google Fonts');
  });

  test('Service worker cache is bumped to my-journey-v595', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    assert.ok(sw.includes("const CACHE_NAME = 'my-journey-v595';"), 'sw.js CACHE_NAME must be my-journey-v595');
  });

  test('Calendar events heading renders real date without "{date}" placeholder', () => {
    const calendarCode = fs.readFileSync(path.join(ROOT, 'js', 'calendar.js'), 'utf8');
    const vm = require('vm');

    function renderCalendarWith(locale, withI18n = true) {
      const containerEl = { innerHTML: '' };
      const doc = {
        getElementById(id) {
          if (id === 'section-calendar') return containerEl;
          return null;
        }
      };
      const win = {
        document: doc,
        escapeHTML: (str) => String(str || ''),
        getLocalDateStr: () => '2026-11-18',
        parseLocalDate: (s) => new Date(s),
        MJStorage: {
          getData: () => [],
          getItems: () => [],
          getLocalDateStr: () => '2026-11-18',
          parseLocalDate: (s) => new Date(s)
        }
      };

      if (withI18n) {
        I18n.setLocale(locale);
        win.I18n = I18n;
      }

      const ctx = vm.createContext({
        window: win,
        document: doc,
        Date: globalThis.Date,
        isNaN: globalThis.isNaN,
        Number: globalThis.Number,
        String: globalThis.String
      });
      vm.runInContext(calendarCode, ctx);

      ctx.window.Calendar.render();
      return containerEl.innerHTML;
    }

    // 1. English rendering
    const enHtml = renderCalendarWith('en', true);
    assert.ok(!enHtml.includes('{date}'), 'English calendar heading must not contain "{date}" placeholder');
    assert.ok(enHtml.includes('Events for '), 'English calendar heading should contain "Events for "');
    assert.ok(enHtml.includes('aria-label="Event title"'), 'English calendar form must have localized event title aria-label');
    assert.ok(enHtml.includes('aria-label="Event date"'), 'English calendar form must have localized event date aria-label');
    assert.ok(enHtml.includes('aria-label="Event type"'), 'English calendar form must have localized event type aria-label');
    assert.ok(enHtml.includes('aria-label="Event accent color"'), 'English calendar form must have localized event color aria-label');
    assert.ok(enHtml.includes('aria-label="Event notes"'), 'English calendar form must have localized event notes aria-label');

    // 2. Arabic rendering
    const arHtml = renderCalendarWith('ar', true);
    assert.ok(!arHtml.includes('{date}'), 'Arabic calendar heading must not contain "{date}" placeholder');
    assert.ok(arHtml.includes('أحداث '), 'Arabic calendar heading should contain "أحداث "');
    assert.ok(arHtml.includes('aria-label="عنوان الحدث"'), 'Arabic calendar form must have localized event title aria-label');
    assert.ok(arHtml.includes('aria-label="تاريخ الحدث"'), 'Arabic calendar form must have localized event date aria-label');
    assert.ok(arHtml.includes('aria-label="نوع الحدث"'), 'Arabic calendar form must have localized event type aria-label');
    assert.ok(arHtml.includes('aria-label="لون تمييز الحدث"'), 'Arabic calendar form must have localized event color aria-label');
    assert.ok(arHtml.includes('aria-label="ملاحظات الحدث"'), 'Arabic calendar form must have localized event notes aria-label');

    // 3. Fallback without I18n
    const fallbackHtml = renderCalendarWith('en', false);
    assert.ok(!fallbackHtml.includes('{date}'), 'Fallback calendar heading must not contain "{date}" placeholder');
    assert.ok(fallbackHtml.includes('Events for '), 'Fallback calendar heading should contain "Events for "');
  });
});
