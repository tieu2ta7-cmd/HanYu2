// Từ vựng trên màn hình khóa giờ chạy trong index.html (Media Session),
// nên Service Worker chỉ còn giúp cài app và dọn phần thông báo cũ.
self.addEventListener('install', event => { event.waitUntil(self.skipWaiting()); });

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const old = await self.registration.getNotifications({ tag: 'hanyu-lock-vocab' });
    old.forEach(n => n.close());
    indexedDB.deleteDatabase('hanyu-lock-vocab');
  })());
});

// Bấm vào thông báo (nếu có) thì mở lại app
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    if (list.length) return list[0].focus();
    return self.clients.openWindow('./');
  }));
});
