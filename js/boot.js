document.addEventListener('DOMContentLoaded', () => {
  // Theme needs to init early for auth screen colors
  if (window.I18n) window.I18n.init();
  window.Theme.init();
  if (window.Entitlements) window.Entitlements.init();
  if (window.Billing) window.Billing.init();
  if (window.Settings) window.Settings.init();
  if (window.Plugins) window.Plugins.init();
  if (window.AINotes) window.AINotes.init();
  if (window.AIAssistant) window.AIAssistant.init();
  if (window.Voice) window.Voice.init();
  if (window.Share) window.Share.init();
  if (window.Backup) window.Backup.init();
  if (window.Reminders) window.Reminders.init();
  // Local-first boot: welcome on a fresh install, otherwise the dashboard.
  // Sign-in is optional and never blocks core features.
  window.Auth.init();

  const planLink = document.getElementById('link-view-all-plans');
  if (planLink) {
    planLink.addEventListener('click', (e) => {
      e.preventDefault();
      if (window.Settings && window.Settings.switchTab) {
        window.Settings.switchTab('plan');
      }
    });
  }

  const isNativeApp = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  if ('serviceWorker' in navigator) {
    if (isNativeApp) {
      // Native builds bundle their assets; a leftover web service worker would serve stale CSS/JS.
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.getRegistrations()
        .then(regs => Promise.all(regs.map(r => r.unregister())))
        .then(() => (window.caches && caches.keys) ? caches.keys() : [])
        .then(keys => Promise.all(keys.filter(k => k.indexOf('my-journey-') === 0).map(k => caches.delete(k))))
        .then(() => {
          let reloaded = false;
          try { reloaded = sessionStorage.getItem('mj_sw_purged') === '1'; } catch (e) {}
          if (hadController && !reloaded) {
            try { sessionStorage.setItem('mj_sw_purged', '1'); } catch (e) {}
            window.location.reload();
          }
        })
        .catch(() => {});
    } else {
      navigator.serviceWorker.register('./sw.js');
    }
  }
});
