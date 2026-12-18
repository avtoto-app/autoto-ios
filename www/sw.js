const C = 'autoto-v2';
const FILES = ['./','index.html','cars.js','manifest.webmanifest','icon-192.png','images/car-cover.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(cache => Promise.all(FILES.map(file => cache.add(file).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== C).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(fetch(e.request).then(response => {
    if (response.ok) { const copy = response.clone(); caches.open(C).then(cache => cache.put(e.request, copy)); }
    return response;
  }).catch(() => caches.match(e.request).then(response => response || caches.match('index.html'))));
});
const db = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('autoto', 1);
  request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('s')) request.result.createObjectStore('s'); };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let events = [];
    try {
      const database = await db();
      events = await new Promise(resolve => {
        const request = database.transaction('s').objectStore('s').get('ev');
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => resolve([]);
      });
      database.close();
    } catch (error) {}
    const due = events.filter(item => item.at <= Date.now() && !item.done);
    if (!due.length) return self.registration.showNotification('АвтоТО', {
      body: 'Загляните в приложение: возможно, пора обновить пробег или проверить расходники.',
      icon: 'icon-192.png', tag: 'autoto'
    });
    for (const item of due.slice(0, 5)) await self.registration.showNotification(item.title, {
      body: item.body, icon: 'icon-192.png', tag: item.id
    });
    due.forEach(item => { item.done = 1; });
    try {
      const database = await db();
      database.transaction('s', 'readwrite').objectStore('s').put(events, 'ev');
      database.close();
    } catch (error) {}
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(list =>
    list.length ? list[0].focus() : clients.openWindow('./')
  ));
});
