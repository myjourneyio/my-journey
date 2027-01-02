(function () {
  'use strict';

  var COPY = {
    en: {
      dir: 'ltr',
      toggle: '\u0627\u0644\u0639\u0631\u0628\u064a\u0629',
      brand: 'My Journey',
      title: 'Update Android System WebView',
      lead: 'My Journey requires Android System WebView 66 or newer to run offline safely on this device.',
      versionWithNum: function (v) { return 'Detected WebView: Chromium ' + v + ' (minimum required: 66)'; },
      versionDefault: 'Minimum supported: Chromium 66',
      step1: 'Open Google Play Store or your device app store.',
      step2: 'Update Android System WebView (or Google Chrome on Android 7 to 9).',
      step3: 'Restart My Journey after the update finishes.',
      updateBtn: 'Update Android System WebView',
      retryBtn: 'Try again',
      altTitle: 'If an update is not possible on this device',
      altBody: 'Your local notes on this device remain intact. If your system WebView cannot be updated offline or due to device restrictions, open My Journey in an up-to-date mobile browser or on a device with WebView 66 or newer.'
    },
    ar: {
      dir: 'rtl',
      toggle: 'English',
      brand: '\u0631\u062d\u0644\u062a\u064a',
      title: '\u064a\u0644\u0632\u0645 \u062a\u062d\u062f\u064a\u062b Android System WebView',
      lead: '\u064a\u062a\u0637\u0644\u0628 \u062a\u0637\u0628\u064a\u0642 \u0631\u062d\u0644\u062a\u064a Android System WebView 66 \u0623\u0648 \u0623\u062d\u062f\u062b \u0644\u0644\u0639\u0645\u0644 \u062f\u0648\u0646 \u0625\u0646\u062a\u0631\u0646\u062a \u0628\u0623\u0645\u0627\u0646 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632.',
      versionWithNum: function (v) { return '\u0627\u0644\u0625\u0635\u062f\u0627\u0631 \u0627\u0644\u062d\u0627\u0644\u064a: Chromium ' + v + ' (\u0627\u0644\u062d\u062f \u0627\u0644\u0623\u062f\u0646\u0649 \u0627\u0644\u0645\u0637\u0644\u0648\u0628: 66)'; },
      versionDefault: '\u0627\u0644\u062d\u062f \u0627\u0644\u0623\u062f\u0646\u0649 \u0627\u0644\u0645\u062f\u0639\u0648\u0645: Chromium 66',
      step1: '\u0627\u0641\u062a\u062d \u0645\u062a\u062c\u0631 Google Play \u0623\u0648 \u0645\u062a\u062c\u0631 \u0627\u0644\u062a\u0637\u0628\u064a\u0642\u0627\u062a \u0639\u0644\u0649 \u062c\u0647\u0627\u0632\u0643.',
      step2: '\u0642\u0645 \u0628\u062a\u062d\u062f\u064a\u062b Android System WebView (\u0623\u0648 Google Chrome \u0639\u0644\u0649 Android 7 \u0625\u0644\u0649 9).',
      step3: '\u0623\u0639\u062f \u0641\u062a\u062d \u062a\u0637\u0628\u064a\u0642 \u0631\u062d\u0644\u062a\u064a \u0628\u0639\u062f \u0627\u0643\u062a\u0645\u0627\u0644 \u0627\u0644\u062a\u062d\u062f\u064a\u062b.',
      updateBtn: '\u062a\u062d\u062f\u064a\u062b Android System WebView',
      retryBtn: '\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629',
      altTitle: '\u0625\u0630\u0627 \u062a\u0639\u0630\u0631 \u0627\u0644\u062a\u062d\u062f\u064a\u062b \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062c\u0647\u0627\u0632',
      altBody: '\u062a\u0628\u0642\u0649 \u0645\u0644\u0627\u062d\u0638\u0627\u062a\u0643 \u0627\u0644\u0645\u062d\u0644\u064a\u0629 \u0645\u062d\u0641\u0648\u0638\u0629 \u0639\u0644\u0649 \u0627\u0644\u062c\u0647\u0627\u0632. \u0625\u0630\u0627 \u0644\u0645 \u064a\u0643\u0646 \u0627\u0644\u062a\u062d\u062f\u064a\u062b \u0645\u062a\u0627\u062d\u0627\u064b \u062f\u0648\u0646 \u0625\u0646\u062a\u0631\u0646\u062a \u0623\u0648 \u0628\u0633\u0628\u0628 \u0642\u064a\u0648\u062f \u0627\u0644\u062c\u0647\u0627\u0632\u060c \u064a\u0645\u0643\u0646\u0643 \u0641\u062a\u062d \u0631\u062d\u0644\u062a\u064a \u0639\u0628\u0631 \u0645\u062a\u0635\u0641\u062d \u062d\u062f\u064a\u062b \u0623\u0648 \u062c\u0647\u0627\u0632 \u064a\u0639\u0645\u0644 \u0628\u0625\u0635\u062f\u0627\u0631 WebView 66 \u0623\u0648 \u0623\u062d\u062f\u062b.'
    }
  };

  function detectLang() {
    try {
      var saved = localStorage.getItem('mj_locale') || localStorage.getItem('mj_language');
      if (saved === 'ar' || saved === 'en') return saved;
    } catch (e) {}
    try {
      var navLang = (navigator.language || (navigator.languages && navigator.languages[0]) || '').toLowerCase();
      if (navLang.indexOf('ar') === 0) return 'ar';
    } catch (e2) {}
    return 'en';
  }

  function detectMajorVersion() {
    try {
      var search = window.location && window.location.search ? window.location.search : '';
      var qm = /[?&]wv=(\d+)/.exec(search);
      if (qm && qm[1]) return parseInt(qm[1], 10);
    } catch (e) {}
    try {
      var ua = navigator && navigator.userAgent ? navigator.userAgent : '';
      var m = /(?:Chrome|Chromium)\/(\d+)/i.exec(ua);
      if (m && m[1]) return parseInt(m[1], 10);
    } catch (e2) {}
    return null;
  }

  function setText(id, val) {
    var el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  var activeLang = detectLang();
  var detectedMajor = detectMajorVersion();

  function render() {
    var c = COPY[activeLang] || COPY.en;
    document.documentElement.setAttribute('lang', activeLang);
    document.documentElement.setAttribute('dir', c.dir);
    setText('wv-lang-toggle', c.toggle);
    setText('wv-brand', c.brand);
    setText('wv-title', c.title);
    setText('wv-lead', c.lead);
    setText('wv-version-info', detectedMajor ? c.versionWithNum(detectedMajor) : c.versionDefault);
    setText('wv-step-1', c.step1);
    setText('wv-step-2', c.step2);
    setText('wv-step-3', c.step3);
    setText('wv-update-link', c.updateBtn);
    setText('wv-retry-btn', c.retryBtn);
    setText('wv-alt-title', c.altTitle);
    setText('wv-alt-body', c.altBody);
  }

  var toggleBtn = document.getElementById('wv-lang-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', function () {
      activeLang = activeLang === 'ar' ? 'en' : 'ar';
      render();
    });
  }

  var retryBtn = document.getElementById('wv-retry-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', function () {
      window.location.replace('index.html');
    });
  }

  render();
})();
