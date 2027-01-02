(function () {
  try {
    var savedLocale = localStorage.getItem('mj_locale') || localStorage.getItem('mj_language');
    var lang = savedLocale;
    if (!lang) {
      var navLang = (navigator.language || (navigator.languages && navigator.languages[0]) || '');
      if (navLang.toLowerCase().startsWith('ar')) lang = 'ar';
    }
    if (lang === 'ar') {
      document.documentElement.setAttribute('lang', 'ar');
      document.documentElement.setAttribute('dir', 'rtl');
    } else {
      document.documentElement.setAttribute('lang', 'en');
      document.documentElement.setAttribute('dir', 'ltr');
    }
  } catch (e) {}
  try {
    var savedTheme = localStorage.getItem('mj_theme') || 'system';
    var effectiveTheme = savedTheme;
    if (savedTheme === 'system') {
      effectiveTheme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = effectiveTheme;
  } catch (e) {}
  try {
    var done = localStorage.getItem('mj_onboarding_complete') === '1'
      || localStorage.getItem('mj_onboarding_done') === 'true'
      || localStorage.getItem('mj_onboarding_done') === '1';
    var hasData = false;
    var keys = ['mj_tasks', 'mj_habits', 'mj_goals', 'mj_journal', 'mj_braindump', 'mj_events'];
    for (var i = 0; i < keys.length; i++) {
      var raw = localStorage.getItem(keys[i]);
      if (raw && raw !== '[]') { hasData = true; break; }
    }
    if (done || hasData) document.documentElement.classList.add('mj-local-app');
  } catch (err) {}
})();
