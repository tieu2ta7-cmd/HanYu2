const DB_NAME = 'hanyu-lock-vocab';
const STORE = 'settings';
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function saveWords(value) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, 'active');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
async function loadWords() {
  const db = await openDB();
  const value = await new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).get('active');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return value;
}
self.addEventListener('install', event => { self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SET_LOCK_VOCAB') {
    event.waitUntil(saveWords({lesson:event.data.lesson, words:event.data.words || []}));
  }
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  if (event.action === 'next-word') {
    event.waitUntil((async () => {
      const saved = await loadWords();
      const words = saved && saved.words ? saved.words : [];
      if (!words.length) return;
      const previous = event.notification.data && event.notification.data.zh;
      let candidates = words.filter(w => w.zh !== previous);
      if (!candidates.length) candidates = words;
      const item = candidates[Math.floor(Math.random() * candidates.length)];
      const regs = await self.registration;
      await regs.showNotification('汉语 • ' + (saved.lesson || 'Từ vựng'), {
        body: `${item.zh}  •  ${item.py || ''}\n${item.vi || ''}`,
        tag: 'hanyu-lock-vocab',
        renotify: true,
        requireInteraction: true,
        actions: [{action:'next-word', title:'Đổi từ'}],
        data: {zh:item.zh}
      });
    })());
  } else {
    event.waitUntil(self.clients.matchAll({type:'window', includeUncontrolled:true}).then(list => {
      if (list.length) return list[0].focus();
      return self.clients.openWindow('./');
    }));
  }
});
