// Service Worker v84: Lưu cache offline cho app (Network-First) + dọn thông báo cũ
const APP_CACHE = 'hanyu-app-v84';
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

// --- Học từ bằng thông báo (không phát âm thanh). Chạy trong SW nên bấm nút được cả khi trang bị đóng băng ---
const NOTI_TAG = 'hanyu-noti';

function notiDb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('hanyu-noti', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => { db.close(); resolve(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

function notiShuffle(n) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function notiShow(data) {
  const w = data.words[data.deck[data.pos]];
  const progress = `${data.pos + 1}/${data.words.length}`;
  await self.registration.showNotification([w.zh, w.py].filter(Boolean).join('  '), {
    body: `${progress} · ${w.vi}`,
    tag: NOTI_TAG,
    icon: w.icon,
    image: w.image,
    silent: true,
    renotify: false,
    requireInteraction: true,
    actions: [{ action: 'prev', title: '⏮ Trước' }, { action: 'next', title: 'Từ tiếp ⏭' }]
  });
}

async function notiStep(action) {
  const data = await notiDb('readonly', st => st.get('data'));
  if (!data) return;
  const n = data.words.length;
  if (action === 'prev') {
    if (data.pos > 0) data.pos--;
    else if (!data.shuffle) data.pos = n - 1;
  } else if (data.pos < n - 1) {
    data.pos++;
  } else {
    if (data.shuffle) {
      const last = data.deck[data.pos];
      data.deck = notiShuffle(n);
      if (n > 1 && data.deck[0] === last) data.deck.push(data.deck.shift());
    }
    data.pos = 0;
  }
  await notiDb('readwrite', st => st.put(data, 'data'));
  await notiShow(data);
}

async function notiStart(words, shuffle) {
  const data = { words, shuffle, pos: 0, deck: shuffle ? notiShuffle(words.length) : [...words.keys()] };
  await notiDb('readwrite', st => st.put(data, 'data'));
  await notiShow(data);
}

self.addEventListener('message', event => {
  const msg = event.data || {};
  if (msg.type !== 'noti-start') return;
  const port = event.ports[0];
  event.waitUntil(notiStart(msg.words, msg.shuffle)
    .then(() => port.postMessage({ ok: true }), e => port.postMessage({ ok: false, error: String(e && e.message || e) })));
});

// Bấm liên tiếp thì xử lý lần lượt
let notiQueue = Promise.resolve();

self.addEventListener('notificationclick', event => {
  if (event.action === 'next' || event.action === 'prev') {
    notiQueue = notiQueue.then(() => notiStep(event.action)).catch(() => {});
    event.waitUntil(notiQueue);
    return;
  }
  if (event.notification.tag !== NOTI_TAG) event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    if (list.length) return list[0].focus();
    return self.clients.openWindow('./');
  }));
});
