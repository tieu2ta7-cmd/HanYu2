// Service Worker v61: Thông báo từ vựng trên màn hình khóa (ảnh ngang PNG qua URL thật + nút Đổi từ)
const SW_VERSION = 'v61';
const LOCK_TAG = 'hanyu-lock-vocab';
const DB_NAME = 'hanyu-lock-vocab';
const STORE_NAME = 'state';
const IMG_CACHE = 'hanyu-lock-banner-v61';
const IMG_PATH = '/lock-banner.png';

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

function wrapTextLines(ctx, text, maxWidth, maxLines) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let current = '';
  for (const w of words) {
    const test = current ? current + ' ' + w : w;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

async function makeHanziBannerBlob(word, lesson, pos, total) {
  if (typeof OffscreenCanvas === 'undefined' || !word) return null;
  try {
    const W = 1024, H = 512;
    const c = new OffscreenCanvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, W, H);

    if (lesson) {
      g.save();
      g.fillStyle = '#94a3b8';
      g.font = '600 24px system-ui, -apple-system, sans-serif';
      g.textAlign = 'right';
      g.textBaseline = 'top';
      const label = total ? `${lesson} · ${pos + 1}/${total}` : String(lesson);
      g.fillText(label, W - 28, 18);
      g.restore();
    }

    const chars = Array.from(String(word.zh || ''));
    let size;
    if (chars.length <= 1) size = 320;
    else if (chars.length === 2) size = 290;
    else if (chars.length === 3) size = 240;
    else if (chars.length === 4) size = 200;
    else size = Math.max(115, Math.floor(940 / chars.length));

    g.save();
    g.fillStyle = '#38bdf8';
    g.shadowColor = 'rgba(56, 189, 248, 0.4)';
    g.shadowBlur = 18;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 ${size}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
    g.fillText(chars.join(''), W / 2, 198, W - 44);
    g.restore();

    g.fillStyle = 'rgba(56, 189, 248, 0.3)';
    g.fillRect(80, 344, W - 160, 2);

    if (word.py) {
      g.fillStyle = '#e0f2fe';
      g.font = '700 42px system-ui, -apple-system, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(word.py), W / 2, 386, W - 56);
    }

    if (word.vi) {
      g.fillStyle = '#ffffff';
      g.font = '600 34px system-ui, -apple-system, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const lines = wrapTextLines(g, word.vi, W - 64, 2);
      const baseY = word.py ? 442 : 418;
      if (lines.length === 1) {
        g.fillText(lines[0], W / 2, baseY, W - 64);
      } else {
        g.fillText(lines[0], W / 2, baseY - 14, W - 64);
        g.fillText(lines[1], W / 2, baseY + 26, W - 64);
      }
    }

    return await c.convertToBlob({ type: 'image/png' });
  } catch (e) {
    return null;
  }
}

function getBannerUrl(stamp) {
  return new URL(`.${IMG_PATH}?t=${stamp || Date.now()}`, self.registration.scope).href;
}

async function storeBannerBlob(blob, url) {
  if (!blob) return false;
  try {
    const cache = await caches.open(IMG_CACHE);
    const resp = new Response(blob, {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store'
      }
    });
    await cache.put(new URL(`.${IMG_PATH}`, self.registration.scope).href, resp.clone());
    if (url) await cache.put(url, resp);
    return true;
  } catch (e) {
    return false;
  }
}

async function broadcastState(payload) {
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage(Object.assign({ type: 'lock-vocab-state', version: SW_VERSION }, payload));
  }
}

async function showWordNotification(state, isInitial, prebuiltImageUrl) {
  if (!state || !state.history || !state.history.length) return;
  const w = state.history[state.pos];
  if (!w) return;

  let imageUrl = prebuiltImageUrl || null;
  if (!imageUrl) {
    const stamp = Date.now();
    const blob = await makeHanziBannerBlob(w, state.lesson, state.pos, state.history.length);
    if (blob) {
      const candidate = getBannerUrl(stamp);
      const ok = await storeBannerBlob(blob, candidate);
      if (ok) imageUrl = candidate;
    }
  }

  const bodyLines = [];
  if (w.py) bodyLines.push(w.py);
  if (w.vi) bodyLines.push(w.vi);
  if (state.lesson) bodyLines.push(state.lesson);

  const options = {
    body: bodyLines.join('\n'),
    icon: new URL('./icon-192.png', self.registration.scope).href,
    badge: new URL('./icon-192.png', self.registration.scope).href,
    tag: LOCK_TAG,
    renotify: !!isInitial,
    silent: !isInitial,
    requireInteraction: true,
    data: { active: true, version: SW_VERSION },
    actions: [
      { action: 'next', title: 'Đổi từ' },
      { action: 'prev', title: 'Từ trước' },
      { action: 'stop', title: 'Tắt' }
    ]
  };
  if (imageUrl) options.image = imageUrl;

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

self.addEventListener('fetch', event => {
  try {
    const url = new URL(event.request.url);
    if (url.pathname.endsWith(IMG_PATH)) {
      event.respondWith((async () => {
        const cache = await caches.open(IMG_CACHE);
        let hit = await cache.match(event.request);
        if (!hit) {
          hit = await cache.match(new URL(`.${IMG_PATH}`, self.registration.scope).href);
        }
        if (hit) return hit;
        const state = await getLockState();
        if (state && state.history && state.history[state.pos]) {
          const blob = await makeHanziBannerBlob(state.history[state.pos], state.lesson, state.pos, state.history.length);
          if (blob) return new Response(blob, { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
        }
        return fetch(new URL('./icon-512.png', self.registration.scope).href);
      })());
    }
  } catch (e) {}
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
      await showWordNotification(state, true, data.imageUrl || null);
    })());
  } else if (data.type === 'lock-vocab-next') {
    event.waitUntil((async () => {
      const state = await getLockState();
      if (!state) return;
      advanceState(state, 'next');
      await setLockState(state);
      await showWordNotification(state, false, data.imageUrl || null);
    })());
  } else if (data.type === 'lock-vocab-prev') {
    event.waitUntil((async () => {
      const state = await getLockState();
      if (!state) return;
      advanceState(state, 'prev');
      await setLockState(state);
      await showWordNotification(state, false, data.imageUrl || null);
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
      await showWordNotification(state, false, null);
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
