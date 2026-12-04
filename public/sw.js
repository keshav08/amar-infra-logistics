const CACHE_NAME = 'amar-siteprocure-v5';
const PRECACHE_URLS = ['/', '/manifest.json', '/favicon.ico', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/') || url.searchParams.has('ping') || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (event.request.mode === 'navigate') {
          const root = await caches.match('/');
          if (root) return root;
          return new Response(
            '<html><body style="font-family:sans-serif;background:#0F1D33;color:#F8FAFC;padding:24px;"><h2>Amar Infra SiteProcure — Offline Mode</h2><p>Saved forms &amp; cached data remain active locally and will sync when connectivity returns.</p></body></html>',
            { headers: { 'Content-Type': 'text/html' } }
          );
        }
        return Response.error();
      })
  );
});

self.addEventListener('push', (event) => {
  const payload = (() => {
    try {
      return event.data ? event.data.json() : {};
    } catch {
      return { body: event.data ? event.data.text() : 'New site procurement update.' };
    }
  })();

  const title = payload.title || 'Amar Infra • SiteProcure Alert';
  const options = {
    body: payload.body || 'New requisition, PO revision, or payment approval requires attention.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag,
    data: { url: payload.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // An open app window goes to the screen the alert is about; otherwise open one there
      const url = new URL(targetUrl, self.location.origin).href;
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus().then((c) => (c && 'navigate' in c ? c.navigate(url) : c));
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
