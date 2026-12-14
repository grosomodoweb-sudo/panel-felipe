const CACHE = 'panel-felipe-v35';
const SHELL = ['./', 'index.html', 'manifest.json', 'img/pulpo.png', 'img/aviacion.jpg', 'img/impultienda.png', 'img/fisico.png', 'img/mente.png', 'img/icon-180.png', 'img/icon-192.png', 'img/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
// siempre la versión más nueva de internet (sin copia vieja); sin internet, lo guardado
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const same = new URL(e.request.url).origin === location.origin;
  e.respondWith(fetch(same ? new Request(e.request, { cache: 'no-store' }) : e.request).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request).then((m) => m || caches.match('index.html'))));
});
// notificaciones push: llegan del robot de GitHub (tools/notify.mjs) aunque la app esté cerrada
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (er) { d = { title: 'Panel Felipe', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Panel Felipe', { body: d.body || '', tag: d.tag, icon: 'img/icon-192.png', badge: 'img/icon-192.png', data: { url: d.url || './?tab=avisos' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = new URL((e.notification.data && e.notification.data.url) || './?tab=avisos', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => { for (const c of cs) { if ('focus' in c) { c.postMessage({ tab: 'avisos' }); return c.focus(); } } return self.clients.openWindow(url); }));
});
