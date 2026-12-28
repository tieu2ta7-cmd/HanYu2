// Service Worker: Thông báo từ vựng trên màn hình khóa (ảnh ngang cỡ lớn + nút Đổi từ)
const LOCK_TAG = 'hanyu-lock-vocab';
const DB_NAME = 'hanyu-lock-vocab';
const STORE_NAME = 'state';

function openLockDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getLockState() {
  try {
    const db = await openLockDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const r = tx.objectStore(STORE_NAME).get('current');
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  } catch (e) {
    return null;
  }
}

async function setLockState(state) {
  try {
    const db = await openLockDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      if (state) tx.objectStore(STORE_NAME).put(state, 'current');
      else tx.objectStore(STORE_NAME).delete('current');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {}
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function makeHanziBannerDataUrl(zh) {
  if (typeof OffscreenCanvas === 'undefined') return null;
  try {
    const W = 1024, H = 512;
    const c = new OffscreenCanvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, W, H);
    const chars = Array.from(String(zh || ''));
    let size;
    if (chars.length <= 1) size = 400;
    else if (chars.length === 2) size = 340;
    else if (chars.length === 3) size = 270;
    else if (chars.length === 4) size = 220;
    else size = Math.max(120, Math.floor(960 / chars.length));
    g.fillStyle = '#38bdf8';
    g.shadowColor = 'rgba(56, 189, 248, 0.35)';
    g.shadowBlur = 16;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 ${size}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
    g.fillText(chars.join(''), W / 2, H / 2, W - 36);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const buf = await blob.arrayBuffer();
    return 'data:image/png;base64,' + arrayBufferToBase64(buf);
  } catch (e) {
    return null;
  }
}

async function broadcastState(payload) {
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage(Object.assign({ type: 'lock-vocab-state' }, payload));
  }
}

async function showWordNotification(state, fallbackImageUrl) {
  if (!state || !state.history || !state.history.length) return;
  const w = state.history[state.pos];
  if (!w) return;
  const image = fallbackImageUrl || await makeHanziBannerDataUrl(w.zh);
  const bodyLines = [];
  const line1 = [w.py, w.vi].filter(Boolean).join(' · ');
  if (line1) bodyLines.push(line1);
  if (state.lesson) bodyLines.push(state.lesson);
  const options = {
    body: bodyLines.join('\n'),
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: LOCK_TAG,
    renotify: false,
    silent: true,
    requireInteraction: true,
    data: { active: true },
    actions: [
      { action: 'prev', title: '← Từ trước' },
      { action: 'next', title: '🔄 Đổi từ' },
      { action: 'stop', title: 'Tắt' }
    ]
  };
  if (image) options.image = image;
  await self.registration.showNotification(w.zh, options);
  await broadcastState({ active: true, word: w, lesson: state.lesson });
}

function advanceState(state, dir) {
  if (!state || !state.words || !state.words.length) return null;
  if (!Array.isArray(state.history)) state.history = [];
  if (dir === 'prev') {
    if (state.pos > 0) state.pos -= 1;
    return state;
  }
  if (state.pos < state.history.length - 1) {
    state.pos += 1;
    return state;
  }
  const last = state.history[state.pos];
  const pool = state.words.length > 1
    ? state.words.filter(x => !(last && x.zh === last.zh && x.vi === last.vi))
    : state.words;
  const nextWord = pool[Math.floor(Math.random() * pool.length)];
  state.history.push(nextWord);
  if (state.history.length > 50) state.history.shift();
  state.pos = state.history.length - 1;
  return state;
}

async function closeLockNotifications() {
  const list = await self.registration.getNotifications({ tag: LOCK_TAG });
  list.forEach(n => n.close());
}

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'lock-vocab-start') {
    event.waitUntil((async () => {
      const state = {
        lesson: data.lesson || '',
        words: data.words || [],
        history: data.initialWord ? [data.initialWord] : [],
        pos: 0
      };
      if (!state.history.length && state.words.length) {
        state.history = [state.words[Math.floor(Math.random() * state.words.length)]];
      }
      await setLockState(state);
      await showWordNotification(state, data.image || null);
    })());
  } else if (data.type === 'lock-vocab-next') {
    event.waitUntil((async () => {
      const state = await getLockState();
      if (!state) return;
      advanceState(state, 'next');
      await setLockState(state);
      await showWordNotification(state, data.image || null);
    })());
  } else if (data.type === 'lock-vocab-prev') {
    event.waitUntil((async () => {
      const state = await getLockState();
      if (!state) return;
      advanceState(state, 'prev');
      await setLockState(state);
      await showWordNotification(state, data.image || null);
    })());
  } else if (data.type === 'lock-vocab-stop') {
    event.waitUntil((async () => {
      await setLockState(null);
      await closeLockNotifications();
      await broadcastState({ active: false });
    })());
  }
});

self.addEventListener('notificationclick', event => {
  const action = event.action || '';
  if (action === 'next' || action === 'prev') {
    event.waitUntil((async () => {
      const state = await getLockState();
      if (!state) return;
      advanceState(state, action);
      await setLockState(state);
      await showWordNotification(state, null);
    })());
    return;
  }
  if (action === 'stop') {
    event.waitUntil((async () => {
      await setLockState(null);
      event.notification.close();
      await closeLockNotifications();
      await broadcastState({ active: false });
    })());
    return;
  }
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    if (list.length) return list[0].focus();
    return self.clients.openWindow('./');
  }));
});
