const CACHE_NAME = 'my-journey-v612';
const ASSETS = [
  './',
  './index.html',
  './webview-unsupported.html',
  './privacy.html',
  './delete-account.html',
  './privacy-ar.html',
  './manifest.json',
  './css/fonts.css',
  './css/variables.css',
  './css/base.css',
  './css/layout.css',
  './css/components.css',
  './css/sections.css',
  './css/mobile.css',
  './vendor/quill.snow.css',
  './vendor/quill.min.js',
  './vendor/supabase.js',
  './vendor/purify.min.js',
  './vendor/lucide.min.js',
  './vendor/jszip.min.js',
  './vendor/FileSaver.min.js',
  './js/early-theme.js',
  './js/webview-gate.js',
  './js/compat-polyfills.js',
  './js/webview-unsupported.js',
  './js/supabase-client.js',
  './js/i18n.js',
  './locales/en.json',
  './locales/ar.json',
  './js/storage.js',
  './js/backup.js',
  './js/reminders.js',
  './js/theme.js',
  './js/auth.js',
  './js/entitlements.js',
  './js/billing.js',
  './js/referrals.js',
  './js/settings.js',
  './js/settings/account.js',
  './js/settings/appearance.js',
  './js/settings/ai.js',
  './js/settings/billing.js',
  './js/settings/backup.js',
  './js/settings/notifications.js',
  './js/settings/security.js',
  './js/settings/accessibility.js',
  './js/settings/about.js',
  './js/plugins.js',
  './js/ai-provider.js',
  './js/ai-assistant.js',
  './js/ai-search.js',
  './js/ai-notes.js',
  './js/voice.js',
  './js/search.js',
  './js/folders.js',
  './js/courses.js',
  './js/starter-content.js',
  './js/dashboard.js',
  './js/braindump.js',
  './js/goals.js',
  './js/tasks.js',
  './js/calendar.js',
  './js/progress.js',
  './js/journal.js',
  './js/share.js',
  './js/themed-select.js',
  './js/quick-parse.js',
  './js/quick-capture.js',
  './js/permissions-sheet.js',
  './js/app.js',
  './js/mobile-nav.js',
  './js/privacy.js',
  './js/boot.js',
  './assets/favicon.svg',
  './assets/favicon.png',
  './assets/favicon-16.png',
  './assets/favicon-32.png',
  './assets/logo.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-192-maskable.png',
  './assets/icon-512-maskable.png',
  './assets/apple-touch-icon.png',
  './assets/og-image.png',
  './assets/banners/cozycats.jpg',
  './assets/banners/monomoon.jpg',
  './assets/banners/paperplanes.jpg',
  './assets/banners/sakura.jpg',
  './assets/banners/sunflower.jpg',
  './assets/banners/twilight.jpg',
  './fonts/inter-400.woff2',
  './fonts/inter-500.woff2',
  './fonts/inter-600.woff2',
  './fonts/jetbrains-mono-400.woff2',
  './fonts/jetbrains-mono-500.woff2',
  './fonts/lora-400-italic.woff2',
  './fonts/lora-400.woff2',
  './fonts/lora-500.woff2',
  './fonts/noto-naskh-arabic-400.woff2',
  './fonts/noto-naskh-arabic-700.woff2',
  './fonts/playfair-display-700.woff2'
];

// Install Event
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        return cache.addAll(ASSETS);
      })
      .then(() => self.skipWaiting())
  );
});

// The Settings cache purge deletes every cache, including this shell. The page asks
// for the shell back so a later offline open still has its scripts and styles.
self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type !== 'recache-shell') return;
  const reply = ok => {
    if (event.ports && event.ports[0]) {
      try { event.ports[0].postMessage({ ok }); } catch (e) {}
    }
  };
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS))
      .then(() => reply(true))
      .catch(() => reply(false))
  );
});

// Activate Event
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(keys
        .filter(key => key !== CACHE_NAME)
        .map(key => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

async function fetchNavigation(request) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  let response;
  try {
    // The deadline must work even when fetch ignores the abort signal.
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => resolve(null), 4000);
    });
    const network = controller ? fetch(request, { signal: controller.signal }) : fetch(request);
    response = await Promise.race([network, deadline]);
    if (!response && controller) controller.abort();
  } catch (error) {
    response = null;
  } finally {
    clearTimeout(timer);
  }

  if (response && response.status === 200) {
    const copy = response.clone();
    caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
  }
  if (response && (response.status < 500 || response.status >= 600)) return response;

  const cached = await caches.match(request).catch(() => null);
  if (cached) return cached;

  const url = new URL(request.url);
  const help = new URL('./webview-unsupported.html', self.registration.scope);
  const isVersionedHelp = url.origin === help.origin && url.pathname === help.pathname &&
    /^\?wv=[1-9]\d{0,2}$/.test(url.search);
  const page = await caches.match(isVersionedHelp ? help.href : './index.html').catch(() => null);
  return page || response || new Response('Service Unavailable', { status: 503 });
}

// Fetch Event
self.addEventListener('fetch', event => {
  // We only cache GET requests
  if (event.request.method !== 'GET') return;

  // For HTML navigation requests, use network-first to get fresh code immediately
  if (event.request.mode === 'navigate') {
    event.respondWith(fetchNavigation(event.request));
    return;
  }

  // Stale-while-revalidate or cache-first for other assets
  event.respondWith(
    caches.match(event.request)
      .then(cachedResponse => {
        if (cachedResponse) {
          return cachedResponse;
        }

        return fetch(event.request);
      })
  );
});

// Notification Click Event - focus or open client and navigate to section
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetSection = (event.notification.data && event.notification.data.section) || 'dashboard';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          client.focus();
          client.postMessage({ type: 'NAVIGATE', section: targetSection });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./#section-' + targetSection);
      }
    })
  );
});

// Push Notification Event for Mobile / PWA Push
self.addEventListener('push', event => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'My Journey', body: event.data.text() };
    }
  }
  const title = data.title || 'My Journey Reminder';
  const options = {
    body: data.body || 'You have an upcoming reminder.',
    icon: './assets/icon-192.png',
    badge: './assets/icon-192.png',
    tag: data.tag || 'my-journey-push',
    data: data.data || { section: 'dashboard' },
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
