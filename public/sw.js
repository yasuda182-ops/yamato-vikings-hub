const CACHE_NAME = 'yamato-vikings-hub-phase-0-v1';
const APP_SHELL = ['./', './manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }

  event.respondWith(fetch(event.request).catch(() => caches.match(event.request).then((cached) => cached || caches.match('./'))));
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json() ?? {}; } catch { /* A visible fallback is required for every push. */ }
  const path = typeof data.path === 'string' && (/^#\/events\/[0-9a-f-]{36}$/i.test(data.path) || ['#/', '#/notifications'].includes(data.path)) ? data.path : '#/notifications';
  event.waitUntil(self.registration.showNotification('Yamato Vikings', {
    body: typeof data.body === 'string' ? data.body.slice(0, 200) : 'Open Team Hub for an update.',
    icon: new URL('icons/yamato-vikings-192.png', self.registration.scope).href,
    badge: new URL('icons/yamato-vikings-192.png', self.registration.scope).href,
    tag: typeof data.tag === 'string' ? data.tag : 'team-update', data: { path },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.path;
  const safePath = typeof path === 'string' && (/^#\/events\/[0-9a-f-]{36}$/i.test(path) || ['#/', '#/notifications'].includes(path)) ? path : '#/notifications';
  const url = new URL(safePath, self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => client.url.startsWith(self.registration.scope));
    if (existing) { await existing.navigate(url); await existing.focus(); }
    else await self.clients.openWindow(url);
  })());
});
