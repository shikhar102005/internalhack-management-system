const CACHE = 'vit-navigation-v1';
const APP_SHELL = '/navigation';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('vit-navigation-') && key !== CACHE).map((key) => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' && url.pathname === APP_SHELL) {
    event.respondWith(
      fetch(request).then(async (response) => {
        if (response.ok) await (await caches.open(CACHE)).put(APP_SHELL, response.clone());
        return response.ok ? response : (await caches.match(APP_SHELL)) || response;
      }).catch(async () => (await caches.match(APP_SHELL)) || Response.error())
    );
    return;
  }

  if (url.pathname.startsWith('/api/v1/navigation/')) {
    event.respondWith(
      fetch(request).then(async (response) => {
        if (response.ok) await (await caches.open(CACHE)).put(request, response.clone());
        return response.ok ? response : (await caches.match(request)) || response;
      }).catch(async () => (await caches.match(request)) || Response.error())
    );
  }
});
