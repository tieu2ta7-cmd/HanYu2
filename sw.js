// Service Worker v72: Lưu cache offline cho app (Network-First) + dọn thông báo cũ
const APP_CACHE = 'hanyu-app-v72';
const APP_SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(APP_CACHE);
      await cache.addAll(APP_SHELL);
    } catch (e) {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== APP_CACHE && k !== 'hanyu-glyphs').map(k => caches.delete(k)));
    await self.clients.claim();
    try {
      const old = await self.registration.getNotifications({ tag: 'hanyu-lock-vocab' });
      old.forEach(n => n.close());
    } catch (e) {}
    try { indexedDB.deleteDatabase('hanyu-lock-vocab'); } catch (e) {}
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const net = await fetch(req);
      if (net && net.ok) {
        const cache = await caches.open(APP_CACHE);
        cache.put(req, net.clone()).catch(() => {});
      }
      return net;
    } catch (e) {
      const cached = await caches.match(req);
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const idx = await caches.match('./index.html');
        if (idx) return idx;
      }
      throw e;
    }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    if (list.length) return list[0].focus();
    return self.clients.openWindow('./');
  }));
});
