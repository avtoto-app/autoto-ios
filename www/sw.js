/* AutoTO Service Worker */
const CACHE_NAME = 'autoto-v3';

const PRECACHE_FILES = [
  './',
  'index.html',
  'cars.js',
  'manifest.webmanifest',
  'icon-192.png',
  'images/car-cover.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    await Promise.all(
      PRECACHE_FILES.map(file =>
        cache.add(file).catch(() => null)
      )
    );

    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();

    await Promise.all(
      cacheNames
        .filter(name => name.startsWith('autoto-') && name !== CACHE_NAME)
        .map(name => caches.delete(name))
    );

    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const requestUrl = new URL(request.url);

  if (requestUrl.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);

        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }

        return response;
      } catch (error) {
        const cachedPage =
          await caches.match(request) ||
          await caches.match(new URL('index.html', self.registration.scope).href) ||
          await caches.match(new URL('./', self.registration.scope).href);

        if (cachedPage) return cachedPage;

        return new Response('AutoTO is unavailable offline.', {
          status: 503,
          statusText: 'Service Unavailable',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());

    return;
  }

  event.respondWith((async () => {
    const cachedResponse = await caches.match(request);

    if (cachedResponse) return cachedResponse;

    try {
      const response = await fetch(request);

      if (response && response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }

      return response;
    } catch (error) {
      return new Response('', {
        status: 503,
        statusText: 'Service Unavailable'
      });
    }
  })());
});

function openReminderDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('autoto', 1);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains('s')) {
        database.createObjectStore('s');
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Reminder database is blocked'));
  });
}

async function readReminderEvents() {
  const database = await openReminderDatabase();

  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('s', 'readonly');
      const request = transaction.objectStore('s').get('ev');

      request.onsuccess = () => {
        resolve(Array.isArray(request.result) ? request.result : []);
      };

      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

async function saveReminderEvents(events) {
  const database = await openReminderDatabase();

  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction('s', 'readwrite');

      transaction.objectStore('s').put(events, 'ev');
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Transaction aborted'));
    });
  } finally {
    database.close();
  }
}

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let events = [];

    try {
      events = await readReminderEvents();
    } catch (error) {
      events = [];
    }

    const now = Date.now();
    const dueEvents = events.filter(item =>
      item &&
      Number.isFinite(Number(item.at)) &&
      Number(item.at) <= now &&
      !item.done
    );

    if (dueEvents.length === 0) {
      await self.registration.showNotification(&éÝyø§yÔ2šw^~)ÞvéÝyø§yÞ"šw^~)Þv', {
        body: 'šw^~)ÞvéÝyø§yÔ3šw^~)ÞvéÝyø§yß=šw^~)ÞvéÝyø§yÖ5"éÝyø§yŌ šw^~)ÞvéÝyø§yÔ8šw^~)ÞvéÝyø§yÞ6šw^~)ÞvéÝyø§yÝ8šw^~)Þu: šw^~)ÞvéÝyø§yÞ7šw^~)ÞvéÝyø§yÞ6šw^~)ÞvéÝyø§yÞ,"éÝyø§yß>šw^~)ÞvéÝyø§yÐ šw^~)ÞvéÝyø§yÕ=šw^~)ÞvéÝyø§yÖ8šw^~)ÞvéÝyø§yÜ šw^~)ÞvéÝyø§yÔ>šw^~)ÞvéÝyø§yÕ3"éÝyø§yÜ;šw^~)Þt$?šw^~)ÞvéÝyø§yÞ2šw^~)ÞvéÝyø§yÔ8šw^~)ÞvéÝyø§yÜ šw^~)ÞvéÝyø§yÔAšw^~)ÞvéÝyø§yÞ4šw^~)ÞvéÝyø§yÜ:šw^~)Þt.',
        icon: 'icon-192.png',
        tag: 'autoto'
      });
      return;
    }

    for (let index = 0; index < Math.min(dueEvents.length, 5); index += 1) {
      const item = dueEvents[index];

      await self.registration.showNotification(
        String(item.title || ' šw^~)ÞvéÝyø§yß>šw^~)ÞvéÝyø§yÜ=šw^~)ÞvéÝyø§yÝ8šw^~)Þu$ šw^~)ÞvéÝyø§yÖ>šw^~)ÞvéÝyø§yÞ'),
        {
          body: String(item.body || ' šw^~)ÞvéÝyø§yÞ2šw^~)ÞvéÝyø§yÔLšw^~)ÞvéÝyø§yÕ šw^~)ÞvéÝyø§yÔ?šw^~)ÞvéÝyø§yÜ8šw^~)ÞvéÝyø§yÔ=šw^~)ÞvéÝyø§yÕ šw^~)Þv$?šw^~)ÞvéÝyø§yÜ;šw^~)ÞvéÝyø§yÖ5šw^~)ÞvéÝyø§yÜ8.'),
          icon: 'icon-192.png',
          tag: String(item.id || 'autoto-reminder-' + index)
        }
      );
    }

    const dueSet = new Set(dueEvents);
    const updatedEvents = events.map(item =>
      dueSet.has(item) ? { ...item, done: 1 } : item
    );

    try {
      await saveReminderEvents(updatedEvents);
    } catch (error) {
      // Keep notifications visible even if saving the queue fails.
    }
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();

  event.waitUntil((async () => {
    const appUrl = new URL('./', self.registration.scope).href;
    const windowClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });

    for (const client of windowClients) {
      if (client.url.startsWith(self.registration.scope)) {
        await client.focus();
        return;
      }
    }

    await self.clients.openWindow(appUrl);
  })());
});
