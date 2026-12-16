// Change ce numéro à chaque mise à jour de index.html pour forcer le rafraîchissement
const CACHE = 'tournee-v3';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put('./index.html', cp)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok || r.type === 'opaque') { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => hit)));
});

/* ---------- Notification de suivi ---------- */
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('tournee', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const get = async k => { const d = await idb(); return new Promise(r => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }); };
const set = async (k, v) => { const d = await idb(); return new Promise(r => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => r(); t.onerror = () => r(); }); };

const KINDS = [['c', 'Colis'], ['r', 'Reco'], ['s', 'Suivi'], ['a', 'Attention']];
const nb = v => v === true ? 1 : (+v || 0);
const mk = (day, id) => (day.marks || {})[id] || {};
const hot = (day, id) => { const m = mk(day, id); return !!(nb(m.c) || nb(m.r) || nb(m.s) || nb(m.a) || m.n); };
const objs = (day, id) => { const m = mk(day, id); return KINDS.filter(k => nb(m[k[0]])).map(k => (nb(m[k[0]]) > 1 ? nb(m[k[0]]) + ' ' : '') + k[1]).join(' · ') + (m.n ? ' — ' + m.n : ''); };

function state(route, day) {
  const L = route.addrs.filter(a => a.p === 'AB' || a.p === day.part || hot(day, a.id));
  const H = L.filter(a => hot(day, a.id));
  const ci = H.findIndex(a => !day.done[a.id]);
  return { L, H, ci, cur: ci >= 0 ? H[ci] : null };
}

async function show() {
  const [route, day, on] = await Promise.all([get('route'), get('day'), get('notif')]);
  const old = await self.registration.getNotifications({ tag: 'tournee' });
  if (!on || !route || !day) { old.forEach(n => n.close()); return; }
  const { L, H, ci, cur } = state(route, day);
  const done = H.filter(a => day.done[a.id]).length;
  if (!cur) {
    return self.registration.showNotification(H.length ? 'Objets tous distribués ✓' : 'Aucun objet aujourd\'hui', {
      tag: 'tournee', body: H.length ? `${done} / ${H.length} importantes faites. Bonne fin de tournée !` : 'Que du courrier simple.',
      icon: 'icon-192.png', badge: 'icon-192.png', silent: true, renotify: false, actions: H.length ? [{ action: 'undo', title: '↶ Annuler' }] : []
    });
  }
  const prev = ci > 0 ? H[ci - 1] : null, next = H.slice(ci + 1).find(a => !day.done[a.id]);
  const lines = [
    '▶ ' + objs(day, cur.id),
    prev ? '✓ Avant : ' + prev.t : '✓ Avant : —',
    next ? '→ Ensuite : ' + next.t + ' (' + objs(day, next.id) + ')' : '→ Ensuite : plus d\'objet',
  ];
  return self.registration.showNotification(`${cur.t}  (${done + 1}/${H.length})`, {
    tag: 'tournee', body: lines.join('\n'), icon: 'icon-192.png', badge: 'icon-192.png',
    silent: true, renotify: false, requireInteraction: true, data: { id: cur.id },
    actions: [{ action: 'done', title: 'Fait ✓' }, { action: 'undo', title: '↶ Annuler' }]
  });
}

async function tellClients() {
  const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  cs.forEach(c => c.postMessage({ type: 'state' }));
  return cs;
}

self.addEventListener('message', e => { if (e.data && e.data.type === 'refresh') e.waitUntil(show()); });

self.addEventListener('notificationclick', e => {
  e.waitUntil((async () => {
    if (e.action === 'done' || e.action === 'undo') {
      const route = await get('route'), day = await get('day');
      if (route && day) {
        day.hist = day.hist || []; day.done = day.done || {};
        if (e.action === 'done') { const { cur } = state(route, day); if (cur) { day.done[cur.id] = 1; day.hist.push(cur.id); } }
        else { const id = day.hist.pop(); if (id) delete day.done[id]; }
        day.u = Date.now();
        await set('day', day);
      }
      await show();
      await tellClients();
      return;
    }
    // Toucher la notification elle-même : ouvrir l'appli
    e.notification.close();
    const cs = await tellClients();
    if (cs.length) return cs[0].focus();
    return self.clients.openWindow('./index.html#tournee');
  })());
});
