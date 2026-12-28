const DB_NAME = 'hanyu-lock-vocab';
const STORE = 'settings';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveWords(value) {
  const db = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, 'active');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Không lưu được danh sách từ.'));
    });
  } finally { db.close(); }
}

async function loadWords() {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get('active');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}

function notificationOptions(item) {
  const detail = [item.py, item.vi].filter(Boolean).join('\n');
  return {
    body: detail || 'Mở HanYu để xem nghĩa của từ này.',
    lang: 'zh-CN',
    dir: 'auto',
    icon: './icon.svg',
    badge: './icon.svg',
    tag: 'hanyu-lock-vocab',
    renotify: true,
    requireInteraction: true,
    timestamp: Date.now(),
    actions: [{ action: 'next-word', title: 'Đổi từ' }],
    data: { zh: item.zh }
  };
}

async function showWordNotification(item) {
  // Đưa chữ Hán vào tiêu đề để Android ưu tiên hiển thị nổi bật hơn phần mô tả.
  await self.registration.showNotification(item.zh || '汉语', notificationOptions(item));
}

self.addEventListener('install', event => { event.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });

self.addEventListener('message', event => {
  if (!event.data || event.data.type !== 'SET_LOCK_VOCAB') return;
  event.waitUntil((async () => {
    try {
      await saveWords({ lesson: event.data.lesson, words: event.data.words || [] });
      if (event.ports && event.ports[0]) event.ports[0].postMessage({ ok: true });
    } catch (error) {
      if (event.ports && event.ports[0]) event.ports[0].postMessage({ ok: false, error: error.message });
      throw error;
    }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  if (event.action === 'next-word') {
    event.waitUntil((async () => {
      const saved = await loadWords();
      const words = saved && Array.isArray(saved.words) ? saved.words : [];
      if (!words.length) return;
      const previous = event.notification.data && event.notification.data.zh;
      let candidates = words.filter(word => word.zh !== previous);
      if (!candidates.length) candidates = words;
      const item = candidates[Math.floor(Math.random() * candidates.length)];
      await showWordNotification(item);
    })());
  } else {
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      if (list.length) return list[0].focus();
      return self.clients.openWindow('./');
    }));
  }
});
